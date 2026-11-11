#!/usr/bin/env bash
# Instala (ou atualiza) a plataforma Afiliado em qualquer VPS com Docker.
#
#   sudo ./install.sh                         instala: cria o .env, escolhe o Traefik e sobe tudo
#   sudo ./install.sh atualizar               puxa as imagens novas (ou builda de novo, com --build) e reinicia
#   sudo ./install.sh status                  mostra os serviços
#   sudo ./install.sh logs                    últimas linhas do painel
#   sudo ./install.sh auto-atualizar ligar    atualiza sozinho a cada 15 min (cron); "desligar" tira
#   sudo ./install.sh importar-ballys ARQ.sql troca o banco do Ballys por um dump do servidor antigo
#
# Sem perguntas: DOMAIN=... ACME_EMAIL=... ./install.sh --sim
# Sem domínio (abre em http://IP:3000): ./install.sh --sem-dominio   (porta: PORTA=8080)
# Sem puxar do GHCR (builda a imagem aqui, do código desta pasta): ./install.sh --build
# Imagens privadas no GHCR: GHCR_USER=... GHCR_TOKEN=... ./install.sh (token com read:packages)
# Sem Docker na máquina: o instalador oferece instalar (get.docker.com).
#
# Como escolhe o Traefik:
#   0. sem domínio                            -> compose.yml + compose.porta.yml (porta aberta, sem HTTPS)
#   1. Swarm ativo com um Traefik em serviço  -> stack (afiliado-stack.yml) na rede desse Traefik
#   2. container do Traefik rodando           -> compose.yml na rede desse Traefik
#   3. nenhum Traefik                         -> compose.yml + compose.traefik.yml (Traefik próprio, portas 80/443)
set -euo pipefail

