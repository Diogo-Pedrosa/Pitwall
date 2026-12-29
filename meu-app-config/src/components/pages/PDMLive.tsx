import { useEffect, useMemo, useState, type ReactNode } from "react";
import { AlertTriangle, Gauge } from "lucide-react";
import { PdmTabs } from "@/components/pdm/PdmTabs";
import { OutputTestBar, OutputTestControl, useOutputTest } from "@/components/pdm/OutputTest";
import { PdmConnection, usePdmStatus } from "@/components/pdm/PdmConnection";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ProtectionPanel, protectionAlerts } from "@/components/pdm/ProtectionPanel";
import { useBoardConfig } from "@/context/BoardConfigContext";
import { OUTPUT_PINS } from "../../../electron/pdm/config";
import type { PdmTelemetry } from "../../../electron/pdm/telemetry";
import type { PdmHeartbeat } from "../../../electron/pdm/heartbeat";
import { describeVersion, type FirmwareVersion } from "../../../electron/pdm/version";

// sw: qual das leituras SW1 a SW4 mede a saída, conforme o esquemático.
// channel: índice da saída nos comandos da CAN e do modo de teste. null: não pode ser comandada.
const PWM_OUTPUTS = [
    { pin: "PC8", name: "HighCurrent_2", sw: 0, channel: 5 },
    { pin: "PC6", name: "MediumCurrent_2", sw: 1, channel: 3 },
    { pin: "PC7", name: "HighCurrent_1", sw: 2, channel: 2 },
    { pin: "PB14", name: "BUCK_1", sw: 3, channel: 4 },
    { pin: "PB15", name: "MediumCurrent_1", sw: null, channel: null },
] as const;

const ON_OFF_OUTPUTS = [
    { pin: "PB12", name: "BUCK_2" },
    { pin: "PC12", name: "Relé do alternador" },
    { pin: "PB13", name: "AlwaysOnB13" },
    { pin: "PA8", name: "AlwaysOnA8" },
    { pin: "PA9", name: "AlwaysOnA9" },
    { pin: "PA10", name: "AlwaysOnA10" },
    { pin: "PC11", name: "AlwaysOnC11" },
    { pin: "PC9", name: "AlwaysOnC9" },
] as const;

const VDDA_MIN_MV = 3135; // 3,3 V ± 5%
const VDDA_MAX_MV = 3465;
const MCU_TEMP_MAX_C = 85;

const HEARTBEAT_MS = 1000;
const CAN_102 = { waiting: "ainda não saiu", ok: "saindo", failing: "ninguém confirma" } as const;

