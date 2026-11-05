---
name: ballys-envio-mensagens
description: API REST do Ballys para enviar texto, mídia e áudio, resolver número/JID (9º dígito, grupos, LID), consultar números e listar mensagens. Use ao criar ou alterar rotas em src/routes/api.js ou ao montar chamadas da API (n8n, curl).
---

# API e envio de mensagens

Rotas em `src/routes/api.js`, montadas em `/api`. Todas exigem `apikey: <API_KEY>` ou `Authorization: Bearer <API_KEY>` (comparação com `timingSafeEqual`). `/health` fica fora e não pede chave.

Erros: lance `httpError(status, mensagem)`; o handler em `src/index.js` devolve `{ error }` com o status. Express 5 já repassa erros de handlers `async`.

## Rotas

| Método | Rota | Uso |
| --- | --- | --- |
| GET | `/instances` | lista conexões (`Instance.toJSON()`) |
| POST | `/instances` | cria `{ name, webhookUrl?, webhookEvents?, pairingPhone?, connect?=true }`; nome casa com `INSTANCE_NAME_RE` (`[a-zA-Z0-9_-]{1,64}`) |
| GET/PATCH/DELETE | `/instances/:name` | status, altera webhook, apaga |
| GET | `/instances/:name/qr` | `{ status, qr, image, pairingCode }` |
| POST | `/instances/:name/connect` \| `disconnect` \| `restart` \| `logout` | ciclo de vida (ver `ballys-conexao`) |
| POST | `/instances/:name/messages/text` | `{ number, text }` |
| POST | `/instances/:name/messages/media` | `{ number, mediatype, url \| base64 \| mediaMessageId (+ mediaInstance?), caption?, fileName?, mimetype?, ptt? }`; com `mediaMessageId` o arquivo sai de `Instance.downloadMedia` (de `mediaInstance` ou da própria conexão) e o tipo vem da mensagem original |
| GET | `/instances/:name/messages` | `?number=`/`?jid=`, `?limit=` (máx. 500), `?full=true` inclui `payload` |
| GET | `/instances/:name/messages/:id/media` | baixa a mídia gravada (`Instance.downloadMedia`); `?format=base64` → JSON. 404 sem mensagem, 400 sem mídia, 410 se o WhatsApp não tem mais o arquivo |
| POST | `/instances/:name/check-numbers` | `{ numbers: [...] }` → resultado do `onWhatsApp` |
| GET | `/instances/:name/groups` | `Instance.listGroups()`: `groupFetchAllParticipating` com cache de 10 min (`?refresh=true` força); devolve `{ id, subject, size, announce, isAdmin, canSend, isCommunity, watched, creation }` |
| GET | `/instances/:name/groups/watched` | grupos acompanhados (tabela `watched_groups`) |
| PUT / DELETE | `/instances/:name/groups/watched/:jid` | `Instance.watchGroup()` / `unwatchGroup()`; o JID precisa ser `...@g.us` |
| POST | `/instances/:name/status` | `Instance.sendStatus({ type, content, caption?, backgroundColor?, font?, allContacts?, statusJidList? })`: manda para `status@broadcast` com `statusJidList` (contatos + conversas privadas, até `STATUS_MAX_RECIPIENTS`, o próprio número por último); `403` sem `statusEnabled`, `409` desconectada. Também em `POST /message/sendStatus/:i` (Evolution) |
| GET | `/instances/:name/status` | últimos 30 de `status_posts` |

Respostas de envio: `201 { id, to }`, onde `to` é o JID real usado.

## Destinatário

1. `toJid()` tira a máscara (`+55 (11) 99999-0000` → `5511999990000@s.whatsapp.net`). Algo com `@` passa direto.
2. `resolveRecipient()` chama `sock.onWhatsApp()` para números individuais: corrige o **9º dígito** de celulares brasileiros e devolve 404 se o número não tem WhatsApp. Sempre envie para o `jid` devolvido, não para o montado.
3. Grupos (`@g.us`), LIDs (`@lid`) e broadcast passam direto, sem consulta.
4. No envio para grupo, `Instance.groupMetadata()` põe os participantes no `groupCache` que o Baileys lê em `cachedGroupMetadata` (sem isso ele consulta o WhatsApp a cada mensagem). O cache cai em `groups.update` e `group-participants.update`. Grupo só de admins (`announce`) em que o número não é admin responde 403 antes de enviar.

## Mídia

- `mediatype`: `image`, `video`, `audio`, `document`. Fonte por `url` (o Baileys baixa em stream) ou `base64` (vira Buffer; o corpo aceita até 50 MB).
- `caption` vale para tudo menos áudio.
- `document` sempre leva `fileName` (padrão `arquivo`) e `mimetype` (padrão `application/octet-stream`).
- Áudio: `mimetype` padrão `audio/mp4`; `ptt: true` envia como **mensagem de voz** (bolinha azul, "gravado agora"). Para voz aparecer certinha no celular o ideal é OGG/Opus (`audio/ogg; codecs=opus`); MP3/M4A com `ptt` pode tocar, mas sem a forma de onda.

## Pré-condições

- `inst.requireOpen()` responde **409** se a conexão não estiver `open`. Quem chama (n8n) deve tratar 409 como "tente depois", não como erro definitivo.
- O envio é imediato. Comportamento humano (digitando, gravando, pausas) é assunto da skill `ballys-anti-ban`.

## Ao adicionar uma rota

- Valide o corpo e responda 400 com mensagem em português.
- Use `load(req)` para 404 de conexão inexistente e `requireOpen()` antes de usar o socket.
- Documente na tabela "Usando a API" do `README.md`.
- Nunca devolva dados de `auth_state`.

## Exemplo

```bash
curl -X POST "$URL/api/instances/vendas/messages/media" \
  -H "apikey: $API_KEY" -H "content-type: application/json" \
  -d '{"number":"5511999990000","mediatype":"audio","url":"https://exemplo.com/voz.ogg","mimetype":"audio/ogg; codecs=opus","ptt":true}'
```
