import { readFileSync } from 'node:fs';
// Rodar com: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeFrame, FrameReader } from '../electron/pdm/protocol.ts';
import { decodeCanList, decodeOutputTest, encodeOutputTest } from '../electron/pdm/commands.ts';
import { type BoardConfig, decodeConfig, decodeSaveResult, encodeConfig, encodeVersion, NAME_BYTES, OUTPUT_PINS, parseVersion, upgradeConfig } from '../electron/pdm/config.ts';
import { describeOutput, findErrors, inputUsers, listDifferences, MEGASQUIRT_SIGNALS, sameConfig } from '../src/lib/pdmConfig.ts';
import { decodeTelemetry } from '../electron/pdm/telemetry.ts';

// Quadro recebido da placa de bancada, com todas as saídas desligadas.
const REAL = Buffer.from(
  'aa550190000057000100620e0100a30c4001' + '00'.repeat(32) +
  'b60f00000000000093030000000000006f038a022c078a0ccb0100000000007c0000000000000000000b0000000fd118a1', 'hex');

test('pedido igual ao do leitor em Python', () => {
  assert.equal(encodeFrame(0x10, 7).toString('hex'), 'aa550110070000003ddda987');
});

test('lê um pacote real da PDM', () => {
  const [frame] = new FrameReader().feed(REAL);
  const t = decodeTelemetry(frame.payload);
  assert.equal(frame.command, 0x90);
  assert.equal(t.uptimeMs, 69218);
  assert.equal(t.vddaMv, 3235);
  assert.equal(t.mcuTempC, 32);
  assert.equal(t.sw5[0], 4022);
  assert.equal(t.sw6[0], 915);
  assert.equal(t.sensorCurrent, 879);
  assert.deepEqual(t.spareMv, [650, 1836, 3210, 459]);
  assert.deepEqual(t.pins, { PB12: false, PC12: false, PA8: true, PA9: true, PA10: true, PB13: true, PC11: true });
  assert.equal(t.adc1Rejected, 11);
});

test('cada campo sai da sua posição', () => {
  const p = Buffer.from(Array.from({ length: 87 }, (_, i) => i + 1));
  p[0] = 1;
  p.writeInt16LE(-55, 8);
  const u16 = (offset: number) => p.readUInt16LE(offset);
  const t = decodeTelemetry(p);
  assert.deepEqual(t.shortToVbat, [false, true, false, false]);
  assert.equal(t.mcuTempC, -5.5);
  assert.deepEqual(t.swCurrent, [[u16(10), u16(12)], [u16(14), u16(16)], [u16(18), u16(20)], [u16(22), u16(24)]]);
  assert.deepEqual(t.swVoltage, [26, 28, 30, 32].map(u16));
  assert.deepEqual(t.swTemp, [34, 36, 38, 40].map(u16));
  assert.deepEqual(t.duty, { PB14: 69, PB15: 70, PC6: 71, PC7: 72, PC8: 73 });
  assert.deepEqual(t.canDuty, [76, 77, 78, 79, 80, 81, 82, 83]);
  assert.equal(t.adc1Rejected, u16(83));
  assert.equal(t.adc2Overruns, u16(85));
});

test('quadros chegando byte a byte, com lixo e com CRC errado', () => {
  const broken = Buffer.from(REAL);
  broken[20] ^= 1;
  const stream = Buffer.concat([Buffer.from('lixo\xaa', 'latin1'), REAL, broken, REAL]);
  const reader = new FrameReader();
  let count = 0;
  for (const byte of stream) count += reader.feed(Buffer.from([byte])).length;
  assert.equal(count, 2);
  assert.equal(reader.bad, 1);
});

test('recusa resposta de outro tamanho ou versão', () => {
  assert.throws(() => decodeTelemetry(Buffer.from([1])), /bootloader/);
  assert.throws(() => decodeTelemetry(Buffer.alloc(87, 2)), /versão 2/);
});

test('comando do modo de teste', () => {
  assert.equal(encodeOutputTest('enter', {}).toString('hex'), '01000000000000000000');
  assert.equal(encodeOutputTest('apply', { 2: 100, 5: 0 }).toString('hex'), '02240000640000000000');
  assert.equal(decodeOutputTest(Buffer.from([0])), 'ok');
  assert.equal(decodeOutputTest(Buffer.from([3])), 'engineOn');
  assert.equal(decodeOutputTest(Buffer.from([99])), 'invalid');
});

test('lista CAN com ID normal, estendido e tamanho errado', () => {
  const p = Buffer.from('020001' + '24060000' + '08' + '0020000000000000' + '0500' + 'ea06' +
    '3412ff98' + '03' + '0102030000000000' + '0100' + 'ffff', 'hex');
  assert.deepEqual(decodeCanList(p), {
    total: 2, full: true, messages: [
      { id: 1572, extended: false, data: [0, 32, 0, 0, 0, 0, 0, 0], count: 5, ageMs: 1770 },
      { id: 0x18ff1234, extended: true, data: [1, 2, 3], count: 1, ageMs: 65535 },
    ],
  });
  assert.throws(() => decodeCanList(p.subarray(1)), /tamanho/);
});

