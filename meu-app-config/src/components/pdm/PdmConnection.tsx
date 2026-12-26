import { useEffect, useState } from "react";
import { Plug, PlugZap, RefreshCcw, ScanSearch } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { PdmStatus } from "../../../electron/pdm/link";

type Port = { path: string; friendlyName?: string; pnpId?: string; manufacturer?: string };

const PHASES: Record<PdmStatus["phase"], { text: string; color: string }> = {
    closed: { text: "Desconectada", color: "bg-zinc-500" },
    searching: { text: "Procurando", color: "bg-amber-500" },
    waiting: { text: "Sem resposta da PDM", color: "bg-red-500" },
    live: { text: "Recebendo", color: "bg-emerald-500" },
};

const isBluetoothPort = (port: Port) => /BTHENUM|BLUETOOTH/i.test(`${port.pnpId} ${port.friendlyName} ${port.manufacturer}`);

export function usePdmStatus(): PdmStatus | null {
    const [status, setStatus] = useState<PdmStatus | null>(null);

    useEffect(() => {
        const remove = window.api.onPdmStatus(setStatus);
        window.api.getPdmStatus().then(setStatus);
        return remove;
    }, []);

    return status;
}

// A conexão fica no processo principal: trocar de tela não a derruba.
export function PdmConnection({ status }: { status: PdmStatus | null }) {
    const [ports, setPorts] = useState<Port[]>([]);
    const [selectedPort, setSelectedPort] = useState("");

    const phase = status?.phase ?? "closed";
    const closed = phase === "closed";

    const fetchPorts = async () => {
        const list: Port[] = (await window.api.listSerial()).filter((port: Port) => !isBluetoothPort(port));
        setPorts(list);
        setSelectedPort((current) => (list.some((p) => p.path === current) ? current : list[0]?.path ?? ""));
        return list.map((p) => p.path);
    };

    useEffect(() => {
        fetchPorts();
    }, []);

    return (
        <div className="panel-elevated p-4 flex flex-wrap items-end gap-3">
            <div className="flex-1 min-w-48">
                <label htmlFor="pdm-port" className="text-xs text-zinc-400 mb-1 block">Porta COM</label>
                <select
                    id="pdm-port"
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-md p-2 text-sm outline-none focus:border-red-600"
                    value={closed ? selectedPort : status?.port ?? selectedPort}
                    onChange={(e) => setSelectedPort(e.target.value)}
                    disabled={!closed}
                >
                    {ports.map((port) => (
                        <option key={port.path} value={port.path}>{port.friendlyName || port.path}</option>
                    ))}
                    {ports.length === 0 && <option value="">Nenhuma porta encontrada</option>}
                </select>
            </div>
            <Button onClick={fetchPorts} variant="outline" size="icon" disabled={!closed} aria-label="Atualizar portas">
                <RefreshCcw className="h-4 w-4" />
            </Button>
            {closed ? (
                <>
                    <Button onClick={() => window.api.connectPdm(selectedPort)} disabled={!selectedPort} className="bg-green-600 hover:bg-green-700">
                        <PlugZap className="mr-2 h-4 w-4" /> Conectar
                    </Button>
                    <Button onClick={async () => window.api.searchPdm(await fetchPorts())} className="bg-zinc-700 hover:bg-zinc-600">
                        <ScanSearch className="mr-2 h-4 w-4" /> Procurar PDM
                    </Button>
                </>
            ) : (
                <Button onClick={() => window.api.disconnectPdm()} className="bg-red-600 hover:bg-red-700">
                    <Plug className="mr-2 h-4 w-4" /> {phase === "searching" ? "Cancelar" : "Desconectar"}
                </Button>
            )}
            <div className="w-full flex flex-wrap items-center gap-x-4 gap-y-1 text-sm" role="status">
                <span className="flex items-center gap-2">
                    <span className={`h-2.5 w-2.5 rounded-full ${PHASES[phase].color}`} />
                    {PHASES[phase].text}{status?.port && ` (${status.port})`}
                </span>
                {status && !closed && phase !== "searching" && (
                    <span className="text-zinc-400 font-mono-data">
                        {status.packets} pacotes, {status.lost} perdidos, {status.bad} com erro
                    </span>
                )}
                {status?.error && <span className="text-red-400">{status.error}</span>}
            </div>
        </div>
    );
}
