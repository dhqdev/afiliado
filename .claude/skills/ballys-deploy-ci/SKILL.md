---
name: ballys-deploy-ci
description: Build e deploy do Ballys (Dockerfile multi-arch, workflow do GitHub Actions publicando no GHCR, stack Docker Swarm + Traefik, variáveis de ambiente, atualização e backup). Use ao mexer em .github/workflows, Dockerfile, deploy/ ou src/config.js.
---

# Deploy, CI e configuração

## Variáveis de ambiente (`src/config.js`)

Toda variável nova entra em `src/config.js` (com padrão), em `deploy/compose.yml` e `deploy/afiliado-stack.yml` (as duas stacks), e na tabela do `README.md`. Booleanos aceitam `1/true/yes/on`.

Principais: `API_KEY` (obrigatória, ≥ 16 caracteres, recusa valores começando com `TROQUE`), `POSTGRES_*` ou `DATABASE_URL`, `STORE_MESSAGES`, `SYNC_FULL_HISTORY`, `WEBHOOK_URL`/`WEBHOOK_TOKEN`/`WEBHOOK_EVENTS`, `QR_MAX_ATTEMPTS`, `LOG_LEVEL`/`BAILEYS_LOG_LEVEL`, `TZ`, `PORT`, `PUBLIC_URL`. Sem `API_KEY` em dev, o boot gera uma temporária e mostra no log.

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

## Stacks (`deploy/`)

- `compose.yml`: Ballys + Postgres 17 para qualquer VPS (docker compose); `compose.traefik.yml` acrescenta um Traefik próprio (80/443, Let's Encrypt). A rede do Traefik é externa (`TRAEFIK_NETWORK`, padrão `afiliado-web`).
- `afiliado-stack.yml`: o mesmo para Swarm com um Traefik existente (padrão `network_public` + `letsencryptresolver`).
- Nomes internos `afiliado-ballys`, `afiliado-postgres` (aliases na rede `internal`), para não colidir com serviços `postgres` de outras stacks na rede do Traefik.
- Serviço `ballys`: `replicas: 1`, `update_config.order: stop-first`, `failure_action: rollback`, `stop_grace_period: 30s`.
- `install.sh` detecta o modo (swarm, compose com Traefik existente ou Traefik próprio), gera o `.env` e tem `atualizar`, `status` e `importar-ballys`.

**Nunca** aumente réplicas nem troque para `start-first`: duas cópias abrem a mesma sessão WhatsApp e se derrubam (440).

## Atualizar produção

Pelo painel: o cartão **Versão** do Início compara `APP_VERSION`/`APP_REVISION` da imagem (gravadas pelo CI) com as anotações da tag `latest` no pacote do GHCR (`src/system.js`; o pacote precisa ser público, o repositório pode ser privado). **Atualizar agora** troca a imagem pelo socket do Docker (`src/docker.js`): no Swarm atualiza o próprio serviço (`tag@digest` + `ForceUpdate`); no Compose um container auxiliar `docker:cli` roda `docker compose up -d --no-deps` no serviço. As stacks montam `/var/run/docker.sock`; o `src/start.js` começa como root só para entrar no grupo do socket e vira o usuário `node` (uid 1000). Sem webhook do Portainer.

Pela VPS:

```bash
cd /opt/afiliado/deploy && sudo ./install.sh atualizar
```

Ou automático: secrets `DEPLOY_HOST`/`DEPLOY_USER`/`DEPLOY_SSH_KEY` no GitHub (job "Atualiza o servidor"). As conexões voltam sozinhas após o restart. Para fixar uma versão, use `TAG=sha-<commit>` no `.env`.

## Backup

```bash
docker exec $(docker ps -q -f name=afiliado.*postgres) pg_dumpall -U afiliado | gzip > afiliado-$(date +%F).sql.gz
```

## Local

`docker compose up --build` (usa `.env`, ver `.env.example`) ou `npm ci && API_KEY=... POSTGRES_HOST=localhost npm run dev`. Não aponte o ambiente local para o banco de produção: abriria as mesmas sessões em dois lugares.
