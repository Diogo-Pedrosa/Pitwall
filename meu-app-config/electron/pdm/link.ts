import { SerialPort } from 'serialport';
import { encodeFrame, FrameReader, RESPONSE_FLAG } from './protocol';
import {
  CAN_LIST_COMMAND, CanMessage, decodeCanList, decodeOutputTest, encodeOutputTest,
  OUTPUT_TEST_COMMAND, OutputTestAction, OutputTestDuty, OutputTestResult,
} from './commands';
import { decodeTelemetry, PdmTelemetry, TELEMETRY_COMMAND } from './telemetry';

const BAUD_RATE = 115200;
const REQUEST_PERIOD_MS = 1000;  // a PDM para de enviar após 3 s sem pedido
const SILENCE_MS = 1000;         // 10 pacotes seguidos sem chegar
const PROBE_MS = 1500;
const RESPONSE_MS = 300;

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

  private request(command: number, payload: Buffer): Promise<Buffer | null> {
    if (!this.port) return Promise.resolve(null);
    const sequence = this.send(command, payload);
    const key = `${command}:${sequence}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.waiting.get(key)?.(null), RESPONSE_MS);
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
