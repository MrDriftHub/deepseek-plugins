#!/usr/bin/env bash
# Start this version of DeepSeek Harness using local Docker images and its Web Profile.
set -euo pipefail
set +x
umask 077
readonly version=0.2.3-alpha.3
readonly revision=841f76d3c51966375ebed9b25512ebce4ac02079
name=deepseek-harness
image="$name:$version"
script_dir=$(cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)

fail() { printf '安装中止：%s\n' "$*" >&2; exit 1; }

github_get() {
  printf 'Authorization: Bearer %s\n' "$token" |
    curl --disable --fail --silent --show-error --location --retry "${3:-2}" --proto '=https' --proto-redir '=https' \
      --header @- --header "Accept: $2" "https://api.github.com/repos/MrDriftHub/deepseek-plugins/$1"
}
pin_release() {
  [[ -z "$commit" ]] || return 0
  token=${DSH_GITHUB_TOKEN:-${GH_TOKEN:-}}
  if [[ -z "$token" ]] && command -v gh >/dev/null; then token=$(gh auth token --hostname github.com); fi
  [[ -n "$token" && "$token" != *$'\n'* && "$token" != *$'\r'* ]] || fail '缺少本版插件交付文件。请提供完整版本目录，或提供可读取私有插件仓的 DSH_GITHUB_TOKEN'
  commit=$(github_get 'commits/main' 'application/vnd.github.sha')
  [[ "$commit" =~ ^[0-9a-f]{40}$ ]] || fail '无法核对插件仓提交'
}
get_file() {
  local path=$1 target=$2 partial attempt
  partial=$(mktemp "$target.download.XXXXXXXX") || return 1
  for attempt in 1 2 3; do
    if github_get "contents/$path?ref=$commit" 'application/vnd.github.raw+json' 0 > "$partial"; then
      mv -- "$partial" "$target" || return 1
      return 0
    fi
    if [[ $attempt != 3 ]]; then printf '下载 %s 中断，正在重试。\n' "${path##*/}" >&2; sleep "$attempt"; fi
  done
  rm -f -- "$partial"
  fail "下载 $path 失败，已尝试 3 次"
}

# Docker reads --env-file as data. Never execute a user's .env as shell code.
env_value() {
  awk -v key="$1" '{
    sub(/\r$/, ""); sub(/^[[:blank:]]+/, ""); pos = index($0, "=")
    if (pos && substr($0, 1, pos-1) == key) value = substr($0, pos+1)
  } END { printf "%s", value }' "$root/.env"
}

