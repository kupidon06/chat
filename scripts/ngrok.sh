#!/usr/bin/env bash
# Lance un tunnel public ngrok vers l'application (port 8080).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if [ -f "$ROOT/.env" ]; then set -a; . "$ROOT/.env"; set +a; fi
if [ -z "${NGROK_AUTHTOKEN:-}" ]; then
  echo "NGROK_AUTHTOKEN manquant : renseigne-le dans $ROOT/.env" >&2
  exit 1
fi
exec /home/kupidon/tools/ngrok http "${NGROK_PORT:-8080}" \
  --authtoken "$NGROK_AUTHTOKEN" --log=stdout --log-format=logfmt
