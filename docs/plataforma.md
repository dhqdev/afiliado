# Plataforma Afiliado

Tudo num lugar só: as conexões de WhatsApp, o painel com as métricas de cada número, a fila de ofertas e o n8n que troca os links pelos seus links de afiliado.

```
grupos de ofertas ──► números LEITORES ──► Ballys ──► n8n (fluxo AFILIADO): troca os links ──► Ballys: fila de ofertas
                                                                                                   │
seu grupo ◄──────────── número POSTADOR ◄── Ballys decide o ritmo ◄── sonda do n8n a cada 2 min ◄──┘
```

| Parte | Onde | O que faz |
| --- | --- | --- |
| **Ballys** | `https://afiliado.tekvosoft.com` | conexões, painel, métricas, fila de ofertas, ritmo de postagem, envio |
| **n8n** | `https://n8n.afiliado.tekvosoft.com` | um fluxo só (**AFILIADO · Captura e envio de ofertas**): converte os links, chama a sonda e manda o alerta diário |
| **Postgres** | só dentro da stack | bancos `ballys` e `n8n` |
| **Traefik** | o que já existe no servidor, ou um próprio | HTTPS com Let's Encrypt |

A configuração fica toda no painel (aba **Automação**): o n8n busca as chaves, tags e cookies no Ballys a cada execução. Não precisa abrir o n8n para nada no dia a dia.

## Instalar num servidor novo

Precisa de uma VPS com Docker (`curl -fsSL https://get.docker.com | sh`) e de dois registros DNS **A** apontando para o IP dela:

| Nome | Para |
| --- | --- |
| `afiliado.tekvosoft.com` | o painel |
| `n8n.afiliado.tekvosoft.com` | o n8n |

Na Cloudflare, deixe "DNS only" (nuvem cinza) até o certificado sair.

```bash
git clone https://github.com/dhqdev/afiliado /opt/afiliado
cd /opt/afiliado/deploy
sudo ./install.sh
```

O `install.sh`:

