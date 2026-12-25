import { useEffect, useMemo, useState, type ReactNode } from "react";
import { AlertTriangle, Gauge, Plug, PlugZap, RefreshCcw, ScanSearch } from "lucide-react";
import { PdmTabs } from "@/components/PdmTabs";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useProject } from "@/context/ProjectContext";
import type { PDMOutput } from "../data/PDMColumns";
import type { PdmStatus } from "../../../electron/pdm/link";
import type { PdmTelemetry } from "../../../electron/pdm/telemetry";

// sw: qual das leituras SW1 a SW4 mede a saída, conforme o esquemático.
const PWM_OUTPUTS = [
    { pin: "PC8", name: "HighCurrent_2", sw: 0 },
    { pin: "PC6", name: "MediumCurrent_2", sw: 1 },
    { pin: "PC7", name: "HighCurrent_1", sw: 2 },
    { pin: "PB14", name: "BUCK_1", sw: 3 },
    { pin: "PB15", name: "MediumCurrent_1", sw: null },
] as const;

const ON_OFF_OUTPUTS = [
    { pin: "PB12", name: "BUCK_2" },
    { pin: "PC12", name: "Relé do alternador" },
    { pin: "PB13", name: "AlwaysOn" },
    { pin: "PA8", name: "AlwaysOn" },
    { pin: "PA9", name: "AlwaysOn" },
    { pin: "PA10", name: "AlwaysOn" },
    { pin: "PC11", name: "AlwaysOn" },
] as const;

const VDDA_MIN_MV = 3135; // 3,3 V ± 5%
const VDDA_MAX_MV = 3465;
const MCU_TEMP_MAX_C = 85;

const PHASES: Record<PdmStatus["phase"], { text: string; color: string }> = {
    closed: { text: "Desconectada", color: "bg-zinc-500" },
    searching: { text: "Procurando", color: "bg-amber-500" },
    waiting: { text: "Sem resposta da PDM", color: "bg-red-500" },
    live: { text: "Recebendo", color: "bg-emerald-500" },
};

const normalizePin = (pin: unknown) => String(pin ?? "").replace(/[\s_-]/g, "").toUpperCase();

