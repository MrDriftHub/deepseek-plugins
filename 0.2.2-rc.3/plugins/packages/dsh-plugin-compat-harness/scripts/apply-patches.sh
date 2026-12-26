#!/bin/sh
# Run in the official source root before building DSH, never in a Web Profile.
set -eu

if [ "$#" -ne 1 ] && ! { [ "$#" -eq 2 ] && [ "$2" = --check ]; }; then
  echo "Usage: $0 DSH_COMMIT [--check]" >&2
  exit 2
fi

expected=38a6a5c965aa99ab525161efb7cc5cf1fe62fced
if [ "$1" != "$expected" ] || { [ -e .git ] && [ "$(git rev-parse HEAD)" != "$expected" ]; }; then
  echo "Harness patches require DSH commit $expected" >&2
  exit 1
fi

# A verified archive has no .git. Check the actual target and ignore any enclosing repo.
export GIT_CEILING_DIRECTORIES="$(dirname "$PWD")"
echo '8488f36b734c946fdc577c6542205ab7c68f82df413e607427108060393532a5  packages/subagent/subagent/src/manager.ts' | sha256sum -c -
patch="$(dirname "$0")/../patches/subagent-execution.patch"
git apply --check "$patch"
if [ "$#" -eq 1 ]; then
  git apply "$patch"
fi
