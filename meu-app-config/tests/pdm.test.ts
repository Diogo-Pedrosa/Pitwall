import { readFileSync } from 'node:fs';
// Rodar com: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeFrame, FrameReader } from '../electron/pdm/protocol.ts';
import { decodeCanList, decodeOutputTest, encodeOutputTest, encodeProtection } from '../electron/pdm/commands.ts';
import { type BoardConfig, decodeConfig, decodeSaveResult, encodeConfig, encodeVersion, NAME_BYTES, OUTPUT_PINS, parseVersion, upgradeConfig } from '../electron/pdm/config.ts';
import { countsToAmps, describeOutput, findErrors, inputUsers, listDifferences, MEGASQUIRT_SIGNALS, protectionWarnings, sameConfig } from '../src/lib/pdmConfig.ts';
import { decodeTelemetry } from '../electron/pdm/telemetry.ts';
import { decodeHeartbeat } from '../electron/pdm/heartbeat.ts';
import { decodeVersion, describeVersion } from '../electron/pdm/version.ts';

// Quadro recebido da placa de bancada, com todas as saídas desligadas. É de antes da sobrecorrente,
// então o pacote ganha a versão 2 e o bloco dela.
const REAL = Buffer.from(
  'aa550190000057000100620e0100a30c4001' + '00'.repeat(32) +
  'b60f00000000000093030000000000006f038a022c078a0ccb0100000000007c0000000000000000000b0000000fd118a1', 'hex');

const withProtection = (p: Buffer, protection = Buffer.alloc(32)) => {
  const next = Buffer.concat([p.subarray(0, 87), protection]);
  next[0] = 2;
  return next;
};

test('pedido igual ao do leitor em Python', () => {
  assert.equal(encodeFrame(0x10, 7).toString('hex'), 'aa550110070000003ddda987');
});

test('lê um pacote real da PDM', () => {
  const [frame] = new FrameReader().feed(REAL);
  const t = decodeTelemetry(withProtection(frame.payload));
  assert.equal(frame.command, 0x90);
  assert.equal(t.uptimeMs, 69218);
  assert.equal(t.vddaMv, 3235);
  assert.equal(t.mcuTempC, 32);
  assert.equal(t.sw5[0], 4022);
  assert.equal(t.sw6[0], 915);
  assert.equal(t.sensorCurrent, 879);
  assert.deepEqual(t.spareMv, [650, 1836, 3210, 459]);
  assert.deepEqual(t.pins, { PB12: false, PC12: false, PA8: true, PA9: true, PA10: true, PB13: true, PC11: true, PC9: false });
  assert.equal(t.adc1Rejected, 11);
});

test('cada campo sai da sua posição', () => {
  const p = withProtection(Buffer.from(Array.from({ length: 87 }, (_, i) => i + 1)), Buffer.from(
    '0000000000000000' + '83ffe803ff0f8a02' + '0102030004000500' + '04030400d007ffff', 'hex'));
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
  assert.deepEqual(t.protection, {
    PC7: { state: 'normal', noReading: false, retries: 0, trips: 0, peak: 0, longestMs: 0 },
    PC6: { state: 'cut', noReading: true, retries: 255, trips: 1000, peak: 4095, longestMs: 650 },
    PB14: { state: 'counting', noReading: false, retries: 2, trips: 3, peak: 4, longestMs: 5 },
    PC8: { state: 'blocked', noReading: false, retries: 3, trips: 4, peak: 2000, longestMs: 65535 },
  });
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
  assert.throws(() => decodeTelemetry(Buffer.alloc(87, 1)), /outro firmware/);
  assert.throws(() => decodeTelemetry(Buffer.alloc(119, 3)), /versão 3/);
});

test('versão do firmware, com os bytes gerados pelo código da PDM', () => {
  const cmake = Buffer.from('0101000001323032362d31322d3238363037303635660000000000', 'hex');
  assert.deepEqual(decodeVersion(cmake), { number: '1.0.0', commit: '607065f', modified: true, simulated: false, date: '2026-12-28' });
  assert.deepEqual(describeVersion(decodeVersion(cmake)!), { number: '1.0.0', commit: '607065f + mudanças sem commit', date: '28/12/2026' });

  const cubeIde = Buffer.from('0101020302323032362d31322d3038000000000000000000000000', 'hex');
  assert.deepEqual(describeVersion(decodeVersion(cubeIde)!), { number: '1.2.3 (teste, corrente simulada)', commit: 'sem commit', date: '08/12/2026' });

  assert.equal(decodeVersion(Buffer.concat([cmake, Buffer.from([9])]))?.number, '1.0.0');
  assert.equal(decodeVersion(cmake.subarray(0, 26)), null);
});

