---
name: ballys-webhooks
description: Webhooks do Ballys (eventos connection.update, qrcode.updated, messages.upsert, messages.update), formato do payload, webhook global vs. por conexão, token e tentativas. Use ao mexer em src/webhook.js, criar um evento novo ou integrar com o n8n.
---

# Webhooks

Código em `src/webhook.js`; os disparos acontecem em `src/instance-manager.js`.

## Destinos

`dispatchWebhook(instance, event, data)` monta a lista de URLs:

1. **Global** — `WEBHOOK_URL`, se o evento estiver em `WEBHOOK_EVENTS`. Recebe de todas as conexões.
2. **Da conexão** — `instances.webhook_url`, filtrado por `webhook_events` da conexão (ou, se vazio, por `WEBHOOK_EVENTS`). Configurado no painel (botão Webhook) ou em `PATCH /api/instances/:name`.

A mesma URL não recebe duas vezes. Sem destino, nada é feito.

## Só grupos acompanhados

Com `instances.only_watched_groups = true` (`PATCH { onlyWatchedGroups }` ou o interruptor na tela Grupos do painel), `messages.upsert` e `messages.update` só disparam o webhook para mensagens de grupos em `watched_groups`; o resto é gravado mas não sai. `connection.update` e `qrcode.updated` saem sempre. O conjunto fica em memória em `Instance.watchedGroups`, carregado no `init`.

## Entrega

- `POST` JSON, `content-type: application/json`, timeout de 10 s.
- Cabeçalhos em `webhookHeaders()`: `x-ballys-event` sempre; com `WEBHOOK_TOKEN`, também `x-webhook-token` (o n8n confere com Header Auth) e `x-ballys-signature: sha256=<HMAC-SHA256 do corpo>`.
- 3 tentativas com espera de 1 s e 2 s; depois só um `warn` no log (`falha ao entregar webhook`). **Não há fila persistente**: se o destino ficar fora do ar, eventos se perdem. Quem precisa de garantia consulta `GET /api/instances/:name/messages`.
- É disparado sem `await`: não atrasa o processamento de eventos do Baileys.

## Formato

```json
{ "event": "messages.upsert", "instance": "vendas", "data": { ... }, "date_time": "2026-10-15T13:00:00.000Z" }
```

| Evento | Quando | `data` |
| --- | --- | --- |
| `connection.update` | toda mudança de status | `{ status, phone, reason? }` |
| `qrcode.updated` | cada QR novo | `{ qr, image (data URL), pairingCode, attempt }` |
| `messages.upsert` | mensagem nova (`type` `notify` ou `append`) | `{ type, ...summarizeMessage(msg), mediaUrl, message }`: campos achatados (`id`, `chat`, `replyTo`, `isGroup`, `fromMe`, `sender`, `phone`, `pushName`, `text`, `messageType`, `mediaType`, `hasMedia`, `quotedId`, `timestamp`) + `watched` (grupo marcado em `watched_groups`) + `message` = `WebMessageInfo` completo via `toPlain` |
| `messages.update` | entregue/lida/apagada/editada | `{ key, update }` |

Dicas para quem consome (n8n; guia completo em `docs/integracoes.md`, fluxos em `integrations/n8n/`):

- Responda para `data.replyTo` (já resolve LID → número via `remoteJidAlt`/`participantAlt`). Novos campos achatados entram em `summarizeMessage()` em `src/utils.js`, com teste.
- `data.mediaUrl` = `PUBLIC_URL` + `/api/instances/:name/messages/:id/media` (rota que baixa e descriptografa com `downloadMediaMessage`).

- Ignore `message.key.fromMe === true` se quiser só o que o cliente mandou (mensagens enviadas pelo próprio número, inclusive pelo celular, também chegam).
- `message.key.remoteJid` termina em `@g.us` para grupos; em grupos o autor está em `message.key.participant`.
- `text` já resolve legenda de mídia, resposta de botão/lista e reação; para mídia use `messageType` (`imageMessage`, `audioMessage`...).
- `messages.update` com `update.status` 4 = lida, 3 = entregue.

## Adicionar um evento

1. Dispare com `dispatchWebhook(this, 'nome.evento', dados)` no handler do `Instance`.
2. Inclua o nome no padrão de `WEBHOOK_EVENTS` em `src/config.js` só se ele deve ir por padrão, e no placeholder do campo "Eventos" do modal de webhook do painel (`public/app.js`).
3. Documente na seção Webhooks do `README.md` e nesta skill.
4. Passe objetos do Baileys por `toPlain()` antes de mandar (Buffers e Longs não viram JSON sozinhos).
5. Nunca mande credenciais ou chaves em um webhook.
