// Rodar com: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeFrame, FrameReader } from '../electron/pdm/protocol.ts';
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
