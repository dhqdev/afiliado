# Ballys

Servidor de conexões WhatsApp baseado no [Baileys](https://github.com/WhiskeySockets/Baileys), com:

- **painel web** minimalista e instalável no celular (PWA) para criar conexões, ler o QR code (ou usar código de pareamento), ver status, pausar, reiniciar, deslogar e excluir, com um **Guia** que explica cada recurso e **Ajustes** de aparência (tema, cor, densidade, dicas);
- **API REST** para enviar mensagens e gerenciar conexões (para usar no n8n, por exemplo);
- **webhooks** com as mensagens recebidas e mudanças de status;
- **Postgres próprio** guardando sessões (o "login" do WhatsApp), conexões e mensagens. Reiniciou o container? As conexões voltam sozinhas, sem ler QR de novo;
- **imagem Docker multi-arch** (amd64 e arm64) publicada no GHCR pelo GitHub Actions;
- **stack para Docker Swarm + Traefik** no mesmo padrão da stack do n8n.

> Como o Baileys funciona e as decisões deste projeto: [docs/como-funciona.md](docs/como-funciona.md).
>
> Guias por assunto (conexão, sessão/banco, envio, webhooks, anti-ban, diagnóstico, deploy/CI, painel) ficam em [`.claude/skills/`](.claude/skills); comece pelo [mapa](.claude/skills/ballys-mapa/SKILL.md).

---

## Deploy na VM Oracle (Swarm + Traefik)

Pré-requisitos (você já tem por causa do n8n): Docker Swarm iniciado, Traefik rodando na rede `network_public` com o certresolver `letsencryptresolver`.

### 1. DNS

Crie um registro **A** `baileys.tekvosoft.com` apontando para o IP público da VM (o mesmo de `auto.tekvosoft.com`). Se usar Cloudflare, deixe em "DNS only" (nuvem cinza) até o certificado sair.

### 2. Imagem no GHCR

A imagem é publicada em `ghcr.io/dhqdev/ballys:latest` toda vez que algo entra na branch `main` (workflow [`.github/workflows/ci.yml`](.github/workflows/ci.yml)). Acompanhe em **Actions** no GitHub; o build leva alguns minutos porque gera amd64 e arm64.

O que o CI faz:

| Quando | O que roda |
|---|---|
| Pull request | lint (ESLint), checagem de sintaxe, auditoria de dependências, testes no Node 20/22/24, validação do Dockerfile e das stacks, e um smoke test que sobe a imagem com Postgres e testa `/health`, painel e API |
| Push na `main` | tudo acima e, se passar, publica `latest` e `sha-<commit>` |
| Tag `v1.2.3` | tudo acima e publica `1.2.3` e `1.2` (bom para fixar versão na stack) |

A imagem só é publicada se tudo passar, então um `latest` quebrado não chega na VM.

O GHCR cria o pacote como **privado**. Escolha uma das opções:

- **Mais simples:** deixe público. No GitHub: seu perfil › **Packages** › `ballys` › **Package settings** › **Change visibility** › Public.
- **Manter privado:** crie um token em GitHub › Settings › Developer settings › Personal access tokens (classic) com o escopo `read:packages` e, na VM:
  ```bash
  echo SEU_TOKEN | docker login ghcr.io -u dhqdev --password-stdin
  ```
  No Portainer: **Registries › Add registry › Custom**, URL `ghcr.io`, usuário `dhqdev`, senha = o token.

### 3. Gere as senhas

Na VM (ou em qualquer terminal):

```bash
openssl rand -hex 32   # API_KEY (senha do painel e da API)
openssl rand -hex 24   # POSTGRES_PASSWORD
```

Guarde as duas num gerenciador de senhas.

### 4. Suba a stack

Copie [`deploy/baileys-stack.yml`](deploy/baileys-stack.yml) e troque:

- `API_KEY=TROQUE_POR_UMA_CHAVE_LONGA` pela primeira chave;
- `TROQUE_SENHA_DO_BANCO` pela segunda, **nos dois lugares** (serviço `baileys` e serviço `postgres`).

**Pelo Portainer:** Stacks › Add stack › nome `baileys` › cole o arquivo › Deploy the stack.

**Pelo terminal:**

```bash
docker stack deploy -c baileys-stack.yml --with-registry-auth baileys
```

Confira:

```bash
docker stack ps baileys                 # os dois serviços devem ficar "Running"
docker service logs -f baileys_baileys  # deve aparecer "Ballys no ar"
```

Se a API_KEY ainda estiver com o valor de exemplo, o container se recusa a subir e o log diz isso.

### 5. Conecte o primeiro número

1. Abra `https://baileys.tekvosoft.com` e entre com a `API_KEY`.
2. Em **Nova conexão**, dê um nome (ex.: `vendas`) e clique em **Criar e conectar**.
3. No celular: WhatsApp › **Aparelhos conectados** › **Conectar um aparelho** › leia o QR.
   - Prefere código? Preencha "Celular p/ código de pareamento" (ex.: `5511999990000`) e digite o código de 8 letras em "Conectar com número de telefone".
4. O card muda para **Conectado** e mostra o número. Use **Enviar teste** para conferir.

### Atualizar

Depois de um merge na `main` (nova imagem `latest`):

```bash
docker service update --image ghcr.io/dhqdev/ballys:latest --with-registry-auth baileys_baileys
```

No Portainer: abra o serviço `baileys_baileys` › **Update the service** com "Re-pull image" marcado. As conexões voltam sozinhas depois do restart.

**Atualização automática (opcional):** no Portainer, abra o serviço `baileys_baileys`, ative **Service webhook** e copie a URL. No GitHub, em **Settings › Secrets and variables › Actions**, crie o secret `PORTAINER_WEBHOOK_URL` com essa URL. A partir daí, cada imagem nova publicada na `main` atualiza o serviço sozinha. Sem o secret, nada muda.

### Backup

Tudo que importa está no volume `baileys_pgdata`. Um dump rápido:

```bash
docker exec $(docker ps -q -f name=baileys_postgres) pg_dump -U baileys baileys | gzip > baileys-$(date +%F).sql.gz
```

---

## Usando a API

Todas as rotas em `/api` pedem o cabeçalho `apikey: <API_KEY>` (ou `Authorization: Bearer <API_KEY>`).
De dentro do Swarm (ex.: n8n), use `http://baileys-interno:3000`; de fora, `https://baileys.tekvosoft.com`.

| Método | Rota | O que faz |
| --- | --- | --- |
| GET | `/health` | saúde (sem API key) |
| GET | `/api/instances` | lista conexões e status |
| POST | `/api/instances` | cria `{ "name", "webhookUrl"?, "webhookEvents"?, "pairingPhone"?, "connect"?: true }` |
| GET | `/api/instances/:name` | status de uma conexão |
| PATCH | `/api/instances/:name` | altera `webhookUrl` / `webhookEvents` |
| GET | `/api/instances/:name/qr` | `{ status, qr, image (data URL), pairingCode }` |
| POST | `/api/instances/:name/connect` | conecta (gera QR); aceita `{ "pairingPhone" }` |
| POST | `/api/instances/:name/disconnect` | pausa sem deslogar |
| POST | `/api/instances/:name/restart` | reconecta |
| POST | `/api/instances/:name/logout` | remove o aparelho do WhatsApp e apaga a sessão |
| DELETE | `/api/instances/:name` | desloga e apaga a conexão e as mensagens |
| POST | `/api/instances/:name/messages/text` | `{ "number": "5511999990000", "text": "oi" }` |
| POST | `/api/instances/:name/messages/media` | `{ "number", "mediatype": "image\|video\|audio\|document", "url" ou "base64", "caption"?, "fileName"?, "mimetype"?, "ptt"?, "seconds"? }` |
| POST | `/api/instances/:name/chats/read` | `{ "number" }` → marca como lidas as mensagens recebidas dessa conversa |
| POST | `/api/instances/:name/presence` | `{ "presence": "available\|unavailable\|composing\|recording\|paused", "number"? }` |
| GET | `/api/instances/:name/messages` | últimas mensagens salvas (`?number=`, `?limit=`, `?full=true`) |
| POST | `/api/instances/:name/check-numbers` | `{ "numbers": ["5511..."] }` → quais têm WhatsApp (até 50 por chamada) |

As rotas de envio também aceitam `"presence": false` (envia sem "digitando..."), `"delay"` (ms extras antes de começar) e `"typingMs"` (duração exata do "digitando..."). Por padrão, cada envio passa pela fila da conexão e imita uma pessoa: veja [Proteção contra banimento](docs/anti-banimento.md). Por isso a resposta da API leva alguns segundos; se a fila passar de 100 mensagens, ela responde `429`.

`number` pode ter máscara (`+55 (11) 99999-0000`); o servidor confere no WhatsApp e corrige o 9º dígito. Para grupos, mande o JID completo (`...@g.us`).

Exemplo:

```bash
curl -X POST https://baileys.tekvosoft.com/api/instances/vendas/messages/text \
  -H "apikey: $API_KEY" -H "content-type: application/json" \
  -d '{"number":"5511999990000","text":"Olá do Ballys"}'
```

### Webhooks

No painel, em Mais ações › Webhook, dá para escolher os eventos e usar **Testar** (envia um evento `webhook.test` e mostra o HTTP de resposta). Pela API: `POST /api/instances/:name/webhook/test` (aceita `{ "url" }` opcional). `GET /api/info` devolve a configuração global sem segredos.

Cada evento é um `POST` JSON:

```json
{ "event": "messages.upsert", "instance": "vendas", "data": { "type": "notify", "text": "oi", "messageType": "conversation", "message": { "key": { ... }, "message": { ... } } }, "date_time": "2026-10-15T13:00:00.000Z" }
```

Eventos: `connection.update`, `qrcode.updated`, `messages.upsert`, `messages.update`. O webhook global (`WEBHOOK_URL`) recebe de todas as conexões; cada conexão pode ter o seu (painel › Webhook). Se `WEBHOOK_TOKEN` estiver definido, vai no cabeçalho `x-webhook-token` para o n8n validar.

---

## Variáveis de ambiente

| Variável | Padrão | Para quê |
| --- | --- | --- |
| `API_KEY` | (obrigatória) | protege painel e API; mínimo 16 caracteres |
| `POSTGRES_HOST` / `PORT` / `USER` / `PASSWORD` / `DB` | `localhost` / `5432` / `baileys` / `baileys` / `baileys` | banco (ou `DATABASE_URL`) |
| `BROWSER_NAME` | `Chrome` | nome em "Aparelhos conectados" |
| `STORE_MESSAGES` | `true` | grava mensagens no banco (também usado nos reenvios do WhatsApp) |
| `SYNC_FULL_HISTORY` | `false` | pede o histórico completo ao conectar |
| `WEBHOOK_URL` / `WEBHOOK_TOKEN` / `WEBHOOK_EVENTS` | vazio | webhook global |
| `QR_MAX_ATTEMPTS` | `6` | quantos QR gerar antes de pausar a conexão |
| `HUMANIZE` … `NEW_CONTACTS_PER_DAY` | veja o doc | proteção contra banimento: [docs/anti-banimento.md](docs/anti-banimento.md) |
| `LOG_LEVEL` / `BAILEYS_LOG_LEVEL` | `info` / `warn` | logs |

## Rodar localmente

```bash
cp .env.example .env   # ajuste as chaves
docker compose up --build
# http://localhost:3000
```

Sem Docker: `npm ci`, suba um Postgres e rode `API_KEY=... POSTGRES_HOST=localhost npm start`. Testes: `npm run lint && npm run check && npm test`.
