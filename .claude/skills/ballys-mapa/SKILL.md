---
name: ballys-mapa
description: Mapa geral do Ballys (servidor WhatsApp com Baileys, API, painel, Postgres, webhooks). Use primeiro em qualquer tarefa no repositório para saber qual arquivo e qual skill tratam de cada situação.
---

# Ballys: mapa do sistema

O Ballys é um servidor Node.js (ESM, Node >= 20) que mantém conexões WhatsApp usando a biblioteca **Baileys** (`baileys` no npm, versão travada no `package.json`). Cada conexão é um "aparelho conectado" de um número. Em volta do Baileys o projeto adiciona: API REST própria e uma compatível com a Evolution API v2, painel web no desenho da Evolution, Postgres, eventos (webhook, WebSocket, RabbitMQ), Chatwoot, imagem Docker e stack Swarm.

## Onde fica cada coisa

| Arquivo | Responsabilidade | Skill que detalha |
| --- | --- | --- |
| `src/index.js` | boot: valida `API_KEY`, espera o banco, migra, liga o `InstanceManager`, sobe o Express, desligamento gracioso (SIGTERM) | `ballys-deploy-ci` |
| `src/config.js` | todas as variáveis de ambiente e seus padrões | `ballys-deploy-ci` |
| `src/instance-manager.js` | ciclo de vida de cada instância: socket, QR, pareamento, reconexão, logout, configurações, gravação de mensagens/contatos/conversas, disparo de eventos, Chatwoot, bloqueio (403) com espera e religação | `ballys-conexao` |
| `src/auth-state.js` | credenciais e chaves Signal no Postgres (o "login" do WhatsApp) | `ballys-sessao-banco` |
| `src/db.js` | pool `pg`, migrações versionadas, `waitForDb` | `ballys-sessao-banco` |
| `src/routes/api.js` | API REST em `/api` (a que o painel usa): instâncias, configurações, eventos, proxy, envio | `ballys-envio-mensagens` |
| `src/routes/evolution.js` | rotas no formato da Evolution v2 (`/instance`, `/message`, `/chat`, `/group`, `/webhook`...) | `ballys-integracoes` |
| `src/auth.js` | API key global x token por instância | `ballys-integracoes` |
| `src/events.js`, `src/webhook.js`, `src/transports/` | catálogo de eventos e entrega por webhook, WebSocket e RabbitMQ | `ballys-webhooks` |
| `src/chatwoot.js`, `src/proxy.js` | Chatwoot, proxy por instância | `ballys-integracoes` |
| `src/messages.js`, `src/operations.js` | montagem de mídia/contato/enquete e consultas de conversas, usadas pelas duas APIs | `ballys-envio-mensagens` |
| `src/utils.js` | `toJid`, `messageText`, `messageType`, `summarizeMessage` (campos achatados do webhook), `toPlain`/`fromPlain` (Buffer/Long ↔ JSON) | `ballys-envio-mensagens` |
| `public/` | painel em HTML + JS puro, sem build, abas iguais às da Evolution, PWA | `ballys-painel` |
| `Dockerfile`, `deploy/` (compose, stack Swarm, `install.sh`), `.github/workflows/ci.yml` | imagem multi-arch, stack completa com Traefik, CI/CD no GHCR | `ballys-deploy-ci` |
| `src/afiliados/`, `public/afiliados.js` | plataforma de afiliados: ofertas, métricas por número, ritmo de postagem, telas Início/Ofertas/Automação/Métricas (guia em `docs/plataforma.md`) | — |
| `src/canais.js` | canais do WhatsApp (`...@newsletter`): link/JID -> consulta (`alvoDoCanal`), dados do canal (`canalInfo`); `Instance.canal()`/`criarCanal()`; a oferta que sai no grupo repete no canal (`postCanal` em `src/afiliados/service.js`, `aff_offers.canal_sent_at`/`canal_error`) | — |
| `src/afiliados/entrada.js` | pedidos para entrar no grupo de destino: com `aprovarEntrada` o número aprova sozinho (2 a 6 min depois, lotes de 20, só no horário); `Instance.pedidosDeEntrada()`/`responderPedidos()`/`aprovacaoDeEntrada()`, rotas `/api/instances/:name/groups/:jid/requests` e `/approval`, tela Grupos › Pedidos | — |
| `src/afiliados/rodizio.js`, `public/rodizio.js` | rodízio de números por grupo: fila de números no mesmo grupo de destino, troca automática quando o da vez cai, é bloqueado ou para de responder, histórico (tela Rodízio) | — |
| `docs/pontos-criticos.md` | riscos conhecidos e o que falta fazer; atualize ao resolver um item | — |
| `docs/como-funciona.md` | explicação do Baileys e das decisões do projeto (leia junto) | — |

Situações transversais:

- Número caiu, foi deslogado, banido ou não conecta: `ballys-diagnostico`.
- Reduzir risco de banimento (digitando, presença, ritmo de envio, áudio): `ballys-anti-ban`.

## Regras que valem para tudo

1. **Uma sessão, um processo.** Nunca rode duas réplicas nem dois sockets para a mesma conexão: o WhatsApp derruba um deles (`connectionReplaced`, 440). Por isso `replicas: 1` e `order: stop-first` na stack, e o guarda `this.opening` em `Instance.connect()`.
2. **Credenciais mudam o tempo todo.** Todo `creds.update` e toda escrita no key store precisam ir para o banco. Perder `auth_state` = ler QR de novo.
3. **Desligar não é deslogar.** `stop()`/`shutdown()` fecham o socket e mantêm as credenciais; só `logout()` remove o aparelho e apaga a sessão.
4. **Migrações são só de acréscimo.** Nunca edite uma entrada antiga do array `migrations` em `src/db.js`; acrescente uma nova.
5. **Textos em português** (logs, erros da API, painel, docs), como no resto do código.

## Validar uma mudança

```bash
npm ci
npm run check   # node --check em todos os arquivos + importa o instance-manager
npm test        # node --test (test/*.test.js)
docker compose up --build   # sobe app + Postgres em http://localhost:3000
```

Não existe teste automatizado contra o WhatsApp real; mudanças no ciclo de vida da conexão precisam ser testadas com um número de teste lendo o QR.
