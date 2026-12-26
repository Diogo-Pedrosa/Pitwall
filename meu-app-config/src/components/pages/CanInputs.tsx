import { useState } from "react";
import { Plus, Radio, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PdmConfigBar } from "@/components/pdm/PdmConfigBar";
import { NumberField, SelectField, TextField } from "@/components/pdm/PdmFields";
import { PdmTabs } from "@/components/pdm/PdmTabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useBoardConfig } from "@/context/BoardConfigContext";
import { inputUsers, MEGASQUIRT_SIGNALS, signalPlace, TYPE_LABELS } from "@/lib/pdmConfig";
import { MAX_INPUTS, type BoardInput } from "../../../electron/pdm/config";

const BLANK: BoardInput = { name: "Novo", id: 1520, extended: false, type: "uint8", byte: 0, bit: 0, scale: 1, offset: 0 };

export default function CanInputs() {
    const { config, setConfig } = useBoardConfig();
    const [template, setTemplate] = useState("blank");

    const used = config?.inputs.filter(Boolean).length ?? 0;
    const setInput = (index: number, input: BoardInput | null) =>
        config && setConfig({ ...config, inputs: config.inputs.map((current, i) => (i === index ? input : current)) });
    const add = () => config && setInput(config.inputs.indexOf(null), template === "blank" ? BLANK : MEGASQUIRT_SIGNALS[Number(template)]);

    const options: Record<string, string> = { blank: "Em branco" };
    MEGASQUIRT_SIGNALS.forEach((signal, i) => { options[`${i}`] = `${signal.name} (${signalPlace(signal)})`; });

    return (
        <div className="p-8 space-y-6 text-zinc-100">
            <div className="space-y-2">
                <h1 className="text-3xl font-bold flex items-center gap-3"><Radio className="text-red-500" /> CAN Inputs</h1>
                <p className="text-zinc-400">Valores que a PDM lê da CAN. Eles aparecem na lista de cada saída, na aba Outputs.</p>
            </div>
            <PdmTabs />
            <PdmConfigBar />

            {config && (
                <section className="panel-elevated p-6 space-y-4">
                    <div className="flex flex-wrap items-center gap-3">
                        <SelectField label="Valor a adicionar" value={template} options={options} onChange={setTemplate} className="w-80" />
                        <Button onClick={add} disabled={used >= MAX_INPUTS}><Plus className="mr-2 h-4 w-4" /> Adicionar</Button>
                        <span className="text-sm text-zinc-400">{used} de {MAX_INPUTS}. A lista é da Megasquirt com ID inicial 1520.</span>
                    </div>
                    <Table>
                        <TableHeader>
                            <TableRow className="hover:bg-transparent border-white/5">
                                {["Nome", "CAN ID", "Tipo", "Byte", "Bit", "Escala", "Offset", "Usado por", ""].map((title) => <TableHead key={title} className="table-header-cell px-1.5">{title}</TableHead>)}
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {config.inputs.map((input, i) => {
                                if (!input) return null;
                                const users = inputUsers(config, i);
                                const change = (part: Partial<BoardInput>) => setInput(i, { ...input, ...part });
                                return (
                                    <TableRow key={i} className="border-white/5">
                                        <TableCell className="px-1.5"><TextField label="Nome" value={input.name} onChange={(name) => change({ name })} className="w-44" /></TableCell>
                                        <TableCell className="px-1.5"><NumberField label="CAN ID" value={input.id} onChange={(id) => change({ id, extended: id > 0x7ff })} className="w-20" /></TableCell>
                                        <TableCell className="px-1.5"><SelectField label="Tipo" value={input.type} options={TYPE_LABELS} className="w-36" onChange={(type) => change({ type })} /></TableCell>
                                        <TableCell className="px-1.5"><NumberField label="Byte" value={input.byte} onChange={(byte) => change({ byte })} className="w-12" /></TableCell>
                                        <TableCell className="px-1.5">{input.type === "bit" && <NumberField label="Bit" value={input.bit} onChange={(bit) => change({ bit })} className="w-12" />}</TableCell>
                                        <TableCell className="px-1.5"><NumberField label="Escala" value={input.scale} onChange={(scale) => change({ scale })} className="w-24" /></TableCell>
                                        <TableCell className="px-1.5"><NumberField label="Offset" value={input.offset} onChange={(offset) => change({ offset })} className="w-24" /></TableCell>
                                        <TableCell className="px-1.5 text-sm text-zinc-400">{users.join(", ")}</TableCell>
                                        <TableCell className="px-1.5">
                                            <Button
                                                variant="ghost" size="icon" aria-label={`Remover ${input.name}`} disabled={users.length > 0}
                                                title={users.length > 0 ? "Está em uso. Troque antes na aba Outputs." : "Remover"} onClick={() => setInput(i, null)}
                                            >
                                                <Trash2 className="h-4 w-4" />
                                            </Button>
                                        </TableCell>
                                    </TableRow>
                                );
                            })}
                        </TableBody>
                    </Table>
                </section>
            )}
        </div>
    );
}
