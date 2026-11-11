#!/usr/bin/env bash
# Instala o Afiliado em qualquer VM Linux (Ubuntu, Debian, Oracle Linux, Rocky, Amazon Linux...), do zero:
# instala o git e o Docker se faltarem, baixa (ou atualiza) o código em /opt/afiliado e roda o deploy/install.sh.
#
#   curl -fsSL https://raw.githubusercontent.com/dhqdev/afiliado/main/install.sh | sudo bash
#   curl -fsSL https://raw.githubusercontent.com/dhqdev/afiliado/main/install.sh | sudo bash -s -- --sem-dominio
#
# Ou, com o repositório já clonado:  sudo ./install.sh [opções]
# As opções vão direto para o deploy/install.sh: --sem-dominio, --build, --sim, atualizar, status, logs...
#
# Variáveis: AFILIADO_DIR (padrão /opt/afiliado), AFILIADO_REPO (padrão o GitHub do projeto), AFILIADO_BRANCH (main)
# Repositório privado: passe um token do GitHub com acesso de leitura (GH_TOKEN), nos dois lugares:
#   export GH_TOKEN=ghp_...
#   curl -fsSL -H "Authorization: token $GH_TOKEN" https://raw.githubusercontent.com/dhqdev/afiliado/main/install.sh | sudo -E bash
# (o token só é usado para baixar; não fica gravado no .git/config)
set -euo pipefail

DIR=${AFILIADO_DIR:-/opt/afiliado}
REPO=${AFILIADO_REPO:-https://github.com/dhqdev/afiliado.git}
BRANCH=${AFILIADO_BRANCH:-main}
GIT=(git)
if [ -n "${GH_TOKEN:-}" ]; then
  GIT=(git -c "http.extraHeader=Authorization: Basic $(printf 'x-access-token:%s' "$GH_TOKEN" | base64 | tr -d '\n')")
fi

say() { echo "› $*"; }
die() {
  echo "✗ $*" >&2
  exit 1
}

[ "$(id -u)" = 0 ] || die "rode como root: curl -fsSL .../install.sh | sudo bash"

instala_pacote() {
  if command -v apt-get > /dev/null; then
    apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "$@" > /dev/null
  elif command -v dnf > /dev/null; then
    dnf install -y -q "$@" > /dev/null
  elif command -v yum > /dev/null; then
    yum install -y -q "$@" > /dev/null
  elif command -v apk > /dev/null; then
    apk add -q "$@"
  else
    die "não sei instalar $* nesta distribuição: instale à mão e rode de novo"
  fi
}

for bin in git curl; do
  command -v "$bin" > /dev/null || {
    say "instalando $bin..."
    instala_pacote "$bin"
  }
done

if ! command -v docker > /dev/null; then
  say "instalando o Docker (get.docker.com)..."
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker > /dev/null 2>&1 || service docker start > /dev/null 2>&1 || true

# rodando de dentro do repositório já clonado: usa ele mesmo
here=$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2> /dev/null && pwd || true)
if [ -n "$here" ] && [ -x "$here/deploy/install.sh" ]; then
  DIR=$here
elif [ -d "$DIR/.git" ]; then
  say "atualizando o código em $DIR..."
  "${GIT[@]}" -C "$DIR" pull -q --ff-only || say "não deu para atualizar (mudanças locais?); seguindo com o que está lá"
else
  say "baixando o código em $DIR..."
  "${GIT[@]}" clone -q --branch "$BRANCH" "$REPO" "$DIR"
fi

cd "$DIR/deploy"
# pelo "curl | bash" o terminal não é a entrada padrão: as perguntas leem do /dev/tty
if [ ! -t 0 ] && [ -e /dev/tty ] && (: < /dev/tty) 2> /dev/null; then
  exec ./install.sh "$@" < /dev/tty
fi
exec ./install.sh "$@"
