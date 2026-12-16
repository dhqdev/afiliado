---
name: ballys-webhooks
description: Eventos do Ballys no formato da Evolution (26 eventos, MESSAGES_UPSERT etc.) e seus destinos: webhook global e por instância (por eventos, base64, cabeçalhos), WebSocket em /ws e RabbitMQ. Use ao mexer em src/events.js, src/webhook.js, src/transports/, criar um evento ou integrar com outro sistema.
---

# Eventos: webhook, WebSocket e RabbitMQ

- `src/events.js`: catálogo `EVENTS` (chave em MAIÚSCULAS → explicação que o painel mostra), `DEFAULT_EVENTS`, `toEventKey` (`messages.upsert`/`messages-upsert` → `MESSAGES_UPSERT`), `toEventName` (`MESSAGES_UPSERT` → `messages.upsert`; `GROUP_PARTICIPANTS_UPDATE` → `group-participants.update`, igual à Evolution; `GROUP_JOIN_REQUEST` → `group.join-request`, pedido para entrar num grupo que pede aprovação) e `emitEvent(instance, KEY, data)`.
- `src/webhook.js`: `deliverWebhook` (POST, 10 s, 3 tentativas), `webhookUrlFor` (por eventos: URL + `/messages-upsert`), `webhookHeaders` (`x-ballys-event`; com `WEBHOOK_TOKEN`, `x-webhook-token` e `x-ballys-signature: sha256=<HMAC do corpo>`), `testWebhook`.
- `src/transports/websocket.js`: `/ws?apikey=&instance=`; a API key global sem `instance` ouve todas. `src/transports/rabbitmq.js`: exchange topic `RABBITMQ_EXCHANGE` (padrão `ballys`), routing key `<instância>.<evento>`.
- Disparo: `inst.emit('KEY', data)` em `src/instance-manager.js` (nunca lança; falha vira log).

## Destinos

1. **Global**: `WEBHOOK_URL` com `WEBHOOK_EVENTS` (aceita os dois formatos de nome) e `WEBHOOK_BY_EVENTS`.
2. **Por instância**: `instances.events` (JSONB) = `{ webhook: { enabled, url, byEvents, base64, headers, events }, websocket: { enabled, events }, rabbitmq: { enabled, events } }`. Lista vazia = `DEFAULT_EVENTS`. Normalizado por `normalizeEventsConfig` (valida a URL quando ligado). Configurado no painel (Eventos), em `PUT /api/instances/:name/events` ou em `POST /webhook/set/:instance` (formato Evolution).

A mesma URL não recebe duas vezes. A migração 3 converteu o antigo `webhook_url`/`webhook_events` em `events.webhook`; `PATCH /api/instances/:name` com `webhookUrl` continua funcionando.

## Só grupos acompanhados

Com `instances.only_watched_groups = true` (`PATCH { onlyWatchedGroups }` ou o interruptor na aba Grupos do painel), `MESSAGES_UPSERT` e `MESSAGES_UPDATE`/`MESSAGES_DELETE` só saem (webhook, WebSocket, RabbitMQ) para mensagens de grupos em `watched_groups`; o resto é gravado mas não sai. Os outros eventos saem sempre. O conjunto fica em memória em `Instance.watchedGroups`, carregado no `init`. O Chatwoot continua recebendo tudo.

## Formato

```json
{ "event": "messages.upsert", "instance": "vendas", "data": { ... }, "destination": "https://...", "date_time": "...", "sender": "5511...@s.whatsapp.net", "server_url": "https://baileys.tekvosoft.com" }
```

`MESSAGES_UPSERT`/`SEND_MESSAGE` vêm de `messageEventData()`: campos da Evolution (`key`, `pushName`, `message`, `messageType`, `messageTimestamp`, `instanceId`, `source`) mais os atalhos do Ballys de `summarizeMessage()` (`replyTo`, `phone`, `text`, `fromMe`, `isGroup`, `hasMedia`, `mediaType`, `mediaUrl`...) e `watched` (grupo marcado em `watched_groups`). Com **Webhook Base64**, `data.message.base64` leva a mídia. `CONNECTION_UPDATE` tem `state` (`open`/`connecting`/`close`) e `status` do Ballys.

Integrações de fora leem `body.data.text/replyTo/pushName/fromMe`: não renomeie esses campos.

Dicas para quem consome: responda para `data.replyTo`; ignore `fromMe: true` para o bot não falar sozinho; grupos terminam em `@g.us`; `messages.update` com status 4 = lida.

## Adicionar um evento

1. Acrescente a chave e a explicação em `EVENTS` (o painel e o Guia mostram sozinhos).
2. Dispare com `this.emit('CHAVE', toPlain(dados))` no handler do `Instance`.
3. Só entre em `DEFAULT_EVENTS` se for essencial (cada evento padrão é uma chamada a mais em todo webhook).
4. Documente no README (Webhooks) e nesta skill; nunca mande credenciais em evento.
