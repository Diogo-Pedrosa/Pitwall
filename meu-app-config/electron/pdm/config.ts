// Configuração gravada na PDM. O formato é o struct PdmConfig de Core/App/pdm_config.h.

export const CONFIG_READ_COMMAND = 0x13;
export const CONFIG_WRITE_COMMAND = 0x14;
export const CONFIG_SAVE_COMMAND = 0x15;

export const CONFIG_VERSION = 2;
export const CONFIG_SIZE = 2124;
export const CONFIG_CHUNK = 240;
export const MAX_INPUTS = 32;
export const MAX_CONDITIONS = 4;
export const NAME_BYTES = 24;

const INPUT_SIZE = 40;
const OUTPUT_SIZE = 84;
const OUTPUTS_OFFSET = MAX_INPUTS * INPUT_SIZE;
const NO_INPUT = 0xff;
const EXTENDED_ID = 0x80000000;

export const INPUT_TYPES = ['bit', 'uint8', 'int8', 'uint16', 'int16'] as const;
export const COMPARES = ['above', 'below', 'equal', 'different'] as const;
// Na ordem da PDM.
export const OUTPUT_PINS = ['PC7', 'PC6', 'PB14', 'PC8', 'PC12', 'PB13', 'PA8', 'PA9', 'PA10', 'PC11'] as const;
// As últimas são as AlwaysOn: sem nenhuma condição, ficam sempre ligadas.
export const FIRST_ALWAYS_ON = 5;

// Valor lido da CAN: lido * scale + offset.
export interface BoardInput {
  name: string;
  id: number;
  extended: boolean;
  type: (typeof INPUT_TYPES)[number];
  byte: number;
  bit: number;
  scale: number;
  offset: number;
}

// input: posição em inputs.
export interface BoardCondition {
  input: number;
  compare: (typeof COMPARES)[number];
  on: number;
  off: number;
}

export interface BoardOutput {
  name: string;
  conditions: BoardCondition[];
  any: boolean;              // true: basta uma condição (OU)
  onDuty: number;
  dutyInput: number | null;  // duty quando as condições são falsas
  softStart: boolean;
  maxCurrent: number;
  retryDelayMs: number;
  maxRetry: number;
  maxTimeOvercurrent: number;
}

export interface BoardConfig {
  inputs: (BoardInput | null)[]; // 32 posições
  outputs: BoardOutput[];        // na ordem de OUTPUT_PINS
  servoInput: number | null;
  escInput: number | null;
}

// A versão 1 da configuração não tinha as AlwaysOn: elas entram sempre ligadas, como eram.
export function upgradeConfig(config: BoardConfig): BoardConfig {
  if (config.outputs.length !== FIRST_ALWAYS_ON) return config;
  const alwaysOn = OUTPUT_PINS.slice(FIRST_ALWAYS_ON).map((pin): BoardOutput => ({
    name: `AlwaysOn${pin.slice(1)}`, conditions: [], any: false, onDuty: 100, dutyInput: null, softStart: false,
    maxCurrent: 0, retryDelayMs: 0, maxRetry: 0, maxTimeOvercurrent: 0,
  }));
  return { ...config, outputs: [...config.outputs, ...alwaysOn] };
}

export type SaveResult =
  | { ok: true }
  | { ok: false; reason: 'outputActive' | 'flash' | 'transfer' | 'unsupported' | 'noResponse' }
  | { ok: false; reason: 'invalid'; item: string };

// float32 não guarda 0,1 exato: mostra o decimal curto que dá o mesmo float32.
const shortFloat = (value: number) => {
  for (let digits = 1; digits < 9; digits++) {
    const short = Number(value.toPrecision(digits));
    if (Math.fround(short) === value) return short;
  }
  return value;
};

const readName = (p: Buffer, at: number) => p.subarray(at, at + NAME_BYTES).toString('utf8').replace(/\0.*$/s, '');

function writeName(p: Buffer, at: number, name: string) {
  let text = name;
  while (Buffer.byteLength(text) > NAME_BYTES) text = Array.from(text).slice(0, -1).join('');
  p.write(text, at, 'utf8');
}

// Recusa em vez de cortar: 300 viraria 44.
function writeBytes(p: Buffer, at: number, values: number[]) {
  values.forEach((value, i) => {
    if (!Number.isInteger(value) || value < 0 || value > 255) throw new RangeError(`Valor fora de 0 a 255: ${value}`);
    p[at + i] = value;
  });
}

const readIndex = (value: number) => (value === NO_INPUT ? null : value);

