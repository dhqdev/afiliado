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

# --- rotas no formato da Evolution v2 e token por instância ---
TOKEN="SMOKE-TOKEN-$(date +%s)"
J=(-H "content-type: application/json")
check 201 "evolution: /instance/create com token" -X POST -H "apikey: $API_KEY" "${J[@]}" -d "{\"instanceName\":\"smoke-evo\",\"token\":\"$TOKEN\"}" "$BASE_URL/instance/create"
check 200 "evolution: fetchInstances com o token" -H "apikey: $TOKEN" "$BASE_URL/instance/fetchInstances"
check 200 "evolution: connectionState"            -H "apikey: $TOKEN" "$BASE_URL/instance/connectionState/smoke-evo"
check 403 "token não cria instâncias"             -X POST -H "apikey: $TOKEN" "${J[@]}" -d '{"instanceName":"intrusa"}' "$BASE_URL/instance/create"
check 201 "evolution: settings/set"               -X POST -H "apikey: $TOKEN" "${J[@]}" -d '{"rejectCall":true,"msgCall":"so texto","groupsIgnore":true}' "$BASE_URL/settings/set/smoke-evo"
check 200 "evolution: settings/find"              -H "apikey: $TOKEN" "$BASE_URL/settings/find/smoke-evo"
check 201 "evolution: webhook/set"                -X POST -H "apikey: $TOKEN" "${J[@]}" -d '{"webhook":{"enabled":true,"url":"https://example.com/hook","events":["MESSAGES_UPSERT"]}}' "$BASE_URL/webhook/set/smoke-evo"
check 200 "evolution: webhook/find"               -H "apikey: $TOKEN" "$BASE_URL/webhook/find/smoke-evo"
check 400 "webhook com URL inválida"              -X POST -H "apikey: $TOKEN" "${J[@]}" -d '{"webhook":{"enabled":true,"url":"ftp://x"}}' "$BASE_URL/webhook/set/smoke-evo"
check 201 "evolution: n8n/create"                 -X POST -H "apikey: $TOKEN" "${J[@]}" -d '{"enabled":true,"webhookUrl":"https://example.com/n8n","triggerType":"keyword","triggerOperator":"contains","triggerValue":"menu"}' "$BASE_URL/n8n/create/smoke-evo"
check 200 "evolution: n8n/find"                   -H "apikey: $TOKEN" "$BASE_URL/n8n/find/smoke-evo"
check 409 "envio com a instância fechada"         -X POST -H "apikey: $TOKEN" "${J[@]}" -d '{"number":"5511999990000","text":"oi"}' "$BASE_URL/message/sendText/smoke-evo"
check 403 "status desligado por padrão"           -X POST -H "apikey: $TOKEN" "${J[@]}" -d '{"type":"text","content":"oi"}' "$BASE_URL/message/sendStatus/smoke-evo"
check 200 "liga status e ritmo calmo"             -X PUT -H "apikey: $TOKEN" "${J[@]}" -d '{"statusEnabled":true,"pace":"calmo","timing":{"typingCharsPerSec":10}}' "$BASE_URL/api/instances/smoke-evo/settings"
check 409 "status com a instância fechada"        -X POST -H "apikey: $TOKEN" "${J[@]}" -d '{"type":"text","content":"oi"}' "$BASE_URL/message/sendStatus/smoke-evo"
check 200 "painel: /api/info"                     -H "apikey: $API_KEY" "$BASE_URL/api/info"
check 201 "cria outra instância"                  -X POST -H "apikey: $API_KEY" "${J[@]}" -d '{"name":"smoke-b","connect":false}' "$BASE_URL/api/instances"
check 404 "token não vê outra instância"          -H "apikey: $TOKEN" "$BASE_URL/api/instances/smoke-b"
check 204 "apaga a outra instância"               -X DELETE -H "apikey: $API_KEY" "$BASE_URL/api/instances/smoke-b"
check 200 "evolution: instance/delete"            -X DELETE -H "apikey: $API_KEY" "$BASE_URL/instance/delete/smoke-evo"

# --- plataforma de afiliados ---
AF="$BASE_URL/api/afiliados"
check 200 "afiliados: info"                       -H "apikey: $API_KEY" "$AF/info"
check 200 "afiliados: visão geral"                -H "apikey: $API_KEY" "$AF/visao?dias=7"
check 200 "afiliados: configuração"               -X PUT -H "apikey: $API_KEY" "${J[@]}" -d '{"ritmo":"normal","tagMercadoLivre":"smoke"}' "$AF/config"
check 400 "afiliados: cookie inválido"            -X POST -H "apikey: $API_KEY" "${J[@]}" -d '{"loja":"mercadolivre","cookie":"abc=1"}' "$AF/cookies"
DEDUPE="smoke-$(date +%s)"
OFERTA="{\"loja\":\"shopee\",\"chaveDedupe\":\"$DEDUPE\",\"legenda\":\"Oferta https://s.shopee.com.br/x\",\"linkAfiliado\":\"https://s.shopee.com.br/x\"}"
check 201 "afiliados: n8n grava oferta"           -X POST -H "apikey: $API_KEY" "${J[@]}" -d "$OFERTA" "$AF/ofertas"
check 200 "afiliados: mesma oferta não duplica"   -X POST -H "apikey: $API_KEY" "${J[@]}" -d "$OFERTA" "$AF/ofertas"
check 200 "afiliados: lista ofertas"              -H "apikey: $API_KEY" "$AF/ofertas?status=pronta"
check 200 "afiliados: sonda do n8n"               -X POST -H "apikey: $API_KEY" "$AF/tick"
check 200 "afiliados: agenda do status"          -H "apikey: $API_KEY" "$AF/status"
check 200 "afiliados: relatório"                  -H "apikey: $API_KEY" "$AF/relatorio"

echo "Smoke test passou."
