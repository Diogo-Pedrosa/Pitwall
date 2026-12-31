import {
  FIRST_ALWAYS_ON, MAX_INPUTS, NAME_BYTES, OUTPUT_PINS, PROTECTED_OUTPUTS, PULSE_MAX_US, PULSE_MIN_US, RETRY_FOREVER, SERVO_PERIODS_MS, SERVO_PINS,
  type BoardConfig, type BoardCondition, type BoardInput, type BoardOutput, type BoardServo,
} from "../../electron/pdm/config.ts";

// O relé e as AlwaysOn só ligam e desligam, sem duty.
export const isOnOff = (index: number) => index >= OUTPUT_PINS.indexOf("PC12");
export const isAlwaysOn = (index: number) => index >= FIRST_ALWAYS_ON;

export const TYPE_LABELS: Record<BoardInput["type"], string> = {
  bit: "1 bit", uint8: "8 bits", int8: "8 bits com sinal", uint16: "16 bits", int16: "16 bits com sinal",
};

export const COMPARE_LABELS: Record<BoardCondition["compare"], string> = {
  above: "maior que", below: "menor que", equal: "igual a", different: "diferente de",
};

export const PROTECTION_LABELS: Record<BoardOutput["protection"], string> = {
  off: "Desligada", warn: "Só avisa", protect: "Protege (corta a saída)",
};

export const SERVO_NAMES = ["Servo 1", "Servo 2", "PWM 1", "PWM 2", "PWM 5"];
export const frequencyText = (periodMs: number) => `${1000 / periodMs} Hz`;

const ADC_FULL = 4000;            // a partir daqui a PDM sempre trata como sobrecorrente
export const SOFT_START_MS = 1000;

// null: sem calibração.
export const countsToAmps = (output: BoardOutput | undefined, counts: number) =>
  (output && output.ampsPerCount > 0 ? Math.max(0, counts - output.adcZero) * output.ampsPerCount : null);

export const isFullScale = (counts: number) => counts >= ADC_FULL;

export const ampsText = (amps: number) => `${amps.toFixed(1).replace(".", ",")} A`;

// O que a PDM aceita, mas provavelmente não é o que se quer.
export function protectionWarnings(output: BoardOutput): string[] {
  if (output.protection === "off") return [];
  const warnings: string[] = [];
  const readable = countsToAmps(output, ADC_FULL);
  if (readable === null) warnings.push("Sem calibração, a PDM só percebe a corrente que passa do máximo do ADC.");
  else if (output.maxCurrent > readable) warnings.push(`O ADC só mede até ${ampsText(readable)}, e a proteção age nesse valor, abaixo da corrente máxima.`);
  if (output.maxCurrent === 0) warnings.push("Com corrente máxima 0, só o máximo do ADC conta como sobrecorrente.");
  if (output.softStart && output.startMs <= SOFT_START_MS) warnings.push("O soft start dura 1000 ms: use um tempo de partida maior que isso.");
  return warnings;
}

const signal = (name: string, id: number, byte: number, type: BoardInput["type"], scale = 1, offset = 0, bit = 0): BoardInput =>
  ({ name, id, extended: false, type, byte, bit, scale, offset });

const FAHRENHEIT = { scale: 0.055555556, offset: -17.777779 }; // décimos de °F para °C

// Broadcast da Megasquirt com ID inicial 1520.
export const MEGASQUIRT_SIGNALS: BoardInput[] = [
  signal("Rotação", 1520, 6, "uint16"),
  signal("Pressão do coletor", 1522, 2, "int16", 0.1),
  signal("Temperatura do ar", 1522, 4, "int16", FAHRENHEIT.scale, FAHRENHEIT.offset),
  signal("Temperatura da água", 1522, 6, "int16", FAHRENHEIT.scale, FAHRENHEIT.offset),
  signal("Borboleta, TPS (%)", 1523, 0, "int16", 0.1),
  signal("Tensão da bateria", 1523, 2, "int16", 0.1),
  ...[1, 2, 3, 4, 5, 6].map((n) => signal(`Generic PWM ${n}`, 1553, n - 1, "uint8")),
  signal("Marcha", 1553, 6, "int8"),
  ...[0, 1, 2, 3, 4, 5, 6, 7].map((bit) => signal(`CAN output, bit ${bit}`, 1572, 2, "bit", 1, 0, bit)),
  signal("Duty do alternador", 1574, 5, "uint8"),
];

export const signalPlace = (input: BoardInput) =>
  `${input.id}, byte ${input.byte}${input.type === "bit" ? `, bit ${input.bit}` : ""}`;

