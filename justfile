set shell := ["bash", "-euo", "pipefail", "-c"]
export PATH := justfile_directory() + "/.local/bin:" + env("HOME") + "/.cargo/bin:" + env("PATH")
export PANTRY_CONFIG := justfile_directory() + "/.local/pantry.toml"

default:
    @just --list

setup:
    mkdir -p .local/{media,backups,data,bin}
    test "$(bun --version)" = 1.5.0 || (echo 'Install Bun 1.5.0 on PATH or in .local/bin' && exit 1)
    cd web && bun install --frozen-lockfile --ignore-scripts
    test -f .local/pantry.toml || sed "s@ROOT@$(pwd)/.local@g" dev.toml > .local/pantry.toml

web: setup
    cd web && bun run build.ts

dev: web
    cargo run --locked

mock:
    cd mock && bun install --frozen-lockfile --ignore-scripts && bun run serve.ts

build: web
    cargo build --locked --release

fmt:
    cargo fmt
    bun fmt tests/*.mjs docs/images/capture.mjs
    cd web && bun fmt src build.ts

test: web
    cargo test --locked
    cd web && bun test src

check: test
    bun fmt --check tests/*.mjs docs/images/capture.mjs
    cargo fmt --check
    cargo clippy --locked --all-targets -- -D warnings
    cd web && bun fmt --check src build.ts && bun lint --max-warnings=0 src build.ts && bun check

e2e: web
    cargo build --locked
    bun run tests/browser.mjs

readme: web
    cargo build --locked
    bun run docs/images/capture.mjs

image:
    podman build -t pantry:local .

release-notes $tag:
    @bash scripts/release-notes.sh "$tag"

release-check: check
    bash tests/release.sh
    "${CONTAINER_ENGINE:-podman}" build --label "org.opencontainers.image.revision=$(git rev-parse HEAD)" -t pantry:release .
    PANTRY_TEST_BIN=tests/container.sh bun run tests/browser.mjs
