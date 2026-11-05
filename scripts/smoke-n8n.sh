#!/usr/bin/env bash
# Confere o n8n da stack: fluxo AFILIADO importado e publicado, credenciais criadas e a sonda falando com o Ballys.
# Uso: N8N_URL=http://127.0.0.1:5678 BASE_URL=http://127.0.0.1:3000 API_KEY=... WEBHOOK_TOKEN=... scripts/smoke-n8n.sh
set -euo pipefail

N8N_URL="${N8N_URL:-http://127.0.0.1:5678}"
BASE_URL="${BASE_URL:-http://127.0.0.1:3000}"
API_KEY="${API_KEY:?defina API_KEY}"
WEBHOOK_TOKEN="${WEBHOOK_TOKEN:?defina WEBHOOK_TOKEN}"
HOOK="$N8N_URL/webhook/afiliado-captura"

code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

# o webhook só existe com o fluxo publicado; o token errado é recusado pela credencial "Ballys Webhook"
for i in $(seq 1 60); do
  c=$(code -X POST -H 'content-type: application/json' -H "x-webhook-token: $WEBHOOK_TOKEN" -d '{"event":"ping"}' "$HOOK")
  [ "$c" = 200 ] && break
  if [ "$i" = 60 ]; then
    echo "::error::o webhook do fluxo AFILIADO não respondeu 200 (veio $c): o fluxo não foi publicado"
    exit 1
  fi
  sleep 2
done
echo "ok  fluxo publicado (webhook 200)"
c=$(code -X POST -H 'content-type: application/json' -H 'x-webhook-token: errado' -d '{}' "$HOOK")
if [ "$c" != 403 ]; then
  echo "::error::webhook com token errado devia dar 403, veio $c"
  exit 1
fi
echo "ok  token errado recusado (403)"

# a sonda roda a cada 2 min e chama /api/afiliados/tick com a credencial "Ballys API"
echo "Esperando a sonda do n8n chamar o Ballys (até 3 min)..."
for _ in $(seq 1 90); do
  if curl -fsS -H "apikey: $API_KEY" "$BASE_URL/api/afiliados/saude" | grep -q '"chave":"n8n","ok":true'; then
    echo "ok  a sonda do n8n chegou no Ballys"
    echo "Smoke do n8n passou."
    exit 0
  fi
  sleep 2
done
echo "::error::a sonda do n8n não chamou /api/afiliados/tick em 3 min"
exit 1
