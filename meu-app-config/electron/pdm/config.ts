// Configuração gravada na PDM. O formato é o struct PdmConfig de Core/App/pdm_config.h.

export const CONFIG_READ_COMMAND = 0x13;
export const CONFIG_WRITE_COMMAND = 0x14;
export const CONFIG_SAVE_COMMAND = 0x15;

export const CONFIG_VERSION = 5;
export const CONFIG_SIZE = 2360;
export const CONFIG_CHUNK = 240;
export const MAX_INPUTS = 32;
export const MAX_CONDITIONS = 4;
export const NAME_BYTES = 24;

const INPUT_SIZE = 40;
const OUTPUT_SIZE = 96;
const OUTPUTS_OFFSET = MAX_INPUTS * INPUT_SIZE;
const NO_INPUT = 0xff;
const EXTENDED_ID = 0x80000000;

export const INPUT_TYPES = ['bit', 'uint8', 'int8', 'uint16', 'int16'] as const;
// Sobrecorrente: desligada, só avisa, ou corta a saída.
export const PROTECTIONS = ['off', 'warn', 'protect'] as const;
export const COMPARES = ['above', 'below', 'equal', 'different'] as const;
// Na ordem da PDM.
export const OUTPUT_PINS = ['PC7', 'PC6', 'PB14', 'PC8', 'PC12', 'PB13', 'PA8', 'PA9', 'PA10', 'PC11', 'PC9'] as const;
// As últimas são as AlwaysOn: sem nenhuma condição, ficam sempre ligadas.
export const FIRST_ALWAYS_ON = 5;
// As primeiras têm leitura de corrente e podem ser protegidas.
export const PROTECTED_OUTPUTS = 4;
export const RETRY_FOREVER = 255;
// Sinais de pulso, na ordem da PDM. Os dois primeiros dividem uma frequência, e os outros três, outra.
export const SERVO_PINS = ['PB11', 'PB10', 'PB9', 'PB7', 'PB8'] as const;
export const SERVO_PERIODS_MS = [20, 10, 5] as const;
export const PULSE_MIN_US = 500;
export const PULSE_MAX_US = 2500;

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
  protection: (typeof PROTECTIONS)[number];
  maxCurrent: number;        // A
  ampsPerCount: number;      // corrente de cada contagem do ADC; 0 = sem calibração
  adcZero: number;           // contagens lidas sem corrente
  startMs: number;           // depois de ligar, tolera corrente alta por esse tempo
  tripMs: number;            // depois da partida, tempo acima do limite até cortar
  retryDelayMs: number;
  maxRetry: number;          // RETRY_FOREVER = não desiste
}

// Pulso em µs com o comando em 0% e em 100%. O de 0% pode ser o maior: inverte o sentido.
export interface BoardServo {
  pulse0: number;
  pulse100: number;
}

export interface BoardConfig {
  inputs: (BoardInput | null)[]; // 32 posições
  outputs: BoardOutput[];        // na ordem de OUTPUT_PINS
  servoInput: number | null;
  escInput: number | null;
  servoPeriodMs: number;
  escPeriodMs: number;
  servos: BoardServo[];          // na ordem de SERVO_PINS
}

const NO_PROTECTION = {
  protection: 'off', maxCurrent: 0, ampsPerCount: 0, adcZero: 0, startMs: 0, tripMs: 0, retryDelayMs: 0, maxRetry: 0,
} as const;

// Até a versão 2 a sobrecorrente não funcionava. Só a corrente máxima é aproveitada, e o resto entra
// com o padrão do firmware (pdm_config.c).
function upgradeProtection(old: BoardOutput & { maxTimeOvercurrent?: number }, index: number): BoardOutput {
  const { maxTimeOvercurrent, ...output } = old;
  if (maxTimeOvercurrent === undefined) return output;
  if (index >= PROTECTED_OUTPUTS) return { ...output, ...NO_PROTECTION };
  return {
    ...output, protection: 'warn', ampsPerCount: 0, adcZero: 0, startMs: output.softStart ? 1500 : 500, tripMs: 100,
    retryDelayMs: 1000, maxRetry: OUTPUT_PINS[index] === 'PC6' ? RETRY_FOREVER : 3,
  };
}

