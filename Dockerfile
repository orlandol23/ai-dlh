# One file for the whole monorepo: every service starts from the same install.
# Used by compose.yaml. Production deploys do not use it (docs/DEPLOYMENT.md).

FROM node:24-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY frontend/package.json frontend/
COPY server/package.json server/
COPY contracts/package.json contracts/
COPY e2e/package.json e2e/
RUN npm ci

# Local blockchain ------------------------------------------------------------
FROM dependencies AS chain
ENV HARDHAT_DISABLE_TELEMETRY_PROMPT=true
COPY contracts contracts
WORKDIR /app/contracts
RUN npx hardhat compile
CMD ["./scripts/local-chain.sh"]

# API -------------------------------------------------------------------------
FROM dependencies AS server-build
COPY server server
RUN npm run build -w server

FROM node:24-slim AS server
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY frontend/package.json frontend/
COPY server/package.json server/
COPY contracts/package.json contracts/
COPY e2e/package.json e2e/
RUN npm ci --omit=dev -w server
COPY --from=server-build /app/server/dist server/dist
COPY server/db/migrations server/db/migrations
RUN mkdir -p server/logs && chown node server/logs
WORKDIR /app/server
USER node
CMD ["node", "dist/index.js"]

# Web -------------------------------------------------------------------------
FROM dependencies AS web-build
ARG VITE_API_URL
ENV VITE_API_URL=$VITE_API_URL
COPY frontend frontend
RUN npm run build -w frontend

FROM nginxinc/nginx-unprivileged:1.29-alpine AS web
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=web-build /app/frontend/dist /usr/share/nginx/html
