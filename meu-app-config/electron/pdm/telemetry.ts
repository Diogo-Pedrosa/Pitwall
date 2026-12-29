// Pacote de telemetria da PDM. A tabela dos campos está em Uart/README.md, no repositório da PDM.

export const TELEMETRY_COMMAND = 0x10;
const PACKET_VERSION = 2;
const PACKET_SIZE = 119;

// Saídas com proteção de sobrecorrente, na ordem da PDM.
export const PROTECTED_PINS = ['PC7', 'PC6', 'PB14', 'PC8'] as const;
export const PROTECTION_STATES = ['normal', 'counting', 'warning', 'cut', 'blocked'] as const;
const NO_READING = 0x80;

export interface OutputProtection {
  state: (typeof PROTECTION_STATES)[number];
  noReading: boolean;          // ligada, mas sem leitura de corrente
  retries: number;             // tentativas seguidas
  trips: number;               // vezes que cortou, ou avisou no modo só avisa
  peak: number;                // contagens do ADC
  longestMs: number;           // maior tempo seguido acima do limite
}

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
  pins: { PB12: boolean; PC12: boolean; PA8: boolean; PA9: boolean; PA10: boolean; PB13: boolean; PC11: boolean; PC9: boolean };
  canOut: boolean[];
  canDuty: number[];
  adc1Rejected: number;
  adc2Overruns: number;
  protection: Record<(typeof PROTECTED_PINS)[number], OutputProtection>;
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
  const [PC7, PC6, PB14, PC8] = PROTECTED_PINS.map((_, i): OutputProtection => {
    const at = 87 + 8 * i;
    return {
      state: PROTECTION_STATES[p[at] & ~NO_READING] ?? 'normal', noReading: (p[at] & NO_READING) !== 0,
      retries: p[at + 1], trips: p.readUInt16LE(at + 2), peak: p.readUInt16LE(at + 4), longestMs: p.readUInt16LE(at + 6),
    };
  });
  const [PB12, PC12, PA8, PA9, PA10, PB13, PC11, PC9] = bits(73, 8);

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
    pins: { PB12, PC12, PA8, PA9, PA10, PB13, PC11, PC9 },
    canOut: bits(74, 8),
    canDuty: Array.from(p.subarray(75, 83)),
    adc1Rejected: p.readUInt16LE(83),
    adc2Overruns: p.readUInt16LE(85),
    protection: { PC7, PC6, PB14, PC8 },
  };
}
