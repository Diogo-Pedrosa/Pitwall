import { useMemo, useState } from "react";
import toast from "react-hot-toast";
import { CheckCircle2, Download, FolderOpen, Save, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
    AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
    AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PdmConnection } from "@/components/pdm/PdmConnection";
import { useBoardConfig } from "@/context/BoardConfigContext";
import { errorText, findErrors, listDifferences, sameConfig } from "@/lib/pdmConfig";
import defaultConfig from "@/components/data/pdm-f722-default.json";
import type { BoardConfig } from "../../../electron/pdm/config";

const today = () => new Date().toLocaleDateString("sv-SE"); // AAAA-MM-DD

// Conexão, diferenças entre o projeto e a PDM, e gravação. Usada nas telas que editam a configuração.
export function PdmConfigBar() {
    const { config, setConfig, board, readError, status, saving, save } = useBoardConfig();
    // Configuração que vai entrar no lugar da do projeto, se a pessoa confirmar.
    const [replacing, setReplacing] = useState<{ from: string; config: BoardConfig } | null>(null);
    const [confirmingSave, setConfirmingSave] = useState(false);
    const errors = useMemo(() => (config ? findErrors(config) : []), [config]);
    const differences = useMemo(() => (config && board ? listDifferences(config, board) : []), [config, board]);
    const same = Boolean(config && board && sameConfig(config, board));
    const live = status?.phase === "live";

    const saveVersion = async () => {
        try {
            const name = config && await window.api.savePdmVersion(config, `pdm-${today()}.json`);
            if (name) toast.success(`Versão salva em ${name}`);
        } catch {
            toast.error("Não foi possível salvar o arquivo.");
        }
    };

    const openVersion = async () => {
        try {
            const version = await window.api.openPdmVersion();
            if (!version) return;
            const problems = findErrors(version.config);
            if (problems.length > 0) toast.error(`${version.name}: ${problems[0]}`, { duration: 8000 });
            else if (config && sameConfig(config, version.config)) toast(`O projeto já está igual a ${version.name}.`);
            else if (config) setReplacing({ from: version.name, config: version.config });
            else setConfig(version.config);
        } catch (error) {
            toast.error(errorText(error), { duration: 8000 });
        }
    };

    return (
        <div className="space-y-4">
            <PdmConnection status={status} />

            <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" onClick={saveVersion} disabled={!config || errors.length > 0}>
                    <Save className="mr-2 h-4 w-4" /> Salvar versão
                </Button>
                <Button variant="outline" onClick={openVersion} disabled={saving}>
                    <FolderOpen className="mr-2 h-4 w-4" /> Abrir versão
                </Button>
                <p className="text-sm text-zinc-400">Guarda a configuração da PDM em um arquivo. Abrir uma versão muda só o projeto, não a placa.</p>
            </div>

            {!config && (
                <div className="panel-elevated p-8 text-center space-y-4 text-zinc-400">
                    <p>Este projeto ainda não tem a configuração da PDM. Conecte a placa para puxar a dela.</p>
                    <Button variant="outline" onClick={() => setConfig(defaultConfig as BoardConfig)}>Começar pela configuração padrão</Button>
                </div>
            )}

            {config && (
                <div className={`panel-elevated p-4 space-y-3 ${board && !same ? "border-amber-500/60" : ""}`}>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <p className="text-sm flex items-center gap-2" role="status">
                            {same && <CheckCircle2 className="h-4 w-4 text-emerald-500" />}
                            {same ? "O projeto está igual à PDM."
                                : board ? "O projeto está diferente da PDM. Qual usar?"
                                    : readError ?? (live ? "Lendo a configuração da PDM..." : "Conecte a PDM para comparar e gravar. As mudanças ficam salvas no projeto.")}
                        </p>
                        {board && !same && (
                            <div className="flex gap-2">
                                <Button variant="outline" onClick={() => setReplacing({ from: "PDM", config: board })} disabled={saving}>
                                    <Download className="mr-2 h-4 w-4" /> Usar a da PDM
                                </Button>
                                <Button onClick={() => setConfirmingSave(true)} disabled={saving || errors.length > 0} className="bg-green-600 hover:bg-green-700">
                                    <Upload className="mr-2 h-4 w-4" /> {saving ? "Gravando..." : "Gravar na PDM"}
                                </Button>
                            </div>
                        )}
                    </div>
                    {errors.length > 0 && (
                        <ul role="alert" className="text-sm text-red-400 space-y-1">
                            {errors.map((error, i) => <li key={i}>{error}</li>)}
                        </ul>
                    )}
                    {differences.length > 0 && (
                        <div className="max-h-72 overflow-y-auto">
                            <Table>
                                <TableHeader>
                                    <TableRow className="hover:bg-transparent border-white/5">
                                        {["Item", "No projeto", "Na PDM"].map((title) => <TableHead key={title} className="table-header-cell">{title}</TableHead>)}
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {differences.map(({ item, project, board }) => (
                                        <TableRow key={item} className="border-white/5">
                                            <TableCell className="whitespace-nowrap">{item}</TableCell>
                                            <TableCell className="text-zinc-100">{project}</TableCell>
                                            <TableCell className="text-zinc-400">{board}</TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                        </div>
                    )}
                </div>
            )}

            <AlertDialog open={confirmingSave} onOpenChange={setConfirmingSave}>
                <AlertDialogContent className="bg-zinc-900 border-amber-500/60">
                    <AlertDialogHeader>
                        <AlertDialogTitle className="text-amber-400">Muito cuidado ao gravar na PDM</AlertDialogTitle>
                        <AlertDialogDescription asChild>
                            <div className="text-zinc-300 space-y-3">
                                <p>A configuração vale na hora e continua depois de desligar. Se a condição de uma saída já for verdadeira, <strong>ela liga assim que gravar</strong>.</p>
                                <ul className="list-disc pl-5 space-y-1">
                                    <li>Motor desligado e carro parado.</li>
                                    <li>Ninguém perto dos atuadores.</li>
                                    <li>Confira na tabela de diferenças o que vai mudar.</li>
                                    <li>Não tire o cabo nem a alimentação até terminar.</li>
                                </ul>
                            </div>
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel className="bg-zinc-800 border-white/10 text-zinc-300 hover:bg-zinc-700">Cancelar</AlertDialogCancel>
                        <AlertDialogAction onClick={save} className="bg-amber-600 hover:bg-amber-700 text-white">Conferi, gravar</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            {replacing && (
                <AlertDialog open onOpenChange={() => setReplacing(null)}>
                    <AlertDialogContent className="bg-zinc-900 border-white/10">
                        <AlertDialogHeader>
                            <AlertDialogTitle className="text-zinc-100">{replacing.from === "PDM" ? "Usar a configuração da PDM?" : `Abrir ${replacing.from}?`}</AlertDialogTitle>
                            <AlertDialogDescription className="text-zinc-400">
                                A configuração do projeto será trocada pela {replacing.from === "PDM" ? "da placa" : "deste arquivo"}. O que só está no projeto se perde: para guardar, cancele e use Salvar versão.
                            </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                            <AlertDialogCancel className="bg-zinc-800 border-white/10 text-zinc-300 hover:bg-zinc-700">Cancelar</AlertDialogCancel>
                            <AlertDialogAction onClick={() => setConfig(replacing.config)} className="bg-red-600 hover:bg-red-700 text-white">{replacing.from === "PDM" ? "Usar a da PDM" : "Trocar pela do arquivo"}</AlertDialogAction>
                        </AlertDialogFooter>
                    </AlertDialogContent>
                </AlertDialog>
            )}
        </div>
    );
}
