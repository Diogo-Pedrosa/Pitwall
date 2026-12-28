import { SerialPort } from 'serialport';
import { crc32, encodeFrame, FrameReader, RESPONSE_FLAG } from './protocol';
import {
  CAN_LIST_COMMAND, CanMessage, decodeCanList, decodeOutputTest, encodeOutputTest,
  encodeProtection, OUTPUT_TEST_COMMAND, OutputTestAction, OutputTestDuty, OutputTestResult, PROTECTION_COMMAND, ProtectionAction,
} from './commands';
import {
  BoardConfig, CONFIG_CHUNK, CONFIG_READ_COMMAND, CONFIG_SAVE_COMMAND, CONFIG_SIZE, CONFIG_VERSION,
  CONFIG_WRITE_COMMAND, decodeConfig, decodeSaveResult, encodeConfig, SaveResult,
} from './config';
import { decodeHeartbeat, HEARTBEAT_COMMAND, PdmHeartbeat } from './heartbeat';
import { decodeTelemetry, PdmTelemetry, TELEMETRY_COMMAND } from './telemetry';
import { decodeVersion, FirmwareVersion, VERSION_COMMAND } from './version';

const BAUD_RATE = 115200;
const REQUEST_PERIOD_MS = 1000;  // a PDM para de enviar após 3 s sem pedido
const SILENCE_MS = 1000;         // 10 pacotes seguidos sem chegar
const PROBE_MS = 1500;
const RESPONSE_MS = 300;
const READ_TRIES = 3;           // um byte com ruído não pode virar "firmware antigo"
const SAVE_MS = 3000;            // apagar o setor pode levar meio segundo

export interface PdmStatus {
  // waiting: porta aberta, mas nenhum pacote no último segundo.
  phase: 'closed' | 'searching' | 'waiting' | 'live';
  port: string | null;
  error: string | null;
  packets: number;
  lost: number;
  bad: number;
}

// Conversa com a PDM pela UART. O modo de teste das saídas só vale enquanto a tela repete o
// comando: aqui nada é repetido sozinho, para a saída desligar se a tela travar.
export class PdmLink {
  private status: PdmStatus = { phase: 'closed', port: null, error: null, packets: 0, lost: 0, bad: 0 };
  private port: SerialPort | null = null;
  private timer: NodeJS.Timeout | null = null;
  private attempt = 0;           // muda a cada conectar, procurar ou fechar: cancela o que estava em curso
  private last: { sequence: number; uptimeMs: number } | null = null;
  private lastPacketAt = 0;
  private sequence = 0;
  private readonly waiting = new Map<string, (payload: Buffer | null) => void>();

  constructor(
    private readonly onStatus: (status: PdmStatus) => void,
    private readonly onTelemetry: (telemetry: PdmTelemetry) => void,
    private readonly releasePort: (path: string) => Promise<void>,
  ) {}

  getStatus() {
    return this.status;
  }

  async connect(path: string) {
    const attempt = ++this.attempt;
    await this.closePort();
    if (attempt !== this.attempt) return;
    const error = await this.open(path, attempt, 'waiting');
    if (error && attempt === this.attempt) this.update({ phase: 'closed', port: null, error });
  }

  // Pede telemetria em cada porta. Quem responder certo é a PDM.
  async search(paths: string[]) {
    const attempt = ++this.attempt;
    await this.closePort();
    for (const path of paths) {
      if (attempt !== this.attempt) return;
      this.update({ phase: 'searching', port: path, error: null });
      if (await this.open(path, attempt, 'searching')) continue;
      const end = Date.now() + PROBE_MS;
      while (attempt === this.attempt && this.port && this.status.phase === 'searching' && Date.now() < end) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      if (attempt !== this.attempt || this.status.phase === 'live') return;
      await this.closePort();
    }
    if (attempt === this.attempt) {
      this.update({ phase: 'closed', port: null, error: 'Nenhuma porta respondeu como PDM.' });
    }
  }

  async close() {
    this.attempt++;
    await this.closePort();
    this.update({ phase: 'closed', port: null, error: null });
  }

