# syntax=docker/dockerfile:1

# --- Stage 1: Build React PWA bundle ---
FROM node:22-slim AS web-builder
WORKDIR /build/web

COPY web/package.json web/package-lock.json ./
RUN npm ci

COPY web ./
RUN npm run build

# --- Stage 2: Build Rust Axum + bundled SQLite server ---
FROM rust:1.93-slim-bookworm AS server-builder
WORKDIR /build

RUN apt-get update && apt-get install -y --no-install-recommends build-essential pkg-config && rm -rf /var/lib/apt/lists/*

COPY Cargo.toml Cargo.lock ./
COPY crates ./crates

RUN cargo build --release --locked -p todo-server

# --- Stage 3: Minimal runtime image ---
FROM debian:bookworm-slim AS runtime

RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 --create-home app \
    && mkdir -p /app /data \
    && chown -R app:app /app /data

WORKDIR /app
COPY --from=server-builder /build/target/release/todo-server /app/todo-server
COPY --from=web-builder /build/web/dist /app/public

ENV BIND_ADDR=0.0.0.0:8080 \
    DATABASE_PATH=/data/todo.db \
    STATIC_DIR=/app/public \
    COOKIE_SECURE=auto \
    RUST_LOG=todo_server=info,tower_http=info

USER app
EXPOSE 8080
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8080/api/v1/health || exit 1

ENTRYPOINT ["/app/todo-server"]
