<p align="center">
  <img src="public/icons/icon.svg" width="96" alt="Momo, o mascote do Ballys">
</p>

<h1 align="center">Ballys</h1>

<p align="center">
  <b>Seu WhatsApp conectado ao n8n, ao seu CRM e à sua IA, no seu servidor.</b><br>
  Painel com as mesmas abas da Evolution API, rotas compatíveis com ela, bots, Chatwoot e proteção contra banimento, em cima do <a href="https://github.com/WhiskeySockets/Baileys">Baileys</a>.
</p>

<p align="center">
  <a href="#começar-em-5-minutos">Começar</a> ·
  <a href="docs/integracoes.md">Integrações</a> ·
  <a href="#api">API</a> ·
  <a href="#deploy-em-produção-swarm--traefik">Deploy</a> ·
  <a href="docs/pontos-criticos.md">Pontos críticos</a>
</p>

---

> **Oi, eu sou o Momo,** um mochi com um brotinho na cabeça. Fico no painel do Ballys de olho nos seus números: aviso quando um cai, explico cada botão e mostro o que precisa de atenção. Aqui no README eu te levo do zero até o primeiro bot respondendo no WhatsApp.

## O que é

O Ballys transforma um número de WhatsApp em algo que seus sistemas conseguem usar. Você lê um QR code uma vez e, a partir daí:

- **recebe** cada mensagem no seu webhook (n8n, Make, Zapier, seu código), já com quem mandou, o texto e o link da mídia;
- **envia** texto, foto, vídeo, documento e áudio de voz por uma API REST simples;
- **automatiza** com bots de Typebot, OpenAI, Dify, Flowise, n8n ou a sua API, e atende pelo Chatwoot;
- **acompanha** tudo num painel minimalista que também instala no celular (PWA).

Ele roda no seu servidor, com o seu Postgres. As sessões ficam salvas: reiniciou o container, os números voltam sozinhos, sem ler QR de novo.

| | |
| --- | --- |
| **Igual à Evolution** | mesmas abas (Dashboard, Configurações, Eventos, Integrações) e mesmas rotas da Evolution API v2: o nó da Evolution no n8n funciona trocando só a URL |
| **Várias instâncias** | um número por instância, cada uma com token próprio, webhook, WebSocket, RabbitMQ e proxy |
| **Bots e atendimento** | Typebot, OpenAI (com transcrição de áudio), Dify, Flowise, n8n, Bot HTTP e Chatwoot, com gatilhos, sessões e pausa quando um humano responde |
| **Comportamento humano** | lê antes de responder (no tempo de quem lê), mostra "digitando..." com pausas e respeita um ritmo de envio; cada número escolhe o ritmo rápido, natural ou calmo ([como](docs/anti-banimento.md)) |
| **Status (stories)** | posta texto com fundo colorido, foto, vídeo ou áudio no status do número, pelo painel ou pela rota `/message/sendStatus` da Evolution |
| **Pronto para automação** | webhook com `replyTo`, `phone`, `text` e `mediaUrl`, sem precisar entender o formato do WhatsApp |
| **Fluxos prontos** | 5 fluxos do n8n para importar: auto-resposta, atendente com IA, envio por formulário, alerta de queda e Typebot |
| **Seguro por padrão** | chave obrigatória, webhook com token e assinatura HMAC, credenciais só no seu banco |
| **Fácil de manter** | imagem Docker amd64/arm64 publicada pelo CI, stack Swarm + Traefik pronta |

## Começar em 5 minutos

No seu computador, com Docker:

```bash
git clone https://github.com/dhqdev/ballys && cd ballys
cp .env.example .env        # troque API_KEY por: openssl rand -hex 32
docker compose up --build
```

1. Abra **http://localhost:3000** e entre com a `API_KEY`.
2. **+ Instância** › dê um nome (ex.: `vendas`) › **Criar e conectar**.
3. No celular: WhatsApp › **Aparelhos conectados** › **Conectar um aparelho** › leia o QR do **Dashboard**. Prefere código? Use "Conectar com código".
4. O card fica **Conectado**. Use **Mensagem de teste** no Dashboard para conferir.

