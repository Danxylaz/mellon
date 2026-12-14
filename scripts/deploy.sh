#!/usr/bin/env bash
# Construit Mellon et l'installe dans /opt/mellon, puis redémarre le service.
# Usage (depuis la racine du dépôt) : ./scripts/deploy.sh
set -euo pipefail
cd "$(dirname "$0")/.."

npm ci --no-audit --no-fund
npm run build

STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
cp -r dist package.json package-lock.json "$STAGE/"
# Runtime dependencies of the server only (ws). web/ is an npm workspace whose packages
# are bundled by Vite at build time: --workspaces=false leaves it out (web/ is not copied).
(cd "$STAGE" && npm ci --omit=dev --workspaces=false --include-workspace-root --no-audit --no-fund --silent)

sudo id mellon >/dev/null 2>&1 || sudo useradd --system --home /nonexistent --shell /usr/sbin/nologin mellon
sudo install -d -o root -g root -m 755 /opt/mellon /srv/mellon
sudo install -d -o root -g mellon -m 750 /srv/mellon/media
sudo find /opt/mellon -mindepth 1 -delete
sudo cp -a "$STAGE/." /opt/mellon/
sudo chown -R root:root /opt/mellon
sudo chmod -R u=rwX,go=rX /opt/mellon   # mktemp crée un dossier en 700 : on rouvre la lecture

sudo install -m 644 deploy/mellon.service /etc/systemd/system/mellon.service
sudo systemctl daemon-reload
sudo systemctl enable --now mellon
sudo systemctl restart mellon
sleep 1
curl -fsS http://127.0.0.1:3000/healthz && echo " ← Mellon OK"
