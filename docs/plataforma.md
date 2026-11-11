# Plataforma Afiliado

Tudo num lugar só: as conexões de WhatsApp, o painel com as métricas de cada número, a fila de ofertas e o fluxo de cada número, que troca os links pelos seus links de afiliado e posta no ritmo escolhido.

```
grupos de ofertas ──► números LEITORES ──► fluxo do número: troca os links ──► fila de ofertas
                                                                                     │
seu grupo ◄──────────── número POSTADOR ◄── ritmo do número (a cada minuto) ◄────────┘
```

| Parte | Onde | O que faz |
| --- | --- | --- |
| **Painel** (Ballys) | `https://afiliado.tekvosoft.com` | conexões, métricas, fluxo de cada número, links de afiliado, fila de ofertas, ritmo de postagem, envio e alerta diário |
| **Postgres** | só dentro da stack | banco `ballys` |
| **Traefik** | o que já existe no servidor, ou um próprio | HTTPS com Let's Encrypt |

A configuração fica toda no painel: **Automação** (o que vale para cada número e para todos) e **Fluxo** (o caminho das ofertas de cada número).

## Instalar num servidor novo

Precisa de uma VPS com Docker (`curl -fsSL https://get.docker.com | sh`) e de um registro DNS **A** do domínio do painel (ex.: `afiliado.tekvosoft.com`) apontando para o IP dela.

Na Cloudflare, deixe "DNS only" (nuvem cinza) até o certificado sair.

```bash
git clone https://github.com/dhqdev/afiliado /opt/afiliado
cd /opt/afiliado/deploy
sudo ./install.sh
```

O `install.sh`:

1. pergunta o domínio (e o e-mail do Let's Encrypt, se for subir um Traefik) e cria o `deploy/.env` com chaves novas (`API_KEY`, senha do painel e senha do banco);
2. procura um Traefik no servidor:
   - **Swarm com Traefik** (padrão Portainer) → sobe a stack `afiliado` com [`afiliado-stack.yml`](../deploy/afiliado-stack.yml) na rede e no certresolver desse Traefik;
   - **container do Traefik** → sobe com [`compose.yml`](../deploy/compose.yml) na rede dele;
   - **nenhum** → sobe também um Traefik próprio ([`compose.traefik.yml`](../deploy/compose.traefik.yml)) nas portas 80 e 443;
3. espera o painel ficar pronto e mostra o endereço.

Guarde uma cópia do `deploy/.env`: sem ele o banco não abre.

**VM sem nada instalado:** o `install.sh` da raiz do repositório instala o git e o Docker antes (veja o README). **Sem domínio:** deixe o domínio vazio (ou use `--sem-dominio`) e o painel abre em `http://IP:3000`, sem Traefik e sem HTTPS; libere a porta no firewall da nuvem. **Sem acesso ao GHCR:** `--build` faz a imagem na própria VM, do código da pasta, e o `atualizar` continua buildando.

**Imagem privada:** o GitHub Actions publica `ghcr.io/dhqdev/afiliado`. O GHCR cria o pacote como privado. Deixe-o público (github.com › seu perfil › Packages › pacote › Package settings › Change visibility) ou rode o instalador com um token `read:packages`:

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

As ofertas antigas não são migradas: a fila nova começa vazia e enche com as próximas ofertas capturadas.

## Configurar (uma vez)

1. **Números:** conecte o número que **posta** e os números **leitores**. Nos leitores, abra **Grupos** e ligue **Acompanhar** nos grupos de ofertas. O postador precisa ser admin do seu grupo se ele for "só admins postam".
2. **Automação:**
   - **Envio:** conexão que posta, grupo de destino e número que recebe o alerta diário;
   - **Ritmo de postagem:** cauteloso (40/dia), normal (60/dia), acelerado (100/dia) ou personalizado, e o horário de funcionamento;
   - **Contas de afiliado:** tag do Mercado Livre, tag da Amazon, App ID e chave da Shopee;
   - **Cookies das contas:** cole o cookie da conta logada no Mercado Livre e na Amazon (o painel confere e mostra a validade).
3. **Status do WhatsApp (opcional):** em Automação, ligue **Postar ofertas no status** e escolha quantas por dia (sugestão: 10). O número que posta repete no status dele as ofertas com foto que já saíram no grupo, espalhadas no horário de funcionamento, para todos os contatos. Cada oferta também tem o botão **Postar no status**.
4. **Início:** o quadro **Saúde** fica todo verde quando está tudo ligado.

Em **Fluxo** fica o caminho das ofertas de cada número, já pronto: captura nos grupos acompanhados, troca dos links, fila, postagem no ritmo e a checagem das 23:30, que manda o alerta no WhatsApp se algo precisa de atenção. Dá para ajustar cada passo e testar com uma mensagem de exemplo sem postar nada.

## Captação (convidar quem está nos grupos)

Em **Automação › Grupos**, o botão **Participantes** mostra quem está num grupo (com o nome que o número conhece e se a pessoa já está no seu grupo) e salva os escolhidos na fila de convites. Em **Automação › Captação**:

- **Resumo:** captados, convites e entradas no dia, pedidos de SAIR, funil e os últimos 14 dias. "Entrou no grupo" é marcado quando a pessoa convidada entra no grupo do link (algum número conectado precisa estar nesse grupo).
- **Contatos:** **Convidar** manda pelo número (com "digitando…", pela fila de envio); **Pelo celular** abre o `wa.me` com o texto pronto. Os dois contam no limite do dia.
- **Mensagem:** link do grupo e texto com `{nome}`, `{grupo}`, `{link}` e opções sorteadas `{a|b}`, para ninguém receber o texto idêntico.
- **Automação:** um convite por vez, no horário, com intervalo sorteado; limite por dia (máximo 40 e nunca acima de `NEW_CONTACTS_PER_DAY`). Para sozinha depois de 3 falhas seguidas.
- **Não enviar:** quem respondeu SAIR (vale para todos os números, para sempre) e os números que você colar.

Ninguém recebe o convite duas vezes, por nenhum número. Código em `src/afiliados/captacao.js` (tabela `cap_contatos`, configuração em `aff_settings` com a chave `captacao:<número>`) e `public/captacao.js`.

## Atualização automática pelo GitHub Actions

Cada push na `main` que passa nos testes publica a imagem. Para o servidor atualizar sozinho, crie em *Settings › Secrets and variables › Actions*:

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
