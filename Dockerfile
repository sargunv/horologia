# syntax=docker/dockerfile:1

FROM docker.io/library/node:24-bookworm-slim AS web-builder
WORKDIR /src
RUN npm install -g pnpm@12.25.1
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY api/package.json api/package.json
COPY packages/api-client/package.json packages/api-client/package.json
COPY web/package.json web/package.json
COPY mobile/package.json mobile/package.json
RUN pnpm install --frozen-lockfile --filter @horologia/api --filter @horologia/api-client --filter @horologia/web
COPY api ./api
COPY packages/api-client ./packages/api-client
COPY web ./web
RUN pnpm --filter @horologia/api run build \
 && pnpm --filter @horologia/api-client run gen \
 && pnpm --filter @horologia/web run build

FROM docker.io/library/rust:1-slim-bookworm AS rust-builder
WORKDIR /src
RUN apt-get update && apt-get install -y --no-install-recommends \
      pkg-config build-essential ca-certificates \
 && rm -rf /var/lib/apt/lists/*
COPY Cargo.toml Cargo.lock ./
COPY crates ./crates
RUN cargo build --release --bins

FROM docker.io/library/debian:bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --uid 10001 --create-home --home-dir /var/lib/horologia horologia

COPY --from=rust-builder /src/target/release/horologiad /usr/local/bin/horologiad
COPY --from=rust-builder /src/target/release/horoctl /usr/local/bin/horoctl
COPY --from=web-builder /src/web/dist /usr/share/horologia/web

USER horologia
WORKDIR /var/lib/horologia
EXPOSE 8080

ENV HOROLOGIA_ADDR=0.0.0.0:8080
ENV HOROLOGIA_WEB_DIR=/usr/share/horologia/web
ENV HOROLOGIA_DB=/var/lib/horologia/horologia.db

HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD ["curl", "--fail", "--silent", "--show-error", "--output", "/dev/null", "http://127.0.0.1:8080/api/v1/health"]

ENTRYPOINT ["/usr/local/bin/horologiad"]
