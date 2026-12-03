#!/usr/bin/env bash
# Starts the SSH test hosts. Creates a throwaway key pair on first use (never committed).
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v docker >/dev/null; then
  echo "Docker fehlt. Installiere OrbStack, Colima oder Docker Desktop." >&2
  exit 1
fi

if [ ! -f .keys/id_ed25519 ]; then
  mkdir -p .keys
  ssh-keygen -q -t ed25519 -N '' -C playwerk-testhosts -f .keys/id_ed25519
fi

docker compose up --detach --build --wait
echo "Testserver laufen. Prüfen: ansible -i test/hosts/inventory.yml with_python -m ping"