cd "$(dirname "$0")"
STACK=afiliado
ENV_FILE=.env
YES=false
CMD=instalar
ARGS=()
for a in "$@"; do
  case "$a" in
    -y | --sim | --yes) YES=true ;;
    --sem-dominio | --ip) SEM_DOMINIO=1 ;;
    --build) BUILD=1 ;;
    *) if [ "$CMD" = instalar ] && [ ${#ARGS[@]} -eq 0 ] && [[ "$a" != -* ]]; then CMD="$a"; else ARGS+=("$a"); fi ;;
  esac
done

c_ok=$'\e[32m' c_warn=$'\e[33m' c_err=$'\e[31m' c_b=$'\e[1m' c_0=$'\e[0m'
info() { echo "${c_b}›${c_0} $*"; }
ok() { echo "${c_ok}✓${c_0} $*"; }
warn() { echo "${c_warn}!${c_0} $*"; }
die() {
  echo "${c_err}✗ $*${c_0}" >&2
  exit 1
}

instalar_docker() {
  [ "$(id -u)" = 0 ] || die "Docker não encontrado. Rode com sudo para eu instalar, ou instale com: curl -fsSL https://get.docker.com | sh"
  command -v curl > /dev/null || die "Preciso do curl para instalar o Docker (apt install curl / dnf install curl)."
  info "Instalando o Docker (get.docker.com)..."
  curl -fsSL https://get.docker.com | sh
  systemctl enable --now docker > /dev/null 2>&1 || service docker start > /dev/null 2>&1 || true
  ok "Docker instalado"
}

if ! command -v docker > /dev/null; then
  r=s
  if ! $YES && [ -t 0 ]; then read -r -p "Docker não encontrado. Instalar agora? (S/n) " r; fi
  case "$r" in n | N) die "Instale o Docker e rode de novo: curl -fsSL https://get.docker.com | sh" ;; esac
  instalar_docker
fi
docker info > /dev/null 2>&1 || die "Sem acesso ao Docker. Rode com sudo ou com um usuário do grupo docker."
docker compose version > /dev/null 2>&1 || die "Falta o plugin docker compose (v2). Instale o Docker pelo get.docker.com ou o pacote docker-compose-plugin."

gen() { openssl rand -hex 32 2> /dev/null || head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'; }

ask() { # ask VAR "pergunta" padrão
  local var=$1 q=$2 def=${3:-} cur=${!1:-}
  if [ -n "$cur" ]; then return; fi
  if $YES || [ ! -t 0 ]; then
    printf -v "$var" '%s' "$def"
    return
  fi
  local ans
  read -r -p "$q${def:+ [$def]}: " ans
  printf -v "$var" '%s' "${ans:-$def}"
}

set_env() { # set_env CHAVE valor (troca ou acrescenta no .env)
  local k=$1 v=$2
  if grep -q "^$k=" "$ENV_FILE" 2> /dev/null; then
    sed -i "s|^$k=.*|$k=$v|" "$ENV_FILE"
  else
    echo "$k=$v" >> "$ENV_FILE"
  fi
}

load_env() {
  set -a
  # shellcheck disable=SC1090
  . "./$ENV_FILE"
  set +a
}

# IP com que se abre o painel sem domínio: PUBLIC_IP, o IP público (ipify) ou o primeiro da máquina
ip_publico() {
  if [ -n "${PUBLIC_IP:-}" ]; then echo "$PUBLIC_IP"; return; fi
  curl -fsS4 --max-time 5 https://api.ipify.org 2> /dev/null || hostname -I 2> /dev/null | awk '{print $1}'
}

swarm_on() { [ "$(docker info --format '{{.Swarm.LocalNodeState}}' 2> /dev/null)" = "active" ]; }

# --- detecção do Traefik --------------------------------------------------------------

# argumentos do Traefik (serviço do Swarm ou container), um por linha
traefik_args() {
  local id
  if swarm_on; then
    id=$(docker service ls --format '{{.ID}} {{.Image}}' | awk '$2 ~ /(^|\/)traefik(:|@|$)/ {print $1; exit}')
    if [ -n "$id" ]; then
      docker service inspect "$id" --format '{{range .Spec.TaskTemplate.ContainerSpec.Args}}{{println .}}{{end}}'
      return
    fi
  fi
  id=$(docker ps --format '{{.ID}} {{.Image}}' | awk '$2 ~ /(^|\/)traefik(:|@|$)/ {print $1; exit}')
  [ -n "$id" ] && docker inspect "$id" --format '{{range .Args}}{{println .}}{{end}}{{range .Config.Cmd}}{{println .}}{{end}}'
}

traefik_networks() {
  local id
  if swarm_on; then
    id=$(docker service ls --format '{{.ID}} {{.Image}}' | awk '$2 ~ /(^|\/)traefik(:|@|$)/ {print $1; exit}')
    if [ -n "$id" ]; then
      docker service inspect "$id" --format '{{range .Spec.TaskTemplate.Networks}}{{println .Target}}{{end}}' |
        while read -r n; do [ -n "$n" ] && docker network inspect "$n" --format '{{.Name}}' 2> /dev/null; done
      return
    fi
  fi
  id=$(docker ps --format '{{.ID}} {{.Image}}' | awk '$2 ~ /(^|\/)traefik(:|@|$)/ {print $1; exit}')
  [ -n "$id" ] && docker inspect "$id" --format '{{range $k, $v := .NetworkSettings.Networks}}{{println $k}}{{end}}'
}

detect_mode() {
  local args nets net ep cr
  if [ "${SEM_DOMINIO:-}" = 1 ]; then
    MODE=porta
    TRAEFIK_NETWORK=afiliado-web TRAEFIK_ENTRYPOINT=websecure TRAEFIK_CERTRESOLVER=letsencrypt
    return
  fi
  if swarm_on && docker service ls --format '{{.Image}}' | grep -qE '(^|/)traefik(:|@|$)'; then
    MODE=swarm
  elif docker ps --format '{{.Image}}' | grep -qE '(^|/)traefik(:|@|$)'; then
    MODE=compose
  else
    MODE=proprio
    return
  fi
  args=$(traefik_args || true)
  nets=$(traefik_networks | grep -vE '^(ingress|bridge|host|docker_gwbridge)$' || true)
  # prefere network_public (padrão Portainer); senão a primeira rede do Traefik
  if grep -qx network_public <<< "$nets"; then net=network_public; else net=$(head -n1 <<< "$nets"); fi
  ep=$(grep -oE 'entrypoints\.[A-Za-z0-9_-]+\.address=:443' <<< "$args" | head -n1 | cut -d. -f2 || true)
  cr=$(grep -oE 'certificatesresolvers\.[A-Za-z0-9_-]+\.' <<< "$args" | head -n1 | cut -d. -f2 || true)
  TRAEFIK_NETWORK=${net:-network_public}
  TRAEFIK_ENTRYPOINT=${ep:-websecure}
  TRAEFIK_CERTRESOLVER=${cr:-letsencryptresolver}
  [ -z "$cr" ] && warn "Não achei o certresolver nos argumentos do Traefik; usando '$TRAEFIK_CERTRESOLVER' (troque TRAEFIK_CERTRESOLVER no .env se for outro)."
  return 0
}

# --- ações -----------------------------------------------------------------------------

compose() {
  local files=(-f compose.yml)
  [ "${MODE:-}" = proprio ] && files+=(-f compose.traefik.yml)
  [ "${MODE:-}" = porta ] && files+=(-f compose.porta.yml)
  [ "${BUILD:-}" = 1 ] && files+=(-f compose.build.yml)
  docker compose --env-file "$ENV_FILE" "${files[@]}" "$@"
}

registry_login() {
  if [ -n "${GHCR_TOKEN:-}" ]; then
    echo "$GHCR_TOKEN" | docker login ghcr.io -u "${GHCR_USER:-token}" --password-stdin > /dev/null
    ok "login no ghcr.io feito"
  fi
}

subir() {
  load_env
  registry_login
  if [ "$MODE" = swarm ] && [ "${BUILD:-}" = 1 ]; then
    # a stack do Swarm não builda: a imagem é feita aqui e a stack usa a local
    info "Buildando a imagem a partir do código (..)..."
    docker build -t afiliado-local:latest ..
    IMAGE=afiliado-local TAG=latest docker stack deploy -c afiliado-stack.yml --prune "$STACK"
  elif [ "$MODE" = swarm ]; then
    info "Subindo a stack '$STACK' no Swarm (Traefik na rede $TRAEFIK_NETWORK)..."
    docker stack deploy -c afiliado-stack.yml --with-registry-auth --prune "$STACK"
  else
    if ! docker network inspect "$TRAEFIK_NETWORK" > /dev/null 2>&1; then
      docker network create "$TRAEFIK_NETWORK" > /dev/null
      ok "rede $TRAEFIK_NETWORK criada"
    fi
    case "$MODE" in
      proprio) info "Subindo com Traefik próprio (portas 80 e 443)..." ;;
      porta) info "Subindo sem domínio, na porta ${PORTA:-3000}..." ;;
      *) info "Subindo no Traefik existente (rede $TRAEFIK_NETWORK)..." ;;
    esac
    if [ "${BUILD:-}" = 1 ]; then
      info "Buildando a imagem a partir do código (a primeira vez demora uns minutos)..."
      compose pull -q postgres
      compose build --pull ballys
    elif [ "${SKIP_PULL:-}" != 1 ]; then
      compose pull -q
    fi
    compose up -d --remove-orphans
  fi
}

