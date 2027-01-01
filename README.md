<p align="center"><img src="web/assets/pantry.svg" width="112" alt="Pantry"></p>
<h1 align="center">Pantry</h1>
<p align="center">A self-hosted file browser for your network, with passkey sign-in and previews for large files.</p>

![Pantry in dark mode showing folders, photos, music, video and source code](docs/images/hero.png)

## Install

On Linux with Rust, Bun 1.5.0 and Just, run `just dev` from a checkout of this repository.

- **First sign-in** — Run `PANTRY_CONFIG=.local/pantry.toml target/debug/pantry reissue` in a second terminal. Enter the key at [Pantry on localhost](http://localhost:4174/setup) and register a passkey.
- **Your files** — Add files to `.local/media` or point `.local/pantry.toml` at the folders you want to share.
- **On your network** — Choose a permanent HTTPS address before setting up Pantry. Passkeys belong to that site.

[Getting started](docs/getting-started.md) · [File previews](docs/previews.md) · [Self-hosting](docs/self-hosting.md) · [Build from source](docs/development.md)