test('tarefa travada', () => {
  const read = (...bytes: number[]) => decodeHeartbeat(Buffer.from(bytes));
  assert.deepEqual(read(1, 0, 0, 1), { stopped: [], stoppedBefore: [], can: 'ok' });
  assert.deepEqual(read(1, 0b001, 0b101, 2), { stopped: ['saídas'], stoppedBefore: ['leitura de corrente'], can: 'failing' });
  assert.deepEqual(read(1, 0b110, 0b110, 0, 99)?.stopped, ['servos', 'leitura de corrente']);
  assert.equal(read(1, 0, 0), null);
  assert.equal(read(1, 0, 0, 7), null);
});

test('comando do modo de teste', () => {
  assert.equal(encodeOutputTest('enter', {}).toString('hex'), '01000000000000000000');
  assert.equal(encodeOutputTest('apply', { 2: 100, 5: 0 }).toString('hex'), '02240000640000000000');
  assert.equal(decodeOutputTest(Buffer.from([0])), 'ok');
  assert.equal(decodeOutputTest(Buffer.from([3])), 'engineOn');
  assert.equal(decodeOutputTest(Buffer.from([99])), 'invalid');
});

test('comando de rearmar e limpar o histórico', () => {
  assert.equal(encodeProtection('rearm', [1]).toString('hex'), '0002');
  assert.equal(encodeProtection('clear', [0, 1, 2, 3]).toString('hex'), '010f');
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
  outputs: ['PC7', 'PC6', 'PB14', 'Ventoinha', 'Relé', 'B13', 'A8', 'Bomba', 'A10', 'C11', 'C9'].map((name, i) => ({
    name, any: i === 1, onDuty: 100 - i, dutyInput: i >= 4 ? null : 1, softStart: i !== 0,
    protection: i < 3 ? 'warn' : i === 3 ? 'protect' : 'off', maxCurrent: 6.5, ampsPerCount: 0.00285, adcZero: 40 + i,
    startMs: 1500 + i, tripMs: 100 + i, retryDelayMs: 1000 + i, maxRetry: 255 - i,
    conditions: i === 3 ? [{ input: 1, compare: 'above', on: 90, off: 85.3 }, { input: 31, compare: 'equal', on: 1, off: 0 }]
      : i === 7 ? [{ input: 1, compare: 'below', on: 10, off: 12 }] : [],
  })),
  servoInput: 1,
  escInput: null,
  servoPeriodMs: 5,
  escPeriodMs: 20,
  servos: [[2300, 700], [1000, 2000], [1100, 1900], [500, 2500], [1050, 2050]].map(([pulse0, pulse100]) => ({ pulse0, pulse100 })),
};

test('configuração vai e volta igual', () => {
  const p = encodeConfig(CONFIG);
  assert.equal(p.length, 2360);
  assert.deepEqual(decodeConfig(p), CONFIG);
  assert.equal(p.readUInt32LE(31 * 40), 0x98ff1234);
  assert.deepEqual([...p.subarray(-24, -20)], [1, 255, 5, 20]);
  assert.equal(p.subarray(-20).toString('hex'), 'fc08bc02' + 'e803d007' + '4c046c07' + 'f401c409' + '1a040208');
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
  assert.deepEqual(decodeSaveResult(Buffer.from([2, 43]), CONFIG), { ok: false, reason: 'invalid', item: 'Saída C9' });
  assert.deepEqual(decodeSaveResult(Buffer.from([2, 44]), CONFIG), { ok: false, reason: 'invalid', item: 'Servos e ESC' });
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

// Como a versão 2 guardava: sem os campos novos da sobrecorrente.
const oldVersion = (config: BoardConfig) => ({
  ...config,
  outputs: config.outputs.map(({ protection, ampsPerCount, adcZero, startMs, tripMs, ...o }) =>
    ({ ...o, retryDelayMs: 0, maxRetry: 15, maxTimeOvercurrent: 20 })),
}) as unknown as BoardConfig;

test('configuração da versão 2 ganha o padrão da sobrecorrente e guarda o resto', () => {
  const next = upgradeConfig(oldVersion(CONFIG));
  assert.deepEqual(findErrors(next), []);
  assert.deepEqual(next.outputs.map((o) => o.protection), [...Array(4).fill('warn'), ...Array(7).fill('off')]);
  assert.deepEqual(next.outputs.map((o) => o.maxRetry).slice(0, 4), [3, 255, 3, 3]);
  assert.deepEqual(next.outputs.map((o) => o.startMs).slice(0, 4), [500, 1500, 1500, 1500]);
  assert.equal(next.outputs[3].maxCurrent, 6.5);
  assert.deepEqual(next.outputs[3].conditions, CONFIG.outputs[3].conditions);
  assert.ok(!('maxTimeOvercurrent' in next.outputs[3]));
  assert.equal(upgradeConfig(CONFIG), CONFIG);
});

test('sobrecorrente: o que é recusado e o que só gera aviso', () => {
  const output = (change: object, i = 3) => findErrors({ ...CONFIG, outputs: CONFIG.outputs.map((o, n) => (n === i ? { ...o, ...change } : o)) });
  assert.deepEqual(output({}), []);
  for (const bad of [{ ampsPerCount: 0 }, { maxCurrent: 0 }, { adcZero: 4096 }, { startMs: 70000 }, { tripMs: 0.5 }, { ampsPerCount: NaN }]) {
    assert.ok(output(bad).length > 0, JSON.stringify(bad));
  }
  assert.equal(output({ protection: 'warn' }, 7).length, 1);
  assert.deepEqual(output({ protection: 'warn', ampsPerCount: 0 }), []);
  const fan = CONFIG.outputs[3];
  assert.deepEqual(protectionWarnings(fan), []);
  assert.equal(protectionWarnings({ ...fan, startMs: 500 }).length, 1);
  assert.match(protectionWarnings({ ...fan, maxCurrent: 20 })[0], /11,3 A/);
  assert.match(protectionWarnings({ ...fan, ampsPerCount: 0 })[0], /Sem calibração/);
  assert.equal(countsToAmps(fan, 10), 0);
  assert.equal(countsToAmps({ ...fan, ampsPerCount: 0 }, 1000), null);
});

test('configuração antiga ganha as AlwaysOn sempre ligadas', () => {
  const board = JSON.parse(readFileSync(new URL('../src/components/data/pdm-f722-default.json', import.meta.url), 'utf8')) as BoardConfig;
  const old = oldVersion({ ...board, outputs: board.outputs.slice(0, 5) });
  assert.ok(sameConfig(upgradeConfig(old), board));
  assert.equal(upgradeConfig(board), board);
  assert.ok(sameConfig(parseVersion(JSON.stringify({ type: 'pdm-config', version: 1, config: old })), board));
  assert.deepEqual(OUTPUT_PINS.map((_, i) => describeOutput(board, i)).slice(5), Array(6).fill('Sempre ligada'));
  assert.equal(describeOutput(CONFIG, 7), 'Liga se Temperatura da água menor que 10 (até voltar a 12)');
});

test('configuração da versão 3 ganha a PC9 sempre ligada e guarda o resto', () => {
  const next = upgradeConfig({ ...CONFIG, outputs: CONFIG.outputs.slice(0, 10) });
  assert.deepEqual(findErrors(next), []);
  assert.deepEqual(next.outputs.slice(0, 10), CONFIG.outputs.slice(0, 10));
  assert.equal(next.outputs[10].name, 'AlwaysOnC9');
  assert.equal(describeOutput(next, 10), 'Sempre ligada');
  const old = { ...CONFIG, outputs: CONFIG.outputs.slice(0, 10) };
  assert.deepEqual(parseVersion(JSON.stringify({ type: 'pdm-config', version: 3, config: old })), next);
  assert.throws(() => parseVersion(JSON.stringify({ type: 'pdm-config', version: 6, config: CONFIG })));
});

test('configuração da versão 4 ganha os pulsos que eram fixos, a 50 Hz', () => {
  const { servos, servoPeriodMs, escPeriodMs, ...old } = CONFIG;
  const next = parseVersion(JSON.stringify({ type: 'pdm-config', version: 4, config: old }));
  const board = JSON.parse(readFileSync(new URL('../src/components/data/pdm-f722-default.json', import.meta.url), 'utf8')) as BoardConfig;
  assert.deepEqual(next, { ...old, servos: board.servos, servoPeriodMs: 20, escPeriodMs: 20 });
  assert.deepEqual(next.servos[0], { pulse0: 2120, pulse100: 1400 });
  assert.deepEqual(findErrors(next), []);
  assert.throws(() => parseVersion(JSON.stringify({ type: 'pdm-config', version: 5, config: old })));
});

test('servos: o que é recusado e o que aparece nas diferenças', () => {
  const servo = (change: object) => ({ ...CONFIG, servos: CONFIG.servos.map((s, i) => (i === 1 ? { ...s, ...change } : s)) });
  assert.deepEqual(findErrors(CONFIG), []);
  for (const bad of [{ pulse0: 499 }, { pulse100: 2501 }, { pulse0: 1000.5 }]) assert.match(findErrors(servo(bad))[0], /^Servo 2/);
  assert.equal(findErrors({ ...CONFIG, servoPeriodMs: 3 }).length, 1);
  assert.deepEqual(listDifferences(servo({ pulse0: 900 }), CONFIG), [
    { item: 'Pulso do Servo 2, PB10', project: '0% em 900 µs, 100% em 2000 µs', board: '0% em 1000 µs, 100% em 2000 µs' }]);
  assert.deepEqual(listDifferences({ ...CONFIG, escPeriodMs: 10 }, CONFIG), [{ item: 'Frequência do ESC', project: '100 Hz', board: '50 Hz' }]);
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
