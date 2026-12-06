# Built from the repo root, because the bot reuses the site's chain code (app/src/lib/chain.ts).
FROM node:22-slim
WORKDIR /srv
COPY app/src/lib/chain.ts app/src/lib/chain.ts
COPY bot/package.json bot/package-lock.json bot/
RUN cd bot && npm ci --no-audit --no-fund
COPY bot/src bot/src
RUN cd bot && npm run build && npm prune --omit=dev
CMD ["node", "bot/dist/main.js"]
