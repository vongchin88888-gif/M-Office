FROM node:22-alpine AS base
RUN apk add --no-cache postgresql16-client && corepack enable && corepack prepare pnpm@10.12.1 --activate
WORKDIR /app

COPY pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages/config/package.json ./packages/config/
COPY packages/types/package.json ./packages/types/
COPY packages/validation/package.json ./packages/validation/
COPY database/package.json ./database/
COPY apps/api/package.json ./apps/api/

RUN pnpm install --filter @moffice/api... --frozen-lockfile=false

COPY packages/config ./packages/config
COPY packages/types ./packages/types
COPY packages/validation ./packages/validation
COPY database ./database
COPY apps/api ./apps/api

RUN pnpm --filter @moffice/database generate
RUN pnpm --filter @moffice/api build

ENV NODE_ENV=production
EXPOSE 4010
CMD ["node", "apps/api/dist/main.js"]
