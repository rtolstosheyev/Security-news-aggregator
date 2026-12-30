#!/usr/bin/env bash
# Exercise the release policy using local throwaway refs, without network or credentials.
set -euo pipefail
policy="$PWD/.github/scripts/release.sh"
sandbox=$(mktemp -d)
trap 'rm -rf "$sandbox"' EXIT
cd "$sandbox"
git init -q -b master
git config user.name Fixture
git config user.email fixture@example.invalid
git commit -qm base --allow-empty
base=$(git rev-parse HEAD)
git tag -a 0.1.0 -m baseline
git commit -qm release --allow-empty
release=$(git rev-parse HEAD)
git update-ref refs/remotes/origin/master "$release"
git tag 0.2.0
git tag 0.10.0
git tag 0.11.0-rc.1
git tag 00.12.0
git commit -qm unmerged --allow-empty
next=$(git rev-parse HEAD)
git update-ref refs/remotes/origin/develop "$next"
git tag 1.0.0

check() {
  local result=allow
  GITHUB_REF="$2" GITHUB_SHA="$3" bash "$policy" "$4" 2>/dev/null || result=deny
  if [[ "$result" != "$1" ]]; then
    echo "Expected $1 for $2 ($4), got $result" >&2
    exit 1
  fi
}
check allow refs/heads/develop "$next" deploy
check deny refs/heads/develop "$base" deploy
check deny refs/heads/master "$release" publish
check allow refs/tags/0.1.0 "$base" publish
check deny refs/tags/0.2.0 "$release" deploy
check allow refs/tags/0.10.0 "$release" deploy
check deny refs/tags/0.10.0 "$base" publish
check deny refs/tags/0.11.0-rc.1 "$release" publish
check deny refs/tags/00.12.0 "$release" publish
check deny refs/tags/1.0.0 "$next" publish
