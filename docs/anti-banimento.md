# Proteção contra banimento

O WhatsApp não publica as regras, mas os números caem quase sempre pelos mesmos sinais: **muitas mensagens para quem nunca falou com você**, **denúncias/bloqueios** de quem recebe, e **comportamento de robô** (resposta instantânea, sem "digitando...", ritmo constante, consultas de número em massa). O Ballys cuida da terceira parte sozinho. As duas primeiras dependem de como você usa o número.

## O que acontece em cada envio

Toda mensagem enviada pela API (ou pelo "Enviar teste" do painel) passa por isto, nesta ordem:

1. **Fila da conexão.** Uma mensagem por vez por número, nunca em rajada. Se a fila passar de `SEND_MAX_QUEUE`, a API responde `429`.
2. **Limite de ritmo.** Pelo menos `SEND_MIN_INTERVAL_MS` entre envios, no máximo `SEND_PER_MINUTE` por minuto e `SEND_PER_HOUR` por hora. Passou do teto, a mensagem espera a vez (não é descartada).
3. **Abre a conversa.** Assina a presença do contato, como o WhatsApp Web faz ao abrir um chat.
4. **Fica online.** Só agora: o número não fica "online" o tempo todo (`markOnlineOnConnect` desligado, assim o celular continua recebendo notificação).
5. **Tempo de reação.** Espera entre `REACTION_MIN_MS` e `REACTION_MAX_MS`, aleatório. Se o número mandou algo para a mesma conversa há menos de 25 s (uma resposta em várias mensagens), espera só 0,3 a 1,1 s, como quem continua digitando.
6. **Marca como lido e lê.** As mensagens que o contato mandou ficam com os tiques azuis antes da resposta (`READ_BEFORE_REPLY`) e o número espera o tempo de ler o que chegou (letras não lidas ÷ velocidade de leitura, até 8 s). Ninguém responde sem ler.
7. **"digitando..." ou "gravando áudio...".** Texto: duração proporcional ao tamanho (`TYPING_CHARS_PER_SEC`), com ±20% de variação, entre `TYPING_MIN_MS` e `TYPING_MAX_MS`. Acima de 5 s, o "digitando..." para um instante no meio e volta (pausas, desligáveis por conexão). Áudio de voz (ptt): "gravando áudio..." pelo tempo do áudio (`seconds`) ou entre `RECORDING_MIN_MS` e `RECORDING_MAX_MS`. Mídia sem legenda: 1 a 2,5 s.
8. **Envia** e, depois de `OFFLINE_AFTER_MS` (±30%) sem novos envios, volta para offline.

Um envio leva então de 3 a 15 segundos. É de propósito: uma resposta em 50 ms é a assinatura de um robô.

## Ritmo por conexão

Cada conexão escolhe um ritmo em **Comportamento › Ritmo humano** (ou `pace` no `PUT /api/instances/:name/settings`):

| Ritmo | Para quem | Reação | Digitação | Leitura |
| --- | --- | --- | --- | --- |
| `rapido` | atendimento ágil, número já aquecido | 0,7 a 1,8 s | 18 letras/s | 40 letras/s |
| `natural` (padrão) | uso geral | variáveis de ambiente | `TYPING_CHARS_PER_SEC` | 25 letras/s |
| `calmo` | número novo ou aquecendo | 3 a 8 s | 8 letras/s | 15 letras/s |

Em **Ajustar os tempos à mão** (ou `timing` nas configurações) dá para trocar cada valor: `reactionMinMs`, `reactionMaxMs`, `readingCharsPerSec`, `typingCharsPerSec`, `typingMaxMs`, `autoReadMinMs`, `autoReadMaxMs`, `offlineAfterMs` e `typingPauses`. A ordem é: ambiente < ritmo < ajuste à mão. Valores fora do razoável são cortados (digitação de 2 a 60 letras/s, leitura de 5 a 120).

## Status