Pela API (formato da Evolution; vale a `API_KEY` ou o token da instância):

```bash
curl -X POST http://localhost:3000/message/sendText/vendas \
  -H "apikey: $API_KEY" -H "content-type: application/json" \
  -d '{"number":"5511999990000","text":"Olá do Ballys"}'
```

## O painel

Cada instância tem as mesmas abas da Evolution, cada campo com a explicação do que faz:

| Aba | O que tem |
| --- | --- |
| **Dashboard** | status, QR ou código de pareamento, contadores, token da instância, mensagem de teste |
| **Configurações › Comportamento** | rejeitar ligações (com mensagem), ignorar grupos, sempre online, marcar como lida, ver e postar status, histórico completo e **Ritmo humano**: rápido, natural ou calmo, pausas no "digitando..." e cada tempo à mão |
| **Configurações › Proxy** | HTTP/HTTPS/SOCKS por instância, com teste do IP de saída |
| **Eventos › Webhook** | URL, "por eventos", Base64, cabeçalhos extras, marcar/desmarcar todos os 25 eventos, botão de teste |
| **Eventos › WebSocket / RabbitMQ** | os mesmos eventos em `/ws` ou numa exchange do RabbitMQ |
| **Integrações** | Typebot, Chatwoot, OpenAI, Dify, Flowise, n8n e Bot HTTP: bots com gatilho, opções e sessões |
| **Chat** | conversas salvas, para ler e responder pelo painel |
| **Status** | posta status (stories) com prévia no formato do celular e histórico dos últimos 30; desligado por padrão (liga em Comportamento) |
| **Grupos** | grupos do número com ID para copiar e a chave Acompanhar |

No celular, o menu vira uma faixa de abas e o Chat abre em tela cheia; instale como app em **Guia › Instalar no celular**.

## Integrações

O guia completo está em **[docs/integracoes.md](docs/integracoes.md)**. Resumo:

