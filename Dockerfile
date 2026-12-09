# Node 24 runs the TypeScript sources directly (type stripping): no build step, no npm install.
FROM node:24-alpine
WORKDIR /app
COPY package.json tsconfig.json ./
COPY src ./src
ENV NODE_ENV=production PORT=8080 HOST=0.0.0.0
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/v1/healthz >/dev/null || exit 1
CMD ["node", "src/server.ts"]