  async outputTest(action: OutputTestAction, duty: OutputTestDuty): Promise<OutputTestResult> {
    const payload = await this.request(OUTPUT_TEST_COMMAND, encodeOutputTest(action, duty));
    return payload ? decodeOutputTest(payload) : 'noResponse';
  }

  // false: a PDM não respondeu ou recusou.
  async protection(action: ProtectionAction, outputs: number[]): Promise<boolean> {
    const payload = await this.request(PROTECTION_COMMAND, encodeProtection(action, outputs));
    return payload?.[0] === 0;
  }

  // null: a PDM não respondeu.
  async canList(): Promise<{ full: boolean; messages: CanMessage[] } | null> {
    const messages: CanMessage[] = [];
    for (;;) {
      const payload = await this.request(CAN_LIST_COMMAND, Buffer.from([messages.length]));
      if (!payload) return null;
      const page = decodeCanList(payload);
      messages.push(...page.messages);
      if (page.messages.length === 0 || messages.length >= page.total) return { full: page.full, messages };
    }
  }

  // null: firmware anterior ao comando de versão, que ignora o pedido.
  async readVersion(): Promise<FirmwareVersion | null> {
    const payload = await this.ask(VERSION_COMMAND);
    return payload && decodeVersion(payload);
  }

  // null: firmware sem a tarefa vigia, ou a PDM não respondeu.
  async readHeartbeat(): Promise<PdmHeartbeat | null> {
    const payload = await this.ask(HEARTBEAT_COMMAND);
    return payload && decodeHeartbeat(payload);
  }

  private async ask(command: number): Promise<Buffer | null> {
    for (let i = 0; i < READ_TRIES; i++) {
      const payload = await this.request(command, Buffer.alloc(0));
      if (payload) return payload;
    }
    return null;
  }

  // null: a PDM não respondeu, ou o firmware não tem configuração.
  async readConfig(): Promise<BoardConfig | null> {
    const image = await this.readImage();
    return image && decodeConfig(image);
  }

  // Grava na Flash da PDM, que passa a usar a configuração na hora. Depois lê de volta e compara.
  async saveConfig(config: BoardConfig): Promise<SaveResult> {
    const image = encodeConfig(config);
    for (let at = 0; at < CONFIG_SIZE; at += CONFIG_CHUNK) {
      const chunk = Buffer.alloc(2);
      chunk.writeUInt16LE(at);
      const response = await this.request(CONFIG_WRITE_COMMAND, Buffer.concat([chunk, image.subarray(at, at + CONFIG_CHUNK)]));
      if (!response) return { ok: false, reason: 'noResponse' };
      if (response[0] !== 0) return { ok: false, reason: 'unsupported' };
    }
    const save = Buffer.alloc(7);
    save[0] = CONFIG_VERSION;
    save.writeUInt16LE(CONFIG_SIZE, 1);
    save.writeUInt32LE(crc32(image), 3);
    const response = await this.request(CONFIG_SAVE_COMMAND, save, SAVE_MS);
    if (!response) return { ok: false, reason: 'noResponse' };
    const result = decodeSaveResult(response, config);
    if (!result.ok) return result;
    return (await this.readImage())?.equals(image) ? result : { ok: false, reason: 'transfer' };
  }

  private async readImage(): Promise<Buffer | null> {
    const chunks: Buffer[] = [];
    for (let at = 0; at < CONFIG_SIZE; at += CONFIG_CHUNK) {
      const offset = Buffer.alloc(2);
      offset.writeUInt16LE(at);
      const p = await this.request(CONFIG_READ_COMMAND, offset);
      if (!p) return null;
      if (p[1] !== CONFIG_VERSION || p.readUInt16LE(2) !== CONFIG_SIZE) {
        throw new Error(`A PDM usa a versão ${p[1]} da configuração. Este Pitwall lê a versão ${CONFIG_VERSION}.`);
      }
      chunks.push(p.subarray(8));
      if (at + CONFIG_CHUNK >= CONFIG_SIZE && crc32(Buffer.concat(chunks)) !== p.readUInt32LE(4)) return null;
    }
    return Buffer.concat(chunks);
  }

