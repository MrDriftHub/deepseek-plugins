#!/bin/sh
# Run once in a private deployment directory on the storage administrator's machine.
set -eu
umask 077
dest=${1:?usage: issue-identity.sh NEW_DIRECTORY STORAGE_DNS_NAME}
host=${2:?missing storage DNS name}
case "$host" in ''|*[!a-zA-Z0-9.-]*|.*|-*) exit 2;; esac
mkdir -m 700 "$dest"
cd "$dest"
mkdir -m 700 issuer server client
openssl ecparam -name prime256v1 -genkey -noout -out issuer/ca.key
cat >issuer/ca.cnf <<'EOF'
[req]
distinguished_name=dn
x509_extensions=ca
prompt=no
[dn]
CN=DSH RAG storage CA
[ca]
basicConstraints=critical,CA:true,pathlen:0
keyUsage=critical,keyCertSign,cRLSign
EOF
openssl req -new -x509 -sha256 -days 3650 -key issuer/ca.key -config issuer/ca.cnf -out issuer/ca.crt
for role in server client; do
  openssl ecparam -name prime256v1 -genkey -noout -out "$role/$role.key"
  openssl req -new -sha256 -key "$role/$role.key" -subj "/CN=dsh-rag-$role" -out "issuer/$role.csr"
  {
    echo 'basicConstraints=critical,CA:false'
    echo 'keyUsage=critical,digitalSignature'
    echo "extendedKeyUsage=${role}Auth"
    if [ "$role" = server ]; then echo "subjectAltName=DNS:$host"; fi
  } >"issuer/$role.ext"
  openssl x509 -req -sha256 -days 825 -in "issuer/$role.csr" -extfile "issuer/$role.ext" \
    -CA issuer/ca.crt -CAkey issuer/ca.key -CAcreateserial -out "$role/$role.crt"
  cp issuer/ca.crt "$role/ca.crt"
done
printf 'https://%s:8443\n' "$host" >client/endpoint