const formatUptime = (ms: number) => {
    const s = Math.floor(ms / 1000);
    const two = (n: number) => String(n).padStart(2, "0");
    return `${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
};

type Port = { path: string; friendlyName?: string; pnpId?: string; manufacturer?: string };

const isBluetoothPort = (port: Port) => /BTHENUM|BLUETOOTH/i.test(`${port.pnpId} ${port.friendlyName} ${port.manufacturer}`);

function findAlerts(t: PdmTelemetry): string[] {
    const alerts = PWM_OUTPUTS.filter((o) => o.sw !== null && t.shortToVbat[o.sw])
        .map((o) => `Curto ao +12 V na SW${o.sw! + 1} (${o.pin}, ${o.name}).`);
    if (t.vddaMv < VDDA_MIN_MV || t.vddaMv > VDDA_MAX_MV) alerts.push(`VDDA em ${(t.vddaMv / 1000).toFixed(2)} V, fora de 3,3 V ± 5%.`);
    if (t.mcuTempC > MCU_TEMP_MAX_C) alerts.push(`Chip a ${t.mcuTempC.toFixed(0)} °C.`);
    return alerts;
}

export default function PDMLive() {
    const { projectData } = useProject();
    const [ports, setPorts] = useState<Port[]>([]);
    const [selectedPort, setSelectedPort] = useState("");
    const [status, setStatus] = useState<PdmStatus | null>(null);
    const [telemetry, setTelemetry] = useState<PdmTelemetry | null>(null);

    const fetchPorts = async () => {
        const list: Port[] = (await window.api.listSerial()).filter((port: Port) => !isBluetoothPort(port));
        setPorts(list);
        setSelectedPort((current) => (list.some((p) => p.path === current) ? current : list[0]?.path ?? ""));
        return list.map((p) => p.path);
    };

    useEffect(() => {
        const onStatus = (next: PdmStatus) => {
            setStatus(next);
            if (next.phase === "live" && next.port) setSelectedPort(next.port);
        };
        const removeStatus = window.api.onPdmStatus(onStatus);
        const removeTelemetry = window.api.onPdmTelemetry(setTelemetry);
        fetchPorts();
        window.api.getPdmStatus().then(onStatus);
        return () => {
            removeStatus();
            removeTelemetry();
        };
    }, []);

    // Nome dado na tela Outputs, quando o pino é o mesmo.
    const projectNames = useMemo(() => {
        const outputs = Object.values(projectData?.config?.PDM?.output || {}) as PDMOutput[];
        return new Map(outputs.map((o) => [normalizePin(o.pin), o.nome]));
    }, [projectData]);

    const phase = status?.phase ?? "closed";
    const live = phase === "live";
    const closed = phase === "closed";
    const alerts = live && telemetry ? findAlerts(telemetry) : [];

    return (
        <div className="p-8 space-y-6 text-zinc-100">
            <div className="space-y-2">
                <h1 className="text-3xl font-bold flex items-center gap-3"><Gauge className="text-red-500" /> PDM ao vivo</h1>
                <p className="text-zinc-400">Só leitura: esta tela não liga nem desliga nenhuma saída.</p>
            </div>

            <PdmTabs />

            <div className="panel-elevated p-4 flex flex-wrap items-end gap-3">
                <div className="flex-1 min-w-48">
                    <label htmlFor="pdm-port" className="text-xs text-zinc-400 mb-1 block">Porta COM</label>
                    <select
                        id="pdm-port"
                        className="w-full bg-zinc-950 border border-zinc-800 rounded-md p-2 text-sm outline-none focus:border-red-600"
                        value={selectedPort}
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

            {alerts.length > 0 && (
                <div role="alert" className="rounded-lg border border-red-500/40 bg-red-950/30 p-4 space-y-1">
                    {alerts.map((alert) => (
                        <p key={alert} className="flex items-center gap-2 text-red-300"><AlertTriangle className="h-4 w-4 shrink-0" /> {alert}</p>
                    ))}
                </div>
            )}

            {!telemetry ? (
                <div className="panel-elevated p-12 text-center text-zinc-400">
                    Conecte a PDM pela UART para ver as saídas.
                </div>
            ) : (
                <>
                    {!live && <p className="text-amber-400">Dados parados: estes são os últimos valores recebidos.</p>}
                    <div className={`space-y-6 ${live ? "" : "opacity-40"}`}>
                        <Panel title="Saídas com PWM">
                            <Table>
                                <TableHeader>
                                    <TableRow className="hover:bg-transparent border-white/5">
                                        {["Saída", "Pino", "Comando", "Duty", "Corrente, canais 0 / 1", "Tensão", "Temperatura"].map((title) => (
                                            <TableHead key={title} className="table-header-cell">{title}</TableHead>
                                        ))}
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {PWM_OUTPUTS.map(({ pin, name, sw }) => (
                                        <TableRow key={pin} className="border-white/5">
                                            <TableCell className="font-medium">{projectNames.get(pin) || name}</TableCell>
                                            <TableCell className="font-mono-data text-zinc-400">{pin}</TableCell>
                                            <TableCell><OnOff on={telemetry.duty[pin] > 0} /></TableCell>
                                            <TableCell>
                                                <div className="flex items-center gap-3 font-mono-data">
                                                    <div className="h-2 w-24 bg-zinc-800 rounded-full overflow-hidden">
                                                        <div className="h-full bg-emerald-500" style={{ width: `${telemetry.duty[pin]}%` }} />
                                                    </div>
                                                    {telemetry.duty[pin]}%
                                                </div>
                                            </TableCell>
                                            <TableCell className="font-mono-data">{sw === null ? "sem leitura" : telemetry.swCurrent[sw].join(" / ")}</TableCell>
                                            <TableCell className="font-mono-data">{sw === null ? "" : telemetry.swVoltage[sw]}</TableCell>
                                            <TableCell className="font-mono-data">{sw === null ? "" : telemetry.swTemp[sw]}</TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                            <p className="text-xs text-zinc-400 mt-3">
                                Corrente, tensão e temperatura estão em contagens do ADC (0 a 4095), ainda não em ampères, volts e °C.
                                “Ligada” é o comando da PDM: quem confirma que a carga recebeu energia é a corrente.
                            </p>
                        </Panel>

                        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                            <Panel title="Saídas liga e desliga">
                                {ON_OFF_OUTPUTS.map(({ pin, name }) => (
                                    <Row key={pin} label={`${projectNames.get(pin) || name} (${pin})`}><OnOff on={telemetry.pins[pin]} /></Row>
                                ))}
                            </Panel>
                            <Panel title="Placa">
                                <Row label="VDDA">{(telemetry.vddaMv / 1000).toFixed(3)} V</Row>
                                <Row label="Temperatura do chip">{telemetry.mcuTempC.toFixed(1)} °C</Row>
                                <Row label="Tempo ligada">{formatUptime(telemetry.uptimeMs)}</Row>
                                <Row label="Leituras do ADC1 descartadas">{telemetry.adc1Rejected}</Row>
                                <Row label="Períodos do ADC2 perdidos">{telemetry.adc2Overruns}</Row>
                            </Panel>
                            <Panel title="Comandos recebidos pela CAN">
                                {telemetry.canOut.map((on, i) => (
                                    <Row key={i} label={`Índice ${i}`}><span className="mr-4">PWM {telemetry.canDuty[i]}%</span><OnOff on={on} /></Row>
                                ))}
                            </Panel>
                            <Panel title="Outras leituras">
                                <Row label="SW5, canais 0 a 3 (contagens)">{telemetry.sw5.join(" / ")}</Row>
                                <Row label="SW6, canais 0 a 3 (contagens)">{telemetry.sw6.join(" / ")}</Row>
                                <Row label="Corrente dos sensores (contagens)">{telemetry.sensorCurrent}</Row>
                                {telemetry.spareMv.map((mv, i) => (
                                    <Row key={i} label={`Entrada analógica livre ${i + 1}`}>{(mv / 1000).toFixed(3)} V</Row>
                                ))}
                            </Panel>
                        </div>
                    </div>
                </>
            )}
        </div>
    );
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
    return (
        <section className="panel-elevated p-6">
            <h2 className="text-sm font-semibold text-zinc-400 uppercase tracking-wide mb-3">{title}</h2>
            {children}
        </section>
    );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="flex items-center justify-between gap-4 py-1.5 border-b border-white/5 last:border-0 text-sm">
            <span className="text-zinc-400">{label}</span>
            <span className="font-mono-data">{children}</span>
        </div>
    );
}

function OnOff({ on }: { on: boolean }) {
    return (
        <span className={`inline-block w-24 text-center rounded px-2 py-0.5 text-xs font-semibold ${on ? "bg-emerald-500/20 text-emerald-300" : "bg-zinc-800 text-zinc-400"}`}>
            {on ? "Ligada" : "Desligada"}
        </span>
    );
}
