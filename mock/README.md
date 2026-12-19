# Pantry UI preview

This is a disposable interaction prototype. The whole preview, including its
dependencies, sample files, server and build, lives under `mock/`. Remove this
directory when the prototype has served its purpose. The production app can be
built independently.

Run these commands from `mock/` with Bun 1.5 and Just.

```sh
bun install --frozen-lockfile
just check
just preview
```

Open [the local preview](http://127.0.0.1:4173/). Set `PORT` to change the port.
The server binds to loopback. Reloading resets file edits and keeps the selected theme. Files you select stay
in the browser tab. The storage meter, timestamps, file sizes and account are
sample data.

- Press Ctrl K or / to search across folders.
- Open a file to preview it. Use the arrow keys to navigate and Esc to close.
- Focus a file and press Space for a quick look at its metadata.
- Use the three dots for actions, including pinning a folder.
- Use the sun or moon in the sidebar or an open preview to switch themes.

Bun builds React, TypeScript and Tailwind CSS. Radix provides dialogs and
dropdown menus. Pixelarticons supplies the controls, with original artwork for the folders, jam jar and cat. A single set of file entries drives the list, grid, search
and previews. The mock has no login, server storage or service worker.

## Inspecting files

Open the bakery JSON sample, expand the batches array, and switch between Tree,
Table and Raw. Use the breadcrumb to return to a parent. Hover a row to copy
its path or a complete JSON value. Try the orders CSV and batches JSON Lines
samples for tabular data. Filtering and column sorting apply to the current page.

A disposable Web Worker reads local slices and stops on close or navigation.
JSON opens in a 256 KiB window. A tree page contains at most 100 direct children
and TanStack Virtual renders the visible rows. Expand a large branch to inspect it
immediately. Use **Scan for next fields** to read past it in chunks. This scan
can be cancelled and its offset is remembered for the open preview.
Large files are only checked as you browse them.

Papa Parse handles CSV and TSV, with the first record used as column names.
Tables show up to 32 columns and shorten long cells. A single delimited or JSON
Lines record larger than the window may require Raw. Text and source use
16 KiB pages with a UTF-8 boundary adjustment. Logs start at the tail. Unknown
binary files open in 1 KiB hex pages. Images and PDFs over 8 MiB require an
extra click to open the full file. Media playback uses native browser controls.

## Sample media

- [Coastline footage and poster](https://www.pexels.com/video/waves-rushing-and-splashing-to-the-shore-1409899/) from Pexels.
- Unsplash photographs of [a mountain lake](https://images.unsplash.com/photo-1493246507139-91e8fad9978e), [pines](https://images.unsplash.com/photo-1511497584788-876760111969), [mist](https://images.unsplash.com/photo-1500534314209-a25ddb2bd429), [a night sky](https://images.unsplash.com/photo-1519681393784-d120267933ba), [a boathouse](https://images.unsplash.com/photo-1470770903676-69b98201ea1c), [a studio](https://images.unsplash.com/photo-1600210492486-724fe5c67fb0) and [clouds](https://images.unsplash.com/photo-1506905925346-21bda4d32df4).
- The instrumental track, cover illustration and sample project brief were made for this preview.
- [Geist](https://github.com/vercel/geist-font) and [Pixelify Sans](https://github.com/google/fonts/tree/main/ofl/pixelifysans) are distributed under the SIL Open Font License.