export function decodeConfig(p: Buffer): BoardConfig {
  if (p.length !== CONFIG_SIZE) throw new Error(`Configuração com ${p.length} bytes, esperado ${CONFIG_SIZE}.`);
  const inputs = Array.from({ length: MAX_INPUTS }, (_, i): BoardInput | null => {
    const at = i * INPUT_SIZE;
    const type = INPUT_TYPES[p[at + 12] - 1];
    if (!type) return null;
    const id = p.readUInt32LE(at);
    return {
      name: readName(p, at + 16), id: id % EXTENDED_ID, extended: id >= EXTENDED_ID, type,
      byte: p[at + 13], bit: p[at + 14],
      scale: shortFloat(p.readFloatLE(at + 4)), offset: shortFloat(p.readFloatLE(at + 8)),
    };
  });
  const outputs = OUTPUT_PINS.map((_, i): BoardOutput => {
    const at = OUTPUTS_OFFSET + i * OUTPUT_SIZE;
    const conditions: BoardCondition[] = [];
    for (let c = at; c < at + 48; c += 12) {
      if (p[c + 8] === NO_INPUT) continue;
      conditions.push({
        input: p[c + 8], compare: COMPARES[p[c + 9]],
        on: shortFloat(p.readFloatLE(c)), off: shortFloat(p.readFloatLE(c + 4)),
      });
    }
    return {
      conditions, maxCurrent: shortFloat(p.readFloatLE(at + 48)), retryDelayMs: p.readUInt16LE(at + 52),
      any: p[at + 54] === 1, onDuty: p[at + 55], dutyInput: readIndex(p[at + 56]), softStart: p[at + 57] === 1,
      maxRetry: p[at + 58], maxTimeOvercurrent: p[at + 59], name: readName(p, at + 60),
    };
  });
  const end = OUTPUTS_OFFSET + OUTPUT_PINS.length * OUTPUT_SIZE;
  return { inputs, outputs, servoInput: readIndex(p[end]), escInput: readIndex(p[end + 1]) };
}

export function encodeConfig(config: BoardConfig): Buffer {
  const p = Buffer.alloc(CONFIG_SIZE);
  config.inputs.forEach((input, i) => {
    if (!input) return;
    const at = i * INPUT_SIZE;
    p.writeUInt32LE(input.id + (input.extended ? EXTENDED_ID : 0), at);
    p.writeFloatLE(input.scale, at + 4);
    p.writeFloatLE(input.offset, at + 8);
    writeBytes(p, at + 12, [INPUT_TYPES.indexOf(input.type) + 1, input.byte, input.bit]);
    writeName(p, at + 16, input.name);
  });
  config.outputs.forEach((output, i) => {
    const at = OUTPUTS_OFFSET + i * OUTPUT_SIZE;
    for (let n = 0; n < MAX_CONDITIONS; n++) {
      const c = at + n * 12;
      const condition = output.conditions[n];
      writeBytes(p, c + 8, condition ? [condition.input, COMPARES.indexOf(condition.compare)] : [NO_INPUT]);
      if (!condition) continue;
      p.writeFloatLE(condition.on, c);
      p.writeFloatLE(condition.off, c + 4);
    }
    p.writeFloatLE(output.maxCurrent, at + 48);
    p.writeUInt16LE(output.retryDelayMs, at + 52);
    writeBytes(p, at + 54, [Number(output.any), output.onDuty, output.dutyInput ?? NO_INPUT, Number(output.softStart),
      output.maxRetry, output.maxTimeOvercurrent]);
    writeName(p, at + 60, output.name);
  });
  const end = OUTPUTS_OFFSET + OUTPUT_PINS.length * OUTPUT_SIZE;
  writeBytes(p, end, [config.servoInput ?? NO_INPUT, config.escInput ?? NO_INPUT]);
  return p;
}

// Arquivo de "Salvar versão": só a configuração da PDM.
export const encodeVersion = (config: BoardConfig) =>
  JSON.stringify({ type: 'pdm-config', version: CONFIG_VERSION, config }, null, 2);

// Aceita também um projeto .cefast. Lança erro se faltar algum campo.
export function parseVersion(text: string): BoardConfig {
  try {
    const file = JSON.parse(text);
    if (file.version > CONFIG_VERSION) throw new RangeError();
    const config = upgradeConfig(file.config?.PDM?.board ?? file.config);
    if (config.inputs.length !== MAX_INPUTS || config.outputs.length !== OUTPUT_PINS.length) throw new Error();
    return decodeConfig(encodeConfig(config));
  } catch {
    throw new Error('Este arquivo não tem uma configuração da PDM que este Pitwall consiga ler.');
  }
}

export function decodeSaveResult(payload: Buffer, config: BoardConfig): SaveResult {
  const [status, item] = payload;
  if (status === 0) return { ok: true };
  if (status === 9) return { ok: false, reason: 'outputActive' };
  if (status === 4) return { ok: false, reason: 'flash' };
  if (status === 5) return { ok: false, reason: 'transfer' };
  if (item === 0) return { ok: false, reason: 'unsupported' };
  // Códigos de CONFIG_CHECK_ em pdm_config.h.
  const name = item >= 43 ? 'Servos e ESC'
    : item >= 33 ? `Saída ${config.outputs[item - 33]?.name}`
      : `CAN Input ${config.inputs[item - 1]?.name}`;
  return { ok: false, reason: 'invalid', item: name };
}