- **Ver status dos contatos** (`readStatus`): marca como visto entre 4 e 45 s depois do status chegar, como quem passa pelos stories, nunca na hora.
- **Postar status** (`statusEnabled`, desligado por padrão): cada status vai para a lista de contatos (até `STATUS_MAX_RECIPIENTS`), passa pela fila e pelo limite de ritmo como uma mensagem. Poste poucos por dia e varie o conteúdo.

## Postagem de ofertas nos grupos

Os posts da plataforma passam pela mesma fila, limite e "digitando..." de qualquer envio, e mais isto:

- **Ritmo de pessoa.** Intervalos sorteados (mais curtos no almoço e à noite), 10% de chance de pular a vez e só dentro do horário do número. O padrão é **Cauteloso** (40 por dia); suba para Normal ou Acelerado só com o número já aquecido.
- **Aquecimento do número novo** (Automação › Ritmo e horário, ligado por padrão). Nos 7 dias depois de ler o QR ou digitar o código, o número posta no máximo 15, 25, 35, 50, 65, 80 e 100 posts (do 1º ao 7º dia, sem passar do ritmo escolhido), com os intervalos esticados para o dia inteiro, e não posta status nos 3 primeiros dias. Vale para números pareados a partir desta versão.
- **Respiro no rodízio.** Quando o número da vez é bloqueado ou deslogado pelo WhatsApp, o próximo da fila assume, mas só faz o primeiro post depois de 25 a 45 min. Se o bloqueio veio de denúncias no grupo, seguir no mesmo compasso com o reserva derruba os dois. O alerta e o histórico do rodízio mostram o respiro.
- **Formato do post.** O **Cartão do link** (padrão) é uma mensagem comum. **Foto com botões** usa uma mensagem interativa que conta comum não manda pelo WhatsApp oficial: funciona, mas é fora do padrão e aumenta o risco. Use com moderação.
- **Aprovar entradas.** Com **Aprovar sozinho** ligado, os pedidos para entrar no grupo são aprovados de 2 a 6 min depois, em lotes de até 20 e só no horário do número, nunca no segundo em que chegam.
- **Canal do WhatsApp.** A oferta repetida no canal sai de 15 a 45 s depois da do grupo, nunca no mesmo segundo, e conta na mesma fila e limite do número. Em canal não existe "digitando" nem "online", então o Ballys não simula presença lá.
- **Status.** Prefira o status do grupo (padrão). O status pessoal vai para a lista de contatos (até `STATUS_MAX_RECIPIENTS`): mantenha poucos por dia.

## Contatos novos

Mandar a primeira mensagem para quem nunca falou com o número é o maior risco. Por isso há um teto diário por conexão: `NEW_CONTACTS_PER_DAY` (padrão 30). "Já conversou" = existe alguma mensagem com esse contato no banco (precisa de `STORE_MESSAGES=true`). Passou do teto, a API responde `429` até o dia seguinte. Use `0` para desligar, por sua conta.

Número novo? Comece com um teto menor (10 a 20) nas primeiras semanas e só suba quando o número já tiver conversas reais.

## Áudio

Para chegar como **áudio gravado na hora** (o balão com a onda, e não um arquivo de música), o arquivo precisa ser **OGG com codec Opus** e ir com `"ptt": true`. Se a URL termina em `.ogg`/`.opus` ou o `mimetype` diz isso, o Ballys já manda como ptt. Mande `"seconds"` com a duração do áudio para o "gravando áudio..." durar o mesmo tanto. MP3 enviado como ptt costuma chegar quebrado: converta antes (ex.: `ffmpeg -i in.mp3 -c:a libopus -b:a 32k out.ogg`).

## Outras proteções

