#!/usr/bin/env bash
# Smoke test da imagem: sobe o container contra um Postgres e confere /health e a API.
# Uso: BASE_URL=http://127.0.0.1:3000 API_KEY=... scripts/smoke-test.sh
set -euo pipefail

BASE_URL="${BASE_URL:-http://127.0.0.1:3000}"
API_KEY="${API_KEY:?defina API_KEY}"
TIMEOUT="${TIMEOUT:-90}"

echo "Esperando $BASE_URL/health (até ${TIMEOUT}s)..."
for i in $(seq 1 "$TIMEOUT"); do
  if body=$(curl -fsS "$BASE_URL/health" 2>/dev/null); then
    echo "health ok em ${i}s: $body"
    break
  fi
  if [ "$i" = "$TIMEOUT" ]; then
    echo "::error::/health não respondeu em ${TIMEOUT}s"
    exit 1
  fi
  sleep 1
done

check() {
  local expected="$1" desc="$2"; shift 2
  local code
  code=$(curl -s -o /dev/null -w '%{http_code}' "$@")
  if [ "$code" != "$expected" ]; then
    echo "::error::$desc: esperado HTTP $expected, veio $code"
    exit 1
  fi
  echo "ok  $desc ($code)"
}

check 200 "painel (/)"                 "$BASE_URL/"
check 401 "API sem chave é recusada"    "$BASE_URL/api/instances"
check 401 "API com chave errada"        -H "apikey: chave-errada-0000000000" "$BASE_URL/api/instances"
check 200 "API com chave (apikey)"      -H "apikey: $API_KEY" "$BASE_URL/api/instances"
check 200 "API com chave (Bearer)"      -H "Authorization: Bearer $API_KEY" "$BASE_URL/api/instances"
check 404 "conexão inexistente"         -H "apikey: $API_KEY" "$BASE_URL/api/instances/nao-existe"

# conexão de teste (sem abrir socket): rota de mídia responde 404 para mensagem inexistente
check 201 "cria conexão sem conectar"   -X POST -H "apikey: $API_KEY" -H "content-type: application/json" -d '{"name":"smoke","connect":false}' "$BASE_URL/api/instances"
check 404 "mídia de mensagem inexistente" -H "apikey: $API_KEY" "$BASE_URL/api/instances/smoke/messages/NAO-EXISTE/media"
check 204 "apaga a conexão de teste"    -X DELETE -H "apikey: $API_KEY" "$BASE_URL/api/instances/smoke"

echo "Smoke test passou."
