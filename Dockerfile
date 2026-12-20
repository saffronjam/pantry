FROM docker.io/oven/bun:1.5.0 AS web
WORKDIR /work/web
COPY web/package.json web/bun.lock ./
RUN bun install --ignore-scripts --frozen-lockfile
COPY web/ ./
ARG PANTRY_VERSION=local
RUN bun run build.ts

FROM docker.io/library/rust:1.99.1-trixie AS api
WORKDIR /work
COPY Cargo.toml Cargo.lock ./
COPY api/Cargo.toml api/Cargo.toml
RUN mkdir -p api/src && echo 'fn main(){}' >api/src/main.rs && cargo build --release --locked
COPY api/ api/
COPY --from=web /work/web/dist web/dist
RUN touch api/src/main.rs && cargo build --release --locked && strip target/release/pantry

FROM docker.io/library/debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && apt-get clean && find /var/lib/apt/lists -type f -delete
LABEL org.opencontainers.image.source="https://github.com/saffronjam/pantry"
COPY --from=api /work/target/release/pantry /usr/local/bin/pantry
USER 1000:1000
ENV PANTRY_CONFIG=/etc/pantry/pantry.toml
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/pantry"]