- **Consulta de número com cache.** Cada envio confere se o número tem WhatsApp, mas o resultado fica guardado por 24 h (1 h se não tiver), em vez de consultar o WhatsApp a cada mensagem. `/check-numbers` aceita no máximo `CHECK_NUMBERS_MAX` (50) números por chamada: checagem em massa é sinal de lista comprada.
- **Religa um de cada vez depois de reiniciar.** Quando o servidor reinicia (uma atualização, por exemplo), os números não conectam todos no mesmo segundo: o primeiro vai na hora e cada um dos outros uns 10 s depois do anterior, com variação (`STARTUP_CONNECT_GAP`). Muitos números conectando juntos do mesmo IP é um padrão de robô.
- **Reconexão com variação.** Depois de uma queda, a espera cresce de 2 s até 60 s, com até 3 s aleatórios, para não reconectar sempre no mesmo compasso.
- **Nome do aparelho comum.** A conexão aparece como "macOS" em Aparelhos conectados, igual ao WhatsApp Desktop, que é o que recebe o histórico. Só vale para pareamentos novos.
- **Não insiste em 403.** Bloqueado: o Ballys para, espera algumas horas (3 h, dobrando a cada bloqueio seguido) e só então tenta de novo, uma vez. Sessão aberta em outro lugar (440): espera 20 s antes de religar, para as duas não ficarem se derrubando.

## Rotas extras

- `POST /api/instances/:name/chats/read` `{ "number" }` marca a conversa como lida, para quando o seu fluxo decide não responder.
- `POST /api/instances/:name/presence` `{ "presence", "number"? }` controla a presença na mão (`available`/`unavailable` sem número; `composing`/`recording`/`paused` com número).
- Em qualquer envio: `"presence": false` pula digitando/leitura (o limite de ritmo continua), `"delay": 5000` soma 5 s antes de começar, `"typingMs": 3000` fixa o "digitando...".

## Variáveis

| Variável | Padrão | Para quê |
| --- | --- | --- |
| `HUMANIZE` | `true` | digitando/gravando, tempo de reação e leitura antes de responder |
| `REACTION_MIN_MS` / `REACTION_MAX_MS` | `1500` / `4000` | espera antes de começar a digitar |
| `TYPING_CHARS_PER_SEC` | `12` | velocidade de digitação simulada |
| `TYPING_MIN_MS` / `TYPING_MAX_MS` | `1500` / `12000` | limites do "digitando..." |
| `RECORDING_MIN_MS` / `RECORDING_MAX_MS` | `3000` / `8000` | "gravando áudio..." quando não vem `seconds` |
| `READ_BEFORE_REPLY` | `true` | marca como lido antes de responder |
| `AUTO_READ` | `false` | marca como lido assim que chega, mesmo sem resposta |
| `AUTO_READ_MIN_MS` / `AUTO_READ_MAX_MS` | `2000` / `10000` | atraso do `AUTO_READ` |
| `OFFLINE_AFTER_MS` | `45000` | tempo parado até voltar para offline |
| `STATUS_MAX_RECIPIENTS` | `2000` | contatos que recebem cada status postado |
| `SEND_MIN_INTERVAL_MS` | `2000` | intervalo mínimo entre envios da mesma conexão |
| `SEND_PER_MINUTE` / `SEND_PER_HOUR` | `20` / `300` | teto de envios por conexão |
| `SEND_MAX_QUEUE` | `100` | mensagens na fila antes de responder `429` |
| `NEW_CONTACTS_PER_DAY` | `30` | primeiras mensagens por dia para contatos novos (`0` = sem limite) |
| `CHECK_NUMBERS_MAX` | `50` | números por chamada em `/check-numbers` |
| `STARTUP_CONNECT_GAP` | `10` | segundos (±30%) entre religar um número e o próximo depois de reiniciar (`0` = todos juntos) |

## O que nenhum código resolve

- Mandar para lista comprada ou para quem não pediu. Uma taxa alta de bloqueio/denúncia derruba qualquer número.
- Mesmo texto para muita gente. Varie a mensagem (nome, saudação) e prefira que o cliente puxe a conversa.
- Número recém-criado já disparando. Aqueça o número com uso normal por alguns dias.
- Links encurtados e mensagens só com link são marcados como spam com facilidade.
