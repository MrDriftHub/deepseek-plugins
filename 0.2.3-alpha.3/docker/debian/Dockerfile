# syntax=docker/dockerfile:1.16.0@sha256:e2dd261f92e4b763d789984f6eab84be66ab4f5f08052316d8eb8f173593acf7
ARG DEBIAN_BASE=debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0

ARG APT_MIRROR=https://deb.debian.org

# slim 没有根证书。先按 Debian 软件包索引的 SHA-256 校验引导证书，再用 HTTPS 安装系统包。
FROM --platform=$BUILDPLATFORM $DEBIAN_BASE AS certificates
ARG APT_MIRROR
ADD --checksum=sha256:c10585ac22c7f617a73d394eea29ba71d0356f350ae973b19043d1b017f80f54 \
    $APT_MIRROR/debian/pool/main/c/ca-certificates/ca-certificates_20250419+deb13u1_all.deb /ca.deb
RUN dpkg-deb -x /ca.deb /ca && cat /ca/usr/share/ca-certificates/mozilla/*.crt > /build-ca.pem

FROM $DEBIAN_BASE
ARG DSH_VERSION=0.2.3-alpha.3
LABEL org.opencontainers.image.source="https://github.com/MrDriftHub/deepseek-plugins" \
      org.opencontainers.image.version="$DSH_VERSION" \
      io.github.mrdrifthub.deepseek-plugins.ssh-version="$DSH_VERSION"
ENV LANG=C.UTF-8 TZ=Asia/Shanghai

# SSH、沙箱、命令行工具和文档处理
ARG APT_MIRROR
RUN --mount=type=bind,from=certificates,source=/build-ca.pem,target=/tmp/build-ca.pem <<'SYSTEM'
set -eu
sed -i -E "s|^URIs: https?://deb[.]debian[.]org/|URIs: ${APT_MIRROR%/}/|" /etc/apt/sources.list.d/debian.sources
export DEBIAN_FRONTEND=noninteractive
apt-get -o Acquire::Retries=3 -o Acquire::https::CaInfo=/tmp/build-ca.pem update
apt-get -o Acquire::Retries=3 -o Acquire::https::CaInfo=/tmp/build-ca.pem install -y --no-install-recommends \
    ca-certificates openssh-server procps bubblewrap python3-seccomp python3-venv \
    ripgrep file tree less git patch xz-utils zip unzip p7zip-full bzip2 zstd rsync jq curl wget \
    sqlite3 postgresql-client fontconfig fonts-noto-cjk fonts-wqy-zenhei fonts-liberation \
    libreoffice-writer libreoffice-calc libreoffice-impress poppler-utils imagemagick
ln -snf "/usr/share/zoneinfo/$TZ" /etc/localtime
echo "$TZ" > /etc/timezone
rm -rf /var/lib/apt/lists/* /etc/ssh/ssh_host_*
SYSTEM

# 工作区使用独立 Python 环境，沙箱仍使用 /usr/bin/python3。
ARG PYPI_INDEX=https://pypi.org/simple
ENV PATH="/opt/python/bin:$PATH"
RUN <<'PYTHON'
set -eu
/usr/bin/python3 -m venv /opt/python
pip install --index-url "$PYPI_INDEX" --disable-pip-version-check --no-cache-dir --only-binary=:all: \
    numpy==2.2.6 scipy==1.15.3 pandas==2.3.3 matplotlib==3.10.8 Pillow==12.2.0 \
    openpyxl==3.1.5 XlsxWriter==3.2.9 python-docx==1.2.0 python-pptx==1.0.2 \
    pypdf==6.10.0 pdfplumber==0.11.9 requests==2.33.1
pip check
sed -i -E 's/^#*font\.sans-serif:.*/font.sans-serif: WenQuanYi Zen Hei, DejaVu Sans/;s/^#*backend:.*/backend: Agg/' \
    /opt/python/lib/python*/site-packages/matplotlib/mpl-data/matplotlibrc
PYTHON

# 断网自检。空卷首次挂载 /etc 时需要恢复系统配置，保留容器运行时提供的网络文件。
RUN --network=none <<'CHECK'
set -eu
grep -q '^VERSION_ID="13"$' /etc/os-release
test ! -e /etc/ssh/ssh_host_ed25519_key
setpriv --help | grep -q -- --landlock-rule
/usr/bin/python3 -I -c 'import seccomp'
if command -v node || command -v nodejs; then exit 1; fi
python -B -c 'import numpy, scipy, pandas, matplotlib, PIL, openpyxl, xlsxwriter, docx, pptx, pypdf, pdfplumber, requests'
libreoffice --headless --version
fc-list :lang=zh | grep -q .
rm -rf /root/.config/libreoffice /root/.cache/matplotlib
tar -C /etc --exclude=./hosts --exclude=./hostname --exclude=./resolv.conf -czf /opt/etc.tar.gz .
CHECK

COPY --chmod=0755 <<'SSHD' /usr/local/bin/start-sshd
#!/bin/sh
set -eu
if [ ! -e /etc/passwd ] || [ -e /etc/.dsh-initializing ]; then
    touch /etc/.dsh-initializing
    tar -C /etc --numeric-owner --skip-old-files -xzf /opt/etc.tar.gz
    test -s /etc/passwd && test -s /etc/group && test -s /etc/shadow || exit 1
    rm /etc/.dsh-initializing
fi
test "$(id -u root)" = 0
install -d -m 0700 /root /root/.ssh /root/default
install -d -m 0755 /home /run/sshd /etc/dsh /etc/ssh/dsh-authorized-keys
# 登录 Shell 会重设 sshd 传入的 PATH。已有配置保持不变。
[ -f /etc/profile.d/workspace-python.sh ] || echo 'export PATH="/opt/python/bin:$PATH"' > /etc/profile.d/workspace-python.sh
ssh-keygen -A
# 可选的只读登录公钥挂载，按 Linux 用户名匹配，容器中无需保存登录私钥。
if [ -f /run/ssh-login/root ]; then
    ssh-keygen -lf /run/ssh-login/root >/dev/null
    install -d -m 0700 /run/sshd/authorized
    install -m 0600 /run/ssh-login/root /run/sshd/authorized/root
fi
if [ -f /run/ssh-login/member ]; then
    ssh-keygen -lf /run/ssh-login/member >/dev/null
    if [ -e /etc/dsh/member.pub ] || [ -L /etc/dsh/member.pub ]; then
        [ ! -L /etc/dsh/member.pub ] && cmp -s /run/ssh-login/member /etc/dsh/member.pub || {
            echo 'Member public key mismatch, refusing to replace existing authorization.' >&2
            exit 1
        }
    else
        install -m 0644 /run/ssh-login/member /etc/dsh/member.pub
    fi
fi
exec /usr/sbin/sshd -D -e -f /dev/null -o HostKey=/etc/ssh/ssh_host_ed25519_key \
    -o UsePAM=yes -o PermitRootLogin=prohibit-password -o PasswordAuthentication=no \
    -o KbdInteractiveAuthentication=no -o DisableForwarding=yes \
    -o 'Subsystem=sftp internal-sftp' -o 'AuthorizedKeysFile=.ssh/authorized_keys /etc/ssh/dsh-authorized-keys/%u /run/sshd/authorized/%u' \
    -o "SetEnv=LANG=$LANG TZ=$TZ PATH=$PATH"
SSHD

EXPOSE 22
CMD ["/usr/local/bin/start-sshd"]
