---
name: ballys-sessao-banco
description: Postgres do Ballys, tabelas instances/auth_state/messages, migrações e como as credenciais do WhatsApp (sessão Signal) são guardadas. Use ao criar migração, mexer em src/db.js ou src/auth-state.js, ou investigar sessão perdida.
---

# Sessão e banco de dados

## Tabelas (`src/db.js`, migrações 1 a 4)

| Tabela | Chave | Guarda |
| --- | --- | --- |
| `instances` | `name` | instância: `token` (único), `settings`, `events`, `proxy`, `chatwoot` (JSONB), `status`, `phone`, `profile_name`, `profile_pic_url`, `only_watched_groups`, `bloqueado_ate`/`bloqueado_em`/`bloqueios` (espera do bloqueio 403, migração 20); `webhook_url`/`webhook_events` são da v1 (migrados para `events.webhook`) |
| `contacts` | `(instance_name, jid)` | contatos (rota `findContacts` e status para "todos"). A tabela `chats` foi removida na migração 6: `findChats` é montado a partir de `messages`, e o histórico do pareamento não é gravado |
| `bots` / `bot_sessions` / `openai_creds` | `id` | sobra dos bots, que saíram do painel e da API: as tabelas ficam no banco sem uso (migrações só de acréscimo) |
| `watched_groups` | `(instance_name, group_jid)` | grupos acompanhados (fonte da automação), com `subject` |
| `status_posts` | `id` | status postados: `message_id`, `type`, `text`, `media_url`, `background_color`, `recipients`, `created_at` (aba Status e `GET /status`) |
| `auth_state` | `(instance_name, type, id)` | credenciais (`type='creds'`, `id='creds'`) e chaves Signal (pre-keys, sessions, sender-keys, app-state-sync-key...) em JSON com `BufferJSON` |
| `messages` | `(instance_name, remote_jid, id)` | mensagens recebidas e enviadas: tipo, texto, status de entrega, `payload` JSONB completo |
| `schema_migrations` | `version` | controle das migrações |

`auth_state`, `messages`, `watched_groups` e `status_posts` têm `ON DELETE CASCADE` para `instances`: apagar a conexão apaga tudo dela.

## Migrações

- `migrations` é um array; a posição + 1 é a versão. `migrate()` aplica as que faltam, cada uma numa transação.
- **Só acrescente** um novo item no fim. Editar um item já aplicado não roda de novo em produção e deixa bancos diferentes entre si.
- Use `IF NOT EXISTS` / `ADD COLUMN IF NOT EXISTS` para ser idempotente.
- `waitForDb()` tenta 30 vezes a cada 2 s porque no Swarm o Postgres pode subir depois da API.

## Auth state (`src/auth-state.js`)

Substitui o `useMultiFileAuthState` do Baileys (que o próprio Baileys diz não ser para produção).

- `usePostgresAuthState(name)` devolve `{ state, saveCreds }` no formato que `makeWASocket` espera.
- `keys.set` grava em lote numa transação (`unnest` + `ON CONFLICT DO UPDATE`); valor nulo apaga a chave.
- `app-state-sync-key` precisa voltar como `proto.Message.AppStateSyncKeyData.fromObject(...)`.
- Sempre serialize com `BufferJSON.replacer` e leia com `BufferJSON.reviver`; JSON comum corrompe os Buffers.
- `clearAuthState(name)` apaga tudo (usado em logout e no código 401).
- Uma conexão está "logada" quando `creds` tem `me` (é o que `InstanceManager.init()` consulta).

## Mensagens gravadas

- `STORE_MESSAGES=true` (padrão) grava tudo que chega em `messages.upsert`.
- É **necessário** para reenvios: quando o destinatário não consegue descriptografar, o Baileys chama `getMessage(key)` e o Ballys responde com `getStoredMessage`, lendo o `payload` do banco. Sem isso aparecem "Aguardando mensagem" do outro lado.
- `toPlain`/`fromPlain` (`src/utils.js`) convertem Buffers e Longs do protobuf para JSON e de volta.
- Status de entrega (`messages.update`) atualiza `messages.status` (números do enum `WebMessageInfo.Status`: 1 pendente, 2 servidor, 3 entregue, 4 lida, 5 tocada).

## Backup e restauração

Tudo de valor está no volume `baileys_pgdata`. Restaurar um dump devolve as sessões sem ler QR, **desde que** nenhuma outra instância esteja usando as mesmas credenciais ao mesmo tempo.

## Cuidados

- Nunca exponha o conteúdo de `auth_state` em logs, API ou webhooks: é o login do número.
- Não troque `POSTGRES_PASSWORD` depois do primeiro deploy: o Postgres grava a senha no volume.
