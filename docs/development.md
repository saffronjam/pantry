# Build from source

Use Linux with a recent stable Rust toolchain, a C compiler, Bun 1.5.0 and Just. The build was tested with Rust 1.99.1. The recipes also pick up a local Bun executable at `.local/bin/bun`.

```sh
git clone https://github.com/saffronjam/pantry.git
cd pantry
just dev
```

Open [localhost:4174](http://localhost:4174). For [first-time setup](getting-started.md#create-the-first-account), run `PANTRY_CONFIG=.local/pantry.toml target/debug/pantry reissue` in a second terminal. The first run creates isolated media, backup and database directories in `.local`. Edit `.local/pantry.toml` to configure them. Run `just dev` again after changing the frontend.

For video thumbnails, install FFmpeg with the `fd:` input protocol. The browser test also needs FFmpeg with the libvpx encoder to create its MKV sample. The container includes FFmpeg. Install OpenSSL and `ssh-keygen` on the test host for temporary certificate and SSH fixtures.

The sidebar shows `local` in development. `just build`, `just image` and the release workflow embed the version from `git describe --tags --match 'v[0-9]*' --always`. A tagged build shows `v0.1.3`, for example, and a later build might show `v0.1.3-2-gabc1234`. When building directly with Docker or Podman, pass `--build-arg PANTRY_VERSION="$(git describe --tags --match 'v[0-9]*' --always)"`.

## Commands

| Command | What it does |
| --- | --- |
| `just build` | Bundle the UI and compile `target/release/pantry` with its assets embedded. |
| `just fmt` | Format Rust and frontend source. |
| `just check` | Run Rust and inspector tests, Clippy, formatting, Bun lint and type checking. |
| `just e2e` | Exercise a temporary server in Chrome with virtual passkeys. Set `CHROME` to override the browser path. Set `PANTRY_TEST_BIN` to run a packaged build with H.264 thumbnails. |
| `just image` | Build the deployment image locally with Podman. |
| `just readme` | Regenerate the dark-mode screenshot in `docs/images/hero.png` using Chrome. |
| `just release-check` | Run `just check`, test the release rules and exercise the packaged image in Chrome. |
| `just release-notes vX.Y.Z` | Validate a local annotated tag at HEAD and print the GitHub draft body. |
| `just mock` | Run the [standalone prototype](../mock/README.md) at [127.0.0.1:4173](http://127.0.0.1:4173). |

## Layout

- `api/src` contains the Axum server, WebAuthn and SQLite account state, location access checks and transfer worker.
- `web/src` contains the TypeScript and React client. Bun bundles the interface with Tailwind. Radix provides dialogs and menus.
- `web/src/inspect` reads bounded byte ranges for structured data, source and binary previews in a worker.
- `tests/browser.mjs` creates its own account and files. It uses sample media from `mock/assets`. The production image excludes the prototype and fixtures.

The browser test includes a valid 60 MB JSON document and a sparse 3 GiB fixture with a JSON prefix to check the initial byte range. It never uses the development database.

The [README capture](images/capture.mjs) shares the browser test's temporary server and virtual passkey. It uses [sample media](../mock/README.md#sample-media), a fixed clock, sample disk usage and the supplied video poster. The rounded frame and checkered background appear only in the screenshot.

## Releases

The [Release workflow](../.github/workflows/release.yml) runs on version tags. **Run workflow** in GitHub Actions runs the checks without pushing an image or creating a draft. The existing GHCR package needs to grant the repository **Write** under **Manage Actions access**.

1. Review the commits since the last version. Update `api/Cargo.toml`, refresh `Cargo.lock` with `cargo check -p pantry` after `just web`, and match the image version in `deploy/kubernetes/base/deployment.yaml`.
2. Run `just release-check` on Linux with Chrome, FFmpeg and Podman. For Docker, use `CONTAINER_ENGINE=docker just release-check`. Commit the reviewed changes.
3. Use `$release-creator` or `git tag -a vX.Y.Z`. Start the message with `Pantry vX.Y.Z`, leave a blank line and write the release notes. Group entries under Security, Added, Changed, Fixed and Build as needed.
4. Review `just release-notes vX.Y.Z` and push the branch and tag with `git push --atomic origin main refs/tags/vX.Y.Z`. Never move an existing release tag.
5. Check the [workflow run](https://github.com/saffronjam/pantry/actions/workflows/release.yml) and review the [draft](https://github.com/saffronjam/pantry/releases). The workflow publishes the tested image as `ghcr.io/saffronjam/pantry:X.Y.Z` and records its digest in the run summary. The draft uses the annotation body without the subject.

Publishing the GitHub draft and deploying the image are separate steps. Use the digest from the run summary when pinning a deployment. If the image push succeeded and the draft failed, rerun the failed job to reuse the same tested image.