container_of() { # container_of postgres|ballys
  if [ "$MODE" = swarm ]; then
    docker ps -q --filter "label=com.docker.swarm.service.name=${STACK}_$1" | head -n1
  else
    docker ps -q --filter "label=com.docker.compose.project=$STACK" --filter "label=com.docker.compose.service=$1" | head -n1
  fi
}

esperar() { # esperar ballys 180
  local svc=$1 max=${2:-180} id st
  for _ in $(seq 1 "$max"); do
    id=$(container_of "$svc")
    if [ -n "$id" ]; then
      st=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$id" 2> /dev/null || true)
      if [ "$st" = healthy ] || [ "$st" = running ]; then return 0; fi
    fi
    sleep 1
  done
  return 1
}

resumo() {
  load_env
  echo
  ok "${c_b}Plataforma no ar${c_0}"
  echo "  Painel:  ${PUBLIC_URL:-https://$DOMAIN}   (usuário e senha: PANEL_USER e PANEL_PASSWORD em $(pwd)/$ENV_FILE)"
  echo
  echo "  Próximos passos:"
  if [ "${MODE:-}" = porta ]; then
    echo "   1. Libere a porta ${PORTA:-3000} no firewall da VM (na nuvem: regra de entrada TCP ${PORTA:-3000})"
    echo "      Sem HTTPS o app do celular não instala; com um domínio, rode de novo: DOMAIN=painel.seu.com ./install.sh"
  else
    echo "   1. DNS: $DOMAIN apontando para o IP deste servidor (o certificado sai sozinho)"
  fi
  echo "   2. No painel: Números > conecte o número postador e os leitores e marque os grupos para acompanhar"
  echo "   3. Automação: grupo de destino, tags, chaves da Shopee e cookies das contas"
  echo "   4. Para vender acesso: Clientes › Marca e venda (chave do Asaas, plano e webhook). Guia: docs/white-label.md"
  echo
}

