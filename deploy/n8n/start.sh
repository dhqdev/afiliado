#!/bin/sh
# Prepara o n8n da plataforma e sobe o n8n.
#   - credenciais "Ballys API" (header apikey = API_KEY) e "Ballys Webhook" (x-webhook-token = WEBHOOK_TOKEN):
#     recriadas a cada subida, então trocar a chave no .env basta
#   - fluxo "AFILIADO": importado e publicado quando o arquivo desta imagem muda
#     (edições feitas no editor ficam até a próxima versão do fluxo; AFILIADO_SYNC_FLUXO=sempre|nunca muda isso)
set -eu

DIR=/opt/afiliado
FLOW="$DIR/afiliado.json"
FLOW_ID=AfiliadoFluxo001
STATE="${N8N_USER_FOLDER:-/home/node}/.n8n"
MARK="$STATE/afiliado-fluxo.sha"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$STATE"

log() { echo "[afiliado] $*"; }

if [ "${AFILIADO_SYNC:-true}" != "false" ]; then
  if [ -z "${API_KEY:-}" ]; then
    log "API_KEY vazia: o fluxo não vai conseguir falar com a plataforma"
  fi

  # credenciais (o n8n cifra os dados com N8N_ENCRYPTION_KEY ao importar)
  node -e '
    const e = process.env
    const out = [
      { id: "AfiliadoApiKey01", name: "Ballys API", type: "httpHeaderAuth", data: { name: "apikey", value: e.API_KEY || "" } },
      { id: "AfiliadoWebhook1", name: "Ballys Webhook", type: "httpHeaderAuth", data: { name: "x-webhook-token", value: e.WEBHOOK_TOKEN || "" } }
    ]
    require("fs").writeFileSync(process.argv[1], JSON.stringify(out))
  ' "$TMP/cred.json"
  if n8n import:credentials --input="$TMP/cred.json" > "$TMP/log" 2>&1; then
    log "credenciais sincronizadas"
  else
    log "falha ao importar as credenciais:"; cat "$TMP/log"
  fi

  sha=$(sha256sum "$FLOW" | cut -d' ' -f1)
  old=$(cat "$MARK" 2>/dev/null || true)
  modo="${AFILIADO_SYNC_FLUXO:-auto}"
  if [ "$modo" = "sempre" ] || { [ "$modo" != "nunca" ] && [ "$sha" != "$old" ]; }; then
    # um fluxo publicado não pode ser sobrescrito: despublica antes (na primeira subida ele não existe)
    n8n unpublish:workflow --id="$FLOW_ID" > "$TMP/log" 2>&1 || true
    if n8n import:workflow --input="$FLOW" >> "$TMP/log" 2>&1 \
      && n8n publish:workflow --id="$FLOW_ID" >> "$TMP/log" 2>&1; then
      echo "$sha" > "$MARK"
      log "fluxo AFILIADO importado e publicado"
    else
      log "falha ao importar/publicar o fluxo:"; cat "$TMP/log"
    fi
  else
    log "fluxo AFILIADO já está na versão desta imagem"
  fi
fi

rm -rf "$TMP"
trap - EXIT
exec /docker-entrypoint.sh "$@"
