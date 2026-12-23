FROM node:22-bookworm-slim AS deps

WORKDIR /app
ENV ONNXRUNTIME_NODE_INSTALL_CUDA=skip
COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-bookworm-slim AS build

WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:22-bookworm-slim AS runtime

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3010
ENV ONNXRUNTIME_NODE_INSTALL_CUDA=skip

# ONNX Runtime requires glibc, and browser audio needs ffmpeg for decoding.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
COPY --from=deps /app/node_modules ./node_modules
RUN npm prune --omit=dev --ignore-scripts && npm cache clean --force

COPY --from=build /app/dist ./dist
COPY --from=build /app/public ./public
COPY --from=build /app/src/views ./src/views
COPY --from=build /app/src/db ./src/db
COPY --from=build /app/src/modules/ai/models ./dist/modules/ai/models
COPY --from=build /app/tools/release-bootstrap.cjs ./tools/release-bootstrap.cjs
COPY --from=build /app/uploads ./uploads

RUN mkdir -p uploads/phong uploads/ekyc uploads/dichvu uploads/phanhoi storage/backups storage/mail-outbox \
  && chown -R node:node /app

USER node
EXPOSE 3010

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3010) + '/api/system/ready').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/server.js"]