instalar() {
  if [ ! -f "$ENV_FILE" ]; then
    info "Criando $ENV_FILE"
    if [ "${SEM_DOMINIO:-}" != 1 ]; then ask DOMAIN "Domínio do painel (vazio = abrir pelo IP da máquina, sem HTTPS)" ""; fi
    if [ -z "${DOMAIN:-}" ]; then
      SEM_DOMINIO=1
      PORTA=${PORTA:-3000}
      DOMAIN=$(ip_publico)
      [ -n "$DOMAIN" ] || die "Não descobri o IP desta máquina. Rode com PUBLIC_IP=1.2.3.4 ./install.sh --sem-dominio"
      PUBLIC_URL="http://$DOMAIN:$PORTA"
    fi
    ask MARCA_NOME "Nome da sua marca (aparece no painel e na página de venda)" "Afiliado"
    detect_mode
    if [ "$MODE" = proprio ]; then ask ACME_EMAIL "E-mail para o Let's Encrypt" "admin@${DOMAIN#*.}"; fi
    umask 077
    cat > "$ENV_FILE" << EOF
# Gerado pelo install.sh em $(date -Iseconds). Guarde uma cópia: sem ele o banco não abre.
DOMAIN=$DOMAIN
# sem domínio: porta aberta na máquina e o endereço do painel
PORTA=${PORTA:-3000}
PUBLIC_URL=${PUBLIC_URL:-https://$DOMAIN}
PANEL_USER=admin
PANEL_PASSWORD=$(gen | cut -c1-20)
API_KEY=$(gen)
POSTGRES_PASSWORD=$(gen)
ACME_EMAIL=${ACME_EMAIL:-}
IMAGE=${IMAGE:-ghcr.io/dhqdev/afiliado}
TAG=${TAG:-latest}
TZ=${TZ:-America/Sao_Paulo}
# white label: marca e venda (dá para mudar no painel em Clientes › Marca e venda; o painel vale mais que isto)
MARCA_NOME="${MARCA_NOME:-Afiliado}"
MARCA_COR=
MARCA_LOGO_URL=
MARCA_SUPORTE=
VENDAS_ATIVAS=false
PLANO_NOME="Plano mensal"
PLANO_VALOR=97
PLANO_DIAS=30
PLANO_LIMITE_NUMEROS=2
PLANO_DIAS_TESTE=0
ASAAS_AMBIENTE=sandbox
ASAAS_API_KEY=
ASAAS_WEBHOOK_TOKEN=$(gen | cut -c1-48)
EOF
    ok "$ENV_FILE criado com chaves novas"
  else
    ok "usando o $ENV_FILE que já existe"
    local novo=${DOMAIN:-}
    load_env
    if [ "${INSTALL_MODE:-}" = porta ] && [ -n "$novo" ] && [ "$novo" != "$DOMAIN" ]; then
      # estava sem domínio e agora ganhou um: passa para o Traefik com HTTPS
      DOMAIN=$novo
      PUBLIC_URL="https://$novo"
      set_env DOMAIN "$DOMAIN"
      set_env PUBLIC_URL "$PUBLIC_URL"
      unset SEM_DOMINIO
      ok "domínio novo: $DOMAIN"
    elif [ "${INSTALL_MODE:-}" = porta ]; then
      SEM_DOMINIO=1
    fi
    detect_mode
    if [ "$MODE" = proprio ] && [ -z "${ACME_EMAIL:-}" ]; then
      ask ACME_EMAIL "E-mail para o Let's Encrypt" "admin@${DOMAIN#*.}"
      set_env ACME_EMAIL "$ACME_EMAIL"
    fi
  fi
  if [ "$MODE" = porta ]; then
    load_env
    p=${PORTA:-3000}
    if [ -z "$(container_of ballys)" ] && (ss -ltn 2> /dev/null || netstat -ltn 2> /dev/null) | awk '{print $4}' | grep -qE "[:.]$p\$"; then
      die "A porta $p já está em uso por outro programa. Escolha outra: PORTA=8080 ./install.sh --sem-dominio"
    fi
  fi
  if [ "$MODE" = proprio ]; then
    load_env
    TRAEFIK_NETWORK=afiliado-web TRAEFIK_ENTRYPOINT=websecure TRAEFIK_CERTRESOLVER=letsencrypt
    [ -n "${ACME_EMAIL:-}" ] || die "Defina ACME_EMAIL no $ENV_FILE (e-mail do Let's Encrypt)."
    for p in 80 443; do
      if (ss -ltn 2> /dev/null || netstat -ltn 2> /dev/null) | awk '{print $4}' | grep -qE "[:.]$p\$"; then
        die "A porta $p já está em uso por outro programa. Pare-o ou use um Traefik existente."
      fi
    done
  fi
  set_env TRAEFIK_NETWORK "$TRAEFIK_NETWORK"
  set_env TRAEFIK_ENTRYPOINT "$TRAEFIK_ENTRYPOINT"
  set_env TRAEFIK_CERTRESOLVER "$TRAEFIK_CERTRESOLVER"
  set_env INSTALL_MODE "$MODE"
  set_env INSTALL_BUILD "${BUILD:-}"
  case "$MODE" in
    porta) ok "Sem domínio: o painel abre em ${PUBLIC_URL:-http://$DOMAIN:${PORTA:-3000}}" ;;
    swarm) ok "Traefik do Swarm encontrado (rede $TRAEFIK_NETWORK, certresolver $TRAEFIK_CERTRESOLVER)" ;;
    compose) ok "Traefik encontrado (rede $TRAEFIK_NETWORK, certresolver $TRAEFIK_CERTRESOLVER)" ;;
    proprio) ok "Nenhum Traefik no servidor: a plataforma vai subir o dela" ;;
  esac

  subir
  info "Esperando o painel ficar pronto (a primeira vez demora uns 2 minutos)..."
  esperar ballys 240 || warn "o painel ainda não respondeu; veja: $0 status"
  resumo
}