1. pergunta os dois domínios (e o e-mail do Let's Encrypt, se for subir um Traefik) e cria o `deploy/.env` com chaves novas (`API_KEY`, `WEBHOOK_TOKEN`, senha do banco e chave do n8n);
2. procura um Traefik no servidor:
   - **Swarm com Traefik** (padrão Portainer) → sobe a stack `afiliado` com [`afiliado-stack.yml`](../deploy/afiliado-stack.yml) na rede e no certresolver desse Traefik;
   - **container do Traefik** → sobe com [`compose.yml`](../deploy/compose.yml) na rede dele;
   - **nenhum** → sobe também um Traefik próprio ([`compose.traefik.yml`](../deploy/compose.traefik.yml)) nas portas 80 e 443;
3. espera o Ballys e o n8n ficarem prontos e mostra os endereços.

Guarde uma cópia do `deploy/.env`: sem ele o banco e as credenciais do n8n não abrem.

**Imagens privadas:** o GitHub Actions publica `ghcr.io/dhqdev/afiliado` e `ghcr.io/dhqdev/afiliado-n8n`. O GHCR cria os pacotes como privados. Deixe os dois públicos (github.com › seu perfil › Packages › pacote › Package settings › Change visibility) ou rode o instalador com um token `read:packages`:

```bash
sudo GHCR_USER=dhqdev GHCR_TOKEN=ghp_... ./install.sh
```

### Comandos

```bash
sudo ./install.sh atualizar              # puxa as imagens novas e reinicia o que mudou
sudo ./install.sh status                 # serviços e saúde
sudo ./install.sh importar-ballys a.sql  # traz o banco do Ballys antigo (veja abaixo)
```

## Migrar do servidor antigo

As conexões (sessões do WhatsApp), os grupos acompanhados e as configurações dos números moram no banco do Ballys. Trazendo o banco, os números voltam sem ler QR.

1. No servidor **antigo**, gere o dump e pare o Ballys antigo (dois servidores com a mesma sessão derrubam o número):
   ```bash
   docker exec $(docker ps -q -f name=baileys_postgres) pg_dump -U baileys -d baileys --no-owner --no-acl > ballys.sql
   docker service scale baileys_baileys=0
   ```
2. Copie o `ballys.sql` para `/opt/afiliado/deploy/` no servidor novo e rode:
   ```bash
   sudo ./install.sh importar-ballys ballys.sql
   ```
   Ele para o Ballys novo, troca o banco pelo do dump e sobe de novo. As tabelas novas (ofertas e métricas) são criadas na subida.
3. Abra o painel: os números aparecem conectados em alguns segundos.

As ofertas e o histórico das data tables do n8n antigo não são migrados: a fila nova começa vazia e enche com as próximas ofertas capturadas.

## Configurar (uma vez)

1. **Números:** conecte o número que **posta** e os números **leitores**. Nos leitores, abra **Grupos** e ligue **Acompanhar** nos grupos de ofertas. O postador precisa ser admin do seu grupo se ele for "só admins postam".
2. **Automação:**
   - **Envio:** conexão que posta, grupo de destino e número que recebe o alerta diário;
   - **Ritmo de postagem:** cauteloso (40/dia), normal (60/dia) ou personalizado, e o horário de funcionamento;
   - **Contas de afiliado:** tag do Mercado Livre, tag da Amazon, App ID e chave da Shopee;
   - **Cookies das contas:** cole o cookie da conta logada no Mercado Livre e na Amazon (o painel confere e mostra a validade).
3. **Status do WhatsApp (opcional):** em Automação, ligue **Postar ofertas no status** e escolha quantas por dia (sugestão: 10). O número que posta repete no status dele as ofertas com foto que já saíram no grupo, espalhadas no horário de funcionamento, para todos os contatos. Cada oferta também tem o botão **Postar no status**.
4. **Início:** o quadro **Saúde** fica todo verde quando está tudo ligado.

O n8n não precisa de nada: no primeiro acesso ele pede para criar o usuário dono, e o fluxo já está lá, publicado, com as credenciais **Ballys API** e **Ballys Webhook** criadas a partir do `.env`.

### Usando um n8n que você já tem

Para não subir outro n8n, use [`afiliado-stack-n8n-externo.yml`](../deploy/afiliado-stack-n8n-externo.yml) (só Ballys e Postgres) com `N8N_URL` apontando para o seu n8n. No n8n, crie duas credenciais Header Auth (`apikey` = `API_KEY` e `x-webhook-token` = `WEBHOOK_TOKEN`) e importe o fluxo [`afiliado.json`](../integrations/n8n/afiliado.json) trocando `{{ $env.BALLYS_URL || 'http://ballys:3000' }}` pelo endereço do painel.

## O fluxo do n8n

[`integrations/n8n/afiliado.json`](../integrations/n8n/afiliado.json) vem dentro da imagem `afiliado-n8n`. Na subida, o n8n:

- recria as credenciais com a `API_KEY` e o `WEBHOOK_TOKEN` do `.env` (trocou a chave, reiniciou, pronto);
- importa e publica o fluxo quando a versão da imagem é diferente da que já está instalada. Edições feitas no editor ficam até a próxima versão do fluxo. Para não sobrescrever nunca, use `AFILIADO_SYNC_FLUXO=nunca` no serviço do n8n; para forçar, `AFILIADO_SYNC_FLUXO=sempre`.

O fluxo tem três partes:

| Gatilho | Faz |
| --- | --- |
| **Webhook** `afiliado-captura` | recebe do Ballys cada mensagem com link dos grupos acompanhados, gera o link de afiliado (ML, Shopee ou Amazon) e grava a oferta em `POST /api/afiliados/ofertas` |
| **Sonda** a cada 2 min | pergunta `POST /api/afiliados/tick`. Quando o Ballys diz que é hora, espera o tempo sorteado e chama `POST /api/afiliados/ofertas/:id/postar` |
| **Checagem diária** 23:30 | `GET /api/afiliados/relatorio` e manda o alerta no WhatsApp se algo precisa de atenção |

## Atualização automática pelo GitHub Actions

Cada push na `main` que passa nos testes publica as duas imagens. Para o servidor atualizar sozinho, crie em *Settings › Secrets and variables › Actions*:

| Secret | Valor |
| --- | --- |
| `DEPLOY_HOST` | IP ou domínio do servidor |
| `DEPLOY_USER` | usuário SSH (root ou do grupo docker) |
| `DEPLOY_SSH_KEY` | chave privada SSH desse usuário |
| `DEPLOY_PATH` | opcional; padrão `/opt/afiliado/deploy` |

O job **Atualiza o servidor** entra por SSH, faz `git pull` e roda `./install.sh atualizar`. Quem usa Portainer pode, em vez disso, salvar o webhook do serviço em `PORTAINER_WEBHOOK_URL`.

## Backup

```bash
docker exec $(docker ps -q -f name=afiliado.*postgres) pg_dumpall -U afiliado | gzip > afiliado-$(date +%F).sql.gz
```

Guarde junto o `deploy/.env`.
