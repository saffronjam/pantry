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

Adding a mount after setup leaves existing permissions unchanged. For an existing administrator without a grant, run `pantry grant-admin-location USER LOCATION` on the server with the same configuration. This gives the named administrator the configured access to that location and signs them out. Existing grants are preserved.

Pantry opens entries relative to the configured directory handles. It rejects symlinks, nested mounts, multiply linked files and special files. It reserves `.pantry` in each writable location for staging and trash. Other services with the same filesystem privileges can still see that directory. Treat them as trusted writers.

## Sharing files with other services

Pantry requests mode `750` for new folders and `640` for new files. The process umask or filesystem ACLs can restrict these modes further. The server process owns new items, even when the parent has another owner. A setgid directory can pass on its group. Uploads and copies start in the private staging directory and retain their permissions when moved into place.

For a service that needs ongoing read access, consider giving it the Pantry group on a read-only mount of the shared location. Check the service’s numeric user and group IDs and access to each directory in the path. For existing files and folders, use [Edit permissions](getting-started.md#file-and-folder-permissions). Changes affect existing items only and leave Pantry account grants unchanged.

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

Terminate HTTPS at your reverse proxy, preserve the original Host header and restrict access to your network. Keep the backend port private. Allow range requests and 4 MiB upload chunks. Use `GET /health` for readiness.

The browser can send one chunk ahead while Pantry writes the previous chunk. Pantry saves a checkpoint every 64 MiB by syncing the staging file before recording its offset in SQLite. It also syncs the last chunk before making the file visible. If Pantry restarts, uploads resume from the last saved checkpoint. No filesystem-specific configuration is required.

For Kubernetes, use [the base](../deploy/kubernetes/base) in an overlay. Supply the `pantry-config` ConfigMap with a `pantry.toml` entry, bind the location volumes, ensure UID 1000 can write the data volume and configure ingress, image access and backups. Keep one replica with Recreate updates.

## First account

Once Pantry is ready, request a key in a private terminal and [create the first account](getting-started.md#create-the-first-account) within 15 minutes.

- Podman — `podman exec pantry pantry reissue`
- Kubernetes — `kubectl exec deployment/pantry -c pantry -- pantry reissue` in the Pantry namespace

If you upgraded before completing setup, run the command to replace any key that an earlier version printed in the logs.

## Thumbnails

Pantry stores image and video thumbnails in `previews-v1.sqlite` beside the main database. Keep that directory private. The cache uses a hash of the file’s device, inode, size and change timestamp so opening a folder does not require hashing entire movies. The container runs FFmpeg on the opened file to get a video frame.

Pantry evicts the oldest entries when thumbnail data exceeds 128 MiB. An hourly cleanup removes entries unused for seven days. The SQLite file may retain free pages for reuse. The cache can be rebuilt and is excluded from Pantry backups.

## Recovery

Pantry requires a discoverable passkey. The first upgrade to database version 2 ends existing sessions and keeps accounts, passkeys and permissions. If your device cannot find your Pantry passkey, try another enrolled device or use console recovery.

Keep a second passkey on a separate device. If the sole active administrator loses all passkeys, use a trusted interactive console on the server.

1. Run `pantry recover USER` with the running instance’s configuration. In Kubernetes, use `kubectl -n pantry exec -it deployment/pantry -c pantry -- pantry recover USER`.
2. Open the printed link on your own device. Check the site and account name, then create the replacement passkey.
3. Copy the response **from that device** and paste it into the same command within five minutes. Only submit a response you created yourself. Press **Ctrl+C** to cancel.
4. Sign in with the replacement passkey. Pantry preserves the account and its grants, replaces its old keys and ends its sessions.

The command holds the registration challenge in memory. The browser reads the public options from the link fragment and sends no recovery request to the API. Closing the command leaves the account unchanged. Setup stays closed.

## Backups

Run `pantry backup DESTINATION` with the running instance's configuration and a new destination outside all served locations. The SQLite backup omits sessions and usable setup keys. Pantry verifies the database before returning success.

Protect the snapshots like the live database. Keep an independent copy off the server and back up shared files separately. To restore, stop Pantry, preserve the existing database and its WAL and SHM files together, and place the snapshot at the configured path with the correct ownership and no stale sidecars. Keep the same origin and location IDs. Start Pantry and sign in again.
