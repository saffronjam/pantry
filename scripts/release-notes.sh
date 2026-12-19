#!/usr/bin/env bash
# The annotated tag is the only source of GitHub release notes.
set -euo pipefail

fail() { echo "$*" >&2; exit 1; }
tag=${1:?expected vX.Y.Z}
number='(0|[1-9][0-9]*)'
[[ $tag =~ ^v$number\.$number\.$number$ ]] || fail "Expected a stable vX.Y.Z tag"
ref=refs/tags/$tag
[[ $(git cat-file -t "$ref") == tag ]] || fail "$tag must be an annotated tag"
[[ $(git rev-parse "$ref^{commit}") == "$(git rev-parse HEAD)" ]] || fail "$tag does not point to HEAD"

version=${tag#v}
grep -Fxq "version = \"$version\"" api/Cargo.toml || fail "Version mismatch in api/Cargo.toml"
image=$(awk '$1 == "image:" {print $2}' deploy/kubernetes/base/deployment.yaml)
[[ $image == "ghcr.io/saffronjam/pantry:$version" ]] || fail "Version mismatch in the Kubernetes image"

notes=$(git tag -l --format='%(contents:body)' "$tag")
[[ $notes =~ [^[:space:]] ]] || fail "$tag has no release notes below its subject"
printf '%s\n' "$notes"