  private request(command: number, payload: Buffer, timeoutMs = RESPONSE_MS): Promise<Buffer | null> {
    if (!this.port) return Promise.resolve(null);
    const sequence = this.send(command, payload);
    const key = `${command}:${sequence}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.waiting.get(key)?.(null), timeoutMs);
      this.waiting.set(key, (response) => {
        clearTimeout(timer);
        this.waiting.delete(key);
        resolve(response);
      });
    });
  }

  private send(command: number, payload?: Buffer): number {
    const sequence = this.sequence;
    this.sequence = (sequence + 1) & 0xffff;
    this.port?.write(encodeFrame(command, sequence, payload));
    return sequence;
  }

  private async open(path: string, attempt: number, phase: PdmStatus['phase']): Promise<string | null> {
    await this.releasePort(path);
    const port = new SerialPort({ path, baudRate: BAUD_RATE, autoOpen: false });
    const error = await new Promise<Error | null>((resolve) => port.open(resolve));
    if (error) {
      return /access denied/i.test(error.message)
        ? `${path} está em uso por outro programa.`
        : `Não foi possível abrir ${path}: ${error.message}`;
    }
    // Joga fora o que sobrou de uma conexão anterior: contaria como pacote perdido.
    await new Promise<void>((resolve) => port.flush(() => resolve()));
    if (attempt !== this.attempt) {
      await new Promise<void>((resolve) => port.close(() => resolve()));
      return null;
    }

    const reader = new FrameReader();
    this.port = port;
    this.last = null;
    this.update({ phase, port: path, error: null, packets: 0, lost: 0, bad: 0 });
    port.on('data', (data: Buffer) => this.receive(reader, data));
    port.on('error', (err) => this.lostPort(port, err.message));
    port.on('close', () => this.lostPort(port, 'A porta serial foi desconectada.'));

    let nextRequest = 0;
    const tick = () => {
      const now = Date.now();
      if (now >= nextRequest) {
        this.send(TELEMETRY_COMMAND);
        nextRequest = now + REQUEST_PERIOD_MS;
      }
      if (this.status.phase === 'live' && now - this.lastPacketAt > SILENCE_MS) this.update({ phase: 'waiting' });
    };
    tick();
    this.timer = setInterval(tick, 200);
    return null;
  }

  private receive(reader: FrameReader, data: Buffer) {
    for (const frame of reader.feed(data)) {
      this.waiting.get(`${frame.command & ~RESPONSE_FLAG}:${frame.sequence}`)?.(frame.payload);
      if (frame.command !== (TELEMETRY_COMMAND | RESPONSE_FLAG)) continue;
      let telemetry: PdmTelemetry;
      try {
        telemetry = decodeTelemetry(frame.payload);
      } catch (error) {
        const message = (error as Error).message;
        if (message !== this.status.error) this.update({ error: message });
        continue;
      }
      // Se a PDM reiniciou, a sequência volta a 0 e o salto não é perda.
      const sameRun = this.last && telemetry.uptimeMs >= this.last.uptimeMs;
      const lost = sameRun ? (frame.sequence - this.last!.sequence - 1) & 0xffff : 0;
      this.last = { sequence: frame.sequence, uptimeMs: telemetry.uptimeMs };
      this.lastPacketAt = Date.now();
      this.update({
        phase: 'live', error: null, bad: reader.bad,
        packets: this.status.packets + 1, lost: this.status.lost + lost,
      });
      this.onTelemetry(telemetry);
    }
  }

  private lostPort(port: SerialPort, message: string) {
    if (port !== this.port) return;
    void this.closePort();
    // Durante a busca, search() segue para a próxima porta.
    if (this.status.phase !== 'searching') this.update({ phase: 'closed', port: null, error: message });
  }

  private async closePort() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const port = this.port;
    this.port = null;
    if (port?.isOpen) await new Promise<void>((resolve) => port.close(() => resolve()));
  }

  private update(change: Partial<PdmStatus>) {
    this.status = { ...this.status, ...change };
    this.onStatus(this.status);
  }
}
