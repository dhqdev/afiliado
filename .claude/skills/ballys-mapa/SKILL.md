---
name: ballys-mapa
description: Mapa geral do Ballys (servidor WhatsApp com Baileys, API, painel, Postgres, webhooks). Use primeiro em qualquer tarefa no repositório para saber qual arquivo e qual skill tratam de cada situação.
---

# Ballys: mapa do sistema

O Ballys é um servidor Node.js (ESM, Node >= 20) que mantém conexões WhatsApp usando a biblioteca **Baileys** (`baileys` no npm, versão travada no `package.json`). Cada conexão é um "aparelho conectado" de um número. Em volta do Baileys o projeto adiciona: API REST, painel web, Postgres, webhooks, imagem Docker e stack Swarm.

## Onde fica cada coisa

| Arquivo | Responsabilidade | Skill que detalha |
| --- | --- | --- |
| `src/index.js` | boot: valida `API_KEY`, espera o banco, migra, liga o `InstanceManager`, sobe o Express, desligamento gracioso (SIGTERM) | `ballys-deploy-ci` |
| `src/config.js` | todas as variáveis de ambiente e seus padrões | `ballys-deploy-ci` |
| `src/instance-manager.js` | ciclo de vida de cada conexão: socket, QR, código de pareamento, reconexão, logout, gravação de mensagens, disparo de webhooks | `ballys-conexao` |
| `src/auth-state.js` | credenciais e chaves Signal no Postgres (o "login" do WhatsApp) | `ballys-sessao-banco` |
| `src/db.js` | pool `pg`, migrações versionadas, `waitForDb` | `ballys-sessao-banco` |
| `src/routes/api.js` | API REST em `/api`, autenticação por `apikey`, envio de texto/mídia, consulta de números | `ballys-envio-mensagens` |
| `src/webhook.js` | entrega de eventos (global + por conexão), 3 tentativas | `ballys-webhooks` |
| `src/utils.js` | `toJid`, `messageText`, `messageType`, `summarizeMessage` (campos achatados do webhook), `toPlain`/`fromPlain` (Buffer/Long ↔ JSON) | `ballys-envio-mensagens` |
| `public/` | painel em HTML + JS puro, sem build | `ballys-painel` |
| `Dockerfile`, `deploy/baileys-stack.yml`, `.github/workflows/docker-publish.yml` | imagem multi-arch, stack Swarm + Traefik, CI/CD no GHCR | `ballys-deploy-ci` |
| `integrations/n8n/` | fluxos do n8n prontos para importar (guia em `docs/integracoes.md`) | `ballys-webhooks` |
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
