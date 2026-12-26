#!/bin/sh
# Run after installing the release, before rebuilding the Web workspace bundle.
set -eu
root="$(dirname "$0")/.."
patch="$root/patches/workspace-startup.patch"
export GIT_CEILING_DIRECTORIES="$(dirname "$PWD")"
echo 'f9a65b9e80b892219faf1be20631199f9be4f2348a31251167f309e3abcb7018  packages/client/ui-workspace/src/client/navigation.ts' | sha256sum -c -
git apply --check "$patch"
git apply "$patch"
