# Proteção contra banimento

O WhatsApp não publica as regras, mas os números caem quase sempre pelos mesmos sinais: **muitas mensagens para quem nunca falou com você**, **denúncias/bloqueios** de quem recebe, e **comportamento de robô** (resposta instantânea, sem "digitando...", ritmo constante, consultas de número em massa). O Ballys cuida da terceira parte sozinho. As duas primeiras dependem de como você usa o número.

## O que acontece em cada envio

Toda mensagem enviada pela API (ou pelo "Enviar teste" do painel) passa por isto, nesta ordem:

1. **Fila da conexão.** Uma mensagem por vez por número, nunca em rajada. Se a fila passar de `SEND_MAX_QUEUE`, a API responde `429`.
2. **Limite de ritmo.** Pelo menos `SEND_MIN_INTERVAL_MS` entre envios, no máximo `SEND_PER_MINUTE` por minuto e `SEND_PER_HOUR` por hora. Passou do teto, a mensagem espera a vez (não é descartada).
3. **Abre a conversa.** Assina a presença do contato, como o WhatsApp Web faz ao abrir um chat.
4. **Fica online.** Só agora: o número não fica "online" o tempo todo (`markOnlineOnConnect` desligado, assim o celular continua recebendo notificação).
5. **Tempo de reação.** Espera entre `REACTION_MIN_MS` e `REACTION_MAX_MS`, aleatório.
6. **Marca como lido.** As mensagens que o contato mandou ficam com os tiques azuis antes da resposta (`READ_BEFORE_REPLY`). Ninguém responde sem ler.
7. **"digitando..." ou "gravando áudio...".** Texto: duração proporcional ao tamanho (`TYPING_CHARS_PER_SEC`), com ±20% de variação, entre `TYPING_MIN_MS` e `TYPING_MAX_MS`. Áudio de voz (ptt): "gravando áudio..." pelo tempo do áudio (`seconds`) ou entre `RECORDING_MIN_MS` e `RECORDING_MAX_MS`. Mídia sem legenda: 1 a 2,5 s.
8. **Envia** e, depois de `OFFLINE_AFTER_MS` (±30%) sem novos envios, volta para offline.

Um envio leva então de 3 a 15 segundos. É de propósito: uma resposta em 50 ms é a assinatura de um robô.

## Contatos novos

Mandar a primeira mensagem para quem nunca falou com o número é o maior risco. Por isso há um teto diário por conexão: `NEW_CONTACTS_PER_DAY` (padrão 30). "Já conversou" = existe alguma mensagem com esse contato no banco (precisa de `STORE_MESSAGES=true`). Passou do teto, a API responde `429` até o dia seguinte. Use `0` para desligar, por sua conta.

Número novo? Comece com um teto menor (10 a 20) nas primeiras semanas e só suba quando o número já tiver conversas reais.

## Áudio

Para chegar como **áudio gravado na hora** (o balão com a onda, e não um arquivo de música), o arquivo precisa ser **OGG com codec Opus** e ir com `"ptt": true`. Se a URL termina em `.ogg`/`.opus` ou o `mimetype` diz isso, o Ballys já manda como ptt. Mande `"seconds"` com a duração do áudio para o "gravando áudio..." durar o mesmo tanto. MP3 enviado como ptt costuma chegar quebrado: converta antes (ex.: `ffmpeg -i in.mp3 -c:a libopus -b:a 32k out.ogg`).

## Outras proteções

- **Consulta de número com cache.** Cada envio confere se o número tem WhatsApp, mas o resultado fica guardado por 24 h (1 h se não tiver), em vez de consultar o WhatsApp a cada mensagem. `/check-numbers` aceita no máximo `CHECK_NUMBERS_MAX` (50) números por chamada: checagem em massa é sinal de lista comprada.
- **Reconexão com variação.** Depois de uma queda, a espera cresce de 2 s até 60 s, com até 3 s aleatórios, para não reconectar sempre no mesmo compasso.
- **Nome do aparelho comum.** `BROWSER_NAME` agora é `Chrome` (aparece como "Chrome (Ubuntu)" em Aparelhos conectados). Só vale para pareamentos novos.
- **Não reconecta em 403/440.** Banido ou sessão aberta em outro lugar: o Ballys para, em vez de insistir.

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
| `SEND_MIN_INTERVAL_MS` | `2000` | intervalo mínimo entre envios da mesma conexão |
| `SEND_PER_MINUTE` / `SEND_PER_HOUR` | `20` / `300` | teto de envios por conexão |
| `SEND_MAX_QUEUE` | `100` | mensagens na fila antes de responder `429` |
| `NEW_CONTACTS_PER_DAY` | `30` | primeiras mensagens por dia para contatos novos (`0` = sem limite) |
| `CHECK_NUMBERS_MAX` | `50` | números por chamada em `/check-numbers` |

## O que nenhum código resolve

- Mandar para lista comprada ou para quem não pediu. Uma taxa alta de bloqueio/denúncia derruba qualquer número.
- Mesmo texto para muita gente. Varie a mensagem (nome, saudação) e prefira que o cliente puxe a conversa.
- Número recém-criado já disparando. Aqueça o número com uso normal por alguns dias.
- Links encurtados e mensagens só com link são marcados como spam com facilidade.
