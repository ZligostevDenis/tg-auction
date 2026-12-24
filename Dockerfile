FROM node:24-alpine

ENV NODE_ENV=production
# Код лежит вне /app: на некоторых хостингах каталог /app монтируется с исходниками из Git,
# а постоянные данные должны находиться в /app/data.
WORKDIR /usr/src/app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY src ./src
COPY public ./public

RUN mkdir -p /app/data && chmod 777 /app/data && chown -R node:node /usr/src/app

USER node

ENV PORT=3000
ENV DATA_DIR=/app/data

EXPOSE 3000
VOLUME ["/app/data"]

CMD ["node", "src/server.js"]
