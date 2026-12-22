#!/bin/sh
# Run in the official source root before building DSH, never in a Web Profile.
set -eu

if [ "$#" -ne 1 ] && ! { [ "$#" -eq 2 ] && [ "$2" = --check ]; }; then
  echo "Usage: $0 DSH_COMMIT [--check]" >&2
  exit 2
fi

expected=841f76d3c51966375ebed9b25512ebce4ac02079
if [ "$1" != "$expected" ] || { [ -e .git ] && [ "$(git rev-parse HEAD)" != "$expected" ]; }; then
  echo "Harness patches require DSH commit $expected" >&2
  exit 1
fi

# A verified archive has no .git. Check the actual target and ignore any enclosing repo.
export GIT_CEILING_DIRECTORIES="$(dirname "$PWD")"
echo '1e7fb34b3c00a8efdc17ce842cdf02978bf7ac2ea77f0f9eb1933fb9d202e6bc  packages/subagent/subagent/src/manager.ts' | sha256sum -c -
patch="$(dirname "$0")/../patches/subagent-execution.patch"
git apply --check "$patch"
if [ "$#" -eq 1 ]; then
  git apply "$patch"
fi
