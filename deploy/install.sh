#!/usr/bin/env bash
# Instala (ou atualiza) a plataforma Afiliado em qualquer VPS com Docker.
#
#   sudo ./install.sh                         instala: cria o .env, escolhe o Traefik e sobe tudo
#   sudo ./install.sh atualizar               puxa as imagens novas e reinicia
#   sudo ./install.sh status                  mostra os serviços
#   sudo ./install.sh importar-ballys ARQ.sql troca o banco do Ballys por um dump do servidor antigo
#
# Sem perguntas: DOMAIN=... N8N_DOMAIN=... ACME_EMAIL=... ./install.sh --sim
# Imagens privadas no GHCR: GHCR_USER=... GHCR_TOKEN=... ./install.sh (token com read:packages)
#
# Como escolhe o Traefik:
#   1. Swarm ativo com um Traefik em serviço  -> stack (afiliado-stack.yml) na rede desse Traefik
#   2. container do Traefik rodando           -> compose.yml na rede desse Traefik
#   3. nenhum Traefik                         -> compose.yml + compose.traefik.yml (Traefik próprio, portas 80/443)
set -euo pipefail

cd "$(dirname "$0")"
STACK=afiliado
ENV_FILE=.env
YES=false
CMD=instalar
for a in "$@"; do
  case "$a" in
    -y | --sim | --yes) YES=true ;;
    *) CMD="$a" ;;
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

command -v docker > /dev/null || die "Docker não encontrado. Instale com: curl -fsSL https://get.docker.com | sh"
docker info > /dev/null 2>&1 || die "Sem acesso ao Docker. Rode com sudo ou com um usuário do grupo docker."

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
  if [ "$MODE" = swarm ]; then
    info "Subindo a stack '$STACK' no Swarm (Traefik na rede $TRAEFIK_NETWORK)..."
    docker stack deploy -c afiliado-stack.yml --with-registry-auth --prune "$STACK"
  else
    if ! docker network inspect "$TRAEFIK_NETWORK" > /dev/null 2>&1; then
      docker network create "$TRAEFIK_NETWORK" > /dev/null
      ok "rede $TRAEFIK_NETWORK criada"
    fi
    if [ "$MODE" = proprio ]; then info "Subindo com Traefik próprio (portas 80 e 443)..."; else info "Subindo no Traefik existente (rede $TRAEFIK_NETWORK)..."; fi
    [ "${SKIP_PULL:-}" = 1 ] || compose pull -q
    compose up -d --remove-orphans
  fi
}

container_of() { # container_of postgres|ballys|n8n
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
  echo "  Painel:  https://$DOMAIN   (usuário e senha: PANEL_USER e PANEL_PASSWORD em $(pwd)/$ENV_FILE)"
  echo "  n8n:     https://$N8N_DOMAIN   (no primeiro acesso, crie o usuário dono)"
  echo
  echo "  Próximos passos:"
  echo "   1. DNS: $DOMAIN e $N8N_DOMAIN apontando para o IP deste servidor (o certificado sai sozinho)"
  echo "   2. No painel: Números > conecte o número postador e os leitores e marque os grupos para acompanhar"
  echo "   3. Automação: grupo de destino, tags, chaves da Shopee e cookies das contas"
  echo "   4. Para vender acesso: Clientes › Marca e venda (chave do Asaas, plano e webhook). Guia: docs/white-label.md"
  echo
}

instalar() {
  if [ ! -f "$ENV_FILE" ]; then
    info "Criando $ENV_FILE"
    ask DOMAIN "Domínio do painel" "painel.seudominio.com.br"
    ask MARCA_NOME "Nome da sua marca (aparece no painel e na página de venda)" "Afiliado"
    ask N8N_DOMAIN "Domínio do n8n" "n8n.$DOMAIN"
    detect_mode
    if [ "$MODE" = proprio ]; then ask ACME_EMAIL "E-mail para o Let's Encrypt" "admin@${DOMAIN#*.}"; fi
    umask 077
    cat > "$ENV_FILE" << EOF
# Gerado pelo install.sh em $(date -Iseconds). Guarde uma cópia: sem ele o banco e o n8n não abrem.
DOMAIN=$DOMAIN
N8N_DOMAIN=$N8N_DOMAIN
PANEL_USER=admin
PANEL_PASSWORD=$(gen | cut -c1-20)
API_KEY=$(gen)
WEBHOOK_TOKEN=$(gen)
POSTGRES_PASSWORD=$(gen)
N8N_ENCRYPTION_KEY=$(gen)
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
    detect_mode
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
  case "$MODE" in
    swarm) ok "Traefik do Swarm encontrado (rede $TRAEFIK_NETWORK, certresolver $TRAEFIK_CERTRESOLVER)" ;;
    compose) ok "Traefik encontrado (rede $TRAEFIK_NETWORK, certresolver $TRAEFIK_CERTRESOLVER)" ;;
    proprio) ok "Nenhum Traefik no servidor: a plataforma vai subir o dela" ;;
  esac

  subir
  info "Esperando o Ballys e o n8n ficarem prontos (a primeira vez demora uns 2 minutos)..."
  esperar ballys 240 || warn "o Ballys ainda não respondeu; veja: $0 status"
  esperar n8n 300 || warn "o n8n ainda não respondeu; veja: $0 status"
  resumo
}

modo_salvo() {
  [ -f "$ENV_FILE" ] || die "Não achei o $ENV_FILE. Rode primeiro: $0"
  load_env
  MODE=${INSTALL_MODE:-compose}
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
  importar-ballys)
    modo_salvo
    dump=${2:-${DUMP:-}}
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
  *) die "comando desconhecido: $CMD (use: instalar, atualizar, status, importar-ballys)" ;;
esac
