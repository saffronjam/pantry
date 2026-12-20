#!/usr/bin/env bash
# The browser suite invokes both the server and recovery CLI in the same fixture.
set -euo pipefail
dir=$(dirname "${PANTRY_CONFIG:?}")
[[ $dir == "${TMPDIR:-/tmp}"/pantry-check-* && -f "$dir/test.toml" ]]
engine=${CONTAINER_ENGINE:-podman}
args=(--user "$(id -u):$(id -g)")
if [[ $engine == podman ]]; then
  args=("--userns=keep-id:uid=1000,gid=1000")
fi
if [[ ${1:-} == recover ]]; then args+=(-i); fi
exec "$engine" run --rm --init --network host "${args[@]}" \
  --read-only --cap-drop=ALL --security-opt=no-new-privileges \
  -v "$dir:$dir:z" -e PANTRY_CONFIG pantry:release "$@"
