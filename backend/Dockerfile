# Build multi-stage para Ohana Backend (NestJS + TypeScript, OH-44)
FROM node:22-alpine AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts

COPY tsconfig.json ./
COPY src ./src
COPY test ./test
RUN npm run build

FROM node:22-alpine AS runtime

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

COPY --from=build /app/dist/src ./dist/src
COPY assets ./assets
COPY migrations ./migrations

USER node

EXPOSE 3000

CMD ["node", "dist/src/main.js"]
