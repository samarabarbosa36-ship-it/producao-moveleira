#!/usr/bin/env bash
# Backup do banco (formato custom do pg_dump). Mantém 30 dias.
# Uso: sudo ./backup.sh [pasta-extra-para-copia]
set -euo pipefail
cd "$(dirname "$0")"
DESTINO=/opt/producao-moveleira-backups
mkdir -p "$DESTINO"
ARQ="$DESTINO/producao_$(date +%Y-%m-%d_%H%M).dump"
docker compose exec -T db pg_dump -U producao -d producao -F c > "$ARQ.tmp"
mv "$ARQ.tmp" "$ARQ"
find "$DESTINO" -name 'producao_*.dump' -mtime +30 -delete
if [ -n "${1:-}" ]; then
  mkdir -p "$1" && cp "$ARQ" "$1/"
fi
echo "Backup salvo em $ARQ"
