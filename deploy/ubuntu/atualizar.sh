#!/usr/bin/env bash
# Atualiza para a versão mais nova do repositório: backup, baixa o código, recompila e reinicia.
# Uso: sudo ./atualizar.sh
set -euo pipefail
cd "$(dirname "$0")"
./backup.sh
git -C ../.. pull --ff-only
docker compose build app
docker compose up -d
echo "Atualizado. As mudanças no banco são aplicadas automaticamente ao iniciar."