// Até a versão 4, os pulsos e a frequência eram fixos no firmware: entram os mesmos valores.
const FIXED_SERVOS = {
  servoPeriodMs: 20, escPeriodMs: 20,
  servos: SERVO_PINS.map((_, i) => (i < 2 ? { pulse0: 2120, pulse100: 1400 } : { pulse0: 1000, pulse100: 2000 })),
};

// A versão 1 da configuração não tinha as AlwaysOn, e até a 3 faltava a PC9: entram sempre ligadas, como eram.
export function upgradeConfig(old: BoardConfig): BoardConfig {
  const saved = 'servos' in old ? old : { ...(old as BoardConfig), ...structuredClone(FIXED_SERVOS) };
  const config = saved.outputs.some((o) => 'maxTimeOvercurrent' in o)
    ? { ...saved, outputs: saved.outputs.map(upgradeProtection) } : saved;
  const count = config.outputs.length;
  if (count !== FIRST_ALWAYS_ON && count !== OUTPUT_PINS.indexOf('PC9')) return config;
  const missing = OUTPUT_PINS.slice(count).map((pin): BoardOutput => ({
    name: `AlwaysOn${pin.slice(1)}`, conditions: [], any: false, onDuty: 100, dutyInput: null, softStart: false,
    ...NO_PROTECTION,
  }));
  return { ...config, outputs: [...config.outputs, ...missing] };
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
      name: readName(p, at + 72), conditions,
      any: p[at + 64] === 1, onDuty: p[at + 65], dutyInput: readIndex(p[at + 66]), softStart: p[at + 67] === 1,
      protection: PROTECTIONS[p[at + 69]], maxCurrent: shortFloat(p.readFloatLE(at + 48)),
      ampsPerCount: shortFloat(p.readFloatLE(at + 52)), adcZero: p.readUInt16LE(at + 56),
      startMs: p.readUInt16LE(at + 60), tripMs: p.readUInt16LE(at + 62),
      retryDelayMs: p.readUInt16LE(at + 58), maxRetry: p[at + 68],
    };
  });
  const end = OUTPUTS_OFFSET + OUTPUT_PINS.length * OUTPUT_SIZE;
  const servos = SERVO_PINS.map((_, i): BoardServo => ({
    pulse0: p.readUInt16LE(end + 4 + i * 4), pulse100: p.readUInt16LE(end + 6 + i * 4),
  }));
  return {
    inputs, outputs, servoInput: readIndex(p[end]), escInput: readIndex(p[end + 1]),
    servoPeriodMs: p[end + 2], escPeriodMs: p[end + 3], servos,
  };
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
    p.writeFloatLE(output.ampsPerCount, at + 52);
    p.writeUInt16LE(output.adcZero, at + 56);
    p.writeUInt16LE(output.retryDelayMs, at + 58);
    p.writeUInt16LE(output.startMs, at + 60);
    p.writeUInt16LE(output.tripMs, at + 62);
    writeBytes(p, at + 64, [Number(output.any), output.onDuty, output.dutyInput ?? NO_INPUT, Number(output.softStart),
      output.maxRetry, PROTECTIONS.indexOf(output.protection)]);
    writeName(p, at + 72, output.name);
  });
  const end = OUTPUTS_OFFSET + OUTPUT_PINS.length * OUTPUT_SIZE;
  writeBytes(p, end, [config.servoInput ?? NO_INPUT, config.escInput ?? NO_INPUT, config.servoPeriodMs, config.escPeriodMs]);
  config.servos.forEach((servo, i) => {
    p.writeUInt16LE(servo.pulse0, end + 4 + i * 4);
    p.writeUInt16LE(servo.pulse100, end + 6 + i * 4);
  });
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
    const saved = file.config?.PDM?.board ?? file.config;
    // Na versão atual, uma saída a menos é arquivo com defeito.
    const config = file.version === CONFIG_VERSION ? saved : upgradeConfig(saved);
    if (config.inputs.length !== MAX_INPUTS || config.outputs.length !== OUTPUT_PINS.length ||
      config.servos.length !== SERVO_PINS.length) throw new Error();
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
  const name = item >= 33 + OUTPUT_PINS.length ? 'Servos e ESC'
    : item >= 33 ? `Saída ${config.outputs[item - 33]?.name}`
      : `CAN Input ${config.inputs[item - 1]?.name}`;
  return { ok: false, reason: 'invalid', item: name };
}
