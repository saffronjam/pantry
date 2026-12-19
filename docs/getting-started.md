# Getting started

Run `just dev` for a local instance or follow [Self-hosting](self-hosting.md) for a shared one. Keep local and shared instances on separate databases.

## Create the first account

1. Open the setup address printed by Pantry on its first start.
2. Enter the enrollment key, choose a username and give your passkey a name such as “Laptop”.
3. Complete the passkey prompt on your device, then sign in with your username and passkey.
4. Open **Settings → Account settings** and add a second passkey on a different device for recovery.

The key expires after 15 minutes. A restart does not print another one. Before the first account exists, run `pantry reissue` against the same configuration to replace it. For local development, use `PANTRY_CONFIG=.local/pantry.toml target/debug/pantry reissue`. Once the first passkey is registered, setup closes.

## Share a location

1. In **Account settings → Manage users**, create the account. Assign read or write access to each location the person needs. New accounts start without access.
2. Have them open **Set up an invited account** on their device, enter the username and create a passkey.
3. Refresh requests and compare the ten digits with the person directly. Approve only the matching request within five minutes. They can now sign in.

Changing access signs that user out. Sessions expire after 24 hours of inactivity or seven days in total. Manage individual sessions and passkeys in **Account settings**.

## Browse and transfer files

Use **Ctrl K** to search and **Space** on a focused file for a quick look. Open a file for a [preview](previews.md). Use its menu to rename, move, copy or send it to **Trash**. Restore keeps the original path and refuses to replace an existing file.

Drag files into a writable folder or select **Upload**. Use **Transfers** to pause an upload. After a reload, choose **Resume with original file** and pick the same file. Copies run on the server and can cross locations. Moves stay within one location.

Use the browser's install or add-to-home-screen action to open Pantry as an app. Its service worker caches the interface only. Sign-in, file listings and previews require a connection to your server.