require_env() {
  local key value
  for key in "$@"; do
    value=$(env_value "$key")
    [[ -n ${value//[[:space:]]/} ]] || fail "请在 $root/.env 填写 $key"
  done
}

check_env() {
  local node bootstrap bootstrap_hash
  require_env DSH_AUTH_BOOTSTRAP_USERNAME DSH_AUTH_BOOTSTRAP_PASSWORD DSH_AUTH_DEPLOYMENT_ADMIN_ID \
    DSH_PERSISTENCE_BACKEND DSH_FILES_BACKEND DSH_EXECUTION_MEMBER_HOST \
    DSH_EXECUTION_ADMINISTRATOR_HOST DSH_EXECUTION_HELPER DSH_EXECUTION_HELPER_SHA256
  case "$(env_value DSH_PERSISTENCE_BACKEND)" in
    postgres) require_env DSH_PERSISTENCE_POSTGRES_URL ;;
    mongodb) require_env DSH_PERSISTENCE_MONGODB_URL ;;
    *) fail 'DSH_PERSISTENCE_BACKEND 请选择 postgres 或 mongodb' ;;
  esac
  case "$(env_value DSH_FILES_BACKEND)" in
    postgres) require_env DSH_FILES_POSTGRES_URL ;;
    mongodb) require_env DSH_FILES_MONGODB_URL ;;
    s3) require_env DSH_FILES_S3_BUCKET DSH_FILES_S3_ACCESS_KEY_ID DSH_FILES_S3_SECRET_ACCESS_KEY ;;
    *) fail 'DSH_FILES_BACKEND 请选择 postgres、mongodb 或 s3' ;;
  esac
  [[ $(env_value DSH_EXECUTION_HELPER) == /* ]] || fail 'DSH_EXECUTION_HELPER 请填写远端绝对路径'
  [[ $(env_value DSH_EXECUTION_HELPER_SHA256) =~ ^[a-f0-9]{64}$ ]] || fail 'DSH_EXECUTION_HELPER_SHA256 应为 64 位小写十六进制摘要'
  node=$(env_value DSH_EXECUTION_NODE)
  bootstrap=$(env_value DSH_EXECUTION_PTC_BOOTSTRAP)
  bootstrap_hash=$(env_value DSH_EXECUTION_PTC_BOOTSTRAP_SHA256)
  if [[ -n "$bootstrap" || -n "$bootstrap_hash" ]]; then
    [[ "$node" == /* && "$bootstrap" == /* && "$bootstrap_hash" =~ ^[a-f0-9]{64}$ ]] ||
      fail '请一起填写远端 Node、PTC 启动文件的绝对路径和 PTC 启动文件的 SHA-256'
  fi
  [[ -s "$root/ssh/known_hosts" && ! -L "$root/ssh/known_hosts" ]] || fail "请在 $root/ssh 准备已核验的 known_hosts 和对应私钥"
  [[ ! -L "$root/ssh/config" && ( ! -e "$root/ssh/config" || -f "$root/ssh/config" ) ]] || fail 'SSH config 必须是普通文件'
}

release_profile() {
  jq -e --arg version "$version" '
    .dependencies as $deps | ($deps | type == "object" and length == 17)
    and ($deps | to_entries | all(.[]; .key as $key | .value |
      startswith("file:./bundles/" + $key + "-" + $version + "-") and test("^file:[.]/bundles/[A-Za-z0-9_.-]+[.]tgz$")))
    and (.dsh.profile.bundles | type == "array")' "$1" >/dev/null
}

fetch_plugins() {
  local manifest="$stage/profile/package.json" file path dir found
  local locations=("$root" "$root/$version" "$script_dir" "$script_dir/..")
  mkdir -p "$stage/profile" "$stage/plugins"
  for dir in "${locations[@]}"; do
    for path in "$dir/docker/profile/package.json" "$dir/profile/package.json"; do
      if [[ -f "$path" && ! -L "$path" ]] && release_profile "$path"; then cp "$path" "$manifest"; break 2; fi
    done
  done
  if [[ ! -f "$manifest" ]]; then pin_release; get_file "$version/docker/profile/package.json" "$manifest"; fi
  release_profile "$manifest" || fail "交付清单应包含 17 个 $version 的版本化插件"
  jq -r '.dependencies[] | ltrimstr("file:./bundles/")' "$manifest" > "$stage/files"
  while IFS= read -r file; do
    found=false
    for dir in "${locations[@]}"; do
      for path in "$dir/tgz/base/$file" "$dir/tgz/$file" "$dir/plugins/$file"; do
        if [[ -s "$path" && -f "$path" && ! -L "$path" ]]; then cp "$path" "$stage/plugins/$file"; found=true; break 2; fi
      done
    done
    if [[ "$found" == false ]]; then
      pin_release
      if [[ ! -f "$stage/tree.json" ]]; then github_get "git/trees/$commit?recursive=1" 'application/vnd.github+json' > "$stage/tree.json"; fi
      path=$(jq -er --arg base "$version/tgz/base/$file" --arg opt "$version/tgz/$file" '
        if .truncated then error("incomplete tree") else
          [.tree[] | select(.type=="blob" and (.path==$base or .path==$opt)) | .path]
          | if length==1 then first else error("missing or ambiguous archive") end end' "$stage/tree.json") || fail "找不到归档 $file"
      get_file "$path" "$stage/plugins/$file"
    fi
    tar -xOzf "$stage/plugins/$file" package/package.json | jq -e --arg fname "$file" '
      (.name + "-" + .version + ".tgz") == $fname' >/dev/null || fail "归档内的名称或版本与文件名不符：$file"
  done < "$stage/files"
  unset token
}

keep_profile_extras() {
  local old="$root/data/profiles/web/package.json" new="$stage/profile/package.json"
  [[ -e "$old" ]] || return 0
  cp -- "$old" "$stage/original-profile.json"
  old="$stage/original-profile.json"
  # The shipped file owns release defaults. Keep user-installed bundles and other profile settings.
  jq --slurpfile new "$new" '
    $new[0] as $r |
    (if $r.dependencies["dsh-plugin-prompt-enhancer"] then "dsh-plugin-prompt-enhancer"
     else "dsh-plugin-utils_prompt-enhancer" end) as $prompt |
    def normalize: if . == "dsh-plugin-utils_prompt-enhancer" or . == "dsh-plugin-prompt-enhancer" then $prompt else . end;
    .dependencies = (((.dependencies // {}) | del(.["dsh-plugin-prompt-enhancer"], .["dsh-plugin-utils_prompt-enhancer"])) + $r.dependencies) |
    .dsh.profile.bundles = (reduce ($r.dsh.profile.bundles + ((.dsh.profile.bundles // []) | map(normalize)))[] as $item
      ([]; if index($item) != null or ($item == "@deepseek-ai/dsh-timeline" and ($r.dsh.profile.bundles | index($item)) == null)
           then . else . + [$item] end)) |
    .name = $r.name | .private = true' "$old" > "$new.merged"
  jq -r --slurpfile release "$new" --slurpfile merged "$new.merged" '
    .dependencies // {} | to_entries[] |
    select(.key as $k | ($release[0].dependencies | has($k)) or
      $k == "dsh-plugin-prompt-enhancer" or $k == "dsh-plugin-utils_prompt-enhancer") |
    .value | select(type == "string") as $v |
    select(($merged[0].dependencies | [.[]] | index($v)) == null) |
    capture("^file:[.]/bundles/(?<file>[A-Za-z0-9_][A-Za-z0-9_.-]*[.]tgz)$").file' \
    "$old" | LC_ALL=C sort -u > "$stage/retired-archives.txt"
  mv "$new.merged" "$new"
}
run_service() {
  # Own the EXIT trap in a child shell so rollback also works on macOS Bash 3.2.
  bash -eu -s -- "$@" <<'DSH_RUN_SERVICE'
  set -o pipefail
  unset DSH_GITHUB_TOKEN GH_TOKEN GITHUB_TOKEN
  version=$1 root=$2 stage=$3 revision=$4 candidate_path=$5 name=deepseek-harness
  image="$name:$version" profile="$root/data/profiles/web"
  old_id='' old_running=false new_id='' switched=0 restore_image=0 loaded_new=0 verified=0

  die() { printf '部署中止：%s\n' "$*" >&2; exit 1; }
  [[ "$root" == /* && "$root" != / && "$root" != *,* && "$(cd -P -- "$root" && pwd -P)" == "$root" ]] ||
    die '部署目录必须是没有符号链接及逗号的绝对路径'
  [[ -f "$root/.env" && -s "$root/.env" && ! -L "$root/.env" ]] || die '请先在部署目录准备 .env'
  for path in "$root/ssh" "$root/data" "$root/data/profiles" "$profile" "$profile/bundles" "$root/plugins"; do
    [[ ! -L "$path" && ( ! -e "$path" || -d "$path" ) ]] || die "预期部署目录中的普通目录：$path"
  done
  [[ -d "$root/ssh" && -s "$root/ssh/known_hosts" && ! -L "$root/ssh/known_hosts" ]] ||
    die "请先把已有的 SSH 密钥和已核验的 known_hosts 放入 $root/ssh"
  for archive in "$stage"/plugins/*.tgz; do
    [[ -s "$archive" && -f "$archive" && ! -L "$archive" ]] || die '缺少已下载的插件归档'
    path="$root/plugins/${archive##*/}"
    [[ ! -L "$path" && ( ! -e "$path" || -f "$path" ) ]] || die "插件目标不是普通文件：$path"
  done
  for item in package.json pnpm-lock.yaml cordis.patch.yml; do
    path="$profile/$item"
    [[ ! -L "$path" && ( ! -e "$path" || -f "$path" ) ]] || die "Profile 中的 $item 不是普通文件"
  done
  [[ ! -L "$profile/node_modules" && ( ! -e "$profile/node_modules" || -d "$profile/node_modules" ) ]] ||
    die 'Profile 的 node_modules 必须是部署目录中的普通目录'

  engine_arch=$(docker version --format '{{.Server.Arch}}')
  image_metadata() {
    # Accept both repository labels used by our official-source Dockerfiles.
    jq -e --arg arch "$engine_arch" --arg v "$1" --arg sha "$2" '
      (.Config // .config) as $c | ($c.Labels // {}) as $l |
      ($c.User == "node") and ((.Os // .os) == "linux") and ((.Architecture // .architecture) == $arch) and
      (($l["org.opencontainers.image.source"] // "") | rtrimstr(".git") |
        .=="https://github.com/MrDriftHub/deepseek-harness" or .=="https://github.com/MrDriftHub/deepseek-plugins") and
      ($l["org.opencontainers.image.version"] == ("dsh-v"+$v) or $l["org.opencontainers.image.version"] == $v) and
      ($l["org.opencontainers.image.revision"] == $sha)' >/dev/null
  }
  inspect_image() { docker image inspect --format '{{json .}}' "$1" | image_metadata "$2" "$3"; }
  refs=$(docker image ls --format '{{.Repository}}:{{.Tag}}' --filter "reference=$name:*")
  [[ "$refs" != *$'\n'* ]] || die "存在多个 $name 镜像标签，请先核对归属"
  old=$(docker container ls -aq --no-trunc --filter "name=^/$name$")
  old_ref=$refs
  if [[ -n "$old_ref" ]]; then
    old_id=$(docker image inspect -f '{{.Id}}' "$old_ref")
    tag=$(docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$old_id")
    [[ "$tag" =~ ^[0-9a-f]{40}$ ]] && inspect_image "$old_id" "${old_ref#*:}" "$tag" || die "镜像 $old_ref 的来源与本项目不符"
    [[ "$(docker image inspect -f '{{len .RepoTags}}' "$old_id")" == 1 ]] || die '同一镜像另有标签，由其他部署共享'
    [[ "$(docker ps -aq --no-trunc --filter "ancestor=$old_id")" == "$old" ]] || die '已有镜像被其他容器使用'
    if [[ "$old_ref" == "$image" ]]; then
      [[ "$tag" == "$revision" ]] || die "现有目标镜像的源码提交与 $version 不符"
    fi
  fi
  if [[ -n "$old" ]]; then
    [[ -n "$old_id" && "$(docker inspect -f '{{.Image}} {{.Config.Image}}' "$old")" == "$old_id $old_ref" ]] ||
      die '同名容器的镜像归属不符'
    mounts=$(docker inspect -f '{{range .Mounts}}{{printf "%s|%s|%s|%t\n" .Type .Source .Destination .RW}}{{end}}' "$old" | sed '/^$/d' | LC_ALL=C sort)
    expected=$(printf '%s\n' "bind|$root/data|/var/lib/dsh|true" "bind|$root/plugins|/var/lib/dsh/profiles/web/bundles|false" "bind|$root/ssh|/home/node/.ssh|false" | LC_ALL=C sort)
    [[ "$mounts" == "$expected" ]] || die '同名容器属于其他部署目录或使用额外挂载，请使用原部署根目录'
    [[ "$(docker inspect -f '{{.HostConfig.NetworkMode}} {{json .HostConfig.PortBindings}}' "$old")" == 'bridge {"3080/tcp":[{"HostIp":"127.0.0.1","HostPort":"3080"}]}' ]] ||
      die '同名容器使用自定义网络或端口，请先核对部署'
    settings='{{json .HostConfig.Init}} {{.HostConfig.Privileged}} {{json .HostConfig.CapAdd}} {{json .HostConfig.CapDrop}} {{json .HostConfig.SecurityOpt}} {{.HostConfig.RestartPolicy.Name}} {{json .HostConfig.ExtraHosts}} {{len .NetworkSettings.Networks}}'
    launch='{{json .Config.Cmd}} {{json .Config.Entrypoint}} {{.Config.User}} {{.Config.WorkingDir}} {{json .Config.Labels}} {{json .Config.Healthcheck}} {{json .Config.StopSignal}}'
    custom='{{with .HostConfig}}{{if or .Dns .DnsOptions .DnsSearch .Links .GroupAdd .Binds .VolumesFrom .DeviceRequests .Devices .DeviceCgroupRules (index . "Tmpfs") .ReadonlyRootfs .PublishAllPorts .PidMode .UTSMode .UsernsMode .CgroupParent .CpusetCpus .Ulimits .PidsLimit .AutoRemove .LogConfig.Config}}custom{{end}}{{end}}'
    custom_value=$(docker inspect -f "$custom" "$old")
    limits=$(docker inspect -f '{{with .HostConfig}}{{.CpuShares}} {{.CpuQuota}} {{.NanoCpus}} {{.Memory}} {{.MemoryReservation}} {{.MemorySwap}}{{end}}' "$old")
    network_count=1
    if [[ -f "$root/data/ui-rag-transport/docker-network" ]] &&
       [[ "$(docker inspect -f '{{if index .NetworkSettings.Networks "dsh-rag-storage"}}yes{{end}}' "$old")" == yes ]]; then
      network_count=2
    fi
    [[ "$(docker inspect -f "$settings" "$old")" == "true false null [\"ALL\"] [\"no-new-privileges\"] unless-stopped null $network_count" &&
       "$(docker inspect -f "$launch" "$old")" == "$(docker image inspect -f "$launch" "$old_ref")" &&
       -z "$custom_value" && "$limits" == "0 0 0 0 0 0" &&
       "$(docker inspect -f '{{.HostConfig.LogConfig.Type}}' "$old")" == "$(docker info -f '{{.LoggingDriver}}')" ]] ||
      die '同名容器使用自定义启动参数，无法按标准参数安全恢复'
    old_running=$(docker inspect -f '{{.State.Running}}' "$old")
  fi

  # Keep the transaction on the same filesystem so large dependency trees can be renamed.
  work=$(mktemp -d "$root/.dsh-update.XXXXXXXX")
  common=(--pull=never --name "$name" --init --network bridge --cap-drop ALL --security-opt no-new-privileges
    --mount "type=bind,source=$root/data,target=/var/lib/dsh"
    --mount "type=bind,source=$root/plugins,target=/var/lib/dsh/profiles/web/bundles,readonly"
    --mount "type=bind,source=$root/ssh,target=/home/node/.ssh,readonly")
  create_web() {
    local web
    web=$(docker create "${common[@]}" --env-file "$2" --restart unless-stopped --publish 127.0.0.1:3080:3080 "$1") || return 1
    if [[ -f "$root/data/ui-rag-transport/docker-network" ]]; then
      docker network connect dsh-rag-storage "$web" || { docker rm "$web" >/dev/null; return 1; }
    fi
    printf '%s\n' "$web"
  }
  wait_web() {
    local attempt
    for ((attempt=0; attempt<60; attempt++)); do
      [[ "$(docker inspect -f '{{.State.Running}}' "$1")" == true ]] || return 1
      if curl -fsL --noproxy '*' --max-time 2 -o /dev/null http://127.0.0.1:3080/; then return 0; fi
      sleep 2
    done
    return 1
  }
  touched=()
  backup_path() {
    local rel=$1
    if [[ -e "$root/$rel" ]]; then mv -- "$root/$rel" "$work/backup/$rel" || return 1; fi
    touched+=("$rel")
  }
  rollback() {
    local rel current restored
    if [[ -n "$new_id" ]] && docker inspect "$new_id" >/dev/null 2>&1; then
      docker rm -f "$new_id" >/dev/null || return 1
    fi
    if [[ "$loaded_new" == 1 ]] && docker image inspect "$image" >/dev/null 2>&1; then
      docker image rm "$image" >/dev/null || return 1
    fi
    if [[ "$restore_image" == 1 ]] && ! docker image inspect "$old_ref" >/dev/null 2>&1; then
      docker image load -i "$work/previous.tar" >/dev/null || return 1
    fi
    for rel in "${touched[@]+"${touched[@]}"}"; do
      rm -rf -- "$root/$rel" || return 1
      if [[ -e "$work/backup/$rel" ]]; then mv -- "$work/backup/$rel" "$root/$rel" || return 1; fi
    done
    if [[ -n "$old" ]]; then
      current=$(docker container ls -aq --no-trunc --filter "name=^/$name$") || return 1
      if [[ -z "$current" ]]; then restored=$(create_web "$old_ref" "$work/previous.env") || return 1
      elif [[ "$current" == "$old" ]]; then restored=$current
      else return 1; fi
      if [[ "$old_running" == true ]]; then docker start "$restored" >/dev/null && wait_web "$restored" || return 1; fi
    fi
  }
  cleanup() {
    local code=$?
    trap - EXIT INT TERM
    if [[ "$switched" == 1 && "$verified" == 0 ]]; then
      printf '%s\n' '更新未完成，正在恢复原来的 Profile、归档和服务。' >&2
      if ! rollback; then printf '恢复未完成，保留备份：%s\n' "$work" >&2; exit 1; fi
    fi
    rm -rf -- "$work"
    exit "$code"
  }
  trap cleanup EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  if [[ -n "$old" ]]; then
    multiline='{{range .Config.Env}}{{if or (gt (len (split . "\n")) 1) (gt (len (split . "\r")) 1)}}multiline{{end}}{{end}}'
    [[ -z "$(docker inspect -f "$multiline" "$old")" ]] || die '原服务有多行环境变量，无法使用 env-file 无损恢复'
    (umask 077; docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$old" > "$work/previous.env")
  fi

  if [[ -e "$candidate_path" || -L "$candidate_path" ]]; then
    [[ -f "$candidate_path" && ! -L "$candidate_path" && ! -L "${candidate_path%/*}" ]] || die '待载入的镜像必须是普通归档文件'
    [[ -w "${candidate_path%/*}" ]] || die '请授予候选归档目录写权限，以便在启动成功后清理归档'
    ln "$candidate_path" "$work/candidate.tar" 2>/dev/null || cp "$candidate_path" "$work/candidate.tar"
    config=$(tar -xOf "$work/candidate.tar" manifest.json | jq -er --arg ref "$image" '
      if length==1 and .[0].RepoTags==[$ref] then .[0].Config | select(test("^(blobs/sha256/)?[0-9a-f]{64}([.]json)?$"))
      else error("unexpected image tags") end') || die "镜像归档只能包含 $image"
    tar -xOf "$work/candidate.tar" "$config" | image_metadata "$version" "$revision" || die '待载入镜像与本版源码或运行配置不匹配'
    if [[ -n "$old_id" ]]; then docker image save -o "$work/previous.tar" "$old_ref"; fi
  elif [[ "$old_ref" != "$image" ]]; then
    die "本地缺少 $image 及本版候选归档。请先运行本版本的 install.sh"
  fi
  mkdir -p -- "$work/backup/data/profiles/web" "$work/backup/plugins"
  for path in "$root/data" "$root/data/profiles" "$profile" "$profile/bundles" "$root/plugins"; do
    if [[ ! -d "$path" ]]; then
      mkdir -m 0755 -- "$path"
      if [[ "$(uname -s)" == Linux && "$(id -u)" == 0 ]]; then chown 1000:1000 "$path"; fi
    fi
  done
  install -m 0644 "$stage/profile/package.json" "$work/manifest"
  if [[ "$(uname -s)" == Linux ]]; then
    node_can_access() {
      read -r owner group rights < <(stat -c '%u %g %a' "$1") || return 1
      bits=$((8#$rights))
      if [[ "$owner" == 1000 ]]; then bits=$((bits >> 6)); elif [[ "$group" == 1000 ]]; then bits=$((bits >> 3)); fi
      (( (bits & $2) == $2 ))
    }
    if [[ "$(id -u)" == 0 ]]; then chown 1000:1000 "$work/manifest"
    elif [[ "$(id -u)" != 1000 && " $(id -G) " == *' 1000 '* ]]; then chgrp 1000 "$work/manifest"; chmod 0664 "$work/manifest"; fi
    for path in "$root/data" "$profile"; do node_can_access "$path" 7 || die "镜像 UID 1000 需要读、写和进入 $path"; done
    for path in "$root/data/profiles" "$root/plugins" "$root/ssh"; do node_can_access "$path" 5 || die "镜像 UID 1000 需要读取并进入 $path"; done
    node_can_access "$root/ssh/known_hosts" 4 || die '镜像 UID 1000 无法读取现有 known_hosts'
    node_can_access "$work/manifest" 6 || die '请用 UID 1000、其用户组或 root 执行安装，确保容器能更新 Profile'
  fi
  [[ "$(docker container ls -aq --no-trunc --filter "name=^/$name$")" == "$old" &&
     "$(docker image ls --format '{{.Repository}}:{{.Tag}}' --filter "reference=$name:*")" == "$refs" ]] ||
    die '准备期间 Docker 状态发生了变化，请重新运行'
  if [[ -n "$old_id" ]]; then [[ "$(docker image inspect -f '{{.Id}}' "$old_ref")" == "$old_id" ]] || die '原镜像已被替换'; fi
  check_profile_snapshot() {
    if [[ -f "$stage/original-profile.json" ]]; then
      cmp -s "$stage/original-profile.json" "$profile/package.json" || die '准备期间插件配置发生了改动，请重试以保留新设置'
    else
      [[ ! -e "$profile/package.json" ]] || die '准备期间创建了插件配置，请重试'
    fi
  }
  check_profile_snapshot
  switched=1
  if [[ -n "$old" ]]; then
    docker stop "$old" >/dev/null
    check_profile_snapshot
    docker rm "$old" >/dev/null
  fi
  if [[ -f "$work/candidate.tar" ]]; then
    if [[ -n "$old_ref" ]]; then restore_image=1; docker image rm "$old_ref" >/dev/null; fi
    loaded_new=1
    docker image load -i "$work/candidate.tar"
    inspect_image "$image" "$version" "$revision" || die '载入的镜像与本版源码不匹配'
  fi
  for archive in "$stage"/plugins/*.tgz; do
    item=${archive##*/}
    if [[ -f "$root/plugins/$item" ]] && cmp -s "$archive" "$root/plugins/$item"; then continue; fi
    backup_path "plugins/$item"
    install -m 0644 "$archive" "$root/plugins/$item"
  done
  if [[ -f "$stage/retired-archives.txt" ]]; then
    while IFS= read -r item || [[ -n "$item" ]]; do
      [[ "$item" =~ ^dsh-plugin-[a-zA-Z0-9_.-]+[.]tgz$ ]] || die '旧归档清单有无效文件名'
      path="$root/plugins/$item"
      [[ ! -L "$path" && ( ! -e "$path" || -f "$path" ) ]] || die "旧归档不是普通文件：$path"
      if [[ -f "$path" && ! -e "$stage/plugins/$item" ]]; then backup_path "plugins/$item"; fi
    done < "$stage/retired-archives.txt"
  fi
  for item in package.json node_modules pnpm-lock.yaml; do backup_path "data/profiles/web/$item"; done
  mv -- "$work/manifest" "$profile/package.json"
  if [[ ! -e "$profile/cordis.patch.yml" && -f "$stage/profile/cordis.patch.yml" ]]; then
    backup_path data/profiles/web/cordis.patch.yml
    install -m 0644 "$stage/profile/cordis.patch.yml" "$profile/cordis.patch.yml"
  fi

  # Install and serve in sequence under the same container name.
  new_id=$(docker create "${common[@]}" --env-file "$root/.env" "$image" dsh plugin --profile web install --no-frozen-lockfile --ignore-scripts)
  docker start -a "$new_id"
  [[ "$(docker inspect -f '{{.State.ExitCode}}' "$new_id")" == 0 ]] || die 'Web Profile 插件安装失败'
  docker rm "$new_id" >/dev/null
  new_id=$(create_web "$image" "$root/.env")
  docker start "$new_id" >/dev/null
  wait_web "$new_id" || die 'Web 未能在 3080 正常响应'
  [[ "$(docker exec "$new_id" dsh --version)" == "$version" ]] || die '容器运行的 DSH 版本不匹配'
  verified=1
  if [[ -f "$work/candidate.tar" && -f "$candidate_path" ]] && { [[ "$candidate_path" -ef "$work/candidate.tar" ]] || cmp -s "$work/candidate.tar" "$candidate_path"; }; then
    rm -- "$candidate_path"
  fi
  printf '部署完成：%s，http://127.0.0.1:3080/\n' "$image"
DSH_RUN_SERVICE
}
[[ $# -le 1 ]] || fail '用法：bash start.sh [挂载根目录]'
arg=${1:-"$PWD"}
[[ -f "$arg/.env" && -s "$arg/.env" && ! -L "$arg/.env" ]] ||
  { printf '请先复制本版配置模板并填写管理员、数据库及 SSH 配置，然后重新启动：\n  cp %q %q\n' "$script_dir/.env.example" "$arg/.env" >&2; exit 1; }
root=$(cd -P -- "$arg" && pwd -P)
[[ "$root" != / && "$root" != *,* && "$root" != *$'\n'* ]] || fail '请选择不含逗号和换行的专用部署目录'
for path in ssh data data/profiles data/profiles/web data/profiles/web/package.json plugins; do
  [[ ! -L "$root/$path" ]] || fail "$root/$path 是符号链接"
done
check_env
for tool in docker jq tar curl; do command -v "$tool" >/dev/null || fail "启动需要 $tool"; done
candidate="$script_dir/.dsh-images/deepseek-harness-$version.tar"
if [[ ! -f "$candidate" ]] && ! docker image inspect --format '{{.Id}}' "$image" >/dev/null 2>&1; then
  fail "本地没有 ${image}。请先运行本版 install.sh"
fi
stage=$(mktemp -d "${TMPDIR:-/tmp}/dsh-start.XXXXXXXX")
lock="/tmp/deepseek-harness-start-$(id -u).lock"
if ! mkdir "$lock" 2>/dev/null; then rmdir "$stage"; fail "另一个启动流程占用 $lock"; fi
cleanup_start() { rm -rf -- "$stage"; rmdir "$lock"; }
trap cleanup_start EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
commit='' token=''
fetch_plugins
keep_profile_extras
run_service "$version" "$root" "$stage" "$revision" "$candidate"
