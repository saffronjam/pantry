# Build from source

Use Linux with a recent stable Rust toolchain, a C compiler, Bun 1.5.0 and Just. The build was tested with Rust 1.99.1. The recipes also pick up a local Bun executable at `.local/bin/bun`.

```sh
git clone https://github.com/saffronjam/pantry.git
cd pantry
just dev
```

Open [localhost:4174](http://localhost:4174). The first run creates isolated media, backup and database directories in `.local`. Edit `.local/pantry.toml` to configure them. Run `just dev` again after changing the frontend.

For video thumbnails, install FFmpeg with the `fd:` input protocol. The browser test also needs FFmpeg with the libvpx encoder to create its MKV sample. The container includes FFmpeg.

## Commands

| Command | What it does |
| --- | --- |
| `just build` | Bundle the UI and compile `target/release/pantry` with its assets embedded. |
| `just fmt` | Format Rust and frontend source. |
| `just check` | Run Rust and inspector tests, Clippy, formatting, Bun lint and type checking. |
| `just e2e` | Exercise a temporary server in Chrome with virtual passkeys. Set `CHROME` to override the browser path. Set `PANTRY_TEST_BIN` to run a packaged build with H.264 thumbnails. |
| `just image` | Build the deployment image locally with Podman. |
| `just readme` | Regenerate the dark-mode screenshot in `docs/images/hero.png` using Chrome. |
| `just mock` | Run the [standalone prototype](../mock/README.md) at [127.0.0.1:4173](http://127.0.0.1:4173). |

## Layout

- `api/src` contains the Axum server, WebAuthn and SQLite account state, location access checks and transfer worker.
- `web/src` contains the TypeScript and React client. Bun bundles the interface with Tailwind. Radix provides dialogs and menus.
- `web/src/inspect` reads bounded byte ranges for structured data, source and binary previews in a worker.
- `tests/browser.mjs` creates its own accounts and files. It uses sample media from `mock/assets`. The production image excludes the prototype and fixtures.

The browser test includes a valid 60 MB JSON document and a sparse 3 GiB fixture with a JSON prefix to check the initial byte range. It never uses the development database.

The [README capture](images/capture.mjs) shares the browser test's temporary server and virtual passkey. It uses [sample media](../mock/README.md#sample-media), a fixed clock, sample disk usage and the supplied video poster. The rounded frame and checkered background appear only in the screenshot.
