# Liftoff testbench image.
#
# Single stage on purpose: the Prisma CLI must be present at runtime because the
# migration job (`npx prisma migrate deploy`) runs from this same image, and a
# production-only prune would strip it.

FROM node:20-slim

# Prisma's query engine needs openssl on debian-slim.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json* ./
COPY prisma ./prisma
RUN npm install --no-audit --no-fund && npx prisma generate

COPY src ./src

# BUILD-scope variables only exist while the image is being built, so they are
# captured here and read back at runtime. This is what lets the dashboard prove
# whether a BUILD-scoped variable actually reached the builder.
ARG TESTBENCH_BUILD_VAR=unset
ARG COMMIT_SHA=unknown
RUN printf '{"buildVar":"%s","commitSha":"%s","builtAt":"%s"}\n' \
      "$TESTBENCH_BUILD_VAR" "$COMMIT_SHA" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
      > /app/build-info.json

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

CMD ["node", "src/server.js"]
