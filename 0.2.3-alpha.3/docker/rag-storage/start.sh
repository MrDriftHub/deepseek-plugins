#!/bin/sh
# Run with the Docker context of the SSH execution host.
set -eu
space=${1:?usage: start.sh RAG_NAMESPACE SERVER_IDENTITY_DIRECTORY [SSH_CONTAINER]}
identity=$(cd "${2:?missing server identity directory}" && pwd -P)
ssh_host=${3:-debian}
printf '%s\n' "$space" | grep -Eq '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' || exit 2
for key in ca.crt server.crt server.key; do test -s "$identity/$key"; done
test ! -e "$identity/client.key" && test ! -e "$identity/ca.key"
image=dsh-rag-storage:0.2.3-alpha.3
homes=$(docker inspect --format '{{range .Mounts}}{{if and (eq .Destination "/home") (eq .Type "volume")}}{{.Name}}{{end}}{{end}}' "$ssh_host")
test -n "$homes" || { echo 'SSH has no named Linux home volume.' >&2; exit 1; }
for service in dsh-rag-store dsh-rag-home-guard; do
  if docker container inspect "$service" >/dev/null 2>&1; then
    echo "Existing container $service must be inspected before replacement." >&2; exit 1
  fi
done
if ! docker network inspect dsh-rag-storage >/dev/null 2>&1; then
  docker network create --internal dsh-rag-storage >/dev/null
fi
test "$(docker network inspect --format '{{.Internal}}' dsh-rag-storage)" = true
docker run -d --pull never --name dsh-rag-home-guard --network none --restart unless-stopped \
  --user 0:0 --read-only --cap-drop ALL --cap-add DAC_OVERRIDE --cap-add LINUX_IMMUTABLE \
  --security-opt no-new-privileges --pids-limit 16 --memory 64m \
  --mount "type=volume,source=$homes,target=/workspaces,volume-nocopy" \
  --mount type=volume,source=dsh-rag-home-guard,target=/guard-state,volume-nocopy \
  --entrypoint perl "$image" /opt/dsh-rag/home-guard.pl >/dev/null
docker run -d --pull never --name dsh-rag-store --network dsh-rag-storage --restart unless-stopped \
  --user 0:0 --read-only --cap-drop ALL --security-opt no-new-privileges --pids-limit 64 --memory 384m \
  --env "RAG_NAMESPACE=$space" --mount "type=bind,source=$identity,target=/run/rag-identity,readonly" \
  --mount type=volume,source=dsh-rag-private-homes,target=/home,volume-nocopy \
  --mount type=volume,source=dsh-rag-public,target=/home/.rag,volume-nocopy \
  --mount type=volume,source=dsh-rag-root,target=/root/.rag,volume-nocopy "$image" >/dev/null
echo 'Started RAG storage and home protection on the SSH host.'
