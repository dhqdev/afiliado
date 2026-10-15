---
name: ballys-deploy-ci
description: Build e deploy do Ballys (Dockerfile multi-arch, workflow do GitHub Actions publicando no GHCR, stack Docker Swarm + Traefik, variáveis de ambiente, atualização e backup). Use ao mexer em .github/workflows, Dockerfile, deploy/ ou src/config.js.
---

# Deploy, CI e configuração

## Variáveis de ambiente (`src/config.js`)

Toda variável nova entra em `src/config.js` (com padrão), em `deploy/baileys-stack.yml` (com comentário), e na tabela do `README.md`. Booleanos aceitam `1/true/yes/on`.

Principais: `API_KEY` (obrigatória, ≥ 16 caracteres, recusa valores começando com `TROQUE`), `POSTGRES_*` ou `DATABASE_URL`, `BROWSER_NAME`, `STORE_MESSAGES`, `SYNC_FULL_HISTORY`, `WEBHOOK_URL`/`WEBHOOK_TOKEN`/`WEBHOOK_EVENTS`, `QR_MAX_ATTEMPTS`, `LOG_LEVEL`/`BAILEYS_LOG_LEVEL`, `TZ`, `PORT`, `PUBLIC_URL`. Sem `API_KEY` em dev, o boot gera uma temporária e mostra no log.

## Imagem (`Dockerfile`)

- `node:22-alpine`, dois estágios (`npm ci --omit=dev`), roda como `node`, porta 3000.
- `HEALTHCHECK` chama `/health` (que testa o banco).
- Sem init: o próprio Node trata SIGTERM e fecha as sessões **sem deslogar**. Não troque o `CMD` por algo que engula sinais (ex.: `npm start` via shell).
- Arquivos novos fora de `src/` e `public/` precisam de um `COPY` aqui.

## GitHub Actions (`.github/workflows/docker-publish.yml`)

- Gatilhos: push na `main`, tags `v*`, pull requests e manual.
- Job `check`: Node 22, `npm ci`, `npm run check`, `npm test`.
- Job `docker` (depois do `check`): QEMU + Buildx, build `linux/amd64,linux/arm64`, cache `type=gha`.
- Em PR só builda (valida que a imagem compila nas duas arquiteturas); em `main`/tag faz login no GHCR com `GITHUB_TOKEN` e publica.
- Tags: `latest` (só branch padrão), `sha-<commit>`, semver da tag, `pr-N`.
- Permissões: `contents: read`, `packages: write`.

O build arm64 via QEMU é a parte lenta. A VM de produção é Oracle Ampere (arm64), então **não remova o arm64**.

## Stack Swarm (`deploy/baileys-stack.yml`)

- Serviço `baileys`: `replicas: 1`, `update_config.order: stop-first`, `failure_action: rollback`, `stop_grace_period: 30s`, preso em `node.role == manager`.
- Rede `network_public` (externa, do Traefik) com alias `baileys-interno` para o n8n chamar `http://baileys-interno:3000`; rede `internal` só com o Postgres.
- Traefik: router `baileys`, host `baileys.tekvosoft.com`, entrypoint `websecure`, certresolver `letsencryptresolver`.
- Serviço `postgres:16-alpine` com volume `baileys_pgdata`, healthcheck `pg_isready`, mesmo nó.

**Nunca** aumente réplicas nem troque para `start-first`: duas cópias abrem a mesma sessão WhatsApp e se derrubam (440).

## Atualizar produção

```bash
docker service update --image ghcr.io/dhqdev/ballys:latest --with-registry-auth baileys_baileys
```

As conexões voltam sozinhas após o restart. Para fixar uma versão, use a tag `sha-<commit>` em vez de `latest`.

## Backup

```bash
docker exec $(docker ps -q -f name=baileys_postgres) pg_dump -U baileys baileys | gzip > baileys-$(date +%F).sql.gz
```

## Local

`docker compose up --build` (usa `.env`, ver `.env.example`) ou `npm ci && API_KEY=... POSTGRES_HOST=localhost npm run dev`. Não aponte o ambiente local para o banco de produção: abriria as mesmas sessões em dois lugares.
