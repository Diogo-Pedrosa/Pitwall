// Modo de teste das saídas, lista de mensagens CAN e sobrecorrente. Formatos em Uart/README.md, no repositório da PDM.

export const OUTPUT_TEST_COMMAND = 0x11;
export const CAN_LIST_COMMAND = 0x12;
export const PROTECTION_COMMAND = 0x16;

const CAN_HEADER_SIZE = 3;
const CAN_ENTRY_SIZE = 17;
const EXTENDED_ID = 0x80000000;

// Duty de cada canal que o painel comanda. Canal ausente continua seguindo a CAN.
export type OutputTestDuty = Record<number, number>;

export type OutputTestAction = 'exit' | 'enter' | 'apply';
export type OutputTestResult = 'ok' | 'notActive' | 'invalid' | 'engineOn' | 'noResponse';

// rearm: religa saídas cortadas. clear: zera pico, avisos e tempo acima do limite.
export type ProtectionAction = 'rearm' | 'clear';

export interface CanMessage {
  id: number;
  extended: boolean;
  data: number[];
  count: number;   // volta a 0 depois de 65535
  ageMs: number;   // para em 65535
}

export function encodeOutputTest(action: OutputTestAction, duty: OutputTestDuty): Buffer {
  const payload = Buffer.alloc(10);
  payload[0] = { exit: 0, enter: 1, apply: 2 }[action];
  for (const [channel, percent] of Object.entries(duty)) {
    payload[1] |= 1 << Number(channel);
    payload[2 + Number(channel)] = percent;
  }
  return payload;
}

export function decodeOutputTest(payload: Buffer): OutputTestResult {
  return (['ok', 'notActive', 'invalid', 'engineOn'] as const)[payload[0]] ?? 'invalid';
}

// outputs: posição em PROTECTED_PINS.
export const encodeProtection = (action: ProtectionAction, outputs: number[]) =>
  Buffer.from([action === 'clear' ? 1 : 0, outputs.reduce((mask, i) => mask | (1 << i), 0)]);

export function decodeCanList(p: Buffer): { total: number; full: boolean; messages: CanMessage[] } {
  if (p.length < CAN_HEADER_SIZE || (p.length - CAN_HEADER_SIZE) % CAN_ENTRY_SIZE !== 0) {
    throw new Error(`Lista CAN com tamanho inválido: ${p.length} bytes.`);
  }
  const messages: CanMessage[] = [];
  for (let at = CAN_HEADER_SIZE; at < p.length; at += CAN_ENTRY_SIZE) {
    const id = p.readUInt32LE(at);
    messages.push({
      id: id % EXTENDED_ID,
      extended: id >= EXTENDED_ID,
      data: Array.from(p.subarray(at + 5, at + 5 + p[at + 4])),
      count: p.readUInt16LE(at + 13),
      ageMs: p.readUInt16LE(at + 15),
    });
  }
  return { total: p[0], full: p[2] !== 0, messages };
}
