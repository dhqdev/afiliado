<p align="center">
  <img src="docs/img/bolinho-afiliado.png" width="220" alt="Bolinho, o mascote do Afiliado, de boné roxo escrito AFILIADO">
</p>

<h1 align="center">Afiliado</h1>

<p align="center">
  <b>Ofertas dos grupos que você acompanha, com o seu link de afiliado, postadas no seu grupo no ritmo de uma pessoa.</b><br>
  Conexões de WhatsApp, painel com métricas por número, fila de ofertas e um fluxo próprio por número, tudo no seu servidor.
</p>

<p align="center">
  <a href="#instalar">Instalar</a> ·
  <a href="#configurar">Configurar</a> ·
  <a href="#api">API</a> ·
  <a href="docs/plataforma.md">Guia completo</a> ·
  <a href="docs/anti-banimento.md">Anti-banimento</a>
</p>

---

## O que é

A plataforma **Afiliado** são duas peças:

- **o painel** (Ballys, o servidor de WhatsApp em cima do [Baileys](https://github.com/WhiskeySockets/Baileys)): conecta os números, lê os grupos, troca os links pelos seus links de afiliado do Mercado Livre, da Shopee e da Amazon, guarda as ofertas, decide o ritmo e posta. Cada número tem o seu fluxo, que você vê e edita na tela **Fluxo**;
- **Postgres**, onde ficam as sessões, as mensagens, as ofertas e as métricas.

```
grupos de ofertas ──► números LEITORES ──► fluxo do número: troca os links ──► fila de ofertas
                                                                                     │
seu grupo e seu status ◄── número POSTADOR ◄── ritmo de cada número ◄────────────────┘
```

As sessões ficam salvas no banco: reiniciou o servidor, os números voltam sozinhos, sem ler QR de novo.

## O painel

Abre em `https://afiliado.tekvosoft.com` (ou no seu domínio), entra com a `API_KEY` e também instala no celular como app.

Quem cuida de tudo é o **Bolinho**, o mascote de boné roxo: ele avisa quando um número cai, quando falta configurar algo na Automação e explica cada campo (dá para esconder as explicações e o boné em **Ajustes**). O visual segue o do Planejai: no notebook, o menu do lado ligado à barra de cima; no celular, a barra de baixo e cada número abre um menu em lista.

<p align="center">
  <img src="docs/img/painel.png" width="640" alt="Painel no notebook: menu do lado, barra de cima e a página de um número">
  &nbsp;
  <img src="docs/img/celular.png" width="180" alt="Painel no celular: menu do número em lista e a barra de baixo">
</p>

| Tela | O que tem |
| --- | --- |
| **Início** | enviadas, na fila, capturadas e recebidas no período, o quadro **Saúde** da automação e um resumo por número |
| **Ofertas** | a fila inteira com a prévia no formato do WhatsApp; postar agora, postar no status, descartar e reenfileirar |
| **Números** | as conexões (QR ou código de pareamento), os grupos de cada número com a chave **Acompanhar** e as **Métricas**: envios, mensagens recebidas, entradas e saídas nos grupos e ofertas |
| **Rodízio** | vários números no mesmo grupo, um posta de cada vez: quando o da vez cai ou para de responder, o próximo da fila assume sozinho; mostra quem posta agora, a última queda e o histórico, para cada grupo |
| **Automação** | número que posta, grupo de destino, ritmo e horário, tags e chaves de afiliado, cookies das contas, status do WhatsApp e alerta diário |

## Como funciona

1. **Captura.** Os números leitores acompanham os grupos de ofertas. Cada mensagem com link entra no fluxo do número que posta.
2. **Conversão.** O fluxo gera o link de afiliado da loja, monta a legenda e põe a oferta na fila do número. Ofertas repetidas são ignoradas.
3. **Ritmo.** A cada minuto o fluxo confere se é hora de postar, conforme o ritmo escolhido (cauteloso 40/dia, normal 60/dia, acelerado 100/dia ou personalizado), o horário de funcionamento e intervalos sorteados, mais curtos nos horários de pico. Às vezes ele "pula a vez", como uma pessoa faria.
4. **Envio.** O número postador manda a foto da oferta com a legenda no seu grupo, mostrando "digitando..." antes, como num celular.
5. **Status (opcional).** Ao longo do dia, o postador repete no status dele algumas das ofertas que já saíram no grupo (10 por dia por padrão).
6. **Alerta.** Às 23:30 o fluxo confere o dia e manda um WhatsApp se algo precisa de atenção (número caído, cookie vencendo, capturas ou envios falhando).

Detalhes e cuidados: [docs/grupo-de-ofertas.md](docs/grupo-de-ofertas.md).

## Instalar

### Em qualquer VM, com um comando

Numa VM Linux zerada (Ubuntu, Debian, Oracle Linux, Rocky, Amazon Linux; amd64 ou arm64), o [`install.sh`](install.sh) da raiz instala o git e o Docker se faltarem, baixa o código em `/opt/afiliado` e sobe tudo:

```bash
# o repositório é privado: um token do GitHub com leitura (Settings › Developer settings › Tokens)
export GH_TOKEN=ghp_...
curl -fsSL -H "Authorization: token $GH_TOKEN" https://raw.githubusercontent.com/dhqdev/afiliado/main/install.sh | sudo -E bash
```

Ele pergunta o domínio. **Deixe vazio** para abrir pelo IP da máquina, sem HTTPS (`http://IP:3000`), bom para testar; com domínio, ele cuida do Traefik e do certificado. Opções (depois do `bash -s --`, ou direto no `./install.sh`):

| Opção | O que faz |
| --- | --- |
| `--sem-dominio` | não pergunta o domínio: painel em `http://IP:3000` (outra porta: `PORTA=8080`) |
| `--build` | builda a imagem na própria VM, do código, em vez de puxar do GHCR |
| `--sim` | sem perguntas (use com `DOMAIN=...` e `ACME_EMAIL=...`) |

Com o código já clonado, é o mesmo: `sudo ./install.sh` na raiz (ou `deploy/install.sh`).

### Só com Docker

```bash
git clone https://github.com/dhqdev/afiliado && cd afiliado
API_KEY=$(openssl rand -hex 32) PANEL_PASSWORD=uma-senha docker compose up -d
```

Painel em `http://IP:3000` (usuário `admin` e a senha escolhida). Guarde `API_KEY` e `PANEL_PASSWORD` num `.env` nessa pasta. Sem acesso à imagem do GHCR: `docker compose up -d --build`.

### No Portainer

Se você já tem um Traefik no Swarm (padrão Portainer), em **Stacks › Add stack** cole [`deploy/afiliado-stack.yml`](deploy/afiliado-stack.yml) e preencha `DOMAIN`, `API_KEY` e `POSTGRES_PASSWORD` (gere cada chave com `openssl rand -hex 32`). Ela sobe o painel e um Postgres próprio.

### Comandos do instalador

O instalador gera as chaves no `deploy/.env`, detecta o Traefik (Swarm, container ou nenhum) e mostra os endereços. Guarde uma cópia do `.env`.

```bash
cd /opt/afiliado/deploy
sudo ./install.sh atualizar              # puxa as imagens novas (ou builda de novo) e reinicia o que mudou
sudo ./install.sh status                 # serviços e saúde
sudo ./install.sh logs                   # últimas linhas do painel
sudo ./install.sh auto-atualizar ligar   # atualiza sozinho a cada 15 min (desligar: auto-atualizar desligar)
sudo ./install.sh importar-ballys a.sql  # traz o banco de um Ballys antigo, com os números já conectados
```

Instalou sem domínio e agora tem um? `sudo DOMAIN=painel.seudominio.com ./install.sh` passa para HTTPS.

DNS, migração do servidor antigo, atualização automática e backup: [docs/plataforma.md](docs/plataforma.md).

## Configurar

1. **Números:** em **Números**, conecte o número que posta e os leitores (QR ou código). Nos leitores, abra **Grupos** e ligue **Acompanhar** nos grupos de ofertas. Se o seu grupo for "só admins postam", o postador precisa ser admin.
2. **Automação:**
   - **Envio:** número que posta, grupo de destino e número que recebe o alerta diário;
   - **Ritmo:** cauteloso, normal, acelerado (100/dia) ou personalizado, e o horário de funcionamento;
   - **Contas de afiliado:** tag do Mercado Livre, tag da Amazon, App ID e chave da Shopee;
   - **Cookies:** cole o cookie da conta logada no Mercado Livre e na Amazon; o painel confere e mostra a validade;
   - **Status do WhatsApp:** ligue e escolha quantas ofertas por dia.
3. **Início:** o quadro **Saúde** fica todo verde quando está tudo certo.

O caminho das ofertas de cada número fica em **Fluxo**: dá para ver, ajustar cada passo e testar com uma mensagem de exemplo sem postar nada.

## API

Toda rota em `/api` pede o cabeçalho `apikey: <API_KEY>` (ou `Authorization: Bearer <API_KEY>`). `GET /health` responde sem chave.

**Plataforma** (`/api/afiliados`)

| Método | Rota | O que faz |
| --- | --- | --- |
| GET | `/info` | listas e padrões que o painel usa: status, lojas, ritmos, tipos de nó do fluxo e fuso |
| GET | `/visao` | números do período para o Início (`?dias=`) |
| GET | `/saude` | itens do quadro Saúde |
| GET | `/numeros` · `/numeros/:name` | métricas por número (`?dias=`) |
| GET / PUT | `/config` | lê / grava o que vale para todos os números; os segredos voltam mascarados |
| POST | `/pausa` | `{ "pausado": true }` pausa ou retoma os envios |
| POST / DELETE | `/cookies` · `/cookies/:loja` | grava `{ "loja", "cookie" }` (conferido antes) / apaga |
| GET | `/ofertas` | lista com filtros (`?status=`, `?loja=`, `?q=`) |
| GET | `/ofertas/:id` | uma oferta |
| POST | `/ofertas/:id/postar` | posta no grupo de destino agora |
| POST | `/ofertas/:id/status` | posta no status do número que posta |
| POST | `/ofertas/:id/descartar` · `/ofertas/:id/reenfileirar` | tira da fila / devolve para a fila |
| GET / PUT | `/automacoes/:name` | automação e fluxo de um número |
| GET | `/ritmo` · `/status` | prévia do próximo envio no grupo / no status |
| GET | `/relatorio` | resumo do dia para o alerta |

**Conexões e mensagens** (`/api/instances`)

| Método | Rota | O que faz |
| --- | --- | --- |
| GET / POST | `/api/instances` | lista / cria `{ "name", "pairingPhone"?, "connect"?: true }` |
| GET / PATCH / DELETE | `/api/instances/:name` | status / altera webhook e `onlyWatchedGroups` / apaga |
| GET | `/api/instances/:name/qr` | `{ status, qr, image, pairingCode }` |
| POST | `/api/instances/:name/connect` \| `disconnect` \| `restart` \| `logout` | conecta / pausa / reconecta / remove o aparelho |
| POST | `/api/instances/:name/messages/text` | `{ "number", "text" }` |
| POST | `/api/instances/:name/messages/media` | `{ "number", "mediatype", "url" ou "base64" ou "mediaMessageId", "caption"? }` |
| GET | `/api/instances/:name/messages` | `?number=`, `?limit=` |
| GET | `/api/instances/:name/groups` | grupos do número, com `id`, `subject`, `isAdmin`, `canSend` e `watched` |
| PUT / DELETE | `/api/instances/:name/groups/watched/:jid` | liga / desliga **Acompanhar** num grupo |
| GET / POST | `/api/instances/:name/groups/:jid/requests` | pedidos para entrar no grupo (admin) / responde `{ "participants": [...] ou "all", "action": "approve" \| "reject" }` |
| PUT | `/api/instances/:name/groups/:jid/approval` | `{ "on": true }` liga "aprovar novos participantes" no grupo |
| GET | `/api/instances/:name/channels/info?link=` | canal do WhatsApp pelo link (ou JID): `id`, `nome`, `seguidores`, `link`, `papel` e `podePostar` |
| POST | `/api/instances/:name/channels` | cria um canal `{ "name", "description"? }` com o número como dono |
| POST | `/api/instances/:name/status` | posta um status (texto, foto, vídeo ou áudio) |

`number` aceita máscara (`+55 (11) 99999-0000`), um grupo (`...@g.us`) ou um canal (`...@newsletter`, foto/vídeo/texto, sem "digitando"). `mediaMessageId` reenvia a mídia de uma mensagem já gravada, sem baixar o arquivo de novo; é assim que a foto da oferta chega ao seu grupo. Cada envio entra na fila do número e imita uma pessoa, então a resposta leva de 3 a 15 segundos. Códigos que importam: `409` número desconectado, `429` fila cheia ou limite de contatos novos do dia, `404` número sem WhatsApp.

O Ballys também responde às rotas da Evolution API v2 (`/instance`, `/message`, `/chat`, `/group`, `/webhook`), então integrações feitas para a Evolution funcionam trocando só a URL.

### Webhook

Cada conexão pode mandar os eventos para uma URL (formato da Evolution: `event`, `instance`, `data`). Uma mensagem chega com atalhos prontos para automação: `replyTo`, `phone`, `text`, `mediaUrl`, `isGroup` e `watched`. Com `WEBHOOK_TOKEN` (opcional), cada entrega leva `x-webhook-token` e `x-ballys-signature` (HMAC-SHA256 do corpo), para o seu sistema conferir quem mandou.

## Variáveis de ambiente

As stacks já trazem tudo preenchido. As principais:

| Variável | Padrão | Para quê |
| --- | --- | --- |
| `PANEL_USER` / `PANEL_PASSWORD` | `admin` / vazio | login do painel (usuário e senha). Sem senha, o painel pede a `API_KEY` |
| `API_KEY` | (obrigatória) | chave da API (integrações e scripts); mínimo 16 caracteres |
| `PUBLIC_URL` | vazio | endereço público do painel; monta o `mediaUrl` |
| `POSTGRES_HOST` / `PORT` / `USER` / `PASSWORD` / `DB` | `localhost` / `5432` / `baileys` / `baileys` / `baileys` | banco (ou `DATABASE_URL`) |
| `WEBHOOK_TOKEN` | vazio | opcional: token e assinatura das entregas do webhook |
| `WEBHOOK_URL` / `WEBHOOK_EVENTS` | vazio / padrão | webhook global e seus eventos |
| `STORE_MESSAGES` | `true` | grava as mensagens (necessário para repostar a mídia) |
| `MESSAGES_RETENTION_DAYS` | `30` | apaga mensagens com mais de N dias (`0` = nunca) |
| `AFILIADOS_RETENTION_DAYS` | `7` | apaga ofertas com mais de N dias (eventos de grupo: 3x) |
| `SYNC_FULL_HISTORY` | `true` | pede o histórico completo ao conectar |
| `QR_MAX_ATTEMPTS` | `6` | QR gerados antes de pausar a conexão |
| `STARTUP_CONNECT_GAP` | `10` | Depois de reiniciar, segundos entre religar um número e o próximo (±30%), para não conectar todos juntos do mesmo IP; `0` = todos de uma vez |
| `BLOQUEIO_ESPERA_HORAS` | `3` | Número bloqueado pelo WhatsApp (403): horas até tentar conectar de novo sozinho (dobra a cada bloqueio seguido, até 24 h) |
| `HUMANIZE` … `NEW_CONTACTS_PER_DAY` | veja o doc | ritmo humano e limites de envio: [docs/anti-banimento.md](docs/anti-banimento.md) |
| `STATUS_MAX_RECIPIENTS` | `2000` | máximo de contatos que recebem cada status |
| `TZ` | `America/Sao_Paulo` | fuso do horário de funcionamento e do alerta |
| `LOG_LEVEL` / `BAILEYS_LOG_LEVEL` | `info` / `warn` | logs |

## Imagens, CI e releases

Cada push e pull request roda lint, testes no Node 20/22/24, auditoria, validação do Dockerfile, das stacks e do `install.sh`, e um teste com a stack inteira de pé (painel + Postgres). Se tudo passar na `main`:

- publica `ghcr.io/dhqdev/afiliado` (amd64 e arm64) com `latest`, `sha-<commit>` e a versão;
- cria um GitHub Release (`v0.3.2`, ...). O padrão sobe o patch; `[minor]` ou `[major]` na mensagem do commit sobe mais;
- atualiza o servidor por SSH (`DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_SSH_KEY`), se os secrets existirem.

O painel acha a versão nova sozinho pelo pacote do GHCR (o repositório pode ficar privado; o pacote precisa ser público em *Package settings › Change visibility*) e o botão **Atualizar** do Início troca a imagem pelo Docker: a stack monta `/var/run/docker.sock` e o painel atualiza o próprio serviço (Swarm/Portainer) ou o container (Compose). Não precisa de webhook do Portainer.

## Documentação

| Documento | Assunto |
| --- | --- |
| [docs/plataforma.md](docs/plataforma.md) | instalar, migrar, configurar, atualizar e fazer backup |
| [docs/grupo-de-ofertas.md](docs/grupo-de-ofertas.md) | captura, conversão e repost das ofertas |
| [docs/anti-banimento.md](docs/anti-banimento.md) | o que o Ballys faz para o número não cair, e o que depende de você |
| [docs/como-funciona.md](docs/como-funciona.md) | como o Baileys funciona e as decisões do projeto |
| [docs/pontos-criticos.md](docs/pontos-criticos.md) | riscos conhecidos e o que vem a seguir |

## Desenvolvimento

```bash
npm ci
npm run lint && npm run check && npm test
API_KEY=uma-chave-local-com-16+ POSTGRES_HOST=localhost npm run dev
```

Node 22, Express 5, Baileys 7 e Postgres; o painel é HTML e JS puro, sem build. As tabelas são criadas e atualizadas sozinhas na subida.

> O Baileys não é oficial. O WhatsApp pode restringir números que fazem spam ou automação agressiva. Use números próprios, poste em grupos onde as pessoas esperam as ofertas e mantenha o ritmo cauteloso no começo.
