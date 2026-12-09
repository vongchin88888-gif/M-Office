FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.12.1 --activate
WORKDIR /app

COPY pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages/config/package.json ./packages/config/
COPY packages/types/package.json ./packages/types/
COPY packages/validation/package.json ./packages/validation/
COPY packages/ui/package.json ./packages/ui/
COPY apps/web/package.json ./apps/web/

RUN pnpm install --filter @moffice/web... --frozen-lockfile=false

COPY packages/config ./packages/config
COPY packages/types ./packages/types
COPY packages/validation ./packages/validation
COPY packages/ui ./packages/ui
COPY apps/web ./apps/web

RUN pnpm --filter @moffice/web build

ENV NODE_ENV=production
EXPOSE 3010
CMD ["pnpm", "--filter", "@moffice/web", "start"]
