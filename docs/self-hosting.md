# Self-hosting

Run one Pantry process on Linux with `openat2` support. Give it a dedicated, persistent database directory and access to just the folders you intend to serve. Bind read-only locations read-only at the OS or container level too.

## Configuration

Set `PANTRY_CONFIG` to a TOML file. The default is `pantry.toml` in the working directory. Pick a stable HTTPS origin without a trailing slash. The database remembers the origin and will refuse to open under a different one.

```toml
origin = "https://pantry.example.com"
listen = "0.0.0.0:8080"
database = "/data/pantry.db"

[[locations]]
id = "photos"
name = "Photos"
path = "/photos"
access = "read-write"
default = true

[[locations]]
id = "archive"
name = "Archive"
path = "/archive"
access = "read-only"
```

Keep location IDs stable. Access grants refer to those IDs. Each directory must exist and have an absolute, canonical path. Keep locations separate from one another and from the database, configuration, logs and backups. Only share content you trust every user with access to that location to read.

Mark at most one location with `default = true` to open it as **My files**. Each account can override this in settings. If neither choice is available, Pantry uses the first location the account can access.

Adding a mount after setup leaves existing permissions unchanged. An administrator can grant it to another account. For an existing administrator without a grant, run `pantry grant-admin-location USER LOCATION` on the server with the same configuration. This gives the named administrator the configured access to that location and signs them out. Existing grants are preserved.

Pantry opens entries relative to the configured directory handles. It rejects symlinks, nested mounts, multiply linked files and special files. It reserves `.pantry` in each writable location for staging and trash. Other services with the same filesystem privileges can still see that directory. Treat them as trusted writers.

## Run a container

Build with `just image`. Save the example as `pantry.toml`, adjust the origin, and prepare the local directories. The example uses rootless Podman with UID and GID 1000 inside the container.

```sh
mkdir -p .local/data .local/photos .local/archive
podman run --rm --name pantry --read-only --cap-drop=ALL \
  --userns=keep-id:uid=1000,gid=1000 \
  -p 127.0.0.1:8080:8080 \
  -v "$PWD/pantry.toml:/etc/pantry/pantry.toml:ro,Z" \
  -v "$PWD/.local/data:/data:Z" \
  -v "$PWD/.local/photos:/photos:Z" \
  -v "$PWD/.local/archive:/archive:ro,Z" \
  localhost/pantry:local
```

The `Z` mounts relabel these example directories for private container use on SELinux. Review labels separately before mounting existing shared data.

Terminate HTTPS at your reverse proxy, preserve the original Host header and restrict access to your network. Keep the backend port private. Allow range requests and 4 MiB upload chunks. Use `GET /health` for readiness. Limit access to the first startup logs and [create the first account](getting-started.md).

For Kubernetes, use [the base](../deploy/kubernetes/base) in an overlay. Supply the `pantry-config` ConfigMap with a `pantry.toml` entry, bind the location volumes, ensure UID 1000 can write the data volume and configure ingress, image access and backups. Keep one replica with Recreate updates.

## Thumbnails

Pantry stores image and video thumbnails in `previews-v1.sqlite` beside the main database. Keep that directory private. The cache uses a hash of the file’s device, inode, size and change timestamp so opening a folder does not require hashing entire movies. The container runs FFmpeg on the opened file to get a video frame.

Pantry evicts the oldest entries when thumbnail data exceeds 128 MiB. An hourly cleanup removes entries unused for seven days. The SQLite file may retain free pages for reuse. The cache can be rebuilt and is excluded from Pantry backups.

## Recovery

Prefer a second registered passkey. An administrator can reset another account's passkeys and approve a new registration after verifying the person.

If the sole active administrator loses every passkey, open **Set up an invited account → Last administrator recovery** on the replacement device. Register a passkey for that username. With trusted server console access, run `pantry recover USER CODE` against the same database using the code displayed on that device within five minutes. This replaces the account's keys and revokes its sessions. Sign in with the new passkey.

## Backups

Run `pantry backup DESTINATION` with the running instance's configuration and a new destination outside all served locations. The SQLite backup omits sessions, pending registrations and usable setup keys. Pantry verifies the database before returning success.

Protect the snapshots like the live database. Keep an independent copy off the server and back up shared files separately. To restore, stop Pantry, preserve the existing database and its WAL and SHM files together, and place the snapshot at the configured path with the correct ownership and no stale sidecars. Keep the same origin and location IDs. Start Pantry and sign in again.
