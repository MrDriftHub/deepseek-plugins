#!/bin/sh
# Run after installing the release, before rebuilding the Web workspace bundle.
set -eu
root="$(dirname "$0")/.."
patch="$root/patches/workspace-startup.patch"
export GIT_CEILING_DIRECTORIES="$(dirname "$PWD")"
echo 'ac71f193fce9b02906fd4137f35823360759b1a52c89239fa75e47726fef31c0  packages/client/ui-workspace/src/client/navigation.ts' | sha256sum -c -
git apply --check "$patch"
git apply "$patch"
