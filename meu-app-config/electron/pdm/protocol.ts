// Quadros da UART da PDM, os mesmos do bootloader:
// AA 55 | versão | comando | sequência (2) | tamanho (2) | dados | CRC32 (4), little-endian.

export const RESPONSE_FLAG = 0x80;
const HEADER_SIZE = 8;
const CRC_SIZE = 4;
const MAX_PAYLOAD = 256;
const PROTOCOL_VERSION = 1;
const MARKER = Buffer.from([0xaa, 0x55]);

export interface Frame {
  command: number;
  sequence: number;
  payload: Buffer;
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
  return n >>> 0;
});

export function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export function encodeFrame(command: number, sequence: number, payload: Buffer = Buffer.alloc(0)): Buffer {
  const frame = Buffer.alloc(HEADER_SIZE + payload.length + CRC_SIZE);
  MARKER.copy(frame);
  frame.writeUInt8(PROTOCOL_VERSION, 2);
  frame.writeUInt8(command, 3);
  frame.writeUInt16LE(sequence, 4);
  frame.writeUInt16LE(payload.length, 6);
  payload.copy(frame, HEADER_SIZE);
  // O CRC não cobre o marcador AA 55.
  frame.writeUInt32LE(crc32(frame.subarray(2, -CRC_SIZE)), frame.length - CRC_SIZE);
  return frame;
}

// Separa os quadros válidos do fluxo de bytes e conta os que falharam.
export class FrameReader {
  bad = 0;
  private buffer: Buffer = Buffer.alloc(0);

  feed(data: Buffer): Frame[] {
    this.buffer = Buffer.concat([this.buffer, data]);
    const frames: Frame[] = [];
    for (;;) {
      const start = this.buffer.indexOf(MARKER);
      if (start < 0) {
        // O último byte pode ser a primeira metade do marcador.
        const keep = this.buffer.at(-1) === MARKER[0] ? 1 : 0;
        this.buffer = this.buffer.subarray(this.buffer.length - keep);
        return frames;
      }
      this.buffer = this.buffer.subarray(start);
      if (this.buffer.length < HEADER_SIZE) return frames;

      const length = this.buffer.readUInt16LE(6);
      if (this.buffer[2] !== PROTOCOL_VERSION || length > MAX_PAYLOAD) {
        this.skipMarker();
        continue;
      }
      const size = HEADER_SIZE + length + CRC_SIZE;
      if (this.buffer.length < size) return frames;
      if (crc32(this.buffer.subarray(2, size - CRC_SIZE)) !== this.buffer.readUInt32LE(size - CRC_SIZE)) {
        this.skipMarker();
        continue;
      }
      frames.push({
        command: this.buffer[3],
        sequence: this.buffer.readUInt16LE(4),
        payload: Buffer.from(this.buffer.subarray(HEADER_SIZE, size - CRC_SIZE)),
      });
      this.buffer = this.buffer.subarray(size);
    }
  }

  private skipMarker() {
    this.bad++;
    this.buffer = this.buffer.subarray(MARKER.length);
  }
}