const CONFIG: BoardConfig = {
  inputs: Array.from({ length: 32 }, (_, i) => (i === 1
    ? { name: 'Temperatura da água', id: 1522, extended: false, type: 'int16', byte: 6, bit: 0, scale: 0.1, offset: -17.5 }
    : i === 31 ? { name: '', id: 0x18ff1234, extended: true, type: 'bit', byte: 2, bit: 7, scale: 1, offset: 0 } : null)),
  outputs: ['PC7', 'PC6', 'PB14', 'Ventoinha', 'Relé', 'B13', 'A8', 'Bomba', 'A10', 'C11'].map((name, i) => ({
    name, any: i === 1, onDuty: 100 - i, dutyInput: i >= 4 ? null : 1, softStart: i !== 0,
    maxCurrent: 6.5, retryDelayMs: 1000, maxRetry: 15, maxTimeOvercurrent: 20,
    conditions: i === 3 ? [{ input: 1, compare: 'above', on: 90, off: 85.3 }, { input: 31, compare: 'equal', on: 1, off: 0 }]
      : i === 7 ? [{ input: 1, compare: 'below', on: 10, off: 12 }] : [],
  })),
  servoInput: 1,
  escInput: null,
};

test('configuração vai e volta igual', () => {
  const p = encodeConfig(CONFIG);
  assert.equal(p.length, 2124);
  assert.deepEqual(decodeConfig(p), CONFIG);
  assert.equal(p.readUInt32LE(31 * 40), 0x98ff1234);
  assert.deepEqual([...p.subarray(-4)], [1, 255, 0, 0]);
});

test('configuração com valor impossível não é cortada, e nome longo é', () => {
  const change = (onDuty: number, name: string) =>
    ({ ...CONFIG, outputs: CONFIG.outputs.map((o, i) => (i ? o : { ...o, onDuty, name })) });
  assert.throws(() => encodeConfig(change(300, 'x')), /300/);
  assert.throws(() => encodeConfig(change(NaN, 'x')), RangeError);
  const { name } = decodeConfig(encodeConfig(change(1, 'ááááááááááááááá'))).outputs[0];
  assert.equal(name, 'á'.repeat(NAME_BYTES / 2));
});

test('motivo de a PDM recusar a configuração', () => {
  assert.deepEqual(decodeSaveResult(Buffer.from([2, 36]), CONFIG), { ok: false, reason: 'invalid', item: 'Saída Ventoinha' });
  assert.deepEqual(decodeSaveResult(Buffer.from([2, 42]), CONFIG), { ok: false, reason: 'invalid', item: 'Saída C11' });
  assert.deepEqual(decodeSaveResult(Buffer.from([2, 43]), CONFIG), { ok: false, reason: 'invalid', item: 'Servos e ESC' });
  assert.deepEqual(decodeSaveResult(Buffer.from([9, 0]), CONFIG), { ok: false, reason: 'outputActive' });
});

test('configuração padrão e valores da Megasquirt passam na conferência', () => {
  const board = JSON.parse(readFileSync(new URL('../src/components/data/pdm-f722-default.json', import.meta.url), 'utf8')) as BoardConfig;
  assert.deepEqual(findErrors(board), []);
  assert.deepEqual(findErrors({ ...board, inputs: [...MEGASQUIRT_SIGNALS, ...board.inputs].slice(0, 32) }), []);
  assert.deepEqual(decodeConfig(encodeConfig(board)), board);
});

test('versão salva em arquivo volta igual, e arquivo errado é recusado', () => {
  assert.deepEqual(parseVersion(encodeVersion(CONFIG)), CONFIG);
  const project = readFileSync(new URL('../configs/PDM_F722.cefast', import.meta.url), 'utf8');
  assert.deepEqual(parseVersion(project), JSON.parse(project).config.PDM.board);
  const change = (edit: (file: any) => void) => {
    const file = JSON.parse(encodeVersion(CONFIG));
    edit(file);
    return JSON.stringify(file);
  };
  for (const bad of ['', '{}', 'null', '{"config":{"PDM":{"output":{}}}}',
    change((f) => { f.version = 99; }), change((f) => f.config.inputs.push(null)), change((f) => f.config.outputs.pop()),
    change((f) => { f.config.outputs[3].conditions[0].compare = 'maior'; }), change((f) => { delete f.config.outputs[0].onDuty; })]) {
    assert.throws(() => parseVersion(bad), /não tem uma configuração/);
  }
});

test('configuração antiga ganha as AlwaysOn sempre ligadas', () => {
  const board = JSON.parse(readFileSync(new URL('../src/components/data/pdm-f722-default.json', import.meta.url), 'utf8')) as BoardConfig;
  const old = { ...board, outputs: board.outputs.slice(0, 5) };
  assert.ok(sameConfig(upgradeConfig(old), board));
  assert.equal(upgradeConfig(board), board);
  assert.ok(sameConfig(parseVersion(JSON.stringify({ type: 'pdm-config', version: 1, config: old })), board));
  assert.deepEqual(OUTPUT_PINS.map((_, i) => describeOutput(board, i)).slice(5), Array(5).fill('Sempre ligada'));
  assert.equal(describeOutput(CONFIG, 7), 'Liga se Temperatura da água menor que 10 (até voltar a 12)');
});

test('erros e diferenças da configuração', () => {
  const next = structuredClone(CONFIG);
  assert.deepEqual(findErrors(next), []);
  assert.deepEqual(listDifferences(CONFIG, next), []);
  next.outputs[3].conditions[0].off = 95;
  next.inputs[1]!.byte = 7;
  next.escInput = 9;
  assert.equal(findErrors(next).length, 3);
  assert.deepEqual(listDifferences(next, CONFIG).map((d) => d.item), ['Saída PC8', 'CAN Input 2', 'ESC']);
  assert.deepEqual(inputUsers(CONFIG, 31), ['Ventoinha']);
  assert.ok(sameConfig({ a: 1, b: { c: 2, d: 3 } }, { b: { d: 3, c: 2 }, a: 1 }));
});
