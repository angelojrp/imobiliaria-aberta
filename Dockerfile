# Imagem de produção da Imobiliária Aberta, para a instalação por Docker Compose
# num servidor próprio (VPS). Publicada no GitHub Container Registry a cada versão
# pelo release.yml. Veja docs/guides/docker.md e o ADR-020.
#
# O ambiente local de desenvolvimento não usa esta imagem: veja compose.dev.yaml.

# Build na arquitetura de quem monta a imagem: as dependências de produção são
# JavaScript ou WebAssembly, sem binário nativo, então dist/ e node_modules/ servem
# a amd64 e a arm64. Só a etapa final roda na arquitetura de destino.
#
# A imagem-base vai com o digest (do índice, que serve às duas arquiteturas): a tag pode
# mudar de conteúdo. O Dependabot atualiza as duas linhas (.github/dependabot.yml).
FROM --platform=$BUILDPLATFORM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS build
WORKDIR /app
ENV npm_config_update_notifier=false npm_config_fund=false npm_config_audit=false
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build
# Só as dependências de produção vão para a imagem final. O npm prune --omit=dev
# deixaria pacotes de teste que o better-auth declara como peer opcional: o
# script percorre o package-lock.json e apaga o que a produção não alcança.
COPY scripts/prune-production.cjs ./scripts/
RUN node scripts/prune-production.cjs && rm -rf node_modules/.bin

FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
LABEL org.opencontainers.image.title="Imobiliária Aberta" \
      org.opencontainers.image.description="Site imobiliário de software livre para corretores e pequenas imobiliárias" \
      org.opencontainers.image.source="https://github.com/angelojrp/imobiliaria-aberta" \
      org.opencontainers.image.licenses="Apache-2.0"
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    MIGRATE_ON_START=true \
    MEDIA_DIR=/data/media \
    THEMES_DIR=/data/themes \
    INSTALL_METHOD=docker
# Pastas das fotos e dos temas de fora (ADR-030) fora da aplicação, cada uma num volume.
# Criadas aqui com o dono certo: um volume novo herda o dono da pasta da imagem.
RUN mkdir -p /data/media /data/themes && chown node:node /data/media /data/themes
COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY drizzle ./drizzle
COPY assets ./assets
COPY themes ./themes
# Para quem cria um tema (docs/guides/criar-um-tema.md): o kit com o tema modelo e os
# dados fictícios do ambiente de prévia (dist/themes/preview.js).
COPY theme-kit ./theme-kit
COPY demo ./demo
COPY LICENSE NOTICE ./
USER node
EXPOSE 3000
VOLUME ["/data/media", "/data/themes"]
# 200 só com a aplicação no ar e o banco respondendo. Em modo de manutenção
# (migração que falhou), /healthz responde 503 e o contêiner fica "unhealthy".
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "dist/server.js"]
