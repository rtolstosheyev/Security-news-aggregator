#!/usr/bin/env bash
# Validate a push against a full checkout before publishing or deploying.
set -euo pipefail

case "$GITHUB_REF" in
  refs/heads/develop)
    test "$(git rev-parse origin/develop)" = "$GITHUB_SHA" || {
      echo "This develop build has been superseded." >&2
      exit 1
    }
    ;;
  refs/tags/*)
    version=${GITHUB_REF#refs/tags/}
    number='(0|[1-9][0-9]*)'
    pattern="^${number}\\.${number}\\.${number}$"
    [[ "$version" =~ $pattern && ${#version} -le 128 ]] || {
      echo "Expected a numeric MAJOR.MINOR.PATCH tag." >&2
      exit 1
    }
    test "$(git rev-parse "$GITHUB_REF^{commit}")" = "$GITHUB_SHA"
    git merge-base --is-ancestor "$GITHUB_SHA" origin/master || {
      echo "Release commit must be in master." >&2
      exit 1
    }
    if [[ "${1:-}" == deploy ]]; then
      newest=$(git tag --merged origin/master | grep -E "$pattern" | sort -V | tail -1)
      test "$version" = "$newest" || {
        echo "Refusing to roll production back to an older release." >&2
        exit 1
      }
    fi
    ;;
  *) exit 1 ;;
esac