modo_salvo() {
  [ -f "$ENV_FILE" ] || die "Não achei o $ENV_FILE. Rode primeiro: $0"
  load_env
  MODE=${INSTALL_MODE:-compose}
  BUILD=${BUILD:-${INSTALL_BUILD:-}}
}

# cron que roda "atualizar" a cada 15 min (só reinicia o que mudou de versão)
auto_atualizar() {
  local f=/etc/cron.d/afiliado
  [ "$(id -u)" = 0 ] || die "rode com sudo"
  case "${1:-ligar}" in
    ligar | on)
      echo "*/15 * * * * root cd '$(pwd)' && ./install.sh atualizar >> /var/log/afiliado-atualizar.log 2>&1" > "$f"
      chmod 644 "$f"
      ok "atualização automática ligada (a cada 15 min; log em /var/log/afiliado-atualizar.log)"
      command -v cron > /dev/null || command -v crond > /dev/null || warn "não achei o cron nesta máquina: instale (apt install cron) para valer"
      ;;
    desligar | off)
      rm -f "$f"
      ok "atualização automática desligada"
      ;;
    *) die "use: $0 auto-atualizar ligar|desligar" ;;
  esac
}

case "$CMD" in
  instalar | install) instalar ;;
  atualizar | update)
    modo_salvo
    # o stack deploy e o compose pull conferem o digest da tag e só reiniciam o que mudou
    subir
    ok "atualizado"
    ;;
  status)
    modo_salvo
    if [ "$MODE" = swarm ]; then docker stack services "$STACK"; else compose ps; fi
    ;;
  logs)
    modo_salvo
    if [ "$MODE" = swarm ]; then docker service logs --tail 200 "${STACK}_ballys"; else compose logs --tail 200 ballys; fi
    ;;
  auto-atualizar) auto_atualizar "${ARGS[0]:-ligar}" ;;
  importar-ballys)
    modo_salvo
    dump=${ARGS[0]:-${DUMP:-}}
    if [ -z "$dump" ]; then
      for f in ./*.sql; do [ -f "$f" ] && dump=$f; done
    fi
    [ -f "$dump" ] || die "Uso: $0 importar-ballys arquivo.sql   (gere no servidor antigo com: pg_dump -U baileys -d baileys --no-owner --no-acl > ballys.sql)"
    if ! $YES; then
      read -r -p "Isso APAGA o banco do Ballys deste servidor e coloca o de $dump no lugar. Continuar? (s/N) " r
      [ "$r" = s ] || [ "$r" = S ] || exit 1
    fi
    pg=$(container_of postgres)
    [ -n "$pg" ] || die "o Postgres da plataforma não está rodando"
    info "Parando o Ballys..."
    if [ "$MODE" = swarm ]; then docker service scale -d "${STACK}_ballys=0" > /dev/null; else compose stop ballys; fi
    sleep 5
    docker exec "$pg" psql -q -U afiliado -d postgres -c "DROP DATABASE IF EXISTS ballys WITH (FORCE)" -c "CREATE DATABASE ballys"
    docker exec -i "$pg" psql -q -v ON_ERROR_STOP=1 -U afiliado -d ballys < "$dump"
    ok "banco importado"
    if [ "$MODE" = swarm ]; then docker service scale -d "${STACK}_ballys=1" > /dev/null; else compose start ballys; fi
    if esperar ballys 180; then ok "Ballys de volta, com as conexões do servidor antigo"; else warn "o Ballys ainda não respondeu; veja: $0 status"; fi
    ;;
  *) die "comando desconhecido: $CMD (use: instalar, atualizar, status, logs, auto-atualizar, importar-ballys)" ;;
esac
