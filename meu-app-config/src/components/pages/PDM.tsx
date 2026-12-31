import { Plus, Trash2, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { PdmConfigBar } from "@/components/pdm/PdmConfigBar";
import { Field, InputSelect, NumberField, SelectField, TextField } from "@/components/pdm/PdmFields";
import { PdmTabs } from "@/components/pdm/PdmTabs";
import { useBoardConfig } from "@/context/BoardConfigContext";
import { COMPARE_LABELS, describeOutput, isAlwaysOn, isOnOff, PROTECTION_LABELS, protectionWarnings, SERVO_NAMES } from "@/lib/pdmConfig";
import { MAX_CONDITIONS, OUTPUT_PINS, RETRY_FOREVER, SERVO_PINS, type BoardCondition, type BoardConfig, type BoardOutput, type BoardServo } from "../../../electron/pdm/config";

const FIXED_OUTPUTS = [
    { pins: "PB12 (BUCK_2)", rule: "Liga junto com o PB14." },
    { pins: "PB15 (MediumCurrent_1)", rule: "Sempre desligada." },
];

export default function PDM() {
    const { config, setConfig } = useBoardConfig();

    return (
        <div className="p-8 space-y-6 text-zinc-100">
            <div className="space-y-2">
                <h1 className="text-3xl font-bold flex items-center gap-3"><Zap className="text-red-500" /> Outputs</h1>
                <p className="text-zinc-400">O que liga cada saída da PDM. As mudanças só valem na placa depois de Gravar na PDM.</p>
            </div>
            <PdmTabs />
            <PdmConfigBar />

            {config && (
                <>
                    {config.outputs.map((output, i) => (
                        <OutputCard
                            key={OUTPUT_PINS[i]} config={config} index={i} output={output}
                            onChange={(next) => setConfig({ ...config, outputs: config.outputs.map((o, n) => (n === i ? next : o)) })}
                        />
                    ))}

                    <ServosCard config={config} onChange={setConfig} />

                    <section className="panel-elevated p-6 space-y-2 text-sm">
                        <h2 className="font-semibold text-base">Saídas fixas no firmware</h2>
                        {FIXED_OUTPUTS.map(({ pins, rule }) => <p key={pins} className="text-zinc-400"><span className="text-zinc-100">{pins}:</span> {rule}</p>)}
                    </section>
                </>
            )}
        </div>
    );
}

const FREQUENCIES = { "20": "50 Hz", "10": "100 Hz", "5": "200 Hz" };

function ServosCard({ config, onChange }: { config: BoardConfig; onChange: (config: BoardConfig) => void }) {
    const setPulse = (index: number, change: Partial<BoardServo>) =>
        onChange({ ...config, servos: config.servos.map((servo, i) => (i === index ? { ...servo, ...change } : servo)) });
    const frequency = (label: string, value: number, set: (ms: number) => void) => (
        <Field label={label}>
            <SelectField value={String(value) as keyof typeof FREQUENCIES} options={FREQUENCIES} onChange={(ms) => set(Number(ms))} />
        </Field>
    );
    const pulses = (from: number, to: number) => config.servos.slice(from, to).map((servo, n) => {
        const i = from + n;
        return (
            <div key={SERVO_PINS[i]} role="group" aria-label={SERVO_NAMES[i]} className="flex flex-wrap items-end gap-4">
                <p className="w-28 pb-2 text-sm">{SERVO_NAMES[i]} <span className="font-mono-data text-zinc-400">{SERVO_PINS[i]}</span></p>
                <Field label="Pulso em 0% (µs)"><NumberField value={servo.pulse0} onChange={(pulse0) => setPulse(i, { pulse0 })} /></Field>
                <Field label="Pulso em 100% (µs)"><NumberField value={servo.pulse100} onChange={(pulse100) => setPulse(i, { pulse100 })} /></Field>
            </div>
        );
    });

    return (
        <section className="panel-elevated p-6 space-y-6" aria-label="Servos e ESC">
            <div className="space-y-1">
                <h2 className="font-semibold">Servos e ESC</h2>
                <p className="text-sm text-zinc-400">Pulsos de 500 a 2500 µs. Para inverter o sentido, deixe o pulso em 0% maior que o de 100%.</p>
            </div>
            <div className="space-y-3">
                <div className="flex flex-wrap gap-4">
                    <Field label="Posição dos servos 1 e 2">
                        <InputSelect value={config.servoInput} inputs={config.inputs} none="Nenhuma" onChange={(servoInput) => onChange({ ...config, servoInput })} />
                    </Field>
                    {frequency("Frequência dos servos 1 e 2", config.servoPeriodMs, (servoPeriodMs) => onChange({ ...config, servoPeriodMs }))}
                </div>
                {pulses(0, 2)}
                <p className="text-sm text-amber-400">Um pulso além do curso força o servo contra o batente e pode danificá-lo. Mude aos poucos.</p>
            </div>
            <div className="space-y-3">
                <div className="flex flex-wrap gap-4">
                    <Field label="ESC (PWM 1, 2 e 5)">
                        <InputSelect value={config.escInput} inputs={config.inputs} none="Nenhum" onChange={(escInput) => onChange({ ...config, escInput })} />
                    </Field>
                    {frequency("Frequência dos PWM 1, 2 e 5", config.escPeriodMs, (escPeriodMs) => onChange({ ...config, escPeriodMs }))}
                </div>
                {pulses(2, 5)}
                <p className="text-sm text-amber-400">No ESC, o pulso em 0% precisa ser o de motor parado: ele sai assim que a PDM liga, antes de qualquer mensagem da CAN.</p>
            </div>
            <p className="text-xs text-zinc-400">Confira no manual se o servo e o ESC aceitam mais de 50 Hz.</p>
        </section>
    );
}

function OutputCard({ config, index, output, onChange }: { config: BoardConfig; index: number; output: BoardOutput; onChange: (output: BoardOutput) => void }) {
    const pin = OUTPUT_PINS[index];
    const onOff = isOnOff(index);
    const alwaysOn = isAlwaysOn(index);
    const conditional = output.conditions.length > 0;
    const firstInput = config.inputs.findIndex(Boolean);
    const newCondition: BoardCondition = { input: firstInput, compare: "above", on: 0, off: 0 };
    const setCondition = (n: number, change: Partial<BoardCondition>) =>
        onChange({ ...output, conditions: output.conditions.map((c, i) => (i === n ? { ...c, ...change } : c)) });

    return (
        <section className="panel-elevated p-6 space-y-4" aria-label={`Saída ${pin}`}>
            <div className="flex flex-wrap items-center gap-3">
                <TextField label="Nome da saída" value={output.name} onChange={(name) => onChange({ ...output, name })} className="w-56 font-semibold" />
                <span className="font-mono-data text-zinc-400">{pin}</span>
                <p className="text-sm text-zinc-400 basis-full">{describeOutput(config, index)}.</p>
            </div>

            {alwaysOn && (
                <div className="space-y-2">
                    <SelectField
                        label="Quando fica ligada" value={conditional ? "condition" : "always"}
                        options={{ always: "Sempre ligada", condition: "Ligar com condição" }}
                        onChange={(value) => onChange({ ...output, any: false, conditions: value === "always" || firstInput < 0 ? [] : [newCondition] })}
                    />
                    {conditional && (
                        <p className="text-sm text-amber-400">
                            Fica desligada até a mensagem chegar pela CAN. Não use na saída que alimenta a Megasquirt: sem energia ela não envia a mensagem, e a saída nunca liga.
                        </p>
                    )}
                </div>
            )}

            {(!alwaysOn || conditional) && <div className="space-y-2">
                {output.conditions.map((condition, n) => {
                    const hasOff = condition.compare === "above" || condition.compare === "below";
                    return (
                        <div key={n} className="flex flex-wrap items-center gap-2 text-sm">
                            <span className="w-16 text-zinc-400">{n === 0 ? "Ligar se" : output.any ? "ou" : "e"}</span>
                            <InputSelect label="Valor da CAN" value={condition.input} inputs={config.inputs} className="w-80" onChange={(input) => setCondition(n, { input: input ?? 0 })} />
                            <SelectField label="Comparação" value={condition.compare} options={COMPARE_LABELS} onChange={(compare) => setCondition(n, { compare, off: condition.on })} />
                            <NumberField label="Valor para ligar" value={condition.on} onChange={(on) => setCondition(n, condition.off === condition.on || !hasOff ? { on, off: on } : { on })} />
                            {hasOff && (
                                <>
                                    <span className="text-zinc-400">e desligar em</span>
                                    <NumberField label="Valor para desligar" value={condition.off} onChange={(off) => setCondition(n, { off })} />
                                </>
                            )}
                            <Button variant="ghost" size="icon" aria-label="Remover condição" onClick={() => onChange({ ...output, conditions: output.conditions.filter((_, i) => i !== n) })}>
                                <Trash2 className="h-4 w-4" />
                            </Button>
                        </div>
                    );
                })}
                <div className="flex flex-wrap items-center gap-3">
                    <Button
                        variant="outline" size="sm" disabled={output.conditions.length >= MAX_CONDITIONS || firstInput < 0}
                        onClick={() => onChange({ ...output, conditions: [...output.conditions, newCondition] })}
                    >
                        <Plus className="mr-2 h-4 w-4" /> Condição
                    </Button>
                    {output.conditions.length > 1 && (
                        <SelectField
                            label="Combinação" value={output.any ? "any" : "all"} options={{ all: "Todas precisam valer (E)", any: "Basta uma valer (OU)" }}
                            onChange={(value) => onChange({ ...output, any: value === "any" })}
                        />
                    )}
                </div>
            </div>}

            {!onOff && (
                <div className="flex flex-wrap items-end gap-4">
                    <Field label="Duty quando liga (%)">
                        <NumberField value={output.onDuty} onChange={(onDuty) => onChange({ ...output, onDuty })} />
                    </Field>
                    <Field label="Sem condição valendo, usar o duty de">
                        <InputSelect value={output.dutyInput} inputs={config.inputs} none="Nenhum: desligada" className="w-80" onChange={(dutyInput) => onChange({ ...output, dutyInput })} />
                    </Field>
                    <label className="flex items-center gap-2 text-sm pb-1.5">
                        <Checkbox checked={output.softStart} onCheckedChange={(value) => onChange({ ...output, softStart: value === true })} /> Soft start
                    </label>
                </div>
            )}

            {!onOff && <ProtectionFields output={output} onChange={onChange} />}
        </section>
    );
}

function ProtectionFields({ output, onChange }: { output: BoardOutput; onChange: (output: BoardOutput) => void }) {
    const forever = output.maxRetry === RETRY_FOREVER;
    const number = (label: string, field: "maxCurrent" | "ampsPerCount" | "adcZero" | "startMs" | "tripMs" | "retryDelayMs" | "maxRetry", className?: string) => (
        <Field label={label}>
            <NumberField value={output[field]} className={className} onChange={(value) => onChange({ ...output, [field]: value })} />
        </Field>
    );

    return (
        <details className="text-sm">
            <summary className="cursor-pointer text-zinc-400">Sobrecorrente: {PROTECTION_LABELS[output.protection].toLowerCase()}</summary>
            <div className="space-y-4 pt-3">
                <div className="flex flex-wrap items-end gap-4">
                    <Field label="Modo">
                        <SelectField value={output.protection} options={PROTECTION_LABELS} onChange={(protection) => onChange({ ...output, protection })} />
                    </Field>
                    {number("Corrente máxima (A)", "maxCurrent")}
                    {number("Tempo de partida (ms)", "startMs")}
                    {number("Tempo até cortar (ms)", "tripMs")}
                    {number("Espera para religar (ms)", "retryDelayMs")}
                    {!forever && number("Tentativas", "maxRetry")}
                    <label className="flex items-center gap-2 pb-1.5">
                        <Checkbox checked={forever} onCheckedChange={(value) => onChange({ ...output, maxRetry: value === true ? RETRY_FOREVER : 3 })} /> Tentar para sempre
                    </label>
                </div>
                <div className="flex flex-wrap items-end gap-4">
                    {number("Zero (contagens sem corrente)", "adcZero")}
                    {number("Ampères por contagem", "ampsPerCount", "w-28")}
                    <p className="text-xs text-zinc-400 pb-2">Calibração do sensor. O modo que corta a saída só é aceito com ela preenchida.</p>
                </div>
                {protectionWarnings(output).map((text) => <p key={text} className="text-amber-400">{text}</p>)}
            </div>
        </details>
    );
}
