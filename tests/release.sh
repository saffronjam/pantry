#!/usr/bin/env bash
# Exercise real annotations in an isolated repo without touching the caller's tags.
set -euo pipefail
script=$PWD/scripts/release-notes.sh
repo=$(mktemp -d)
trap 'rm -rf -- "$repo"' EXIT
cd "$repo"
git init -q
git config user.name Pantry
git config user.email pantry@example.test
git config commit.gpgSign false
git config tag.gpgSign false
mkdir -p api deploy/kubernetes/base
echo 'version = "1.2.3"' > api/Cargo.toml
echo '  image: ghcr.io/saffronjam/pantry:1.2.3' > deploy/kubernetes/base/deployment.yaml
git add .
git commit -qm fixture

reject() {
  if bash "$script" "$1" >notes 2>error; then
    echo "Unexpectedly accepted $1" >&2
    exit 1
  fi
  grep -Fq "$2" error
  test ! -s notes
}

git tag v1.2.0
reject v1.2.0 "annotated tag"
reject v1.2.3-rc1 "stable vX.Y.Z"
git tag -a v1.2.2 -m "Pantry v1.2.2" -m "A different version."
reject v1.2.2 "api/Cargo.toml"

printf 'Fixed\n- Corrected the label.\n\nBuild\n- Added a release check.\n' >expected
git tag -a v1.2.3 -m "Pantry v1.2.3" -m "$(cat expected)"
bash "$script" v1.2.3 | diff -u expected -
echo '  image: ghcr.io/saffronjam/pantry:1.2.4' > deploy/kubernetes/base/deployment.yaml
reject v1.2.3 "Kubernetes image"
echo 'version = "1.2.4"' > api/Cargo.toml
git commit -qam 'Next version'
reject v1.2.3 "does not point to HEAD"
git tag -a v1.2.4 -m "Pantry v1.2.4"
reject v1.2.4 "no release notes"
echo "Release tag checks passed."
