#!/usr/bin/env bash
# Run on your PC (Git Bash) from the vera-bot folder:
#   bash deploy/deploy.sh ubuntu@3.111.178.216 ~/Downloads/urja-key.pem
# Copies the bot to ~/vera-bot on the server and (re)starts it with Docker Compose.
# Touches nothing else on the server: no packages installed, host port 80 left alone.
set -euo pipefail
TARGET="${1:?usage: deploy.sh user@host [key.pem]}"
KEY="${2:-}"
SSH_OPTS=(-o ConnectTimeout=15)
[ -n "$KEY" ] && SSH_OPTS+=(-i "$KEY")
HOSTIP="${TARGET#*@}"
SITE="${SITE_ADDRESS:-${HOSTIP//./-}.sslip.io}"   # 3.111.178.216 -> 3-111-178-216.sslip.io
cd "$(dirname "$0")/.."

echo "Packing and uploading..."
tar czf /tmp/vera-bot-release.tgz Dockerfile .dockerignore docker-compose.yml bot.env.example \
  package.json tsconfig.json src deploy/Caddyfile
scp "${SSH_OPTS[@]}" -q /tmp/vera-bot-release.tgz "$TARGET":/tmp/

echo "Building and starting on the server..."
ssh "${SSH_OPTS[@]}" "$TARGET" bash -s -- "$SITE" <<'REMOTE'
set -euo pipefail
SITE="$1"
mkdir -p ~/vera-bot && cd ~/vera-bot
rm -rf src
tar xzf /tmp/vera-bot-release.tgz && rm -f /tmp/vera-bot-release.tgz
[ -f .env ] || echo "SITE_ADDRESS=$SITE" > .env          # kept across deploys
[ -f bot.env ] || cp bot.env.example bot.env             # fill in your team details here
if ss -ltn | grep -q ':443 ' && ! docker compose ps --status running --services 2>/dev/null | grep -qx caddy; then
  echo "ERROR: port 443 is already used by another program on this server." >&2; exit 1
fi
docker compose up -d --build --remove-orphans
for i in $(seq 1 20); do
  docker compose exec -T bot wget -qO- http://127.0.0.1:8080/v1/healthz >/dev/null 2>&1 && break
  sleep 1
done
docker compose exec -T bot wget -qO- http://127.0.0.1:8080/v1/healthz; echo
docker compose ps
docker image prune -f >/dev/null
REMOTE

echo
echo "Public check: https://$SITE/v1/healthz (the first deploy waits for the certificate)"
for i in $(seq 1 12); do
  if curl -fsS -m 10 "https://$SITE/v1/healthz"; then echo; echo "Live: https://$SITE"; exit 0; fi
  sleep 5
done
echo "Not reachable yet. Check that port 443 is open in the security group, then: ssh in, cd ~/vera-bot, docker compose logs caddy" >&2
exit 1
