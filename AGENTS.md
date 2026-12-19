# Pantry

## Responsive UI

- Prefer optimistic updates for reversible actions. Keep the last confirmed content visible while fetching the next folder or preview page. Swap the content, title, counts and pagination together.
- Show a loading indicator only after a request has been pending for 300 ms. Cancel the delay when it finishes or gets superseded. Never flash zero items or an empty state while a result is unknown.
- Show failures promptly. Never present an unconfirmed permission change, file transfer or permanent deletion as successful. Clear private data immediately on sign-out.
- Exercise both fast and delayed responses in the browser tests. Keep the standalone prototype in `mock/` separate from the production UI.

## Releases

- For a requested release, follow `$release-creator` and the [release checklist](docs/development.md#releases). Use an annotated `vX.Y.Z` tag with subject `Pantry vX.Y.Z` and put the reviewed notes below a blank line.
- Run `just release-check` locally before pushing a release tag. The Release workflow pushes the versioned image and creates the GitHub draft from the tag body. Check the run and the draft. Leave publishing the draft and deploying the image for explicit requests.
