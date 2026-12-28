// Aviso de tarefa travada. A tabela dos campos está em Uart/README.md, no repositório da PDM.

export const HEARTBEAT_COMMAND = 0x19;
const PACKET_FORMAT = 1;
const PACKET_SIZE = 4;         // um firmware mais novo pode acrescentar campos no fim

// Na ordem dos bits da PDM.
export const TASKS = ['saídas', 'servos', 'leitura de corrente'] as const;
const CAN_STATES = ['waiting', 'ok', 'failing'] as const;

export interface PdmHeartbeat {
  stopped: string[];           // paradas agora
  stoppedBefore: string[];     // voltaram, mas já pararam desde que a PDM ligou
  can: (typeof CAN_STATES)[number]; // a mensagem 102 está saindo?
}

const names = (mask: number) => TASKS.filter((_, bit) => mask & (1 << bit));

// null: resposta que este Pitwall não entende.
export function decodeHeartbeat(p: Buffer): PdmHeartbeat | null {
  if (p.length < PACKET_SIZE || p[0] !== PACKET_FORMAT || !CAN_STATES[p[3]]) return null;
  return { stopped: names(p[1]), stoppedBefore: names(p[2] & ~p[1]), can: CAN_STATES[p[3]] };
}
