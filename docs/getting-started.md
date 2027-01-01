# Getting started

Run `just dev` for a local instance or follow [Self-hosting](self-hosting.md) for a shared one. Keep local and shared instances on separate databases.

## Create the first account

1. Start Pantry and wait for it to be ready. Open the setup address printed by the server.
2. In a private terminal on the server, run `pantry reissue` with the same configuration. For `just dev`, run `PANTRY_CONFIG=.local/pantry.toml target/debug/pantry reissue` in a second terminal.
3. Enter the enrollment key, choose a username and give your passkey a name such as “Laptop”.
4. Complete the passkey prompt, then choose **Sign in with passkey**. Your device offers the accounts it recognizes for Pantry.
5. Open **Settings → Account settings** and add a second passkey on a different device for recovery.

Only the command prints the key. It expires after 15 minutes. Running the command again immediately replaces the previous key. Restarting Pantry leaves the expiry unchanged. Once the first passkey is registered, setup closes and the command can no longer issue keys.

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

## File and folder permissions

Admins can choose **Settings → Server settings → Default permissions** for all users and writable locations. Choose a mode and verify the change with your passkey.

- **Static** uses the same permissions for every new folder. Set the checkboxes or enter an octal mode in **Folders**. **Files** shows the resulting file permissions as you edit. The initial setting is `750` for folders and `640` for files.
- **Follow parent** uses the permissions of the destination folder. For example, inside a `755` folder, new folders get `755` and files get `644`.

Both modes apply to new folders, uploads and copies. Files take only the read and write bits. The setting does not change ownership, existing items, moves or restores.

### Change existing permissions

Right-click an item or open **…** and choose **Edit permissions**. To edit several items at once, select only files or only folders. You can also use the lock button in the selection bar.

Use the checkboxes or enter a three-digit octal mode. **Execute** lets a file run as a program. **Enter** lets a user access items inside a folder. An app outside the owner’s group typically needs **Others** to have **Read** and **Enter** on folders (`755`) and **Read** on files (`644`).

A dash means the selected items have different settings for that permission. Leave it unchanged to preserve the differences, or click to cycle through on, off and unchanged. Typing a mode sets all nine permissions for every selected item.

**Include subfolders and files** also copies Group and Others settings to subfolders and their read and write settings to files. Files keep their execute bits. Each item keeps its owner and group. **Folder details** and **File details** show the numeric user and group IDs and current mode.

Choose **Save permissions** and verify once with your passkey. Pantry needs to own each selected item and your account needs write access to its location. If an error interrupts a batch or recursive change, earlier changes can remain in effect. Check the affected items before retrying.

## Storage and Trash

Click the sleeping cat or the storage meter to see used and free space for each location. Locations on the same filesystem can share these figures. Expand a location to see its three largest top-level files or folders by allocated space. Pantry checks metadata for up to 25,000 entries or three seconds and labels partial results.

Review the list and confirm **Move to trash** once for the whole selection. **Trash** keeps items in the original location until you restore or permanently delete them. They still use space. Restore keeps the original path and refuses to replace an existing file. Permanent deletion requires passkey verification.

Use the browser's install or add-to-home-screen action to open Pantry as an app. Its service worker caches the interface only. Sign-in, file listings and previews require a connection to your server.