const formatUptime = (ms: number) => {
    const s = Math.floor(ms / 1000);
    const two = (n: number) => String(n).padStart(2, "0");
    return `${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
};

function findAlerts(t: PdmTelemetry): string[] {
    const alerts = PWM_OUTPUTS.filter((o) => o.sw !== null && t.shortToVbat[o.sw])
        .map((o) => `Curto ao +12 V na SW${o.sw! + 1} (${o.pin}, ${o.name}).`);
    if (t.vddaMv < VDDA_MIN_MV || t.vddaMv > VDDA_MAX_MV) alerts.push(`VDDA em ${(t.vddaMv / 1000).toFixed(2)} V, fora de 3,3 V ± 5%.`);
    if (t.mcuTempC > MCU_TEMP_MAX_C) alerts.push(`Chip a ${t.mcuTempC.toFixed(0)} °C.`);
    return alerts;
}

export default function PDMLive() {
    const { config, board } = useBoardConfig();
    const status = usePdmStatus();
    const test = useOutputTest();
    const [telemetry, setTelemetry] = useState<PdmTelemetry | null>(null);

    useEffect(() => window.api.onPdmTelemetry(setTelemetry), []);

    // Nome dado na tela Outputs.
    const projectNames = useMemo(() => new Map<string, string>(config?.outputs.map((o, i) => [OUTPUT_PINS[i], o.name])), [config]);

    const live = status?.phase === "live";

    // undefined: ainda lendo. null: a PDM não respondeu ao comando de versão.
    const [firmware, setFirmware] = useState<FirmwareVersion | null | undefined>();
    useEffect(() => {
        if (!live) return;
        let current = true;
        setFirmware(undefined);
        window.api.readPdmVersion().then((version) => current && setFirmware(version));
        return () => { current = false; };
    }, [live]);
    const version = firmware && describeVersion(firmware);

    // null: firmware sem a tarefa vigia, ou ainda sem resposta.
    const [heartbeat, setHeartbeat] = useState<PdmHeartbeat | null>(null);
    useEffect(() => {
        if (!live) return;
        let current = true;
        let timer: ReturnType<typeof setTimeout>;
        const read = async () => {
            const next = await window.api.readPdmHeartbeat();
            if (!current) return;
            setHeartbeat(next);
            timer = setTimeout(read, HEARTBEAT_MS);
        };
        read();
        return () => { current = false; clearTimeout(timer); };
    }, [live]);

    const nameOf = (pin: string) => projectNames.get(pin) || PWM_OUTPUTS.find((o) => o.pin === pin)?.name || pin;
    const stopped = heartbeat?.stopped.map((task) => `Tarefa travada na PDM: ${task}. Ela não reinicia sozinha: com o carro parado, desligue e ligue a PDM.`) ?? [];
    const alerts = live && telemetry ? [...stopped, ...protectionAlerts(telemetry, nameOf), ...findAlerts(telemetry)] : [];

    // Saídas que o painel controla e que a CAN está mandando ligar.
    const canWillTurnOn = PWM_OUTPUTS
        .filter(({ channel }) => channel !== null && channel in test.duty && telemetry && (telemetry.canOut[channel] || telemetry.canDuty[channel] > 0))
        .map(({ pin, name }) => projectNames.get(pin) || name);

    return (
        <div className="p-8 space-y-6 text-zinc-100">
            <div className="space-y-2">
                <h1 className="text-3xl font-bold flex items-center gap-3"><Gauge className="text-red-500" /> PDM ao vivo</h1>
                <p className="text-zinc-400">Estado das saídas, 10 vezes por segundo. Para ligar um atuador daqui, use o modo de teste.</p>
            </div>

            <PdmTabs />

            <PdmConnection status={status} />
            <OutputTestBar test={test} live={live} canWillTurnOn={canWillTurnOn} />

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
                                        {["Saída", "Pino", "Comando", "Duty", "Corrente, canais 0 / 1", "Tensão", "Temperatura", ...(test.active ? ["Painel"] : [])].map((title) => (
                                            <TableHead key={title} className="table-header-cell">{title}</TableHead>
                                        ))}
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {PWM_OUTPUTS.map(({ pin, name, sw, channel }) => (
                                        <TableRow key={pin} className="border-white/5">
                                            <TableCell className="font-medium">{projectNames.get(pin) || name}</TableCell>
                                            <TableCell className="font-mono-data text-zinc-400">{pin}</TableCell>
                                            <TableCell><OnOff on={telemetry.duty[pin] > 0} /></TableCell>
                                            <TableCell>
                                                <div className="flex items-center gap-3 font-mono-data">
                                                    {!test.active && (
                                                        <div className="h-2 w-24 bg-zinc-800 rounded-full overflow-hidden">
                                                            <div className="h-full bg-emerald-500" style={{ width: `${telemetry.duty[pin]}%` }} />
                                                        </div>
                                                    )}
                                                    {telemetry.duty[pin]}%
                                                </div>
                                            </TableCell>
                                            <TableCell className="font-mono-data">{sw === null ? "sem leitura" : telemetry.swCurrent[sw].join(" / ")}</TableCell>
                                            <TableCell className="font-mono-data">{sw === null ? "" : telemetry.swVoltage[sw]}</TableCell>
                                            <TableCell className="font-mono-data">{sw === null ? "" : telemetry.swTemp[sw]}</TableCell>
                                            {test.active && (
                                                <TableCell>
                                                    {channel === null ? "não comandada" : <OutputTestControl test={test} channel={channel} name={projectNames.get(pin) || name} />}
                                                </TableCell>
                                            )}
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                            <p className="text-xs text-zinc-400 mt-3">
                                Corrente, tensão e temperatura estão em contagens do ADC (0 a 4095), e não em ampères, volts e °C.
                                “Ligada” é o comando da PDM: quem confirma que a carga recebeu energia é a corrente.
                            </p>
                        </Panel>

                        <Panel title="Sobrecorrente">
                            <ProtectionPanel telemetry={telemetry} board={board} nameOf={nameOf} live={live} />
                        </Panel>

                        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                            <Panel title="Saídas liga e desliga">
                                {ON_OFF_OUTPUTS.map(({ pin, name }) => (
                                    <Row key={pin} label={`${projectNames.get(pin) || name} (${pin})`}><OnOff on={telemetry.pins[pin]} /></Row>
                                ))}
                            </Panel>
                            <Panel title="Placa">
                                <Row label="Firmware">{version ? version.number : firmware === null ? "sem identificação" : "lendo"}</Row>
                                {version && <Row label="Commit">{version.commit}</Row>}
                                {version && <Row label="Compilado em">{version.date}</Row>}
                                {heartbeat && (
                                    <>
                                        <Row label="Tarefas">
                                            {heartbeat.stopped.length > 0 ? `travada: ${heartbeat.stopped.join(", ")}` : "rodando"}
                                            {heartbeat.stoppedBefore.length > 0 && ` (já travou: ${heartbeat.stoppedBefore.join(", ")})`}
                                        </Row>
                                        <Row label="Mensagem 102 na CAN">{CAN_102[heartbeat.can]}</Row>
                                    </>
                                )}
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
