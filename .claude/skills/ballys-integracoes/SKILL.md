---
name: ballys-integracoes
description: Integrações nativas e API compatível com a Evolution v2 - Chatwoot, proxy, configurações por instância e token por instância (os bots que respondiam sozinhos saíram). Use ao mexer em src/chatwoot.js, src/routes/evolution.js, src/auth.js, src/proxy.js ou ao comparar com a Evolution API/Evolution Go.
---

# Integrações e compatibilidade com a Evolution

## Autenticação (`src/auth.js`)

`authenticate(manager, key)`: a `API_KEY` global → `{ global: true }`; o token de uma instância (`instances.token`, gerado em maiúsculas no formato UUID) → `{ instance }`. `canAccess(req, nome)` e `requireGlobal(req)` (403) protegem as rotas. Token só vê e configura a própria instância; criar/excluir/gerar token exige a global.

## Rotas Evolution (`src/routes/evolution.js`)

Montadas na raiz, depois de `/api`. Mesmos caminhos e corpos da Evolution v2: `/instance`, `/message`, `/chat`, `/group`, `/settings`, `/webhook|websocket|rabbitmq`, `/proxy`, `/chatwoot`. O `delay` dos envios vira tempo de "digitando..." (`typingMs`); todo envio passa por `Instance.send()` (fila, ritmo, anti-ban). Antes de mudar uma resposta, confira o formato na Evolution (integrações feitas para a Evolution dependem dele). O que não existe: SQS, NATS, Kafka, Pusher, canal Cloud API e os bots (`/openai`, `/typebot`...): saíram de propósito, ninguém precisava que o número respondesse sozinho.

## Chatwoot (`src/chatwoot.js`)

Canal API: `setChatwoot` valida e cria a caixa (com `autoCreate`) apontando para `/chatwoot/webhook/<instância>?token=<token>` (precisa de `PUBLIC_URL`). `chatwootIncoming` (hook) leva mensagens e anexos; `chatwootWebhook` envia as respostas do atendente (ignora eco `WAID:` e notas privadas). Conversas em cache por instância.

## Configurações e proxy

`instances.settings` (`normalizeSettings`): `rejectCall` + `msgCall`, `groupsIgnore`, `alwaysOnline` (desligado é o mais seguro), `readMessages`, `readStatus`, `syncFullHistory`. `instances.proxy` (`src/proxy.js`): http/https/socks4/socks5 aplicado ao socket (`agent` e `fetchAgent`) na próxima conexão; `publicProxy` esconde a senha.

## Testes

`test/v2.test.js` cobre eventos, conteúdos de mensagem e proxy. `scripts/smoke-test.sh` exercita as rotas Evolution e o isolamento do token.
