// Pacote de telemetria da PDM. A tabela dos campos está em Uart/README.md, no repositório da PDM.

export const TELEMETRY_COMMAND = 0x10;
const PACKET_VERSION = 1;
const PACKET_SIZE = 87;

// Correntes, tensões e temperaturas das smart switches são contagens do ADC (0 a 4095).
export interface PdmTelemetry {
  shortToVbat: boolean[];      // SW1 a SW4
  uptimeMs: number;
  vddaMv: number;
  mcuTempC: number;
  swCurrent: number[][];       // SW1 a SW4, canais 0 e 1
  swVoltage: number[];
  swTemp: number[];
  sw5: number[];
  sw6: number[];
  sensorCurrent: number;
  spareMv: number[];
  duty: { PB14: number; PB15: number; PC6: number; PC7: number; PC8: number };
  pins: { PB12: boolean; PC12: boolean; PA8: boolean; PA9: boolean; PA10: boolean; PB13: boolean; PC11: boolean };
  canOut: boolean[];
  canDuty: number[];
  adc1Rejected: number;
  adc2Overruns: number;
}

export function decodeTelemetry(p: Buffer): PdmTelemetry {
  if (p.length !== PACKET_SIZE) {
    throw new Error(`Resposta com ${p.length} bytes, esperado ${PACKET_SIZE}. A PDM pode estar no bootloader ou com outro firmware.`);
  }
  if (p[0] !== PACKET_VERSION) {
    throw new Error(`Pacote na versão ${p[0]}, e este Pitwall lê a versão ${PACKET_VERSION}.`);
  }
  const u16 = (offset: number, count: number) => Array.from({ length: count }, (_, i) => p.readUInt16LE(offset + 2 * i));
  const bits = (offset: number, count: number) => Array.from({ length: count }, (_, i) => (p[offset] & (1 << i)) !== 0);
  const [PB12, PC12, PA8, PA9, PA10, PB13, PC11] = bits(73, 7);

  return {
    shortToVbat: bits(1, 4),
    uptimeMs: p.readUInt32LE(2),
    vddaMv: p.readUInt16LE(6),
    mcuTempC: p.readInt16LE(8) / 10,
    swCurrent: [10, 14, 18, 22].map((offset) => u16(offset, 2)),
    swVoltage: u16(26, 4),
    swTemp: u16(34, 4),
    sw5: u16(42, 4),
    sw6: u16(50, 4),
    sensorCurrent: p.readUInt16LE(58),
    spareMv: u16(60, 4),
    duty: { PB14: p[68], PB15: p[69], PC6: p[70], PC7: p[71], PC8: p[72] },
    pins: { PB12, PC12, PA8, PA9, PA10, PB13, PC11 },
    canOut: bits(74, 8),
    canDuty: Array.from(p.subarray(75, 83)),
    adc1Rejected: p.readUInt16LE(83),
    adc2Overruns: p.readUInt16LE(85),
  };
}
