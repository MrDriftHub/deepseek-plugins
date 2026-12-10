#!/bin/sh
# Prepare the local Docker execution host. The -- modes run inside a Linux container.
set -eu
set +x
VERSION='0.2.3-alpha.3'
ROLE='io.github.mrdrifthub.deepseek-plugins.ssh'
die() { printf 'prepare-ssh: %s\n' "$*" >&2; exit 1; }
regular() { [ ! -L "$1" ] && { [ ! -e "$1" ] || [ -f "$1" ]; } || die "expected a regular file: $1"; }

case "${1-}" in
  --ready)
    test -s /etc/ssh/ssh_host_ed25519_key.pub && test -d /etc/ssh/dsh-authorized-keys &&
      grep -qs ':0016 .*0A' /proc/net/tcp /proc/net/tcp6
    exit ;;
  --already-enrolled)
    test -s /etc/dsh/member.pub && test -s /root/.ssh/authorized_keys
    exit ;;
  --keys)
    # Only the central-side bind receives the private keys. Docker stdout carries public keys.
    cd /client
    for file in id_ed25519 id_ecdsa config known_hosts dsh-executor.conf; do regular "$file"; done
    if [ "$2" = existing ]; then
      [ -s id_ed25519 ] && [ -s id_ecdsa ] || die 'Existing execution host: provide its original maintenance and member keys in ssh/.'
    fi
    umask 077
    for key in id_ed25519 id_ecdsa; do
      if [ ! -e "$key" ]; then
        [ ! -e "$key.pub" ] && [ ! -L "$key.pub" ] || die "Private key missing for existing public key: $key.pub"
        if [ "$key" = id_ecdsa ]; then ssh-keygen -q -t ecdsa -b 256 -N '' -f "$key"
        else ssh-keygen -q -t ed25519 -N '' -f "$key"; fi
        chown 1000:1000 "$key" "$key.pub"
      fi
    done
    tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
    for key in id_ed25519 id_ecdsa; do
      install -m 0600 "$key" "$tmp/$key"
      ssh-keygen -y -P '' -f "$tmp/$key" | awk '{print $1, $2}'
    done
    exit ;;
  --enroll)
    # The two arguments are derived public keys. Never replace a site's managed member key.
    [ -s /etc/ssh/ssh_host_ed25519_key.pub ] && [ -d /root/default ] ||
      die 'Not a DSH SSH host: missing host key or administrator workspace.'
    [ ! -L /root/default ] && [ "$(stat -Lc %u:%a /root)" = 0:700 ] && [ "$(stat -Lc %u:%a /root/default)" = 0:700 ] ||
      die 'Administrator home and workspace must be root-owned and mode 0700.'
    [ -d /etc/ssh/dsh-authorized-keys ] && [ ! -L /etc/ssh/dsh-authorized-keys ] &&
      [ "$(stat -c %u:%a /etc/ssh/dsh-authorized-keys)" = 0:755 ] || die 'Invalid managed member authorization directory.'
    case "$2:$3" in ssh-ed25519\ *:ecdsa-sha2-nistp256\ *) ;; *) die 'Expected separate Ed25519 maintenance and ECDSA member keys.' ;; esac
    keys=/root/.ssh/authorized_keys; member=/etc/dsh/member.pub
    regular "$keys"; regular "$member"
    [ ! -L /root/.ssh ] && [ ! -L /etc/dsh ] || die 'Unexpected authorization directory symlink.'
    if [ -s "$member" ]; then
      [ "$(awk 'NF {print $1, $2}' "$member")" = "$3" ] || die 'Existing member public key does not match ssh/id_ecdsa.'
    elif [ "$4" != fresh ]; then die 'An existing execution host must already have its managed member public key.'; fi
    if [ -s "$keys" ]; then
      awk -v key="$2" '$1 " " $2 == key {found=1} END {exit !found}' "$keys" || die 'Existing maintenance authorization does not match ssh/id_ed25519.'
    elif [ "$4" != fresh ]; then die 'Existing root authorization cannot be replaced.'; fi
    if [ ! -s "$member" ]; then (umask 022; printf '%s\n' "$3" > "$member"); fi
    if [ ! -s "$keys" ]; then (umask 077; printf '%s\n' "$2" > "$keys"); fi
    awk 'NR == 1 {print $1, $2}' /etc/ssh/ssh_host_ed25519_key.pub
    exit ;;
  --client)
    cd /client; ip=$2; hostkey=$3
    case "$ip" in ''|*[!0-9.]*) die 'No reachable Docker bridge IPv4 address.';; esac
    case "$hostkey" in ssh-ed25519\ *) ;; *) die 'Missing trusted Docker host public key.';; esac
    alias=dsh-docker-executor
    inc='Include ~/.ssh/dsh-executor.conf'
    marker='# Managed by deepseek-plugins prepare-ssh'
    for f in config known_hosts dsh-executor.conf id_ed25519 id_ecdsa; do regular "$f"; done
    [ ! -e dsh-executor.conf ] || [ "$(head -n1 dsh-executor.conf)" = "$marker" ] || die 'ssh/dsh-executor.conf already belongs to another configuration.'
    tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
    if [ -s known_hosts ]; then
      for name in "$alias" "$ip"; do
        if ssh-keygen -F "$name" -f known_hosts > "$tmp/known"; then
          awk -v key="$hostkey" '$1 == "@revoked" {exit 1} $2 == "ssh-ed25519" && $2 " " $3 != key {exit 1}' "$tmp/known" || die "Pinned SSH key changed for $name"
        fi
      done
    fi
    printf '%s %s\n' "$alias" "$hostkey" > "$tmp/pin"
    install -m 0600 id_ed25519 "$tmp/maintenance"
    [ "$(ssh -F /dev/null -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes \
        -o ConnectTimeout=6 -o HostKeyAlias="$alias" -o UserKnownHostsFile="$tmp/pin" -i "$tmp/maintenance" "root@$ip" 'id -u')" = 0 ] ||
      die 'Central container could not authenticate the execution host with the maintenance key.'
    if [ -e config ] && ! grep -Fqx "$inc" config &&
       grep -Eiq '^[[:blank:]]*Host[[:blank:]].*dsh-prepared-(administrator|member)' config; then
      die 'The prepared SSH aliases are already defined by a custom config.'
    fi
    {
      printf '%s\n' "$marker"
      for role in administrator member; do
        key=id_ecdsa; [ "$role" != administrator ] || key=id_ed25519
        printf 'Host dsh-prepared-%s\n  HostName %s\n  Port 22\n  HostKeyAlias %s\n  UserKnownHostsFile ~/.ssh/known_hosts\n  StrictHostKeyChecking yes\n  IdentitiesOnly yes\n  IdentityFile ~/.ssh/%s\n' "$role" "$ip" "$alias" "$key"
      done
    } > "$tmp/snippet"
    # Stage each edit in the same directory before rename, preserving custom file content.
    write_file() {
      dst=$1; input=$2
      new=$(mktemp "./.prepare-ssh.XXXXXX")
      install -m 0600 -o 1000 -g 1000 "$input" "$new"
      mv -f -- "$new" "$dst"
    }
    if [ ! -f known_hosts ] || ! ssh-keygen -F "$alias" -f known_hosts | awk -v key="$hostkey" '$2 " " $3==key {ok=1} END{exit !ok}'; then
      { if [ -f known_hosts ]; then cat known_hosts; printf '\n'; fi; cat "$tmp/pin"; } > "$tmp/known_hosts"
      write_file known_hosts "$tmp/known_hosts"
    fi
    if [ ! -f dsh-executor.conf ] || ! cmp -s "$tmp/snippet" dsh-executor.conf; then write_file dsh-executor.conf "$tmp/snippet"; fi
    if [ ! -e config ] || ! grep -Fqx "$inc" config; then
      { printf '%s\n' "$inc"; if [ -f config ]; then cat config; fi; } > "$tmp/config"
      write_file config "$tmp/config"
    fi
    exit ;;
  --runtime)
    set -eu
    node_version=$2
    printf '%s\n' "$node_version" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' || die 'Invalid reference Node version'
    base=/opt/dsh/prepared-ssh; target=$base/$VERSION
    node=$(command -v node || true)
    # Use an existing compatible Node. Install a separate distribution if this host has none.
    compatible_node() {
      awk -v v="$1" -v dsh="$VERSION" 'BEGIN {
        split(v,n,"."); a=n[1]+0; b=n[2]+0; c=n[3]+0
        ok = dsh ~ /alpha/ ? (a==24 && (b>22 || b==22 && c>=3) || a==26 && (b>13 || b==13 && c>=1) || a>26) : (a==24 && b>=9 || a>24)
        exit !ok
      }'
    }
    if ! compatible_node "$node_version"; then node_version=24.22.3; fi
    if [ -z "$node" ] || ! compatible_node "$("$node" -p process.versions.node)"; then
      node_dir="$base/node-v$node_version"
      if [ ! -x "$node_dir/bin/node" ]; then
        command -v curl >/dev/null && command -v xz >/dev/null || die 'curl and xz-utils are required on the existing SSH execution host.'
        case "$(dpkg --print-architecture)" in amd64) arch=x64;; arm64) arch=arm64;; *) die 'Unsupported Debian architecture';; esac
        install -d -m 0755 "$base"; work=$(mktemp -d "$base/.node.XXXXXXXX")
        trap 'rm -rf -- "$work"' EXIT
        archive="node-v$node_version-linux-$arch.tar.xz"; url="https://nodejs.org/dist/v$node_version"
        (cd "$work"; curl -fsSLO "$url/$archive"; curl -fsSLO "$url/SHASUMS256.txt"
         awk -v a="$archive" '$2==a {print;found=1} END {exit !found}' SHASUMS256.txt > selected
         sha256sum -c selected >&2; mkdir node; tar -xJf "$archive" -C node --strip-components=1)
        mv -T "$work/node" "$node_dir"; rm -rf -- "$work"; trap - EXIT
      fi
      node="$node_dir/bin/node"
    fi
    compatible_node "$("$node" -p process.versions.node)" || die 'Execution Node does not meet this DSH release requirement.'
    node=$("$node" -p process.execPath)
    export PATH="$(dirname "$node"):$PATH"
    valid_helper() {
      [ -f "$1/node_modules/@deepseek-ai/dsh-ssh/lib/helper.js" ] &&
        [ "$("$node" -p 'require(process.argv[1]).version' "$1/node_modules/@deepseek-ai/dsh-ssh/package.json")" = "$VERSION" ]
    }
    if valid_helper /opt/dsh/ssh-runtime; then runtime=/opt/dsh/ssh-runtime
    else
      runtime=$target
      if [ ! -e "$runtime" ]; then
        install -d -m 0755 "$base"; work=$(mktemp -d "$base/.helper.XXXXXXXX")
        trap 'rm -rf -- "$work"' EXIT
        npm install --prefix "$work" --omit=dev --no-audit --no-fund --package-lock=false "@deepseek-ai/dsh-ssh@$VERSION" >&2
        valid_helper "$work" || die 'Installed SSH helper has the wrong package version.'
        chmod 0755 "$work"; mv -T "$work" "$runtime"; trap - EXIT
      fi
      valid_helper "$runtime" || die "Conflicting or incomplete helper at $runtime"
    fi
    helper=$runtime/node_modules/@deepseek-ai/dsh-ssh/lib/helper.js
    timeout 15 "$node" "$helper" </dev/null >/dev/null || die 'The installed SSH helper could not start.'
    digest=$(sha256sum "$helper"); digest=${digest%% *}
    # The workload account must be able to read, but cannot replace, the matched bootstrap.
    ptc_dir=$base/$VERSION-ptc
    for directory in /opt /opt/dsh "$base" "$ptc_dir"; do
      [ ! -L "$directory" ] || die "Unexpected PTC runtime directory symlink: $directory"
      if [ ! -e "$directory" ]; then install -d -m 0755 "$directory"; fi
      [ -d "$directory" ] && [ "$(stat -c %u "$directory")" = 0 ] || die "PTC runtime directory must be root-owned: $directory"
      mode=$(stat -c %a "$directory"); [ "$((0$mode & 022))" -eq 0 ] || die "PTC runtime directory must be read-only to workloads: $directory"
    done
    bootstrap=$ptc_dir/process.mjs
    regular "$bootstrap"
    if [ ! -e "$bootstrap" ]; then
      work=$(mktemp -d "$ptc_dir/.bootstrap.XXXXXXXX")
      trap 'rm -rf -- "$work"' EXIT
      npm pack --ignore-scripts --pack-destination "$work" "@deepseek-ai/dsh-ptc-runtime-node@$VERSION" >&2
      tar -xOzf "$work/deepseek-ai-dsh-ptc-runtime-node-$VERSION.tgz" package/lib/process.js > "$work/process.mjs"
      "$node" --check "$work/process.mjs"
      chmod 0444 "$work/process.mjs"
      ln -T -- "$work/process.mjs" "$bootstrap" || cmp -s "$work/process.mjs" "$bootstrap"
      rm -rf -- "$work"; trap - EXIT
    fi
    [ ! -L "$bootstrap" ] && [ -s "$bootstrap" ] && [ "$(stat -c %u:%a "$bootstrap")" = 0:444 ] || die "Invalid PTC runtime bootstrap: $bootstrap"
    "$node" --check "$bootstrap"
    ptc_digest=$(sha256sum "$bootstrap"); ptc_digest=${ptc_digest%% *}
    printf '%s\n' 'DSH_EXECUTION_MEMBER_HOST=dsh-prepared-member' 'DSH_EXECUTION_ADMINISTRATOR_HOST=dsh-prepared-administrator' \
      "DSH_EXECUTION_HELPER=$helper" "DSH_EXECUTION_HELPER_SHA256=$digest" "DSH_EXECUTION_NODE=$node" \
      "DSH_EXECUTION_PTC_BOOTSTRAP=$bootstrap" "DSH_EXECUTION_PTC_BOOTSTRAP_SHA256=$ptc_digest" \
      'DSH_EXECUTION_AUTHORIZED_KEYS_SOURCE=/etc/dsh/member.pub' 'DSH_EXECUTION_AUTHORIZED_KEYS_DIRECTORY=/etc/ssh/dsh-authorized-keys'
    exit ;;
