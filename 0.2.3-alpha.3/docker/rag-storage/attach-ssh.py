"""Attach the read-only RAG views to an existing standard Debian execution host."""
import datetime
import json
import subprocess
import sys
import time

SSH = "debian"
IMAGE = "debian:ssh"
VIEWS = {
    "/home/.rag": "dsh-rag-public",
    "/root/.rag": "dsh-rag-opaque",
    "/run/dsh-rag-guard": "dsh-rag-home-guard",
}


def docker(*args, check=True):
    return subprocess.run(["docker", *args], text=True, capture_output=True, check=check)


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def main():
    old = json.loads(docker("inspect", SSH).stdout)[0]
    mounts = {m["Destination"]: m for m in old["Mounts"]}
    if all(p in mounts and mounts[p].get("Name") == volume and not mounts[p]["RW"]
           for p, volume in VIEWS.items()):
        print("SSH already has the protected mounts.")
        return
    require(not VIEWS.keys() & mounts.keys(), "Inspect the existing partial RAG mounts.")
    require(old["State"]["Running"] and old["Config"]["Hostname"] == SSH, "Unexpected SSH host.")
    require(old["Config"]["Image"] in {"debian:latest", "debian:bookworm-slim", "debian", "debian:bookworm"},
            "This helper only upgrades the supplied Debian deployment.")
    require(docker("image", "inspect", IMAGE, check=False).returncode != 0, "Preserve the existing debian:ssh image first.")
    host = old["HostConfig"]
    require(not any(host.get(k) for k in ("Privileged", "CapAdd", "CapDrop", "SecurityOpt", "Devices",
            "DeviceRequests", "UsernsMode", "PidMode", "ExtraHosts", "VolumesFrom", "Tmpfs",
            "Links", "Dns", "ReadonlyRootfs", "Memory", "NanoCpus", "Init", "Sysctls", "Ulimits", "GroupAdd"))
            and host["NetworkMode"] == "bridge" and set(old["NetworkSettings"]["Networks"]) == {"bridge"}
            and host["RestartPolicy"]["Name"] == "unless-stopped", "Review custom SSH container settings before switching.")
    require(all(mounts.get(p, {}).get("Type") == "volume" for p in ("/etc", "/home", "/root")),
            "Expected persistent accounts and home volumes.")
    # Never hide a pre-existing original or user file behind a new mount.
    docker("exec", SSH, "sh", "-ec",
           'for p in /home/.rag /root/.rag /run/dsh-rag-guard; do test ! -L "$p"; '
           'if test -e "$p"; then test -d "$p"; test -z "$(ls -A -- "$p")"; fi; done')
    guard = json.loads(docker("inspect", "dsh-rag-home-guard").stdout)[0]
    require(guard["State"]["Running"] and any(m.get("Name") == mounts["/home"]["Name"]
            and m["Destination"] == "/workspaces" for m in guard["Mounts"]), "Wrong guard home volume.")
    docker("exec", "dsh-rag-home-guard", "test", "-f", "/guard-state/enabled")
    docker("exec", "dsh-rag-home-guard", "sh", "-ec",
           'for p in /workspaces/*; do test -d "$p" && test ! -L "$p" || continue; '
           'test "$(stat -c %u "$p")" != 0 && test "$(stat -c %a "$p")" = 700 || continue; '
           'receipt="/guard-state/home-$(stat -c %d-%i "$p")"; '
           'test -f "$receipt" && test "$(cat "$receipt")" = "$(stat -c %d:%i "$p/.rag")" || exit 1; done')
    create = ["create", "--name", "debian-rag-candidate", "--hostname", SSH,
              "--network", "bridge", "--restart", "unless-stopped",
              "--shm-size", str(host["ShmSize"])]
    for port, bindings in (host["PortBindings"] or {}).items():
        for binding in bindings:
            require(binding["HostIp"] in ("127.0.0.1", "::1"), "Review the published SSH address.")
            ip = "[::1]" if binding["HostIp"] == "::1" else "127.0.0.1"
            create += ["--publish", f"{ip}:{binding['HostPort']}:{port}"]
    for path, mount in mounts.items():
        kind = mount["Type"]
        source = mount.get("Name") if kind == "volume" else mount["Source"]
        require(kind in ("volume", "bind") and source and "," not in source and "," not in path,
                "Unsupported SSH mount.")
        spec = f"type={kind},source={source},target={path}"
        create += ["--mount", spec + ("" if mount["RW"] else ",readonly")]
    for path, volume in VIEWS.items():
        create += ["--mount", f"type=volume,source={volume},target={path},readonly,volume-nocopy"]
    # The committed local image retains the installed daemon, Node and original
    # bootstrap/entrypoint. Named volumes (including private SSH keys) stay put.
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    saved = SSH + "-before-rag-" + stamp
    docker("commit", "--pause=true", SSH, IMAGE)
    candidate = docker(*create, IMAGE).stdout.strip()
    docker("stop", "--time", "10", SSH)
    renamed = False
    try:
        docker("rename", SSH, saved)
        renamed = True
        docker("rename", candidate, SSH)
        docker("start", candidate)
        for _ in range(55):
            result = docker("exec", candidate, "sh", "-ec",
                            'test -s /run/sshd.pid && kill -0 "$(cat /run/sshd.pid)" || '
                            'test "$(cat /proc/1/comm)" = sshd', check=False)
            if result.returncode == 0:
                break
            time.sleep(1)
        else:
            raise RuntimeError("The replacement SSH daemon did not start.")
    except BaseException:
        docker("stop", "--time", "3", candidate, check=False)
        docker("rename", candidate, "debian-rag-failed-" + stamp, check=False)
        if renamed:
            docker("rename", saved, SSH)
        docker("start", SSH)
        raise
    print("SSH restarted. Previous container for recovery:", saved)


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as error:
        sys.exit("Docker operation failed (" + error.cmd[1] + "): " + error.stderr.strip())
