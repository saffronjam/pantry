# Getting started

Run `just dev` for a local instance or follow [Self-hosting](self-hosting.md) for a shared one. Keep local and shared instances on separate databases.

## Create the first account

1. Open the setup address printed by Pantry on its first start.
2. Enter the enrollment key, choose a username and give your passkey a name such as “Laptop”.
3. Complete the passkey prompt, then choose **Sign in with passkey**. Your device offers the accounts it recognizes for Pantry.
4. Open **Settings → Account settings** and add a second passkey on a different device for recovery.

The key expires after 15 minutes. A restart does not print another one. Before the first account exists, run `pantry reissue` against the same configuration to replace it. For local development, use `PANTRY_CONFIG=.local/pantry.toml target/debug/pantry reissue`. Once the first passkey is registered, setup closes.

## Sign in

Choose **Sign in with passkey** and select your Pantry passkey on your device. If you cancel the prompt, choose the same button to try again. Only initial setup can create an account.

Sessions expire after 24 hours of inactivity or seven days in total. Manage individual sessions and passkeys in **Account settings**.

## Browse and transfer files

Choose the location that opens under **My files** in **Settings → Account settings**. The choice follows your account. Other locations appear separately in the sidebar. Anyone else with access to the same location can still see its files.

Folder URLs work with bookmarks, reload and browser history. Use **Ctrl K** to search and **Space** on a focused file for a quick look. Open a file for a [preview](previews.md).

- Right-click empty space to upload files or a folder, or to create a folder. Right-click an item for the same actions as **…**.
- Drag a rectangle around items, use **Ctrl** or **⌘** to toggle individual items, or **Shift** to select a range. **Ctrl A** selects the current page. Right-click the selection for group actions.
- Choose **Download** for the original file or **Download ZIP** for an archive. The selection bar downloads one file directly and uses ZIP for folders or multiple items.
- A ZIP of one folder keeps its name and full tree, including empty folders. Other ZIPs contain one folder named after the archive, for example `pantry-dl-2026-12-28-143052`. This folder gets the download time. Files and folders inside keep their original modification times.
- Choose **Copy to…** or **Move to…**, open a destination folder and select **Copy here** or **Move here**. Use the folder-plus button to create a folder there. For one item, the pencil lets you change its name.
- Drop files or folders from your computer onto a writable folder or sidebar location. Folder drops preserve the hierarchy, including empty folders when supported by the browser. Duplicate uploads keep both files as `photo.jpg`, `photo (copy).jpg`, `photo (copy 2).jpg` and so on.
- Drag a selection onto a folder or sidebar location to move it. Hold **Ctrl** or **Alt** to copy. Dragging between locations or from a read-only source always copies.

## Transfers

Open **Transfers** to see active files first, followed by pending files and any paused or failed transfers. Collapse a section to reach the completed history at the bottom. Each page holds up to 200 completed transfers.

You can cancel a pending file or pause an active upload. If the connection drops, keep the tab open. Pantry shows **Reconnecting…**, holds the queue and resumes automatically when the server responds. After a server restart, the browser resends any data since the last saved checkpoint.

Reloading or closing the tab clears the browser's queue. Add any pending files again. For a partially uploaded file, choose **Resume** and pick the original file. A new drop always starts a separate upload.

Admins can choose **Settings → Server settings → Concurrent uploads**. The server allows three simultaneous uploads by default. Choose a limit from one to six for everyone. Lowering the limit leaves uploads in progress intact.

## Folder permissions

Admins can choose **Settings → Server settings → Default permissions** for all users and writable locations. Choose a mode and verify the change with your passkey.

- **Static** uses the same permissions for every new folder. Set the checkboxes or enter an octal mode in **Folders**. **Files** shows the resulting file permissions as you edit. The initial setting is `750` for folders and `640` for files.
- **Follow parent** uses the permissions of the destination folder. For example, inside a `755` folder, new folders get `755` and files get `644`.

Both modes apply to new folders, uploads and copies. Files take only the read and write bits. The setting does not change ownership, existing items, moves or restores.

### Change an existing folder

Right-click a folder or open **…** and choose **Edit permissions**. The numbers next to Owner and Group are the server’s user and group IDs. **Folder details** and **File details** also show these IDs and the current mode.

Use the checkboxes or enter a three-digit octal mode. An app that runs as a different user outside the folder’s group needs **Read** and **Enter** under **Others** to browse the folder. For example, changing `750` to `755` lets other local users browse without granting write access.

By default, only the selected folder changes. **Include subfolders and files** copies the Group and Others settings to existing subfolders and their read and write settings to files. Files keep their execute bits. With `755`, a typical Pantry upload changes from `640` to `644`. Each item keeps its owner and group.

Choose **Save permissions** and verify with your passkey. Pantry needs to own the folder and your account needs write access to the location. If an item blocks a recursive change, earlier changes can remain in effect. Check the affected items before retrying.

## Storage and Trash

Click the sleeping cat or the storage meter to see used and free space for each location. Locations on the same filesystem can share these figures. Expand a location to see its three largest top-level files or folders by allocated space. Pantry checks metadata for up to 25,000 entries or three seconds and labels partial results.

Review the list and confirm **Move to trash** once for the whole selection. **Trash** keeps items in the original location until you restore or permanently delete them. They still use space. Restore keeps the original path and refuses to replace an existing file. Permanent deletion requires passkey verification.

Use the browser's install or add-to-home-screen action to open Pantry as an app. Its service worker caches the interface only. Sign-in, file listings and previews require a connection to your server.
