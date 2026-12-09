#!/usr/bin/env bash
# ============================================================
# .deploy.sh — Déploiement production de la messagerie
# Domaine : https://chat.djengoo.com
# Réseau  : djengoo-network (gateway central_nginx)
#
# Sur le serveur :
#   cd chat && ./.deploy.sh
# ============================================================
set -euo pipefail
cd "$(dirname "$0")"

GATEWAY="${GATEWAY_DIR:-../central_nginx}"

echo "=== 1. Synchronisation du code ==="
if [ -d .git ]; then
  git fetch origin
  git reset --hard origin/main
fi

echo "=== 2. Réseau partagé ==="
docker network inspect djengoo-network >/dev/null 2>&1 || docker network create djengoo-network

echo "=== 3. Nettoyage des anciens conteneurs (noms auto) ==="
for c in messenger-frontend-1 messenger-backend-1 messenger-db-1 messenger-redis-1; do
  if docker ps -a --format '{{.Names}}' | grep -qx "$c"; then
    docker rm -f "$c" >/dev/null 2>&1 || true
  fi
done

echo "=== 4. Build & démarrage ==="
docker compose build
docker compose up -d --force-recreate

echo "=== 5. Configuration du gateway central ==="
if [ -d "$GATEWAY" ]; then
  mkdir -p "$GATEWAY/conf.d/prod"
  cp deploy/chat.conf "$GATEWAY/conf.d/prod/chat.conf"
  if ! grep -q 'conf.d/prod/chat.conf' "$GATEWAY/docker-compose.yml"; then
    cp "$GATEWAY/docker-compose.yml" "$GATEWAY/docker-compose.yml.bak"
    sed -i '/conf.d\/prod\/communications.conf/a\      - ./conf.d/prod/chat.conf:/etc/nginx/conf.d/chat.conf:ro' "$GATEWAY/docker-compose.yml"
  fi
  (cd "$GATEWAY" && docker compose up -d --force-recreate nginx)
else
  echo "!! Gateway introuvable dans $GATEWAY (définir GATEWAY_DIR) — étape ignorée."
fi

echo "=== 6. Vérifications ==="
sleep 6
docker compose ps
curl -fsS -o /dev/null -w "interne  : %{http_code}\n" http://127.0.0.1:8080/ 2>/dev/null || true
curl -fsS -o /dev/null -w "public   : %{http_code}\n" https://chat.djengoo.com/ 2>/dev/null || true

echo ""
echo "=== Déploiement terminé : https://chat.djengoo.com ==="
