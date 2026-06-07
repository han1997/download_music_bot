FROM mcr.microsoft.com/devcontainers/javascript-node:1-22-bookworm

ENV NODE_ENV=production

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY index.js ./
COPY src ./src

RUN mkdir -p /app/downloads

CMD ["node", "index.js"]
