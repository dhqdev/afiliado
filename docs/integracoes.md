# Integrações

O Ballys conversa com qualquer sistema por dois caminhos:

- **Entrada (o WhatsApp avisa você):** cada mensagem recebida, mudança de status e QR vira um `POST` JSON no seu **webhook**.
- **Saída (você manda no WhatsApp):** chamadas à **API REST** (`/api/instances/<conexão>/messages/...`) com o cabeçalho `apikey`.

Com isso dá para ligar n8n, Typebot, Chatwoot, Make, Zapier, CRMs e IA. Esta página mostra como, do mais simples ao mais completo.

| Quero... | Use |
| --- | --- |
| responder sozinho, avisar, integrar planilha/CRM | [n8n](#n8n) (fluxos prontos em [`integrations/n8n`](../integrations/n8n)) |
| um atendente com IA (ChatGPT, Claude, Gemini) | [n8n › Atendente com IA](#atendente-com-ia) |
| um chatbot com menus e perguntas | [Typebot](#typebot) |
| uma caixa de entrada com vários atendentes humanos | [Chatwoot](#chatwoot) |
| algo sem servidor próprio | [Make e Zapier](#make-e-zapier) |
| avisos de pedido, cobrança, agenda | [CRMs e sistemas](#crms-lojas-e-sistemas-próprios) |

---

## O que chega no webhook

Toda mensagem nova chega assim (o exemplo é real, só encurtado):

```json
{
  "event": "messages.upsert",
  "instance": "vendas",
  "date_time": "2026-10-15T13:00:00.000Z",
  "data": {
    "type": "notify",
    "id": "3EB0C767D26A1B2C",
    "replyTo": "5511999990000@s.whatsapp.net",
    "phone": "5511999990000",
    "pushName": "Ana",
    "text": "Oi, vocês abrem sábado?",
    "isGroup": false,
    "fromMe": false,
    "messageType": "conversation",
    "mediaType": null,
    "hasMedia": false,
    "mediaUrl": null,
    "quotedId": null,
    "timestamp": "2026-10-15T13:00:00.000Z",
    "chat": "5511999990000@s.whatsapp.net",
    "sender": "5511999990000@s.whatsapp.net",
    "message": { "key": { }, "message": { } }
  }
}
```

Os campos que você vai usar quase sempre:

| Campo | Para quê |
| --- | --- |
| `replyTo` | **passe em `number` para responder.** Em grupo é o grupo; em conversa é o número (mesmo quando o WhatsApp usa LID) |
| `phone` | o número de quem mandou, só dígitos (para buscar no CRM). Pode vir `null` se o WhatsApp esconder o número |
| `pushName` | o nome que a pessoa usa no WhatsApp |
| `text` | o texto, a legenda da mídia ou a opção escolhida |
| `fromMe` | `true` = foi o próprio número que mandou (pelo celular ou pela API). **Ignore para não responder a si mesmo** |
| `isGroup` | `true` = mensagem de grupo |
| `type` | `notify` = mensagem nova de verdade; `append` = sincronização/histórico. Bots respondem só `notify` |
| `hasMedia`, `mediaType`, `mediaUrl` | se tem foto/vídeo/áudio/documento/figurinha e o link para baixar (abaixo) |
| `message` | o objeto completo do Baileys, para casos avançados |

Outros eventos: `connection.update` (`data.status`: `connecting`, `qr`, `open`, `close`, `logged_out`, e `data.reason`), `qrcode.updated` (`data.image` é o QR em data URL), `messages.update` (`data.update.status` 3 = entregue, 4 = lida).

### Baixar a mídia recebida

Foto, áudio, vídeo e documento chegam com `data.mediaUrl`:

```
GET /api/instances/vendas/messages/<id>/media             -> o arquivo (content-type certo)
GET /api/instances/vendas/messages/<id>/media?format=base64 -> { mimetype, fileName, mediaType, base64 }
```

Precisa do cabeçalho `apikey`. Defina `PUBLIC_URL` para o link vir completo; dentro do Swarm troque o começo por `http://baileys-interno:3000`. O WhatsApp guarda a mídia por pouco tempo: baixe na hora (o Ballys tenta pedir de novo ao celular se o link expirou, mas isso pode falhar e responder `410`).

Uso típico: transcrever áudio com Whisper, ler foto com IA, anexar no Chatwoot ou salvar no Drive.

### Segurança do webhook

Defina `WEBHOOK_TOKEN`. Cada entrega leva:

- `x-webhook-token: <WEBHOOK_TOKEN>`: confira no destino (no n8n, Webhook › Authentication › Header Auth);
- `x-ballys-signature: sha256=<hmac>`: HMAC-SHA256 do corpo com o token, para quem quer provar que o corpo não foi alterado;
- `x-ballys-event`: o nome do evento, útil para rotear sem abrir o JSON.

Sem token, qualquer pessoa que descobrir a URL do webhook consegue fingir mensagens.

### Webhook global ou por conexão

- **Global** (`WEBHOOK_URL`): recebe de todas as conexões. Bom para alertas e registro.
- **Por conexão** (painel › Webhook): cada número com o seu fluxo. Bom para bots diferentes por número.

Os dois podem coexistir; a mesma URL não recebe em dobro.

---

## n8n

Os fluxos ficam em [`integrations/n8n`](../integrations/n8n). Para importar: n8n › **Workflows › Import from File** (ou cole o JSON na tela do fluxo).

| Arquivo | O que faz |
| --- | --- |
| `01-auto-resposta.json` | responde toda mensagem nova de cliente. O "olá mundo" para conferir que tudo está ligado |
| `02-atendente-ia.json` | atendente com IA e memória por cliente |
| `03-enviar-por-formulario.json` | formulário que envia uma mensagem; modelo para qualquer gatilho (planilha, pedido, agenda) |
| `04-alerta-de-conexao.json` | e-mail quando um número é deslogado ou cai sem voltar |
| `05-typebot.json` | liga um bot do Typebot a uma conexão |

### Passo a passo (uma vez só)

1. **Credencial da API** no n8n: *Credentials › New › Header Auth*, nome `Ballys API`, **Name** `apikey`, **Value** = sua `API_KEY`.
2. **Credencial do webhook**: *Header Auth*, nome `Ballys Webhook`, **Name** `x-webhook-token`, **Value** = seu `WEBHOOK_TOKEN`.
3. Importe um fluxo, abra cada nó com aviso vermelho e escolha a credencial certa.
4. **Ative** o fluxo e copie a **Production URL** do nó *Webhook Ballys*.
5. No painel do Ballys: conexão › **Mais ações › Webhook** › cole a URL › **Testar**. Deve aparecer HTTP 200.
6. Mande um "oi" de outro celular para o número conectado.

**Endereços dentro do Swarm.** Se o n8n e o Ballys estão na mesma `network_public` (a stack já faz isso), use os nomes internos, mais rápidos e sem passar pela internet:

- n8n chamando o Ballys: `http://baileys-interno:3000`;
- Ballys chamando o n8n: `http://n8n-interno:5678/webhook/<caminho>` (troque `n8n-interno` pelo alias da sua stack do n8n).

Fora do Swarm, use as URLs públicas (`https://baileys.tekvosoft.com`, `https://auto.tekvosoft.com/webhook/...`).

### Montando os seus fluxos

**Filtro de "mensagem de cliente"** (use no começo de todo bot, num nó *If*):

```
{{ $json.body.event === 'messages.upsert' && $json.body.data.type === 'notify' && !$json.body.data.fromMe && !$json.body.data.isGroup && !!$json.body.data.text }}
```

Sem o `!fromMe`, o bot responde à própria resposta e entra em loop.

**Responder** (nó *HTTP Request*): `POST http://baileys-interno:3000/api/instances/{{ $json.body.instance }}/messages/text`, credencial `Ballys API`, Body JSON:

```
{{ JSON.stringify({ number: $('Webhook Ballys').item.json.body.data.replyTo, text: 'sua resposta' }) }}
```

Use `JSON.stringify` para que aspas e quebras de linha no texto não quebrem o JSON.

**Timeout.** Cada envio imita uma pessoa (lê, fica "digitando...", respeita o ritmo), então a resposta da API leva de 3 a 15 segundos, e mais se a fila estiver cheia. Deixe o *Timeout* do HTTP Request em 120000 ms (os fluxos prontos já vêm assim). `409` = a conexão não está conectada; `429` = fila cheia ou limite de contatos novos do dia.

**Enviar mídia:** `POST .../messages/media` com `{ "number", "mediatype": "image|video|audio|document", "url", "caption" }`. Áudio de voz: OGG/Opus com `"ptt": true`.

### Atendente com IA

`02-atendente-ia.json` usa o nó **AI Agent** com memória por cliente (chave `conexão:número`). Para mudar o jeito de falar, edite o *System Message*. Ideias para evoluir:

- **Base de conhecimento:** ligue uma ferramenta de busca (Vector Store, Google Sheets, Notion) ao agente com seus preços e perguntas frequentes.
- **Passar para humano:** peça ao agente que responda uma palavra-chave (ex.: `#HUMANO`) quando não souber; um *If* depois dele avisa a equipe e para o bot para aquele número.
- **Áudio:** quando `data.mediaType === 'audio'`, baixe `data.mediaUrl` com HTTP Request (resposta *File*) e transcreva com o nó OpenAI › *Transcribe a recording* antes do agente.
- **Memória que sobrevive a restart:** troque *Simple Memory* por *Postgres Chat Memory* ou *Redis Chat Memory*.

---

## Typebot

O Typebot desenha o fluxo da conversa (perguntas, botões, condições); o Ballys entrega no WhatsApp. A ponte é o fluxo `05-typebot.json` do n8n, que usa a API pública do Typebot (`startChat` e `continueChat`):

1. Publique o bot no Typebot e pegue o **ID público** (Share › API).
2. Importe `05-typebot.json` e, no nó **Sessão do Typebot**, preencha `TYPEBOT_URL` (`https://typebot.io` ou a URL do seu *viewer*) e `TYPEBOT_ID`.
3. Ative e cole a URL do webhook na conexão do Ballys.

Como funciona: a primeira mensagem do cliente abre o bot; cada resposta seguinte continua a sessão daquele número. Textos, imagens, vídeos e áudios do Typebot viram mensagens no WhatsApp; botões viram uma lista para o cliente digitar a opção. Depois de 30 minutos parado (ajustável), a conversa recomeça. As variáveis `name` e `phone` do Typebot chegam preenchidas se existirem no bot.

---

## Chatwoot

Nativo desde a versão 2: no painel, instância › **Integrações › Chatwoot**.

1. Defina `PUBLIC_URL` na stack (ex.: `https://baileys.tekvosoft.com`): é por ela que o Chatwoot devolve as respostas.
2. Preencha a URL do Chatwoot, o ID da conta (o número em `/app/accounts/<ID>`) e um token de acesso de administrador.
3. Deixe **Criar caixa automaticamente** ligado: o Ballys cria a caixa de entrada do tipo API com o webhook apontando para `/chatwoot/webhook/<instância>?token=<token da instância>`.
4. Salve. A partir daí cada conversa do WhatsApp vira uma conversa no Chatwoot (com anexos), o que o atendente responde sai pelo número com o ritmo humano, e o que você digitar no celular aparece como mensagem enviada.

Opções: assinar mensagens com o nome do atendente, reabrir conversa resolvida, conversa nova como pendente e lista de conversas ignoradas (`@g.us` ignora os grupos). Pela API: `POST /chatwoot/set/<instância>` com os mesmos campos da Evolution.

Ainda é uma versão básica: não importa histórico antigo para o Chatwoot e não sincroniza leitura/apagadas.

---

## Bots nativos (aba Integrações)

Typebot, OpenAI, Dify, Flowise, n8n e Bot HTTP (o "Evolution Bot") rodam dentro do Ballys, sem fluxo intermediário. Todos usam o mesmo motor, com os mesmos campos da Evolution:

| Campo | O que faz |
| --- | --- |
| **Gatilho** | palavra-chave (contém, igual, começa, termina, regex), todas as conversas, ou manual (você inicia pela API/painel) |
| `expire` | minutos parado até a conversa recomeçar do zero |
| `keywordFinish` | palavra que o cliente manda para sair do bot (padrão `#sair`) |
| `debounceTime` | segundos esperando o cliente parar de digitar; manda tudo junto ao bot |
| `stopBotFromMe` | se um humano responder pelo celular, o bot pausa naquela conversa |
| `listeningFromMe` | o bot responde também ao que você digita (para testar) |
| `splitMessages` / `timePerChar` | quebra a resposta em parágrafos e controla o "digitando..." |
| `unknownMessage` | resposta para figurinha, foto sem legenda etc. |
| `ignoreJids` | conversas que o bot nunca pega |

Cada provedor:

- **Typebot**: URL do viewer e ID público. Inicia o fluxo e continua a cada resposta; botões viram lista numerada.
- **OpenAI**: cadastre a credencial (chave) e escolha modelo e instruções. Lembra as últimas 20 falas por conversa; com "Entender áudios" transcreve com Whisper. Aceita APIs compatíveis (OpenRouter, Groq, Ollama) em "URL da API".
- **Dify**: chatbot, agente (streaming), gerador de texto ou workflow.
- **Flowise**: URL da prediction do chatflow.
- **n8n**: URL de um nó Webhook (Respond: "When Last Node Finishes") ou Chat Trigger. Recebe `{ chatInput, sessionId, remoteJid, pushName, number, instanceName }` e deve responder `{ "output": "..." }`.
- **Bot HTTP**: qualquer API sua que receba `{ query, inputs }` e responda `{ "message": "..." }`.

As **Sessões** mostram cada conversa com bot; pause para um humano assumir e reative depois. Pela API: `POST /<tipo>/changeStatus/<instância>` com `{ "remoteJid", "status": "opened|paused|closed|delete" }`.

O que ainda não tem: OpenAI Assistants (só chat completions) e bot "padrão" (fallback) por tipo.

---

## API compatível com a Evolution

As rotas seguem a Evolution API v2, então o nó da Evolution no n8n e integrações prontas funcionam trocando só a URL base. O cabeçalho `apikey` aceita a `API_KEY` global ou o token da instância.

| Grupo | Rotas |
| --- | --- |
| Instância | `POST /instance/create`, `GET /instance/fetchInstances`, `GET /instance/connect/:i`, `GET /instance/connectionState/:i`, `POST /instance/restart/:i`, `DELETE /instance/logout/:i`, `DELETE /instance/delete/:i`, `POST /instance/setPresence/:i` |
| Mensagens | `POST /message/sendText|sendMedia|sendWhatsAppAudio|sendPtv|sendSticker|sendLocation|sendContact|sendPoll|sendReaction|sendStatus/:i` (`delay` vira "digitando..."; `quoted` e `mentioned` funcionam; `sendStatus` aceita `type`, `content`, `caption`, `backgroundColor`, `font`, `allContacts`, `statusJidList` e precisa de *Postar status* ligado) |
| Conversas | `POST /chat/whatsappNumbers|markMessageAsRead|archiveChat|findContacts|findChats|findMessages|sendPresence|updateBlockStatus|getBase64FromMediaMessage|fetchProfilePictureUrl|updateProfileName|updateProfileStatus|updateProfilePicture/:i`, `DELETE /chat/deleteMessageForEveryone/:i`, `GET /chat/fetchPrivacySettings/:i` |
| Grupos | `POST /group/create|updateParticipant|updateSetting|updateGroupSubject|updateGroupDescription/:i`, `GET /group/fetchAllGroups|findGroupInfos|participants|inviteCode/:i`, `POST /group/revokeInviteCode/:i`, `DELETE /group/leaveGroup/:i` |
| Configuração | `/settings`, `/webhook`, `/websocket`, `/rabbitmq`, `/proxy`, `/chatwoot`: `POST …/set/:i` e `GET …/find/:i` |
| Bots | `/typebot`, `/openai`, `/dify`, `/flowise`, `/n8n`, `/evolutionBot`: `create`, `find`, `fetch/:id`, `update/:id`, `delete/:id`, `changeStatus`, `fetchSessions/:id`, `start`; `/openai/creds` |

Diferenças: SQS, NATS, Kafka e Pusher não existem (use webhook, WebSocket ou RabbitMQ); não há canal da API oficial (Cloud API), só Baileys.

**WebSocket**: conecte em `wss://<seu-domínio>/ws?apikey=<token>&instance=<nome>` (ou a `API_KEY` global sem `instance` para ouvir todas). Cada mensagem é o mesmo JSON do webhook.

**RabbitMQ**: com `RABBITMQ_URI` na stack, cada evento sai na exchange `ballys` (topic) com a routing key `<instância>.<evento>`, ex.: `vendas.messages.upsert`.

---

## Make e Zapier

Funcionam igual ao n8n, só muda o nome dos blocos:

- **Receber:** *Webhooks › Custom webhook* (Make) ou *Webhooks by Zapier › Catch Hook*. Cole a URL no webhook da conexão no Ballys e use **Testar** para o Make/Zapier aprender o formato.
- **Enviar:** *HTTP › Make a request* (Make) ou *Webhooks by Zapier › Custom Request*. `POST https://baileys.tekvosoft.com/api/instances/<conexão>/messages/text`, cabeçalho `apikey`, corpo `{"number": "...", "text": "..."}`.

Como os dois rodam na nuvem, use as URLs públicas, nunca as internas do Swarm.

---

## CRMs, lojas e sistemas próprios

Qualquer sistema que dispara webhook ou chama uma URL consegue mandar WhatsApp pelo Ballys. Exemplos que funcionam bem com o n8n no meio:

| Origem | Gatilho | Mensagem |
| --- | --- | --- |
| RD Station, HubSpot, Pipedrive | negócio mudou de etapa | "Oi {nome}, recebemos sua proposta..." |
| Shopify, WooCommerce, Nuvemshop | pedido pago/enviado | confirmação e código de rastreio |
| Google Agenda, Calendly | 1 dia antes do horário | lembrete pedindo para responder SIM |
| Asaas, Mercado Pago, Stripe | cobrança gerada/vencida | link de pagamento |
| Google Sheets | linha nova | mensagem para quem acabou de se cadastrar |

E o caminho de volta: uma resposta no WhatsApp pode criar uma nota no CRM, mover o negócio de etapa ou atualizar a planilha (use `data.phone` para achar o contato).

Direto do seu código:

```js
await fetch('https://baileys.tekvosoft.com/api/instances/vendas/messages/text', {
  method: 'POST',
  headers: { apikey: process.env.BALLYS_API_KEY, 'content-type': 'application/json' },
  body: JSON.stringify({ number: '5511999990000', text: 'Seu pedido saiu para entrega' })
})
```

Para conferir a assinatura do webhook em Node:

```js
import { createHmac, timingSafeEqual } from 'node:crypto'
const esperado = 'sha256=' + createHmac('sha256', process.env.WEBHOOK_TOKEN).update(corpoCru).digest('hex')
const ok = timingSafeEqual(Buffer.from(esperado), Buffer.from(req.headers['x-ballys-signature'] || ''))
```

(`corpoCru` é o corpo exatamente como chegou, antes do `JSON.parse`.)

---

## Cuidados que valem para todas

- **Mensagens ativas são o maior risco de banimento.** Lembretes e avisos para quem já é cliente e espera a mensagem: ok. Lista comprada ou disparo em massa: o número cai. O limite `NEW_CONTACTS_PER_DAY` existe por isso; leia [anti-banimento.md](anti-banimento.md).
- **Não responda grupos sem querer.** Os fluxos prontos ignoram grupos; se quiser responder, tire o `!isGroup` e responda só quando o bot for mencionado.
- **Um bot por número.** Dois fluxos respondendo a mesma conexão mandam duas respostas.
- **Webhook não tem fila.** Se o n8n estiver fora do ar, o Ballys tenta 3 vezes e desiste. Para não perder nada, consulte `GET /api/instances/<conexão>/messages` ao voltar.
