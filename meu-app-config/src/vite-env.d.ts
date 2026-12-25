/// <reference types="vite/client" />
// Tipagem para o TypeScript entender nossa ponte

declare global {
  interface Window {
    api: {
      openFile: () => Promise<{ filePath: string; content: string } | null>;
      saveFile: (path: string, content: string) => Promise<{ success: boolean }>;
      saveFileDialog: (content: string) => Promise<{ success: boolean; filePath?: string } | null>;

      // Serial API
      listSerial: () => Promise<any[]>;
      openSerial: (path: string, baudRate?: number) => Promise<{ success: boolean; error?: string }>;
      writeSerial: (data: string) => Promise<{ success: boolean; error?: string }>;
      closeSerial: () => Promise<{ success: boolean }>;
      onSerialData: (callback: (data: string) => void) => (() => void);
      onSerialError: (callback: (error: string) => void) => (() => void);
      onSerialDisconnected: (callback: () => void) => (() => void);
      removeAllSerialListeners: () => void;

      // PDM ao vivo (só leitura)
      getPdmStatus: () => Promise<import('../electron/pdm/link').PdmStatus>;
      connectPdm: (path: string) => Promise<void>;
      searchPdm: (paths: string[]) => Promise<void>;
      disconnectPdm: () => Promise<void>;
      onPdmStatus: (callback: (status: import('../electron/pdm/link').PdmStatus) => void) => (() => void);
      onPdmTelemetry: (callback: (telemetry: import('../electron/pdm/telemetry').PdmTelemetry) => void) => (() => void);
    };
  }
  interface ProjectData {
    path: string;
    content: string;
    [key: string]: any; // Isso permite acessar projectData["qualquer_coisa"]
  }
}

export { };