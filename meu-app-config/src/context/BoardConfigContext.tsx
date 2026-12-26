import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import toast from "react-hot-toast";
import { usePdmStatus } from "@/components/pdm/PdmConnection";
import { useProject } from "@/context/ProjectContext";
import { errorText, sameConfig } from "@/lib/pdmConfig";
import type { PdmStatus } from "../../electron/pdm/link";
import { upgradeConfig, type BoardConfig, type SaveResult } from "../../electron/pdm/config";

interface BoardConfigValue {
  config: BoardConfig | null;           // a do projeto, que as telas editam
  setConfig: (config: BoardConfig) => void;
  board: BoardConfig | null;            // a que está na PDM; null sem conexão
  readError: string | null;
  status: PdmStatus | null;
  saving: boolean;
  save: () => Promise<void>;
}

const SAVE_ERRORS: Record<Exclude<Extract<SaveResult, { ok: false }>["reason"], "invalid">, string> = {
  outputActive: "A PDM não gravou porque há uma saída ligada. Desligue as saídas e tente de novo.",
  flash: "A PDM não conseguiu gravar na Flash. Tente de novo.",
  transfer: "A configuração não foi conferida. Veja abaixo o que ficou na PDM e tente de novo.",
  unsupported: "O firmware da PDM usa outra versão da configuração.",
  noResponse: "A PDM não respondeu. Veja abaixo o que ficou nela e tente de novo.",
};

const Context = createContext<BoardConfigValue | undefined>(undefined);

// Lê a configuração sempre que a PDM conecta, em qualquer tela.
export function BoardConfigProvider({ children }: { children: ReactNode }) {
  const { projectData, setProjectData } = useProject();
  const status = usePdmStatus();
  const live = status?.phase === "live";
  const [board, setBoard] = useState<BoardConfig | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const saved: BoardConfig | undefined = projectData?.config?.PDM?.board;
  const config = useMemo(() => (saved ? upgradeConfig(saved) : null), [saved]);
  const configRef = useRef(config);
  configRef.current = config;

  const setConfig = useCallback((next: BoardConfig) => {
    if (!projectData) return;
    const { config: all } = projectData;
    setProjectData({ ...projectData, config: { ...all, PDM: { ...all?.PDM, board: next } } });
  }, [projectData, setProjectData]);

  const read = useCallback(async () => {
    try {
      const next = await window.api.readPdmConfig();
      setReadError(next ? null : "A PDM não enviou a configuração. O firmware pode ser antigo.");
      return next;
    } catch (error) {
      setReadError(errorText(error));
      return null;
    }
  }, []);

  useEffect(() => {
    setBoard(null);
    setReadError(null);
    if (!live) return;
    let stopped = false;
    read().then((next) => {
      if (stopped) return;
      setBoard(next);
      const current = configRef.current;
      if (next && current && !sameConfig(next, current)) toast("A configuração da PDM é diferente da do projeto. Veja na aba Outputs.");
    });
    return () => {
      stopped = true;
    };
  }, [live, read]);

  // Projeto sem configuração da PDM: usa a da placa.
  useEffect(() => {
    if (board && projectData && !config) {
      setConfig(board);
      toast.success("Configuração puxada da PDM");
    }
  }, [board, projectData, config, setConfig]);

  const save = async () => {
    if (!config) return;
    setSaving(true);
    try {
      const result = await window.api.savePdmConfig(config);
      const next = await read();
      if (result.ok && next) {
        setConfig(next); // a PDM guarda números com menos casas
        toast.success("Configuração gravada na PDM");
      } else if (!result.ok) {
        toast.error(result.reason === "invalid" ? `A PDM recusou: ${result.item} está errado.` : SAVE_ERRORS[result.reason], { duration: 8000 });
      }
      setBoard(next);
    } catch {
      toast.error("Não foi possível gravar na PDM.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Context.Provider value={{ config, setConfig, board, readError, status, saving, save }}>
      {children}
    </Context.Provider>
  );
}

export function useBoardConfig() {
  const context = useContext(Context);
  if (!context) throw new Error("useBoardConfig deve ser usado dentro de um BoardConfigProvider");
  return context;
}
