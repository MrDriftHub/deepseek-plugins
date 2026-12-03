#!/usr/bin/env bash
set -euo pipefail
set +x

version='0.2.3-alpha.3'
tag="deepseek-harness:$version"
dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
fail() { printf '%s\n' "$*" >&2; exit 1; }

[[ $# == 0 ]] || fail '用法：bash install.sh'
[[ -f "$dir/Dockerfile" ]] && grep -Fxq "ARG DSH_TAG=dsh-v$version" "$dir/Dockerfile" ||
  fail '请将本版本的 Dockerfile 和 install.sh 下载到同一目录。'
[[ $(docker info --format '{{.OSType}}') == linux ]] || fail '请启动 Docker 并切换到 Linux 容器。'
docker buildx version >/dev/null
token=${DSH_GITHUB_TOKEN:-${GH_TOKEN:-}}
if [[ -z "$token" ]] && command -v gh >/dev/null; then token=$(gh auth token --hostname github.com); fi
[[ -n "$token" ]] || fail '请先用 gh auth login 登录有权读取 deepseek-harness 的账号，或设置 DSH_GITHUB_TOKEN。'
export DSH_GITHUB_TOKEN="$token"
unset token

out="$dir/.dsh-images"
mkdir -p -- "$out"
work=$(mktemp -d "$out/.build.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
mkdir "$work/context"
args=(buildx build --file "$dir/Dockerfile" --tag "$tag" --secret id=GIT_AUTH_TOKEN.github.com,env=DSH_GITHUB_TOKEN)
if [[ -n "${DSH_APT_MIRROR:-}" ]]; then args+=(--build-arg "APT_MIRROR=$DSH_APT_MIRROR"); fi
if [[ -n "${DSH_NPM_REGISTRY:-}" ]]; then args+=(--build-arg "NPM_REGISTRY=$DSH_NPM_REGISTRY"); fi
images=$(docker image ls -q --filter 'reference=deepseek-harness:*')
containers=$(docker container ls -aq --filter 'name=^/deepseek-harness$')
archive="$out/deepseek-harness-$version.tar"

cd -- "$work"
if [[ -z "$images" && -z "$containers" ]]; then
  docker "${args[@]}" --load context
  rm -f -- "$archive"
  printf '本地镜像已构建：%s\n' "$tag"
else
  docker "${args[@]}" --output type=docker,dest=image.tar context
  mv -f -- image.tar "$archive"
  printf '已构建 %s。现有部署继续运行，start 将切换到 %s\n' "$tag" "$archive"
fi
