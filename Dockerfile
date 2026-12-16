# Imagem multi-arch (amd64 e arm64). Na Oracle Always Free (Ampere/arm64) o Docker puxa a variante arm64 sozinho.
# As dependências são instaladas na arquitetura de quem builda (sem emulação QEMU, onde o npm
# trava com "Illegal instruction") e o npm baixa os binários da arquitetura de destino.
FROM --platform=$BUILDPLATFORM node:22-alpine AS deps
ARG TARGETARCH
WORKDIR /app
COPY package.json package-lock.json ./
RUN CPU=$([ "$TARGETARCH" = "amd64" ] && echo x64 || echo "$TARGETARCH") \
 && npm ci --omit=dev --ignore-scripts --os=linux --cpu=$CPU --libc=musl --fetch-retries=5 --no-audit --no-fund \
 && npm cache clean --force

FROM node:22-alpine
ENV NODE_ENV=production \
    PORT=3000 \
    TZ=America/Sao_Paulo
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY public ./public
# fonte da marca escrita nas fotos (src/afiliados/marca.js)
COPY assets ./assets
# versão gravada pelo CI (o painel compara com a tag latest do GHCR para mostrar "versão nova")
ARG APP_VERSION=""
ARG APP_REVISION=""
ARG APP_CREATED=""
ENV APP_VERSION=$APP_VERSION \
    APP_REVISION=$APP_REVISION \
    APP_CREATED=$APP_CREATED \
    HOME=/home/node
# sem USER: o src/start.js começa como root só para entrar no grupo do docker.sock (botão Atualizar) e
# na hora vira o usuário node (uid 1000); o painel nunca roda como root
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

# o próprio Node trata SIGTERM (fecha as sessões sem deslogar), então não precisa de init
CMD ["node", "src/start.js"]
