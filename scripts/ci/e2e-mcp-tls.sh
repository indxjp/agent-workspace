#!/usr/bin/env bash
# A throwaway CA and a certificate for the E2E MCP fixture (`tests/e2e/mcp-fixture.mjs`), written
# to the directory given as $1. The Compose E2E jobs serve the fixture over HTTPS with them, and
# `tests/e2e/compose.mcp-tls.yaml` makes `web` trust the CA: the connector probe refuses plain
# HTTP to a private address in production posture (#2543). Nothing here is a secret worth keeping;
# the key lives only for the job.
set -euo pipefail

dir="${1:?usage: e2e-mcp-tls.sh <output directory>}"
mkdir -p "$dir"
cd "$dir"

openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj '/CN=agent-workspace E2E test CA' \
  -keyout ca.key -out ca.pem 2>/dev/null
openssl req -newkey rsa:2048 -nodes -subj '/CN=aw-e2e-mcp' \
  -keyout fixture.key -out fixture.csr 2>/dev/null
printf 'subjectAltName=DNS:aw-e2e-mcp,DNS:localhost,IP:127.0.0.1\n' > fixture.ext
openssl x509 -req -in fixture.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 2 \
  -extfile fixture.ext -out fixture.pem 2>/dev/null
rm -f fixture.csr fixture.ext ca.key ca.srl
# The fixture container's node user reads them through a read-only mount.
chmod 0644 ca.pem fixture.pem fixture.key
echo "E2E MCP fixture certificate written to $dir"
