# PDM no Pitwall

O Pitwall mostra a PDM ao vivo, testa as saídas, lista as mensagens CAN e muda a configuração gravada na
placa. O lado do firmware está em `Docs/ARQUITETURA.md`, no
[repositório da PDM](https://github.com/Formula-CEFAST/PDM_16_STM32F722_Rtos/blob/Config/Docs/ARQUITETURA.md).

Para ligar outro módulo ao Pitwall, como a MAQ, siga o
[guia](https://github.com/Formula-CEFAST/PDM_16_STM32F722_Rtos/blob/Config/Docs/GUIA_OUTRO_MODULO.md).

## As abas

| Aba | O que faz |
| --- | --- |
| Outputs | O que liga cada saída: condições, duty, soft start e sobrecorrente. Também as AlwaysOn, os servos e o ESC |
| Inputs | Tela original, não conversa com a PDM |
| CAN Inputs | Os valores que a PDM lê da CAN: ID, byte, tipo e escala |
| Ao vivo | Estado das saídas e da sobrecorrente 10 vezes por segundo, e o modo de teste |
| CAN ao vivo | A última mensagem recebida de cada ID, até 32 |

![Aba Outputs com uma diferença entre o projeto e a PDM](img/pdm-outputs.png)

![Aba CAN Inputs](img/pdm-can-inputs.png)

## Mudar a configuração

1. Conecte a PDM em qualquer aba. O Pitwall lê a configuração da placa.
2. Se o projeto ainda não tem configuração da PDM, ele usa a da placa.
3. Edite em CAN Inputs e Outputs. O quadro no topo mostra o que ficou diferente da placa.
4. Clique em **Gravar na PDM** para enviar, ou em **Usar a da PDM** para descartar as suas mudanças.

**Salvar o projeto não muda a placa.** Só Gravar na PDM muda, e ela recusa se houver saída ligada. A
configuração continua depois de um reset.

### Guardar versões

**Salvar versão** guarda a configuração do projeto em um arquivo `.json`, por exemplo `pdm-chuva.json`.
**Abrir versão** troca a do projeto pela do arquivo, depois de confirmar, e o quadro mostra o que muda em
relação à placa. Ela também abre um projeto `.cefast` e usa só a parte da PDM. Nos dois casos, a placa só
muda com Gravar na PDM.

### AlwaysOn com condição

![Uma AlwaysOn ligada por condição](img/pdm-always-on.png)

PB13, PA8, PA9, PA10, PC11 e PC9 ficam sempre ligadas, ou ligam com condição. Com condição, a saída fica desligada
até a mensagem chegar pela CAN. **Não use na saída que alimenta a Megasquirt.**

Projetos e versões antigos, sem as AlwaysOn ou só sem a PC9, abrem com elas sempre ligadas
([config.ts](../electron/pdm/config.ts)):

```ts
if (count !== FIRST_ALWAYS_ON && count !== OUTPUT_PINS.indexOf('PC9')) return config;
```

## Servos e ESC

![Quadro Servos e ESC, com o servo 2 e a frequência mudados](img/pdm-servos.png)

No fim da aba Outputs, com o firmware 1.3.0 ou mais novo:

| Campo | O que é |
| --- | --- |
| Pulso em 0% e em 100% | O mínimo e o máximo de cada sinal, de 500 a 2500 µs. Para inverter o sentido, o de 0% fica maior |
| Frequência dos servos 1 e 2 | 50, 100 ou 200 Hz, a mesma para os dois |
| Frequência dos PWM 1, 2 e 5 | 50, 100 ou 200 Hz, a mesma para os três |

- **Um pulso além do curso força o servo contra o batente** e pode danificá-lo. Mude aos poucos.
- **No ESC, o pulso em 0% precisa ser o de motor parado.** Ele sai assim que a PDM liga.
- Confira no manual se o servo e o ESC aceitam mais de 50 Hz.
- O Gravar na PDM é recusado enquanto o comando dos servos ou do ESC não estiver em 0%.

A placa só muda com Gravar na PDM. Projetos e versões antigos abrem com os pulsos que eram fixos no firmware, a 50 Hz.
A conta e os testes estão em `Docs/SERVOS.md`, no repositório da PDM.

## Sobrecorrente

![Quadro da sobrecorrente na aba Ao vivo](img/pdm-sobrecorrente.png)

Vale para PC7, PC6, PB14 e PC8. Em Outputs, abra **Sobrecorrente** na saída:

| Campo | O que é |
| --- | --- |
| Modo | Desligada, só avisa, ou protege, que corta a saída |
| Corrente máxima | O limite, em ampères |
| Tempo de partida | Depois de ligar, tolera corrente alta por esse tempo. Com soft start, mais de 1000 ms |
| Tempo até cortar | Depois da partida, quanto tempo acima do limite até cortar |
| Espera para religar, Tentativas | Depois de cortar, quando e quantas vezes tentar de novo |
| Zero, Ampères por contagem | Calibração do sensor: `corrente = (contagens - zero) × ampères por contagem` |

A placa só aceita o modo que protege com a corrente máxima e a calibração preenchidas.

Em Ao vivo, **Rearmar** religa uma saída cortada ou bloqueada. **Limpar histórico** zera o pico, as ocorrências
e o maior tempo acima do limite, para começar uma medição nova.

Projetos e versões de antes da sobrecorrente abrem com o padrão do firmware, que só avisa. Deles, só a corrente
máxima é aproveitada.

## Versão do firmware

Em Ao vivo, o quadro **Placa** mostra a versão, o commit e a data do firmware que está na PDM. O Pitwall pergunta
cada vez que a PDM começa a responder. São três tentativas, para um byte com ruído não virar "sem identificação"
([link.ts](../electron/pdm/link.ts)):

```ts
for (let i = 0; i < VERSION_TRIES; i++) {
  const payload = await this.request(VERSION_COMMAND, Buffer.alloc(0));
  if (payload) return decodeVersion(payload);
}
return null;
```

| O que aparece | O que significa |
| --- | --- |
| `1.0.0`, `607065f`, `28/12/2026` | Compilado desse commit, nesse dia |
| `607065f + mudanças sem commit` | O código tinha mudanças que não estão no git |
| `sem commit` | Compilado no CubeIDE, que não informa o commit |
| `sem identificação` | A PDM não respondeu: o firmware é de antes desse comando. O resto funciona igual |

Testado em 28/12/2026 com a placa de bancada no firmware antigo (`sem identificação`, 59 pacotes, 0 perdidos) e
com uma PDM simulada (`1.0.0`, `607065f + mudanças sem commit`, `28/12/2026`). Com o firmware `34b96a1` gravado na
placa: `1.0.0`, `34b96a1`, `28/12/2026`.

## Tarefa travada

A PDM confere sozinha se as saídas, os servos e a leitura de corrente continuam rodando. Se uma parar, aparece um
aviso vermelho no topo de Ao vivo com o nome dela. O quadro **Placa** mostra também se a mensagem 102 está saindo na
CAN. A PDM só avisa: para destravar, desligue e ligue com o carro parado.

O Pitwall pergunta a cada segundo ([heartbeat.ts](../electron/pdm/heartbeat.ts)):

```ts
return { stopped: names(p[1]), stoppedBefore: names(p[2] & ~p[1]), can: CAN_STATES[p[3]] };
```

Se a PDM travar inteira, ela não responde e aparece "Sem resposta da PDM". Com um firmware anterior, essas linhas
não aparecem.

Testado em 28/12/2026 com uma PDM simulada, que mostrou o aviso da tarefa de saídas, e com a placa de bancada no
firmware 1.0.0, sem a vigia: 57 pacotes, 0 perdidos. Falta a placa com o firmware novo.

## Modo de teste

![Aviso antes de ligar o modo de teste](img/pdm-aviso-teste.png)

O modo liga atuadores de verdade, e a sobrecorrente só corta se a saída estiver no modo Protege. O Pitwall repete o
comando a cada 250 ms. Se ele travar ou o cabo soltar, a PDM volta a obedecer à CAN em 1 s.

## Como o código está dividido

```mermaid
flowchart LR
    subgraph R["Telas, em src/"]
        PAGES["pages/<br/>PDM, CanInputs, PDMLive, PDMCan"]
        CTX["context/<br/>BoardConfigContext"]
        LIB["lib/pdmConfig<br/>resumos, diferenças e erros"]
    end
    subgraph E["Processo principal, em electron/"]
        MAIN["main.ts e preload.ts<br/>canais pdm:*"]
        LINK["pdm/link<br/>porta serial"]
        FMT["pdm/protocol, telemetry,<br/>commands, config<br/>formato dos bytes"]
    end
    PAGES <--> CTX
    PAGES --> LIB
    CTX <-->|window.api| MAIN
    PAGES <-->|window.api| MAIN
    MAIN <--> LINK
    LINK --> FMT
    LINK <-->|"UART, 115200"| PDM["PDM"]
```

Só o `link.ts` usa a porta serial da PDM. As telas nunca montam bytes. Os componentes que só a PDM usa ficam em
`src/components/pdm/`.

Cada pedido espera a resposta com o mesmo comando e a mesma sequência. A configuração vai em partes de 240
bytes, e no fim é lida de volta para conferir ([link.ts](../electron/pdm/link.ts)):

```ts
const result = decodeSaveResult(response, config);
if (!result.ok) return result;
return (await this.readImage())?.equals(image) ? result : { ok: false, reason: 'transfer' };
```

A configuração fica no arquivo do projeto, em `config.PDM.board`. O padrão da placa está em
`src/components/data/pdm-f722-default.json`, e há um projeto pronto em `configs/PDM_F722.cefast`.

O formato em [config.ts](../electron/pdm/config.ts) precisa ser igual ao `struct PdmConfig` do firmware.
Mudou um, mude o outro e a versão nos dois:

```ts
export const CONFIG_VERSION = 5;
export const CONFIG_SIZE = 2360;
```

A versão 5 incluiu os servos. O Pitwall 0.3.0 usa a versão 4: com o firmware novo ele mostra a telemetria, mas não lê nem
grava a configuração. Este Pitwall também não lê a configuração de um firmware antigo. Atualize os dois juntos.

Um sinal novo da Megasquirt na lista de CAN Inputs é uma linha em
[pdmConfig.ts](../src/lib/pdmConfig.ts):

```ts
signal("Rotação", 1520, 6, "uint16"),
signal("Pressão do coletor", 1522, 2, "int16", 0.1),
```

## Rodar e testar

Na pasta `meu-app-config`:

```powershell
npm install
npm run dev
npm test
```

O `npm test` confere os formatos sem precisar da placa.

## Gerar o instalador

Para quem só vai usar o Pitwall, sem Node nem código-fonte. Na pasta `meu-app-config`:

1. Aumente `version` no `package.json`.
2. Gere:

```powershell
npm run build
```

O arquivo sai em `release/<versão>/Pitwall-Windows-<versão>-Setup.exe`. É só ele que precisa ser enviado. A
primeira vez precisa de internet, para baixar o Electron e o NSIS.

- A instalação é por usuário e não pede administrador. Instalar uma versão nova substitui a antiga.
- O instalador não tem assinatura digital, então o Windows avisa "editor desconhecido". Clique em
  **Mais informações** e em **Executar assim mesmo**.

## O que falta

- Atualizar o firmware pelo Pitwall. Hoje isso é feito pelo `AtualizarPDM`, no repositório da PDM.
- Gráfico dos últimos 60 s e exportar CSV.
- Calibrar os sensores de corrente. Sem isso, as correntes são contagens do ADC (0 a 4095).
- Testar os servos e o ESC na placa.
- Testar com a CAN do carro e com 12 V.
