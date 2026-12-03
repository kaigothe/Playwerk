#!/usr/bin/env bash
# Stops and removes the SSH test hosts.
set -euo pipefail
cd "$(dirname "$0")"
docker compose down --volumes --remove-orphans