const inputName = (config: BoardConfig, index: number | null) =>
  index === null ? "nenhum" : config.inputs[index]?.name || `CAN Input ${index + 1}`;

const numberText = (value: number) => String(value).replace(".", ",");

function describeCondition(config: BoardConfig, c: BoardCondition) {
  const base = `${inputName(config, c.input)} ${COMPARE_LABELS[c.compare]} ${numberText(c.on)}`;
  const hysteresis = (c.compare === "above" || c.compare === "below") && c.off !== c.on;
  return hysteresis ? `${base} (até voltar a ${numberText(c.off)})` : base;
}

export function describeOutput(config: BoardConfig, index: number): string {
  const output = config.outputs[index];
  const conditions = output.conditions.map((c) => describeCondition(config, c)).join(output.any ? " ou " : " e ");
  const parts = [];
  if (conditions) parts.push(`Liga${isOnOff(index) ? "" : ` com ${output.onDuty}%`} se ${conditions}`);
  if (output.dutyInput !== null) parts.push(`${conditions ? "senão, " : ""}duty de ${inputName(config, output.dutyInput)}`);
  return parts.join("; ") || (isAlwaysOn(index) ? "Sempre ligada" : "Sempre desligada");
}

const describeInput = (input: BoardInput | null) => (input
  ? `${input.name}: ${signalPlace(input)}, ${TYPE_LABELS[input.type]}, × ${numberText(input.scale)} + ${numberText(input.offset)}`
  : "vazia");

const describeSettings = (o: BoardOutput, index: number) => isOnOff(index) ? o.name :
  `${o.name}, soft start ${o.softStart ? "sim" : "não"}, sobrecorrente ${PROTECTION_LABELS[o.protection].toLowerCase()}, ${numberText(o.maxCurrent)} A, ` +
  `partida ${o.startMs} ms, corta em ${o.tripMs} ms, tenta ${o.maxRetry === RETRY_FOREVER ? "sempre" : `${o.maxRetry} vezes`} a cada ${o.retryDelayMs} ms, ` +
  `zero ${o.adcZero}, ${numberText(o.ampsPerCount)} A por contagem`;

const describePulse = (servo: BoardServo) => `0% em ${servo.pulse0} µs, 100% em ${servo.pulse100} µs`;

// Não depende da ordem dos campos no arquivo.
const canonical = (value: unknown) => JSON.stringify(value, (_, v) =>
  (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));

// O Electron põe um prefixo em inglês nos erros do processo principal.
export const errorText = (error: unknown) =>
  String((error as Error).message).replace(/^Error invoking remote method '[^']*': (Error: )?/, "");

export const sameConfig = (a: unknown, b: unknown) => canonical(a) === canonical(b);

export interface Difference { item: string; project: string; board: string }

export function listDifferences(project: BoardConfig, board: BoardConfig): Difference[] {
  const list: Difference[] = [];
  const add = (item: string, a: string, b: string) => list.push({ item, project: a, board: b });
  project.outputs.forEach((output, i) => {
    if (sameConfig(output, board.outputs[i])) return;
    const logic = [describeOutput(project, i), describeOutput(board, i)];
    const settings = [describeSettings(output, i), describeSettings(board.outputs[i], i)];
    if (logic[0] !== logic[1]) add(`Saída ${OUTPUT_PINS[i]}`, logic[0], logic[1]);
    if (settings[0] !== settings[1] || logic[0] === logic[1]) add(`Ajustes da ${OUTPUT_PINS[i]}`, settings[0], settings[1]);
  });
  project.inputs.forEach((input, i) => {
    if (!sameConfig(input, board.inputs[i])) add(`CAN Input ${i + 1}`, describeInput(input), describeInput(board.inputs[i]));
  });
  if (project.servoInput !== board.servoInput) add("Servos", inputName(project, project.servoInput), inputName(board, board.servoInput));
  if (project.escInput !== board.escInput) add("ESC", inputName(project, project.escInput), inputName(board, board.escInput));
  if (project.servoPeriodMs !== board.servoPeriodMs) add("Frequência dos servos", frequencyText(project.servoPeriodMs), frequencyText(board.servoPeriodMs));
  if (project.escPeriodMs !== board.escPeriodMs) add("Frequência do ESC", frequencyText(project.escPeriodMs), frequencyText(board.escPeriodMs));
  project.servos.forEach((servo, i) => {
    if (!sameConfig(servo, board.servos[i])) add(`Pulso do ${SERVO_NAMES[i]}, ${SERVO_PINS[i]}`, describePulse(servo), describePulse(board.servos[i]));
  });
  return list;
}

