# n8n da plataforma: a imagem oficial com o fluxo "AFILIADO" e as credenciais já embutidos.
# Na subida, o start.sh cria as credenciais a partir do ambiente (API_KEY e WEBHOOK_TOKEN),
# importa o fluxo quando ele mudou nesta imagem e o deixa publicado. Depois sobe o n8n normal.
# Build (a partir da raiz do repositório): docker build -f deploy/n8n/Dockerfile .
FROM n8nio/n8n:2.46.6
COPY --chown=node:node integrations/n8n/afiliado.json /opt/afiliado/afiliado.json
COPY --chown=node:node --chmod=755 deploy/n8n/start.sh /opt/afiliado/start.sh
ENV GENERIC_TIMEZONE=America/Sao_Paulo \
    TZ=America/Sao_Paulo \
    N8N_BLOCK_ENV_ACCESS_IN_NODE=false \
    N8N_DIAGNOSTICS_ENABLED=false \
    N8N_PERSONALIZATION_ENABLED=false \
    N8N_RUNNERS_ENABLED=true \
    N8N_LISTEN_ADDRESS=0.0.0.0 \
    BALLYS_URL=http://ballys:3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=120s --retries=3 \
  CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:5678/healthz"]
ENTRYPOINT ["tini", "--", "/opt/afiliado/start.sh"]
