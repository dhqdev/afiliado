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
   - **Ritmo de postagem:** cauteloso (40/dia), normal (60/dia), acelerado (100/dia) ou personalizado, e o horário de funcionamento. Número recém-pareado **aquece** por 7 dias (15, 25, 35... posts por dia, sem status nos 3 primeiros); veja [anti-banimento](anti-banimento.md#postagem-de-ofertas-nos-grupos);
   - **Contas de afiliado:** tag do Mercado Livre, tag da Amazon, App ID e chave da Shopee;
   - **Cookies das contas:** cole o cookie da conta logada no Mercado Livre e na Amazon (o painel confere e mostra a validade).
3. **Status do WhatsApp (opcional):** em Automação, ligue **Postar ofertas no status** e escolha quantas por dia (sugestão: 10). O número que posta repete no status dele as ofertas com foto que já saíram no grupo, espalhadas no horário de funcionamento, para todos os contatos. Cada oferta também tem o botão **Postar no status**.
4. **Canal do WhatsApp (opcional):** em **Automação › Envio**, cole o link do canal (ou crie um ali mesmo com o número). Cada oferta que sai no grupo sai também no canal, de 15 a 45 s depois, pelo mesmo número, com a foto e a legenda. Canal não tem o limite de 1024 pessoas do grupo e ninguém vê o número de ninguém. O número precisa ser dono ou administrador do canal (no rodízio, todos os números da fila). O detalhe de cada oferta mostra se ela saiu no canal; o nó **Postar no grupo** do Fluxo liga e desliga a repetição.
5. **Pedidos para entrar (opcional):** em **Automação › Grupos**, o botão **Pedidos** (nos grupos em que o número é admin) liga "pedir aprovação para entrar" e mostra quem pediu, para aprovar ou recusar um a um ou todos. Em **Automação › Envio**, **Aprovar sozinho quem pede para entrar** faz o número que posta aprovar os pedidos do grupo de destino: de 2 a 6 min depois do pedido, até 20 por vez e só no horário de funcionamento (o que chega de madrugada espera a manhã).
6. **Início:** ofertas por dia, horário das postagens, situação das ofertas, o que está acontecendo agora e o resumo de cada número.

Em **Fluxo** fica o caminho das ofertas de cada número, já pronto: captura nos grupos acompanhados, troca dos links, fila, postagem no ritmo e a checagem das 23:30, que manda o alerta no WhatsApp se algo precisa de atenção. Abrir o Fluxo de um número que ainda não posta já liga esse fluxo pronto nele, sem perguntar (só não liga se o número alimenta outro ou é reserva no rodízio de outro: aí a tela leva ao fluxo de lá). Dá para ajustar cada passo e testar com uma mensagem de exemplo sem postar nada; o botão **Fluxo pronto** desfaz os ajustes e volta ao padrão, mantendo o grupo, o ritmo e o horário.

## Rodízio de números (vários números no mesmo grupo)

Na tela **Rodízio** cada grupo de destino tem a sua **fila de números**. Todos ficam no mesmo grupo, mas só um posta de cada vez (o "da vez"): as ofertas, o status, os cupons e os alertas saem por ele.

```
grupo Achados  ·  fila:  [ principal ]  reserva1  reserva2  reserva3      principal = posta agora
                              │ caiu e não voltou em 60 min
                              ▼
                         principal  [ reserva1 ]  reserva2  reserva3      reserva1 assume sozinho
```

- **Quando troca:** deslogado, bloqueado pelo WhatsApp ou desligado no painel troca **na hora**. Caiu e está reconectando, ou os envios estão falhando, espera o tempo escolhido no grupo (padrão **60 min**; dá para escolher de 5 min a 4 h) para dar chance de ele voltar. Assume o próximo **conectado** logo abaixo na fila (e depois volta para o começo).
- **Reinício do servidor (atualização, por exemplo):** os números religam **um de cada vez**, uns 10 s depois do anterior (`STARTUP_CONNECT_GAP`), para o WhatsApp não ver todos conectando no mesmo segundo do mesmo IP. Enquanto espera, o número aparece como **Na fila para religar**; o rodízio não troca nem registra queda por isso.
- **Reconexão:** quem cai continua na fila. Queda comum (rede, timeout, servidor do WhatsApp) religa sozinha na hora, com espera crescente que nunca desiste; se o número ficar desconectado com a sessão salva, o rodízio ainda tenta conectar de novo depois de 2 min e a cada 20 min.
- **Bloqueio:** se o WhatsApp bloquear o número (código 403), ele sai da vez na hora e o próximo da fila assume. Ninguém insiste nele (insistir só prolonga o bloqueio): a sessão fica salva e, depois de 3 h, ele tenta conectar de novo sozinho e volta para a fila como reserva. Bloqueou de novo em menos de 48 h, a espera dobra (6 h, 12 h, até 24 h). A espera fica no banco, então reiniciar o servidor não fura o bloqueio. Ajuste com `BLOQUEIO_ESPERA_HORAS`. O painel mostra **Bloqueado · volta às HH:MM** e o histórico do grupo registra.
- Deslogado (aparelho removido, 401) precisa ler o QR de novo (botão **Conectar** na fila).
- **O que a tela mostra:** quem posta agora e desde quando, o aviso "o próximo assume em X min" quando o da vez está com problema, a última troca, a última queda, o tempo de troca, cada número da fila (conectado ou não, se está no grupo e se é admin, posts de hoje, última queda) e o **histórico** (começou, caiu, voltou, troca automática ou manual, envio falhando, sem reserva).
- **Ações:** adicionar número, subir/descer na fila, tirar da fila, **Usar agora** (troca na mão) e ligar/desligar o rodízio do grupo.
- **Alerta:** a cada troca (e quando não sobra nenhum número de reserva), o painel manda uma mensagem para o número de alerta (Automação › Captura e alertas).
- **Vários grupos ao mesmo tempo:** **Novo grupo** escolhe o número principal, o grupo de destino e de quais números vêm as ofertas. Cada grupo tem a sua fila de números, a sua fila de ofertas e o seu ritmo. Um número fica em um grupo só.

O ritmo, o fluxo e a fila de ofertas do grupo continuam sendo os do número principal (em **Automação**, com ele escolhido no topo); o rodízio só decide qual número manda. Os números da fila precisam estar no grupo (e ser admin, se só admins postam): a fila avisa "Fora do grupo" ou "Não é admin". Se o número principal também é o único que lê os grupos de ofertas, as capturas param quando ele cai: use um número leitor separado (em **Envio › De onde vêm as ofertas**).

Código em `src/afiliados/rodizio.js` (tabelas `aff_rodizios` e `aff_rodizio_eventos`; `aff_offers.posted_by` guarda qual número postou) e `public/rodizio.js`.

## Captação (números de quem está nos grupos)

Em **Automação › Grupos**, o botão **Participantes** mostra quem está num grupo (com o nome que o número conhece) e guarda os escolhidos. Em **Automação › Captação** ficam os contatos separados por grupo, com busca, **Copiar números** e **Baixar planilha** (CSV com número, nome, grupo e admin). Grupos que escondem o número guardam só o nome.

O painel **não manda mensagem** para esses contatos. Código em `src/afiliados/captacao.js` (tabela `cap_contatos`) e `public/captacao.js`.

## Atualizar

Cada push na `main` que passa nos testes publica a imagem no GHCR com a versão (`1.2.3`, `latest` e `sha-…`). O painel lê a versão publicada direto no **pacote** do GHCR, então o repositório pode ficar **privado**; só o pacote precisa ser **público** (GitHub › Packages › afiliado › *Package settings* › *Change visibility* › Public). Com o pacote privado, defina `GHCR_TOKEN` (token com `read:packages`) na stack.

No **Início**, o cartão **Versão** mostra a instalada e a publicada. Quando sai uma nova, aparece **Atualizar agora**: o painel baixa a imagem e troca a si mesmo pelo Docker, sem webhook do Portainer:

- **Swarm / Portainer:** atualiza o próprio serviço para a imagem nova (como `docker service update --image`). Com `order: stop-first`, as sessões fecham sem deslogar e voltam sozinhas em uns 30 s.
- **Compose (`install.sh`):** baixa a imagem e um container auxiliar (`docker:cli`) roda `docker compose up -d` só no serviço do painel.

Para isso a stack monta o socket do Docker no serviço do painel (já vem em `afiliado-stack.yml` e `compose.yml`):

```yaml
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
```

Quem subiu a stack antes desta versão: no Portainer, em **Stacks › afiliado › Editor**, acrescente esse `volumes` no serviço `ballys` e clique em **Update the stack** (uma vez só). O container começa como root só para entrar no grupo do socket e na mesma hora vira o usuário `node`. O cartão diz o que falta quando o botão não pode funcionar (socket não montado, imagem buildada na VPS, pacote privado). Depois de cada atualização, o painel apaga as imagens antigas (fica a atual e a anterior).

### Atualização pelo GitHub Actions (opcional)

Para o servidor atualizar sozinho a cada push, sem clicar no botão, crie em *Settings › Secrets and variables › Actions*:

| Secret | Valor |
| --- | --- |
| `DEPLOY_HOST` | IP ou domínio do servidor |
| `DEPLOY_USER` | usuário SSH (root ou do grupo docker) |
| `DEPLOY_SSH_KEY` | chave privada SSH desse usuário |
| `DEPLOY_PATH` | opcional; padrão `/opt/afiliado/deploy` |

O job **Atualiza o servidor** entra por SSH, faz `git pull` e roda `./install.sh atualizar`.

## Backup

```bash
docker exec $(docker ps -q -f name=afiliado.*postgres) pg_dumpall -U afiliado | gzip > afiliado-$(date +%F).sql.gz
```

Guarde junto o `deploy/.env`.
