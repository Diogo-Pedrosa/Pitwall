// Identificação do firmware da PDM. A tabela dos campos está em Uart/README.md, no repositório da PDM.

export const VERSION_COMMAND = 0x18;
const PACKET_FORMAT = 1;
const PACKET_SIZE = 27;        // um firmware mais novo pode acrescentar campos no fim

export interface FirmwareVersion {
  number: string;              // "1.0.0"
  commit: string | null;       // null: compilado sem o git, como no CubeIDE
  modified: boolean;           // compilado com mudanças que não estavam no commit
  simulated: boolean;          // firmware de teste, com corrente simulada
  date: string;                // "2026-12-28"
}

// null: resposta que este Pitwall não entende.
export function decodeVersion(p: Buffer): FirmwareVersion | null {
  if (p.length < PACKET_SIZE || p[0] !== PACKET_FORMAT) return null;
  return {
    number: `${p[1]}.${p[2]}.${p[3]}`,
    modified: (p[4] & 1) !== 0,
    simulated: (p[4] & 2) !== 0,
    date: p.toString('latin1', 5, 15),
    commit: p.toString('latin1', 15, 27).replace(/\0+$/, '') || null,
  };
}

export function describeVersion(v: FirmwareVersion) {
  return {
    number: v.number + (v.simulated ? ' (teste, corrente simulada)' : ''),
    commit: (v.commit ?? 'sem commit') + (v.modified ? ' + mudanças sem commit' : ''),
    date: v.date.split('-').reverse().join('/'),
  };
}
