FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.12.1 --activate
WORKDIR /app

COPY pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages/config/package.json ./packages/config/
COPY packages/types/package.json ./packages/types/
COPY packages/validation/package.json ./packages/validation/
COPY services/attendance-gateway/package.json ./services/attendance-gateway/

RUN pnpm install --filter @moffice/attendance-gateway... --frozen-lockfile=false

COPY packages/config ./packages/config
COPY packages/types ./packages/types
COPY packages/validation ./packages/validation
COPY services/attendance-gateway ./services/attendance-gateway

RUN pnpm --filter @moffice/attendance-gateway build

ENV NODE_ENV=production
EXPOSE 4020
CMD ["node", "services/attendance-gateway/dist/main.js"]
