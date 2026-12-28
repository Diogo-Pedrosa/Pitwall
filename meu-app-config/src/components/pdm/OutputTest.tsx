import { useCallback, useEffect, useRef, useState } from "react";
import { FlaskConical, PowerOff, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
    AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
    AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import type { OutputTestDuty, OutputTestResult } from "../../../electron/pdm/commands";

const REPEAT_MS = 250; // a PDM sai do modo de teste após 1 s sem comando

const MESSAGES: Record<Exclude<OutputTestResult, "ok">, string> = {
    notActive: "A PDM saiu do modo de teste: ficou 1 s sem comando ou reiniciou.",
    invalid: "A PDM recusou o comando.",
    engineOn: "Modo de teste recusado: o motor está ligado.",
    noResponse: "A PDM não respondeu ao modo de teste. O cabo pode ter soltado, ou o firmware é antigo.",
};

// Quem limita o tempo é a PDM. Esta tela repete o comando enquanto o modo está ligado.
export function useOutputTest() {
    const [active, setActive] = useState(false);
    const [duty, setDuty] = useState<OutputTestDuty>({});
    const [message, setMessage] = useState<string | null>(null);
    const activeRef = useRef(false);
    const dutyRef = useRef<OutputTestDuty>({});
    const missed = useRef(0);

    const finish = useCallback((reason: string | null) => {
        activeRef.current = false;
        dutyRef.current = {};
        setActive(false);
        setDuty({});
        setMessage(reason);
    }, []);

    const apply = useCallback(async () => {
        if (!activeRef.current) return;
        const result = await window.api.pdmOutputTest("apply", dutyRef.current);
        if (!activeRef.current) return;
        missed.current = result === "noResponse" ? missed.current + 1 : 0;
        if (result === "ok" || (result === "noResponse" && missed.current < 3)) return;
        finish(MESSAGES[result]);
    }, [finish]);

    const start = async () => {
        const result = await window.api.pdmOutputTest("enter", {});
        if (result !== "ok") return finish(MESSAGES[result]);
        missed.current = 0;
        activeRef.current = true;
        setMessage(null);
        setActive(true);
    };

    const stop = useCallback((reason: string | null = null) => {
        if (!activeRef.current) return;
        finish(reason);
        void window.api.pdmOutputTest("exit", {});
    }, [finish]);

    const change = (next: OutputTestDuty) => {
        dutyRef.current = next;
        setDuty(next);
        void apply();
    };

    useEffect(() => {
        if (!active) return;
        const timer = setInterval(apply, REPEAT_MS);
        return () => clearInterval(timer);
    }, [active, apply]);

    useEffect(() => {
        // Com a janela escondida o Windows atrasa os comandos, e ninguém está vendo as saídas.
        const onHide = () => {
            if (document.hidden) stop("Modo de teste desligado: a janela do Pitwall ficou escondida.");
        };
        document.addEventListener("visibilitychange", onHide);
        return () => {
            document.removeEventListener("visibilitychange", onHide);
            stop(); // sair da tela desliga o modo de teste
        };
    }, [stop]);

    return {
        active, duty, message, start, stop,
        set: (channel: number, percent: number) => change({ ...dutyRef.current, [channel]: percent }),
        release: (channel: number) => {
            const next = { ...dutyRef.current };
            delete next[channel];
            change(next);
        },
        allOff: () => change(Object.fromEntries(Object.keys(dutyRef.current).map((channel) => [channel, 0]))),
    };
}

export type OutputTestState = ReturnType<typeof useOutputTest>;

export function OutputTestBar({ test, live, canWillTurnOn }: { test: OutputTestState; live: boolean; canWillTurnOn: string[] }) {
    const [confirming, setConfirming] = useState(false);

    return (
        <div className={`panel-elevated p-4 space-y-3 ${test.active ? "border-amber-500/60 bg-amber-950/20" : ""}`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="flex items-center gap-2 text-sm">
                    <FlaskConical className={`h-4 w-4 shrink-0 ${test.active ? "text-amber-400" : "text-zinc-400"}`} />
                    {test.active
                        ? "Modo de teste ligado: o painel manda nas saídas em que você mexer."
                        : "Modo de teste desligado: as saídas seguem a CAN."}
                </p>
                {test.active ? (
                    <div className="flex gap-2">
                        <Button onClick={test.allOff} className="bg-red-600 hover:bg-red-700"><PowerOff className="mr-2 h-4 w-4" /> Desligar tudo</Button>
                        <Button onClick={() => test.stop()} variant="outline">Sair do modo de teste</Button>
                    </div>
                ) : (
                    <Button onClick={() => setConfirming(true)} disabled={!live} className="bg-amber-600 hover:bg-amber-700">Ligar modo de teste</Button>
                )}
            </div>
            {test.active && canWillTurnOn.length > 0 && (
                <p role="alert" className="text-sm text-amber-300">Ao sair, a CAN volta a comandar: {canWillTurnOn.join(", ")}.</p>
            )}
            {test.message && <p role="alert" className="text-sm text-red-400">{test.message}</p>}

            <AlertDialog open={confirming} onOpenChange={setConfirming}>
                <AlertDialogContent className="bg-zinc-900 border-amber-500/60">
                    <AlertDialogHeader>
                        <AlertDialogTitle className="text-amber-400">Muito cuidado com o modo de teste</AlertDialogTitle>
                        <AlertDialogDescription asChild>
                            <div className="text-zinc-300 space-y-3">
                                <p>Os botões desta tela vão <strong>ligar atuadores de verdade</strong>. Nenhuma saída muda agora.</p>
                                <ul className="list-disc pl-5 space-y-1">
                                    <li>Motor desligado e carro parado.</li>
                                    <li>Ninguém com a mão perto de ventoinha, bomba ou outro atuador.</li>
                                    <li>Uma saída que só avisa a sobrecorrente não é cortada: comece com duty baixo.</li>
                                    <li>Ao sair, as saídas voltam a obedecer à CAN.</li>
                                </ul>
                            </div>
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel className="bg-zinc-800 border-white/10 text-zinc-300 hover:bg-zinc-700">Cancelar</AlertDialogCancel>
                        <AlertDialogAction onClick={test.start} className="bg-amber-600 hover:bg-amber-700 text-white">Conferi, ligar</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    );
}

export function OutputTestControl({ test, channel, name }: { test: OutputTestState; channel: number; name: string }) {
    const [level, setLevel] = useState(100);
    const controlled = channel in test.duty;
    const on = controlled && test.duty[channel] > 0;

    return (
        <div className="flex items-center gap-2">
            <Button
                size="sm"
                onClick={() => test.set(channel, on ? 0 : level)}
                className={`w-24 ${on ? "bg-red-600 hover:bg-red-700" : "bg-green-600 hover:bg-green-700"}`}
                aria-label={`${on ? "Desligar" : "Ligar"} ${name}`}
            >
                {on ? "Desligar" : "Ligar"}
            </Button>
            <input
                type="range" min={5} max={100} step={5} value={level}
                aria-label={`Duty de ${name}`}
                className="w-16 accent-amber-500"
                onChange={(e) => {
                    setLevel(Number(e.target.value));
                    if (on) test.set(channel, Number(e.target.value));
                }}
            />
            <span className="w-10 text-right font-mono-data">{level}%</span>
            <Button
                size="icon" variant="ghost" title="Devolver à CAN" aria-label={`Devolver ${name} à CAN`}
                className={controlled ? "" : "invisible"}
                onClick={() => test.release(channel)}
            >
                <Undo2 className="h-4 w-4" />
            </Button>
        </div>
    );
}
