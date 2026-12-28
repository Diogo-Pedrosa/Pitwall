import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ampsText, countsToAmps, isFullScale, PROTECTION_LABELS } from "@/lib/pdmConfig";
import type { ProtectionAction } from "../../../electron/pdm/commands";
import { OUTPUT_PINS, RETRY_FOREVER, type BoardConfig, type BoardOutput } from "../../../electron/pdm/config";
import { PROTECTED_PINS, type OutputProtection, type PdmTelemetry } from "../../../electron/pdm/telemetry";

// Qual das leituras SW1 a SW4 mede cada saída, conforme o esquemático.
const SENSE = { PC8: 0, PC6: 1, PC7: 2, PB14: 3 } as const;

const STATES: Record<OutputProtection["state"], { text: string; style: string }> = {
    normal: { text: "Normal", style: "bg-emerald-500/20 text-emerald-300" },
    counting: { text: "Acima do limite", style: "bg-amber-500/20 text-amber-300" },
    warning: { text: "Aviso", style: "bg-amber-500/20 text-amber-300" },
    cut: { text: "Cortada", style: "bg-red-500/20 text-red-300" },
    blocked: { text: "Bloqueada", style: "bg-red-500/20 text-red-300" },
};

const isCut = ({ state }: OutputProtection) => state === "cut" || state === "blocked";

export function protectionAlerts(t: PdmTelemetry, nameOf: (pin: string) => string): string[] {
    return PROTECTED_PINS.flatMap((pin) => {
        const p = t.protection[pin];
        const alerts: string[] = [];
        if (p.state === "warning") alerts.push(`Sobrecorrente em ${nameOf(pin)} (${pin}). A saída continua ligada.`);
        if (p.state === "cut") alerts.push(`${nameOf(pin)} (${pin}) cortada por sobrecorrente. A PDM vai tentar de novo.`);
        if (p.state === "blocked") alerts.push(`${nameOf(pin)} (${pin}) bloqueada por sobrecorrente. Procure o defeito antes de rearmar.`);
        if (p.noReading) alerts.push(`${nameOf(pin)} (${pin}) está ligada sem leitura de corrente, e por isso sem proteção.`);
        return alerts;
    });
}

// Em ampères quando a saída está calibrada, senão em contagens do ADC.
function current(output: BoardOutput | undefined, counts: number) {
    const amps = countsToAmps(output, counts);
    const text = amps === null ? `${counts} cont.` : ampsText(amps);
    return isFullScale(counts) ? `≥ ${text}` : text;
}

// board: a configuração lida da PDM, que é a que ela está usando.
export function ProtectionPanel({ telemetry, board, nameOf, live }: {
    telemetry: PdmTelemetry; board: BoardConfig | null; nameOf: (pin: string) => string; live: boolean;
}) {
    const [failed, setFailed] = useState(false);
    const send = async (action: ProtectionAction, outputs: number[]) => setFailed(!(await window.api.pdmProtection(action, outputs)));

    return (
        <div className="space-y-3">
            <Table>
                <TableHeader>
                    <TableRow className="hover:bg-transparent border-white/5">
                        {["Saída", "Modo", "Estado", "Corrente", "Limite", "Pico", "Maior tempo acima", "Ocorrências", "Tentativas", ""].map((title) => (
                            <TableHead key={title} className="table-header-cell">{title}</TableHead>
                        ))}
                    </TableRow>
                </TableHeader>
                <TableBody>
                    {PROTECTED_PINS.map((pin, i) => {
                        const p = telemetry.protection[pin];
                        const output = board?.outputs[OUTPUT_PINS.indexOf(pin)];
                        return (
                            <TableRow key={pin} className="border-white/5">
                                <TableCell className="font-medium">{nameOf(pin)} <span className="font-mono-data text-zinc-400">{pin}</span></TableCell>
                                <TableCell>{output ? PROTECTION_LABELS[output.protection] : ""}</TableCell>
                                <TableCell>
                                    <span className={`inline-block whitespace-nowrap rounded px-2 py-0.5 text-xs font-semibold ${STATES[p.state].style}`}>{STATES[p.state].text}</span>
                                    {p.noReading && <span className="ml-2 text-xs text-amber-300">sem leitura</span>}
                                </TableCell>
                                <TableCell className="font-mono-data whitespace-nowrap">{current(output, telemetry.swCurrent[SENSE[pin]][0])}</TableCell>
                                <TableCell className="font-mono-data whitespace-nowrap">{output ? ampsText(output.maxCurrent) : ""}</TableCell>
                                <TableCell className="font-mono-data whitespace-nowrap">{current(output, p.peak)}</TableCell>
                                <TableCell className="font-mono-data">{p.longestMs} ms</TableCell>
                                <TableCell className="font-mono-data">{p.trips}</TableCell>
                                <TableCell className="font-mono-data">
                                    {p.retries}{output && output.maxRetry !== RETRY_FOREVER ? ` de ${output.maxRetry}` : ""}
                                </TableCell>
                                <TableCell>
                                    <Button variant="outline" size="sm" disabled={!live || !isCut(p)} onClick={() => send("rearm", [i])}>Rearmar</Button>
                                </TableCell>
                            </TableRow>
                        );
                    })}
                </TableBody>
            </Table>
            <div className="flex flex-wrap items-center gap-4">
                <Button variant="outline" size="sm" disabled={!live} onClick={() => send("clear", PROTECTED_PINS.map((_, i) => i))}>Limpar histórico</Button>
                <p className="text-xs text-zinc-400">
                    Rearmar religa a saída na hora, se o comando dela ainda estiver ligado. Sem calibração, a corrente aparece em contagens do ADC.
                </p>
            </div>
            {failed && <p role="alert" className="text-sm text-red-400">A PDM não respondeu ao comando.</p>}
        </div>
    );
}
