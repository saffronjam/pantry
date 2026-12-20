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

Choose the location that opens under **My files** in **Settings → Account settings**. The choice follows your account. Other locations appear separately in the sidebar. Anyone else with access to the same location can still see its files.

Folder URLs work with bookmarks, reload and browser history. Use **Ctrl K** to search and **Space** on a focused file for a quick look. Open a file for a [preview](previews.md).

- Right-click empty space to upload files or a folder, or to create a folder. Right-click an item for the same actions as **…**.
- Drag a rectangle around items, use **Ctrl** or **⌘** to toggle individual items, or **Shift** to select a range. **Ctrl A** selects the current page. Right-click the selection for group actions.
- Choose **Copy to…** or **Move to…**, open a destination folder and select **Copy here** or **Move here**. Use the folder-plus button to create a folder there. For one item, the pencil lets you change its name.
- Drop files or folders from your computer onto a writable folder or sidebar location. Folder drops preserve the hierarchy, including empty folders when supported by the browser. Duplicate uploads keep both files as `photo.jpg`, `photo (copy).jpg`, `photo (copy 2).jpg` and so on.
- Drag a selection onto a folder or sidebar location to move it. Hold **Ctrl** or **Alt** to copy. Dragging between locations or from a read-only source always copies.
- Expand the upload progress message to see individual files. Open **Transfers** to pause or resume an upload and track server copies. After reloading, choose **Resume** and pick the original file. A new drop always starts a separate upload.

## Storage and Trash

Click the sleeping cat or the storage meter to see used and free space for each location. Locations on the same filesystem can share these figures. Expand a location to see its three largest top-level files or folders by allocated space. Pantry checks metadata for up to 25,000 entries or three seconds and labels partial results.

**Trash** keeps items in the original location until you restore or permanently delete them. They still use space. Restore keeps the original path and refuses to replace an existing file. Permanent deletion requires passkey verification.

Use the browser's install or add-to-home-screen action to open Pantry as an app. Its service worker caches the interface only. Sign-in, file listings and previews require a connection to your server.
