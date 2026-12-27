# syntax=docker/dockerfile:1
# Tunisian Rami — one container that serves the static game and the /ws table server.

FROM rust:1-bookworm AS build
WORKDIR /build/server
COPY server/Cargo.toml server/Cargo.lock ./
RUN mkdir -p src && echo 'fn main() {}' > src/main.rs && cargo build --release --locked
COPY server/src ./src
RUN touch src/main.rs && cargo build --release --locked

FROM debian:bookworm-slim AS runtime
RUN useradd --create-home --shell /usr/sbin/nologin rami
WORKDIR /app
COPY --from=build /build/server/target/release/tunisian-rami-server /usr/local/bin/tunisian-rami-server
COPY index.html site.css site-modern.css site.js ./
COPY assets ./assets
COPY engine ./engine
COPY app ./app
COPY devtools ./devtools
ENV PORT=8080
ENV RAMI_STATIC=/app
EXPOSE 8080
USER rami
CMD ["tunisian-rami-server"]
