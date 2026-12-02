#!/usr/bin/env bash
# Instalação da Produção Moveleira num servidor Ubuntu 24.04 (VPS).
# Uso (como root, dentro do repositório):  sudo ./deploy/ubuntu/instalar.sh
set -euo pipefail
cd "$(dirname "$0")"
PASTA="$(pwd)"

[ "$(id -u)" -eq 0 ] || { echo "Rode como root (sudo)."; exit 1; }

echo "== 1/6 Docker"
if ! docker compose version >/dev/null 2>&1; then
  apt-get update
  apt-get install -y docker.io docker-compose-v2
  systemctl enable --now docker
fi
docker compose version

echo "== 2/6 Fuso horário (backup às 23h de Brasília)"
timedatectl set-timezone America/Sao_Paulo || true

echo "== 3/6 Configuração"
if [ ! -f .env ]; then
  SUGESTAO="$(hostname -f 2>/dev/null || true)"
  echo "Endereço do sistema (domínio que aponta para este servidor)."
  echo "Na Hostinger, o nome do servidor (ex.: srv123456.hstgr.cloud) funciona."
  read -r -p "Endereço [${SUGESTAO}]: " DOMINIO
  DOMINIO="${DOMINIO:-$SUGESTAO}"
  [ -n "$DOMINIO" ] || { echo "Informe um endereço."; exit 1; }
  umask 077
  cat > .env <<CFG
DOMINIO=${DOMINIO}
DB_PASSWORD=$(openssl rand -hex 24)
JWT_SECRET=$(openssl rand -hex 48)
CFG
  echo ".env criado (senhas internas geradas; não apague este arquivo)."
fi
# shellcheck disable=SC1091
. ./.env
IP_DOMINIO="$(getent ahostsv4 "$DOMINIO" | awk 'NR==1{print $1}')"
if [ -z "$IP_DOMINIO" ] || ! hostname -I | tr ' ' '\n' | grep -qx "$IP_DOMINIO"; then
  echo "AVISO: $DOMINIO aponta para '${IP_DOMINIO:-nada}', que não parece ser este servidor ($(hostname -I))."
  echo "       O HTTPS só funciona quando o endereço apontar para cá."
fi

echo "== 4/6 Compilando e preparando o banco (alguns minutos)"
docker compose build
docker compose up -d --wait db
docker compose run --rm --no-deps app npx prisma migrate deploy

ADMINS="$(docker compose run --rm --no-deps app npx ts-node prisma/seed.ts --contar-admins | tail -n1 | tr -d '\r')"
if [ "$ADMINS" = "0" ]; then
  echo "Primeiro administrador do sistema:"
  read -r -p "  Nome: " ADMIN_NAME
  read -r -p "  E-mail: " ADMIN_EMAIL
  while true; do
    read -r -s -p "  Senha (8+ caracteres): " ADMIN_PASSWORD; echo
    [ "${#ADMIN_PASSWORD}" -ge 8 ] && break
    echo "  Senha curta demais."
  done
  export ADMIN_NAME ADMIN_EMAIL ADMIN_PASSWORD
fi
docker compose run --rm --no-deps -e ADMIN_NAME -e ADMIN_EMAIL -e ADMIN_PASSWORD app npx ts-node prisma/seed.ts
unset ADMIN_PASSWORD

echo "== 5/6 Iniciando"
docker compose up -d
if ufw status 2>/dev/null | grep -q "Status: active"; then
  ufw allow OpenSSH; ufw allow 80/tcp; ufw allow 443/tcp; ufw allow 443/udp
fi

echo "== 6/6 Backup diário às 23h"
mkdir -p /opt/producao-moveleira-backups
cat > /etc/cron.d/producao-moveleira-backup <<CRON
0 23 * * * root ${PASTA}/backup.sh >> /var/log/producao-moveleira-backup.log 2>&1
CRON
chmod 644 /etc/cron.d/producao-moveleira-backup

echo
echo "Pronto. Acesse: https://${DOMINIO}"
echo "(O certificado HTTPS pode levar 1 a 2 minutos na primeira vez.)"