| Ferramenta | Como liga | Pronto para usar |
| --- | --- | --- |
| **n8n** | webhook do Ballys → fluxo → HTTP Request de volta | [5 fluxos para importar](integrations/n8n) |
| **IA** (OpenAI, Claude, Gemini) | n8n AI Agent com memória por cliente | [`02-atendente-ia.json`](integrations/n8n/02-atendente-ia.json) |
| **Typebot, OpenAI, Dify, Flowise, n8n, Bot HTTP** | aba **Integrações** do painel (sem fluxo intermediário) | [bots nativos](docs/integracoes.md#bots-nativos-aba-integrações) |
| **Chatwoot** | aba **Integrações › Chatwoot**: cria a caixa e liga o webhook sozinho | [roteiro](docs/integracoes.md#chatwoot) |
| **Make / Zapier** | Custom webhook + HTTP request | [roteiro](docs/integracoes.md#make-e-zapier) |
| **CRMs, lojas, cobranças** | o sistema chama o n8n (ou a API) e o Ballys envia | [exemplos](docs/integracoes.md#crms-lojas-e-sistemas-próprios) |

O primeiro bot em 4 passos:

1. No n8n, crie uma credencial **Header Auth** com nome `apikey` e valor = sua `API_KEY`.
2. Importe [`integrations/n8n/01-auto-resposta.json`](integrations/n8n/01-auto-resposta.json) e escolha a credencial nos nós.
3. Ative o fluxo e copie a *Production URL* do webhook.
4. No painel: instância › **Eventos › Webhook** › ative, cole a URL › **Testar** › **Salvar**. Mande um "oi" de outro celular.

## API

Há duas APIs, as duas com o cabeçalho `apikey`:

- **Compatível com a Evolution v2** (`/instance`, `/message`, `/chat`, `/group`, `/settings`, `/webhook`, `/websocket`, `/rabbitmq`, `/proxy`, `/typebot`, `/openai`, `/dify`, `/flowise`, `/n8n`, `/evolutionBot`, `/chatwoot`). Aceita a `API_KEY` global ou o **token da instância** (que só enxerga aquela instância e não cria outras). A lista completa está no **Guia** do painel e em [docs/integracoes.md](docs/integracoes.md#api-compatível-com-a-evolution).
- **A API simples do Ballys**, abaixo, que o painel usa.

Toda rota em `/api` pede o cabeçalho `apikey: <API_KEY>` (ou `Authorization: Bearer <API_KEY>`). Dentro do Swarm, use `http://baileys-interno:3000`; de fora, a URL pública.

**Mensagens**

| Método | Rota | Corpo / parâmetros |
| --- | --- | --- |
| POST | `/api/instances/:name/messages/text` | `{ "number", "text" }` |
| POST | `/api/instances/:name/messages/media` | `{ "number", "mediatype": "image\|video\|audio\|document", "url" ou "base64" ou "mediaMessageId", "caption"?, "fileName"?, "mimetype"?, "ptt"?, "seconds"? }` |
| GET | `/api/instances/:name/messages` | `?number=`, `?limit=` (até 500), `?full=true` |
| GET | `/api/instances/:name/messages/:id/media` | baixa a mídia de uma mensagem; `?format=base64` devolve JSON |
| POST | `/api/instances/:name/chats/read` | `{ "number" }`: marca a conversa como lida |
| POST | `/api/instances/:name/presence` | `{ "presence": "available\|unavailable\|composing\|recording\|paused", "number"? }` |
| POST | `/api/instances/:name/check-numbers` | `{ "numbers": [...] }`: quais têm WhatsApp (até 50) |
| GET | `/api/instances/:name/groups` | grupos de que o número participa: `id` (use em `number`), `subject`, `size`, `isAdmin`, `canSend`, `watched`; `?refresh=true` ignora o cache de 10 min |
| GET | `/api/instances/:name/groups/watched` | grupos marcados como "acompanhados" |
| POST | `/api/instances/:name/status` | posta um status: `{ "type": "text\|image\|video\|audio", "content" (texto ou URL/base64), "caption"?, "backgroundColor"?, "font"? (0-5), "allContacts"?: true, "statusJidList"? }`; precisa de `statusEnabled` na conexão (senão `403`) |
| GET | `/api/instances/:name/status` | últimos 30 status postados |
| PUT / DELETE | `/api/instances/:name/groups/watched/:jid` | marca / desmarca um grupo como acompanhado; o PUT aceita `{ "subject"? }` |

`mediaMessageId` reenvia a mídia de uma mensagem já gravada (o `id` que chegou no webhook), com legenda nova, sem a automação baixar o arquivo. A mensagem pode ser de outra conexão: passe `"mediaInstance": "<conexão>"`. O tipo (`image`, `video`...) vem da mensagem original. Uso típico: repostar a foto de uma oferta no seu grupo (veja [docs/grupo-de-ofertas.md](docs/grupo-de-ofertas.md)).

Grupos **acompanhados** são os que a sua automação lê (por exemplo, grupos de ofertas). No painel, abra a conexão › *Grupos* para ver todos os grupos com o ID e ligar *Acompanhar*. As mensagens desses grupos chegam no webhook com `"watched": true`. Com `onlyWatchedGroups: true` na conexão, só elas disparam o webhook (conversas privadas também ficam de fora); o resto continua gravado no banco.

`number` aceita máscara (`+55 (11) 99999-0000`), o `replyTo` do webhook ou um grupo (`...@g.us`); o Ballys confere no WhatsApp e corrige o 9º dígito. Os envios aceitam também `"presence": false` (sem "digitando..."), `"delay"` (ms extras) e `"typingMs"` (duração exata do "digitando...").

Cada envio entra na fila da conexão e imita uma pessoa, então a resposta leva de 3 a 15 segundos. Códigos que importam: `409` conexão não conectada, `429` fila cheia ou limite de contatos novos do dia, `404` número sem WhatsApp.

**Conexões**

| Método | Rota | O que faz |
| --- | --- | --- |
| GET | `/health` | saúde (sem chave) |
| GET | `/api/info` | configuração ativa, sem segredos |
| GET / POST | `/api/instances` | lista / cria `{ "name", "webhookUrl"?, "webhookEvents"?, "pairingPhone"?, "connect"?: true }` |
| GET / PATCH / DELETE | `/api/instances/:name` | status / altera `webhookUrl`, `webhookEvents` e `onlyWatchedGroups` / apaga tudo |
| GET | `/api/instances/:name/qr` | `{ status, qr, image, pairingCode }` |
| POST | `/api/instances/:name/connect` | conecta (gera QR); aceita `{ "pairingPhone" }` |
| POST | `/api/instances/:name/disconnect` \| `restart` \| `logout` | pausa sem deslogar / reconecta / remove o aparelho |
| POST | `/api/instances/:name/webhook/test` | manda um evento `webhook.test`; aceita `{ "url" }` |

### Webhooks

Cada evento é um `POST` JSON no formato da Evolution: `event`, `instance`, `data`, `destination`, `date_time`, `sender`, `server_url`. São 25 eventos (`messages.upsert`, `messages.update`, `connection.update`, `qrcode.updated`, `send.message`, `contacts.upsert`, `groups.upsert`, `call`...), escolhidos por instância em **Eventos › Webhook**. Em `data` vêm os campos da Evolution (`key`, `pushName`, `message`, `messageType`, `messageTimestamp`) e os atalhos do Ballys. Uma mensagem chega assim:

```json
{
  "event": "messages.upsert",
  "instance": "vendas",
  "data": {
    "type": "notify", "replyTo": "5511999990000@s.whatsapp.net", "phone": "5511999990000",
    "pushName": "Ana", "text": "Oi, vocês abrem sábado?", "fromMe": false, "isGroup": false,
    "hasMedia": false, "mediaUrl": null,
    "key": { "remoteJid": "5511999990000@s.whatsapp.net", "fromMe": false, "id": "3EB0..." },
    "message": { "conversation": "Oi, vocês abrem sábado?" }, "messageType": "conversation"
  }
}
```

Para responder, mande `replyTo` em `number`. Ignore `fromMe: true` para o bot não responder a si mesmo. Com `WEBHOOK_TOKEN`, cada entrega leva `x-webhook-token` e `x-ballys-signature` (HMAC-SHA256 do corpo). Todos os campos: [docs/integracoes.md](docs/integracoes.md#o-que-chega-no-webhook).

## Deploy em produção (Swarm + Traefik)

Pré-requisitos: Docker Swarm iniciado e Traefik na rede `network_public` com o certresolver `letsencryptresolver` (o mesmo setup do n8n).

1. **DNS:** registro **A** `baileys.tekvosoft.com` apontando para o IP da VM. Na Cloudflare, deixe "DNS only" até o certificado sair.
2. **Imagem:** o CI publica `ghcr.io/dhqdev/ballys:latest` a cada merge na `main`. O GHCR cria o pacote como privado: deixe público (perfil › Packages › `ballys` › Package settings › Change visibility) ou faça `docker login ghcr.io` com um token `read:packages`.
3. **Senhas:**
   ```bash
   openssl rand -hex 32   # API_KEY
   openssl rand -hex 24   # POSTGRES_PASSWORD
   openssl rand -hex 24   # WEBHOOK_TOKEN
   ```
4. **Stack:** copie [`deploy/baileys-stack.yml`](deploy/baileys-stack.yml), troque os valores `TROQUE_` (a senha do banco nos dois serviços) e suba pelo Portainer (Stacks › Add stack) ou:
   ```bash
   docker stack deploy -c baileys-stack.yml --with-registry-auth baileys
   docker service logs -f baileys_baileys   # deve aparecer "Ballys no ar"
   ```
   Se a `API_KEY` ainda for a de exemplo, o container se recusa a subir e o log explica.
5. Abra `https://baileys.tekvosoft.com` e conecte o primeiro número.

**Atualizar:** `docker service update --image ghcr.io/dhqdev/ballys:latest --with-registry-auth baileys_baileys` (ou, no Portainer, *Update the service* com *Re-pull image*). As conexões voltam sozinhas. Para atualizar automaticamente, ative o *Service webhook* do serviço no Portainer e salve a URL no secret `PORTAINER_WEBHOOK_URL` do GitHub.

**Backup:** tudo está no volume `baileys_pgdata`.

```bash
docker exec $(docker ps -q -f name=baileys_postgres) pg_dump -U baileys baileys | gzip > baileys-$(date +%F).sql.gz
```

**CI:** pull requests rodam lint, testes no Node 20/22/24, auditoria, validação do Dockerfile e da stack e um smoke test com Postgres. A imagem só é publicada (`latest`, `sha-<commit>` e, em tags `v1.2.3`, `1.2.3`/`1.2`) se tudo passar.

**Releases:** cada push na `main` que passa no CI vira um GitHub Release automático (`v0.1.0`, `v0.1.1`, ...), com notas geradas a partir dos commits e a imagem marcada com a versão (`0.1.1` e `0.1`). O padrão é subir o patch; escreva `[minor]` ou `[major]` na mensagem do commit para subir mais.

## Variáveis de ambiente

| Variável | Padrão | Para quê |
| --- | --- | --- |
| `API_KEY` | (obrigatória) | protege painel e API; mínimo 16 caracteres |
| `PUBLIC_URL` | vazio | URL pública; monta o `mediaUrl` do webhook e o retorno do Chatwoot (obrigatória para o Chatwoot) |
| `POSTGRES_HOST` / `PORT` / `USER` / `PASSWORD` / `DB` | `localhost` / `5432` / `baileys` / `baileys` / `baileys` | banco (ou `DATABASE_URL`) |
| `WEBHOOK_URL` / `WEBHOOK_TOKEN` / `WEBHOOK_EVENTS` | vazio / vazio / padrão | webhook global, token/assinatura e eventos |
| `WEBHOOK_BY_EVENTS` | `false` | webhook global com uma URL por evento (`…/messages-upsert`) |
| `RABBITMQ_URI` / `RABBITMQ_EXCHANGE` | vazio / `ballys` | liga o RabbitMQ (cada instância escolhe em Eventos › RabbitMQ) |
| `STORE_MESSAGES` | `true` | grava mensagens (necessário para reenvios, mídia e histórico) |
| `MESSAGES_RETENTION_DAYS` | `0` | apaga mensagens com mais de N dias (`0` = nunca); recomendado `90` |
| `SYNC_FULL_HISTORY` | `false` | pede o histórico completo ao conectar |
| `BROWSER_NAME` | `Chrome` | nome em "Aparelhos conectados" |
| `QR_MAX_ATTEMPTS` | `6` | QR gerados antes de pausar a conexão |
| `HUMANIZE` … `NEW_CONTACTS_PER_DAY` | veja o doc | proteção contra banimento: [docs/anti-banimento.md](docs/anti-banimento.md) |
| `STATUS_MAX_RECIPIENTS` | `2000` | máximo de contatos que recebem cada status postado |
| `LOG_LEVEL` / `BAILEYS_LOG_LEVEL` | `info` / `warn` | logs |

## Documentação

| Documento | Assunto |
| --- | --- |
| [docs/integracoes.md](docs/integracoes.md) | n8n, IA, Typebot, Chatwoot, Make/Zapier, CRMs; formato do webhook; mídia |
| [docs/grupo-de-ofertas.md](docs/grupo-de-ofertas.md) | capturar ofertas de outros grupos e repostar com seu link de afiliado (Ballys + n8n) |
| [docs/anti-banimento.md](docs/anti-banimento.md) | o que o Ballys faz para o número não cair, e o que depende de você |
| [docs/como-funciona.md](docs/como-funciona.md) | como o Baileys funciona e as decisões do projeto |
| [docs/pontos-criticos.md](docs/pontos-criticos.md) | riscos conhecidos, o que já foi resolvido e o que vem a seguir |
| [`.claude/skills/`](.claude/skills) | guias por assunto (conexão, banco, envio, eventos, integrações, diagnóstico, deploy, painel); comece pelo [mapa](.claude/skills/ballys-mapa/SKILL.md) |

## Desenvolvimento

```bash
npm ci
npm run lint && npm run check && npm test
API_KEY=uma-chave-local-com-16+ POSTGRES_HOST=localhost npm run dev
```

> O Baileys não é oficial. O WhatsApp pode restringir números que fazem spam ou automação agressiva. Use números próprios e fale com quem espera sua mensagem.
