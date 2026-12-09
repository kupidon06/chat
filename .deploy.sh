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

echo "=== 3bis. TURN (relais des appels) ==="
touch .env
add_env() { grep -q "^$1=" .env || echo "$1=$2" >> .env; }
add_env TURN_USER chat
add_env TURN_PASS "$(openssl rand -hex 16)"
add_env TURN_URL "turn:chat.djengoo.com:3478?transport=udp,turn:chat.djengoo.com:3478?transport=tcp,turns:chat.djengoo.com:5349?transport=tcp"
add_env TURN_EXTERNAL_IP "${TURN_EXTERNAL_IP:-72.60.129.147}"
add_env TURN_CERT_DIR "../.acme.sh/djengoo.com_ecc"
set -a; . ./.env; set +a

echo "=== 4. Build & démarrage ==="
docker compose build
docker compose --profile turn up -d --remove-orphans

echo "=== 5. Configuration du gateway central ==="
if [ "${DEPLOY_GATEWAY:-0}" = "1" ] && [ -d "$GATEWAY" ]; then
  mkdir -p "$GATEWAY/conf.d/prod"
  cp deploy/chat.conf "$GATEWAY/conf.d/prod/chat.conf"
  if ! grep -q 'conf.d/prod/chat.conf' "$GATEWAY/docker-compose.yml"; then
    cp "$GATEWAY/docker-compose.yml" "$GATEWAY/docker-compose.yml.bak"
    sed -i '/conf.d\/prod\/communications.conf/a\      - ./conf.d/prod/chat.conf:/etc/nginx/conf.d/chat.conf:ro' "$GATEWAY/docker-compose.yml"
  fi
  (cd "$GATEWAY" && docker compose up -d --force-recreate nginx)
else
  echo "Gateway non modifié (par défaut). Pour activer : DEPLOY_GATEWAY=1 ./.deploy.sh"
fi

echo "=== 6. Vérifications ==="
sleep 6
docker compose ps
docker exec messenger-web wget -q -O /dev/null http://127.0.0.1/ && echo "interne  : OK" || true
curl -fsS -o /dev/null -w "public   : %{http_code}\n" https://chat.djengoo.com/ 2>/dev/null || true

docker ps --filter name=messenger-turn --format 'TURN : {{.Status}}' || true
echo "Pare-feu à ouvrir une fois : 3478/tcp, 5349/tcp, 49160-49200/udp (et 3478/udp)."
echo ""
echo "=== Déploiement terminé : https://chat.djengoo.com ==="
