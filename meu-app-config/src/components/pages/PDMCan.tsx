import { useEffect, useMemo, useRef, useState } from "react";
import { Radio } from "lucide-react";
import { PdmConnection, usePdmStatus } from "@/components/PdmConnection";
import { PdmTabs } from "@/components/PdmTabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useProject } from "@/context/ProjectContext";
import type { PDMCanInput } from "../data/PDMColumns";
import type { CanMessage } from "../../../electron/pdm/commands";

const REFRESH_MS = 500;
const STALE_MS = 2000;
const RATE_WINDOW_MS = 2000;

type Row = { key: string; id: number; extended: boolean; names: string[]; message?: CanMessage };
type Sample = { at: number; counts: Map<string, number> };

const keyOf = (id: number, extended: boolean) => `${extended ? "x" : ""}${id}`;

// Aceita "1572" e "0x624".
const parseCanId = (text: unknown) => {
    const value = String(text ?? "").trim();
    return /^(0x[0-9a-f]+|\d+)$/i.test(value) ? Number(value) : null;
};

const formatAge = (ms: number) => (ms >= 65535 ? "mais de 1 min" : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

export default function PDMCan() {
    const { projectData } = useProject();
    const status = usePdmStatus();
    const live = status?.phase === "live";
    const [list, setList] = useState<{ full: boolean; messages: CanMessage[] } | null>(null);
    const [rates, setRates] = useState(new Map<string, number>());
    const [noAnswer, setNoAnswer] = useState(false);
    const samples = useRef<Sample[]>([]);

    useEffect(() => {
        if (!live) return;
        let stopped = false;
        let timer: ReturnType<typeof setTimeout>;
        samples.current = [];

        const refresh = async () => {
            const next = await window.api.getPdmCanList();
            if (stopped) return;
            setNoAnswer(next === null);
            if (next) {
                const now = Date.now();
                const counts = new Map(next.messages.map((m) => [keyOf(m.id, m.extended), m.count]));
                samples.current = [...samples.current.filter((s) => now - s.at <= RATE_WINDOW_MS + REFRESH_MS), { at: now, counts }];
                const oldest = samples.current[0];
                if (now > oldest.at) {
                    setRates(new Map([...counts].map(([key, count]) => {
                        const received = (count - (oldest.counts.get(key) ?? 0)) & 0xffff;
                        return [key, (received * 1000) / (now - oldest.at)];
                    })));
                }
                setList(next);
            }
            timer = setTimeout(refresh, REFRESH_MS);
        };
        refresh();
        return () => {
            stopped = true;
            clearTimeout(timer);
        };
    }, [live]);

    const { known, others } = useMemo(() => {
        const rows = new Map<string, Row>();
        for (const input of Object.values(projectData?.config?.PDM?.canInputs || {}) as PDMCanInput[]) {
            const id = parseCanId(input.canId);
            if (id === null) continue;
            const extended = id > 0x7ff;
            const key = keyOf(id, extended);
            const row = rows.get(key) ?? { key, id, extended, names: [] };
            row.names.push(input.name);
            rows.set(key, row);
        }
        const others: Row[] = [];
        for (const message of list?.messages ?? []) {
            const key = keyOf(message.id, message.extended);
            const row = rows.get(key);
            if (row) row.message = message;
            else others.push({ key, id: message.id, extended: message.extended, names: [], message });
        }
        const byId = (a: Row, b: Row) => a.id - b.id;
        return { known: [...rows.values()].sort(byId), others: others.sort(byId) };
    }, [projectData, list]);

    return (
        <div className="p-8 space-y-6 text-zinc-100">
            <div className="space-y-2">
                <h1 className="text-3xl font-bold flex items-center gap-3"><Radio className="text-red-500" /> CAN ao vivo</h1>
                <p className="text-zinc-400">Mensagens que a PDM recebeu desde que ligou. Esta tela não envia nada na CAN.</p>
            </div>
            <PdmTabs />
            <PdmConnection status={status} />

            {live && noAnswer && <p role="alert" className="text-amber-400">A PDM não respondeu à lista CAN. O firmware pode ser antigo.</p>}
            {list?.full && <p role="alert" className="text-amber-400">Chegaram mais de 32 IDs diferentes. Os que passaram disso não aparecem.</p>}
            {!live && list && <p className="text-amber-400">Dados parados: estes são os últimos valores recebidos.</p>}

            <div className={`space-y-6 ${live || !list ? "" : "opacity-40"}`}>
                <CanTable title="Cadastradas em CAN Inputs" rows={known} rates={rates} loaded={list !== null}
                    empty="Nenhuma mensagem com CAN ID cadastrada na aba CAN Inputs." />
                <CanTable title="Outras mensagens" rows={others} rates={rates} loaded={list !== null}
                    empty={list ? "Nenhuma outra mensagem recebida." : "Conecte a PDM para ver as mensagens."} />
            </div>
        </div>
    );
}

function CanTable({ title, rows, rates, loaded, empty }: { title: string; rows: Row[]; rates: Map<string, number>; loaded: boolean; empty: string }) {
    return (
        <section className="panel-elevated p-6">
            <h2 className="text-sm font-semibold text-zinc-400 uppercase tracking-wide mb-3">{title}</h2>
            {rows.length === 0 ? <p className="text-sm text-zinc-400">{empty}</p> : (
                <Table>
                    <TableHeader>
                        <TableRow className="hover:bg-transparent border-white/5">
                            {["ID", "Hex", "Nome", "Dados", "Por segundo", "Última"].map((h) => <TableHead key={h} className="table-header-cell">{h}</TableHead>)}
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {rows.map(({ key, id, extended, names, message }) => (
                            <TableRow key={key} className="border-white/5">
                                <TableCell className="font-mono-data">{id}</TableCell>
                                <TableCell className="font-mono-data text-zinc-400">0x{id.toString(16).toUpperCase().padStart(extended ? 8 : 3, "0")}</TableCell>
                                <TableCell>{names.join(", ")}</TableCell>
                                <TableCell className="font-mono-data whitespace-nowrap">
                                    {message?.data.map((byte) => byte.toString(16).toUpperCase().padStart(2, "0")).join(" ")}
                                </TableCell>
                                <TableCell className="font-mono-data">{message ? Math.round(rates.get(key) ?? 0) : ""}</TableCell>
                                <TableCell className={`font-mono-data whitespace-nowrap ${!message || message.ageMs > STALE_MS ? "text-amber-400" : ""}`}>
                                    {message ? `há ${formatAge(message.ageMs)}` : loaded ? "nunca recebida" : ""}
                                </TableCell>
                            </TableRow>
                        ))}
                    </TableBody>
                </Table>
            )}
        </section>
    );
}
