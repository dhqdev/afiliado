---
name: ballys-integracoes
description: Integrações nativas e API compatível com a Evolution v2 - bots (OpenAI; o tipo n8n saiu e bots antigos dele ficam guardados sem atender) com gatilhos e sessões, Chatwoot, proxy, configurações por instância e token por instância. Use ao mexer em src/chatbots/, src/chatwoot.js, src/routes/evolution.js, src/auth.js, src/proxy.js ou ao comparar com a Evolution API/Evolution Go.
---

# Integrações e compatibilidade com a Evolution

## Autenticação (`src/auth.js`)

`authenticate(manager, key)`: a `API_KEY` global → `{ global: true }`; o token de uma instância (`instances.token`, gerado em maiúsculas no formato UUID) → `{ instance }`. `canAccess(req, nome)` e `requireGlobal(req)` (403) protegem as rotas. Token só vê e configura a própria instância; criar/excluir/gerar token exige a global.

## Rotas Evolution (`src/routes/evolution.js`)

Montadas na raiz, depois de `/api`. Mesmos caminhos e corpos da Evolution v2: `/instance`, `/message`, `/chat`, `/group`, `/settings`, `/webhook|websocket|rabbitmq`, `/proxy`, `/chatwoot`, `/<tipo de bot>` e `/openai/creds`. O `delay` dos envios vira tempo de "digitando..." (`typingMs`); todo envio passa por `Instance.send()` (fila, ritmo, anti-ban). Antes de mudar uma resposta, confira o formato na Evolution (integrações feitas para a Evolution dependem dele). O que não existe: SQS, NATS, Kafka, Pusher, canal Cloud API, OpenAI Assistants, bot "padrão" por tipo.

## Bots (`src/chatbots/`)

- `engine.js`: catálogos `BOT_TYPES` (campos com `help`, usados pelo painel), `OPTIONS` (mesmos nomes da Evolution: `expire`, `keywordFinish`, `delayMessage`, `unknownMessage`, `listeningFromMe`, `stopBotFromMe`, `keepOpen`, `debounceTime`, `ignoreJids`, `splitMessages`, `timePerChar`), `TRIGGER_TYPES`, `TRIGGER_OPERATORS`.
- Fluxo: `handleIncoming` (hook em `manager.messageHooks`) → ignora o que o próprio Ballys enviou (`inst.sentIds`) → sessão ativa ou `pickBot` (palavra-chave antes de "todas") → debounce por conversa (`pending`) → `runBot` → provedor → respostas com `Instance.send()`. Humano respondendo pelo celular com `stopBotFromMe` pausa a sessão.
- Tabelas: `bots` (config JSONB, options JSONB, gatilho), `bot_sessions` (índice único parcial: uma sessão não fechada por conversa), `openai_creds`. Cache de bots por instância: chame `invalidateBots` ao gravar.
- `providers.js`: cada provedor recebe `ctx` (`inst`, `bot`, `session`, `jid`, `text`, `data`) e devolve `{ replies, providerSession?, context?, ended? }`. Typebot converte markdown para a formatação do WhatsApp e lista as opções de escolha. OpenAI guarda 20 falas em `session.context` e transcreve áudio com Whisper.
- Segredos (`type: 'secret'`) nunca voltam na API (`publicBot` → `hasSecret`); vazio ao salvar = manter.
- Provedor novo: função em `PROVIDERS`, entrada em `BOT_TYPES`, rota sai sozinha no loop de `evolution.js` e a aba precisa entrar em `TABS`/`TAB_RENDER` do painel.

## Chatwoot (`src/chatwoot.js`)

Canal API: `setChatwoot` valida e cria a caixa (com `autoCreate`) apontando para `/chatwoot/webhook/<instância>?token=<token>` (precisa de `PUBLIC_URL`). `chatwootIncoming` (hook) leva mensagens e anexos; `chatwootWebhook` envia as respostas do atendente (ignora eco `WAID:` e notas privadas). Conversas em cache por instância.

## Configurações e proxy

`instances.settings` (`normalizeSettings`): `rejectCall` + `msgCall`, `groupsIgnore`, `alwaysOnline` (desligado é o mais seguro), `readMessages`, `readStatus`, `syncFullHistory`. `instances.proxy` (`src/proxy.js`): http/https/socks4/socks5 aplicado ao socket (`agent` e `fetchAgent`) na próxima conexão; `publicProxy` esconde a senha.

## Testes

`test/v2.test.js` cobre eventos, gatilhos, opções, provedores, conteúdos de mensagem e proxy. `scripts/smoke-test.sh` exercita as rotas Evolution e o isolamento do token. Bots de ponta a ponta: suba um servidor HTTP falso no lugar da API da OpenAI (`baseUrl`) e chame `handleIncoming` com uma mensagem montada.