esac

# Windows reads this same literal daemon command, so both platforms initialize identical hosts.
daemon_command() { cat <<'DSH_SSH_DAEMON'
set -eu
if ! command -v sshd >/dev/null; then
  apt-get update
  DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends openssh-server ca-certificates curl xz-utils ripgrep
  rm -rf /var/lib/apt/lists/*
fi
chmod 0700 /root
install -d -m 0700 /root/.ssh /root/default
install -d -m 0755 /run/sshd /etc/dsh /etc/ssh/dsh-authorized-keys
ssh-keygen -A
exec /usr/sbin/sshd -D -e -f /dev/null -o HostKey=/etc/ssh/ssh_host_ed25519_key \
  -o UsePAM=yes -o PermitRootLogin=prohibit-password -o PasswordAuthentication=no \
  -o KbdInteractiveAuthentication=no -o AllowAgentForwarding=no -o AllowTcpForwarding=local \
  -o AllowStreamLocalForwarding=local -o 'AuthorizedKeysFile=.ssh/authorized_keys /etc/ssh/dsh-authorized-keys/%u'
DSH_SSH_DAEMON
}
[ "$#" -le 1 ] || die "Usage: $0 [deployment-root]"
self=$(CDPATH= cd -- "$(dirname "$0")" && pwd -P)/$(basename "$0")
requested=${1:-.}
case "$requested/" in /|//|*,*|*'
'*|*/../*) die 'Invalid deployment directory for Docker bind mount.';; esac
mkdir -p -- "$requested"
root=$(CDPATH= cd -- "$requested" && pwd -P)
case "$root" in /|*,*|*'
'*) die 'Invalid deployment directory for Docker bind mount.';; esac
[ ! -L "$root/ssh" ] || die 'Deployment ssh/ cannot be a symlink.'
regular "$root/ssh/.dsh-ssh-container"
mkdir "$root/.dsh-ssh.lock" || die 'Another SSH preparation owns this directory. Remove a stale .dsh-ssh.lock only after confirming that it has stopped.'
trap 'rmdir "$root/.dsh-ssh.lock"' EXIT
command -v docker >/dev/null || die 'Install Docker with Linux containers first.'
client="deepseek-harness:$VERSION"
if ! docker image inspect "$client" >/dev/null 2>&1; then
  candidates=$(docker image ls --format '{{.Repository}}:{{.Tag}}' --filter reference='deepseek-harness:*')
  [ -n "$candidates" ] && [ "$(printf '%s\n' "$candidates" | wc -l | tr -d ' ')" = 1 ] || die 'Run this version’s install script first; exactly one local DSH client image is required.'
  client=$candidates
fi
node_version=$(docker run --rm --pull=never --network none --entrypoint node "$client" -p process.versions.node)
id=$(docker ps -a --no-trunc --filter 'name=^/debian$' --format '{{.ID}}')
mode=existing
sshd_image=debian:bookworm-slim
if [ -z "$id" ]; then
  [ ! -e "$root/ssh/.dsh-ssh-container" ] || die 'The prior execution container is missing. Restore it or explicitly migrate the deployment.'
  volumes=$(docker volume ls --format '{{.Name}}')
  for name in debian-etc debian-home debian-root dsh-execution-accounts dsh-execution-workspaces dsh-execution-administrator dsh-execution-ssh dsh-execution-policy dsh-prepared-accounts dsh-prepared-administrator dsh-prepared-homes dsh-prepared-runtime; do
    if printf '%s\n' "$volumes" | grep -Fqx "$name"; then die "Existing SSH volume $name needs explicit recovery."; fi
  done
  docker image inspect "$sshd_image" >/dev/null 2>&1 || docker pull "$sshd_image" >&2
  cmd=$(daemon_command | base64 | tr -d '\r\n')
  id=$(docker create --pull=never --name debian --hostname debian --network bridge --restart unless-stopped \
    --label "$ROLE=managed" --mount type=volume,source=dsh-prepared-accounts,target=/etc \
    --mount type=volume,source=dsh-prepared-administrator,target=/root \
    --mount type=volume,source=dsh-prepared-homes,target=/home --mount type=volume,source=dsh-prepared-runtime,target=/opt/dsh \
    --mount type=volume,source=dsh-rag-public,target=/home/.rag,readonly,volume-nocopy \
    --mount type=volume,source=dsh-rag-opaque,target=/root/.rag,readonly,volume-nocopy \
    --mount type=volume,source=dsh-rag-home-guard,target=/run/dsh-rag-guard,readonly,volume-nocopy \
    "$sshd_image" sh -ec "echo $cmd|base64 -d >/run/dsh-start;exec sh /run/dsh-start")
  [ -d "$root/ssh" ] || mkdir -m 0755 "$root/ssh"
  printf '%s\n' "$id" > "$root/ssh/.dsh-ssh-container"
  mode=fresh
fi
image=$(docker inspect --format '{{.Config.Image}}' "$id")
case "$image" in debian|debian:latest|debian:ssh|debian:bookworm|debian:bookworm-slim) ;; *) die 'The debian container is owned by another application.';; esac
mounts=$(docker inspect --format '{{range .Mounts}}{{println .Type .Destination}}{{end}}' "$id")
for p in /etc /home /root; do printf '%s\n' "$mounts" | grep -Fqx "volume $p" || die "Existing execution host lacks a Linux named volume for $p"; done
printf '%s\n' "$mounts" | awk '$1!="volume" && $2 ~ /^\/(etc|home|root)(\/|$)/ {exit 1}' || die 'Unsafe host mount below an authorization or workspace directory.'
label=$(docker inspect --format '{{index .Config.Labels "io.github.mrdrifthub.deepseek-plugins.ssh"}}' "$id")
if [ "$label" = managed ] && [ -f "$root/ssh/.dsh-ssh-container" ] && [ "$(cat "$root/ssh/.dsh-ssh-container")" = "$id" ]; then mode=fresh; fi
if [ "$(docker inspect --format '{{.State.Running}}' "$id")" != true ]; then
  [ "$label" = managed ] || die 'Existing unlabelled debian is stopped; verify its ownership and start it first.'
  docker start "$id" >&2
fi
if [ "$label" != managed ]; then
  docker exec -i "$id" sh -s -- --ready < "$self" || die 'The existing debian container is not a running DSH SSH execution host.'
fi
round=0
until docker exec -i "$id" sh -s -- --ready < "$self"; do
  [ "$round" -lt 150 ] || die 'SSH did not become ready within five minutes. See docker logs debian.'
  round=$((round + 1)); sleep 2
done
ip=$(docker inspect --format '{{with index .NetworkSettings.Networks "bridge"}}{{.IPAddress}}{{end}}' "$id")
[ -n "$ip" ] || die 'The existing execution host must share the default Docker bridge with DSH.'
[ -d "$root/ssh" ] || die 'Existing host: restore its original ssh/ directory to the selected deployment root.'
client_mode() { docker run --rm -i --pull=never --network bridge --user 0 --entrypoint sh \
  --mount "type=bind,source=$root/ssh,target=/client" "$client" -s -- "$@" < "$self"; }
if [ "$mode" = fresh ] && docker exec -i "$id" sh -s -- --already-enrolled < "$self"; then mode=existing; fi
keys=$(client_mode --keys "$mode")
[ "$(printf '%s\n' "$keys" | wc -l | tr -d ' ')" = 2 ] || die 'Could not read both public keys.'
admin=$(printf '%s\n' "$keys" | sed -n '1p'); member=$(printf '%s\n' "$keys" | sed -n '2p')
hostkey=$(docker exec -i "$id" sh -s -- --enroll "$admin" "$member" "$mode" < "$self")
client_mode --client "$ip" "$hostkey"
docker exec -i "$id" sh -s -- --runtime "$node_version" < "$self"
if [ ! -f "$root/.env" ]; then
  printf 'Before start, copy %s/.env.example to %s/.env, fill it in, and use the SSH settings above.\n' "$(dirname "$self")" "$root" >&2
fi
