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

      // PDM ao vivo
      getPdmStatus: () => Promise<import('../electron/pdm/link').PdmStatus>;
      connectPdm: (path: string) => Promise<void>;
      searchPdm: (paths: string[]) => Promise<void>;
      pdmOutputTest: (action: import('../electron/pdm/commands').OutputTestAction, duty: import('../electron/pdm/commands').OutputTestDuty) => Promise<import('../electron/pdm/commands').OutputTestResult>;
      pdmProtection: (action: import('../electron/pdm/commands').ProtectionAction, outputs: number[]) => Promise<boolean>;
      getPdmCanList: () => Promise<{ full: boolean; messages: import('../electron/pdm/commands').CanMessage[] } | null>;
      readPdmVersion: () => Promise<import('../electron/pdm/version').FirmwareVersion | null>;
      readPdmHeartbeat: () => Promise<import('../electron/pdm/heartbeat').PdmHeartbeat | null>;
      readPdmConfig: () => Promise<import('../electron/pdm/config').BoardConfig | null>;
      savePdmConfig: (config: import('../electron/pdm/config').BoardConfig) => Promise<import('../electron/pdm/config').SaveResult>;
      savePdmVersion: (config: import('../electron/pdm/config').BoardConfig, name: string) => Promise<string | null>;
      openPdmVersion: () => Promise<{ name: string; config: import('../electron/pdm/config').BoardConfig } | null>;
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