export function inputUsers(config: BoardConfig, index: number): string[] {
  const users = config.outputs
    .filter((o) => o.dutyInput === index || o.conditions.some((c) => c.input === index))
    .map((o) => o.name);
  if (config.servoInput === index) users.push("Servos");
  if (config.escInput === index) users.push("ESC");
  return users;
}

const isInteger = (value: number, max: number) => Number.isInteger(value) && value >= 0 && value <= max;
const isFloat = (value: number) => Number.isFinite(Math.fround(value));
const nameFits = (name: string) => new TextEncoder().encode(name).length <= NAME_BYTES;

// As mesmas regras de PdmConfig_Check, em pdm_config.c, com o motivo escrito.
export function findErrors(config: BoardConfig): string[] {
  const errors: string[] = [];
  const exists = (index: number | null) => index === null || (index < MAX_INPUTS && Boolean(config.inputs[index]));

  config.inputs.forEach((input, i) => {
    if (!input) return;
    const fail = (text: string) => errors.push(`CAN Input ${input.name || i + 1}: ${text}`);
    const size = input.type === "uint16" || input.type === "int16" ? 2 : 1;
    if (!isInteger(input.id, input.extended ? 0x1fffffff : 0x7ff)) fail("CAN ID inválido.");
    if (!isInteger(input.byte, 8 - size)) fail(`o byte precisa ficar entre 0 e ${8 - size}.`);
    if (!isInteger(input.bit, 7)) fail("o bit precisa ficar entre 0 e 7.");
    if (!isFloat(input.scale) || Math.fround(input.scale) === 0) fail("a escala não pode ser zero.");
    if (!isFloat(input.offset)) fail("offset inválido.");
    if (!nameFits(input.name)) fail("nome longo demais.");
  });
  config.outputs.forEach((output, i) => {
    const fail = (text: string) => errors.push(`Saída ${output.name || OUTPUT_PINS[i]}: ${text}`);
    if (!nameFits(output.name)) fail("nome longo demais.");
    if (!isInteger(output.onDuty, 100)) fail("o duty precisa ficar entre 0 e 100.");
    if (!exists(output.dutyInput) || output.conditions.some((c) => !exists(c.input))) fail("usa um CAN Input que não existe.");
    for (const c of output.conditions) {
      if (!isFloat(c.on) || !isFloat(c.off)) fail("valor inválido em uma condição.");
      if (c.compare === "above" && c.off > c.on) fail("o valor de desligar precisa ser menor ou igual ao de ligar.");
      if (c.compare === "below" && c.off < c.on) fail("o valor de desligar precisa ser maior ou igual ao de ligar.");
    }
    if (!isFloat(output.maxCurrent) || output.maxCurrent < 0) fail("corrente máxima inválida.");
    if (!isInteger(output.retryDelayMs, 0xffff)) fail("o intervalo precisa ficar entre 0 e 65535 ms.");
    if (!isInteger(output.startMs, 0xffff) || !isInteger(output.tripMs, 0xffff)) fail("os tempos precisam ficar entre 0 e 65535 ms.");
    if (!isInteger(output.maxRetry, 255)) fail("as tentativas precisam ficar entre 0 e 255.");
    if (!isInteger(output.adcZero, 4095)) fail("o zero precisa ficar entre 0 e 4095 contagens.");
    if (!isFloat(output.ampsPerCount) || output.ampsPerCount < 0) fail("ampères por contagem inválido.");
    if (i >= PROTECTED_OUTPUTS && output.protection !== "off") fail("não tem leitura de corrente para proteger.");
    if (output.protection === "protect" && !(Math.fround(output.maxCurrent) > 0 && Math.fround(output.ampsPerCount) > 0)) {
      fail("para proteger, preencha a corrente máxima e a calibração.");
    }
  });
  if (!exists(config.servoInput) || !exists(config.escInput)) errors.push("Servos ou ESC usam um CAN Input que não existe.");
  config.servos.forEach((servo, i) => {
    if ([servo.pulse0, servo.pulse100].some((us) => !Number.isInteger(us) || us < PULSE_MIN_US || us > PULSE_MAX_US)) {
      errors.push(`${SERVO_NAMES[i]}: o pulso precisa ser um número inteiro de ${PULSE_MIN_US} a ${PULSE_MAX_US} µs.`);
    }
  });
  if (![config.servoPeriodMs, config.escPeriodMs].every((ms) => (SERVO_PERIODS_MS as readonly number[]).includes(ms))) {
    errors.push("Servos ou ESC: frequência inválida.");
  }
  return errors;
}
