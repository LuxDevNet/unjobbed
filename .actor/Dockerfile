FROM apify/actor-node-playwright-chrome:22 AS builder
WORKDIR /home/myuser
COPY --chown=myuser package.json package-lock.json ./
COPY --chown=myuser .actor/prepare-lock.mjs .actor/prepare-lock.mjs
RUN node .actor/prepare-lock.mjs && npm ci --include=dev --ignore-scripts && test ! -e node_modules/@agnamo/craw
COPY --chown=myuser src ./src
COPY --chown=myuser test ./test
COPY --chown=myuser tsconfig.json ./
COPY --chown=myuser .actor/tsconfig.json .actor/tsconfig.json
RUN ./node_modules/.bin/tsc --noEmit -p .actor/tsconfig.json \
    && ./node_modules/.bin/vitest run test/extractors.test.ts test/store.test.ts

FROM apify/actor-node-playwright-chrome:22
WORKDIR /home/myuser
COPY --from=builder --chown=myuser /home/myuser/package.json ./package.json
COPY --from=builder --chown=myuser /home/myuser/node_modules ./node_modules
COPY --from=builder --chown=myuser /home/myuser/src ./src
CMD ["node", "--import", "tsx", "src/store/main.ts"]
