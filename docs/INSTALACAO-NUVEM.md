# Instalação em servidor na nuvem (Ubuntu 24.04)

Para um VPS como o KVM 2 da Hostinger. Tempo estimado: 20 a 30 minutos.
O sistema fica com endereço próprio e HTTPS (cadeado), acessível de qualquer lugar com login.

## 0. Ao contratar

- Sistema operacional: **Ubuntu 24.04 LTS**, versão simples (sem painel como cPanel ou CloudPanel).
  "Ubuntu 24.04 com Docker" também serve.
- Datacenter: **Brasil**.
- Crie uma senha forte para o usuário **root** e guarde em local seguro.

No painel da Hostinger, anote o **IP** e o **nome do servidor** (algo como `srv123456.hstgr.cloud`).

## 1. Entrar no servidor

No painel da Hostinger, use o **Terminal do navegador** do VPS, ou num computador com Windows abra o
PowerShell e rode `ssh root@IP-DO-SERVIDOR`.

## 2. Baixar o sistema

O repositório é privado, então o GitHub pede login. Crie um token só de leitura em
GitHub → Settings → Developer settings → Fine-grained tokens (acesso *Contents: Read* só ao
repositório `producao-moveleira`) e use-o como senha:

```bash
apt-get update && apt-get install -y git
git clone https://github.com/samarabarbosa36-ship-it/producao-moveleira /opt/producao-moveleira
cd /opt/producao-moveleira
```

## 3. Instalar

```bash
sudo ./deploy/ubuntu/instalar.sh
```

Ele pergunta:
- o **endereço** do sistema: aceite o nome do servidor sugerido (ex.: `srv123456.hstgr.cloud`) ou
  use um domínio da empresa que já aponte para o IP do servidor;
- nome, e-mail e senha do **primeiro administrador**.

O instalador instala o Docker, gera as senhas internas, compila, cria o banco, liga o HTTPS automático
e agenda o **backup diário às 23h** (horário de Brasília). No fim mostra o endereço, por exemplo
`https://srv123456.hstgr.cloud`.

Se o painel da Hostinger tiver firewall ativado, libere as portas **80** e **443** (e mantenha a 22).

## Backup

- Automático às 23h em `/opt/producao-moveleira-backups` (mantém 30 dias).
- Recomendado: ativar também o backup semanal do próprio VPS no painel da Hostinger.
- Manual: `sudo /opt/producao-moveleira/deploy/ubuntu/backup.sh`

### Restaurar (só com orientação, substitui todos os dados)

```bash
cd /opt/producao-moveleira/deploy/ubuntu
docker compose stop app
docker compose exec -T db pg_restore -U producao -d producao --clean --if-exists < /opt/producao-moveleira-backups/producao_AAAA-MM-DD_HHMM.dump
docker compose start app
```

## Atualizar para uma nova versão

```bash
sudo /opt/producao-moveleira/deploy/ubuntu/atualizar.sh
```

Faz backup, baixa a versão nova, recompila e reinicia. As mudanças no banco são aplicadas sozinhas.

## Onde fica cada coisa

| Item | Local |
| --- | --- |
| Sistema | `/opt/producao-moveleira` |
| Senhas internas (não apagar, não compartilhar) | `/opt/producao-moveleira/deploy/ubuntu/.env` |
| Backups | `/opt/producao-moveleira-backups` |
| Logs do sistema | `cd /opt/producao-moveleira/deploy/ubuntu && docker compose logs app` |
