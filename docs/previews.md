# File previews

<img align="right" src="images/json.png" width="235" alt="A JSON tree in Pantry's dark theme on a phone">

Open a file, use the arrows to switch files and press **Esc** or use browser **Back** to close. Switching files keeps a single entry in browser history. The preview follows the app's theme.

## Structured data

JSON opens as a tree. Expand a branch to inspect its children, select an array to switch to **Table**, or choose **Raw** to read the source. Copy a value or its path from the tree.

The first JSON read is at most 256 KiB. Each page shows up to 100 children. Use **Scan for next fields** to read past a large branch in chunks. You can cancel a scan. Opening a tree only checks the part you visit.

CSV, TSV and JSON Lines open as tables. The first delimited record provides the headers. Sorting and filtering apply to the current page. Use **Raw** for records too large to fit in a window.

## Certificates and keys

Open a PEM or DER certificate to inspect its subject, issuer, dates, alternative names and SHA-256 fingerprint. A chain shows one section per certificate. An **Expired** badge appears only after the end date. Pantry does not validate trust or revocation.

Pantry also reads signing requests, public keys, PKCS #8 metadata and OpenSSH public fingerprints. The server limits inspection to 256 KiB and 16 entries. Unsupported and encrypted material stays hidden. Pantry never asks for a decryption password.

Switch between **Details** and **PEM** or **Hex** for certificates. For protected files, choose **Reveal** to read the original contents in pages. Return to **Details**, switch files or hide the tab to conceal them again. The screen guard recognizes common key filenames and content markers. It cannot recognize every secret. Anyone with read access can still download the file.

## Other files

- **Source and logs** — Syntax highlighting works on small pages of text. Logs open at the tail.
- **PDF** — Move through pages rendered on demand. The viewer requests byte ranges from the server.
- **Photos** — Images over 8 MiB prompt before loading the original.
- **Music and video** — Audio and video open paused. Use the controls at the bottom to play, seek, adjust volume or change speed. Videos also support fullscreen. Browser codec support determines playback, even when the server can generate a thumbnail.
- **Binary files** — Inspect a page of bytes in hexadecimal or download the original.

The illustrations here and in the README use the [prototype's sample media](../mock/README.md#sample-media).
