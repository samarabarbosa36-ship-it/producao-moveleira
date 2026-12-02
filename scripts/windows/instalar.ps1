<#
  Instala a Produção Moveleira num Windows Server (testado para 2022), sem Docker.

  Pré-requisitos (instalados antes, ver docs/INSTALACAO-WINDOWS.md):
    - Node.js 22 LTS
    - PostgreSQL 16 (instalador oficial), com a senha do usuário "postgres" anotada

  Uso (PowerShell como Administrador, na pasta raiz do sistema):
    powershell -ExecutionPolicy Bypass -File .\scripts\windows\instalar.ps1

  O script:
    1. Cria o banco "producao" e o usuário "producao" no PostgreSQL
    2. Gera apps\api\.env com senha e chave aleatórias
    3. Instala dependências, compila e aplica as migrações do banco
    4. Cria o primeiro administrador
    5. Libera a porta no firewall do Windows (só rede privada/domínio)
    6. Registra o sistema para iniciar sozinho com o Windows
    7. Agenda o backup diário do banco
  Pode ser executado de novo com segurança: o que já existe é mantido.
#>
param(
  [int]$Porta = 3000,
  [string]$PgBin = 'C:\Program Files\PostgreSQL\16\bin',
  [string]$PgHost = 'localhost',
  [int]$PgPorta = 5432,
  [string]$PastaBackup = 'C:\ProducaoMoveleira\backups',
  [string]$HoraBackup = '23:00'
)

$ErrorActionPreference = 'Stop'
$Raiz = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$Api = Join-Path $Raiz 'apps\api'
$EnvFile = Join-Path $Api '.env'
$NomeTarefa = 'ProducaoMoveleira'
$NomeBackup = 'ProducaoMoveleira-Backup'

function Passo($t) { Write-Host "`n==> $t" -ForegroundColor Cyan }
function Falha($t) { Write-Host "ERRO: $t" -ForegroundColor Red; exit 1 }
function NovaSenha([int]$n = 32) {
  $bytes = New-Object byte[] $n
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  # Só letras e números, para não precisar escapar em URL de conexão.
  return (-join ($bytes | ForEach-Object { 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'[$_ % 56] }))
}

# --- Verificações ---------------------------------------------------------
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Falha 'Abra o PowerShell como Administrador.'
}
Passo 'Verificando pré-requisitos'
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { Falha 'Node.js não encontrado. Instale o Node.js 22 LTS e abra um novo PowerShell.' }
$nodeVer = (& node -v).TrimStart('v')
if ([int]($nodeVer.Split('.')[0]) -lt 22) { Falha "Node.js $nodeVer encontrado; é preciso a versão 22 ou mais nova." }
$Psql = Join-Path $PgBin 'psql.exe'
$PgDump = Join-Path $PgBin 'pg_dump.exe'
if (-not (Test-Path $Psql)) { Falha "PostgreSQL não encontrado em $PgBin. Instale o PostgreSQL 16 ou informe -PgBin." }
$emUso = Get-NetTCPConnection -LocalPort $Porta -State Listen -ErrorAction SilentlyContinue
if ($emUso -and -not (Get-ScheduledTask -TaskName $NomeTarefa -ErrorAction SilentlyContinue)) {
  Falha "A porta $Porta já está em uso por outro programa (talvez o Speedy). Rode de novo com -Porta 3100, por exemplo."
}
Write-Host "Node $nodeVer e PostgreSQL ok. Pasta do sistema: $Raiz"

# --- Banco de dados -------------------------------------------------------
Passo 'Configurando o banco de dados'
if (Test-Path $EnvFile) {
  Write-Host 'apps\api\.env já existe: mantendo senha do banco e chave de login atuais.'
} else {
  $senhaPg = Read-Host 'Senha do usuário "postgres" (definida na instalação do PostgreSQL)' -AsSecureString
  $env:PGPASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($senhaPg))
  $senhaApp = NovaSenha 24

  $existeUser = & $Psql -h $PgHost -p $PgPorta -U postgres -tAc "SELECT 1 FROM pg_roles WHERE rolname='producao'"
  if ($LASTEXITCODE -ne 0) { Falha 'Não foi possível conectar ao PostgreSQL com o usuário postgres. Confira a senha.' }
  if ($existeUser -eq '1') {
    & $Psql -h $PgHost -p $PgPorta -U postgres -c "ALTER ROLE producao WITH LOGIN PASSWORD '$senhaApp'" | Out-Null
  } else {
    & $Psql -h $PgHost -p $PgPorta -U postgres -c "CREATE ROLE producao WITH LOGIN PASSWORD '$senhaApp'" | Out-Null
  }
  $existeDb = & $Psql -h $PgHost -p $PgPorta -U postgres -tAc "SELECT 1 FROM pg_database WHERE datname='producao'"
  if ($existeDb -ne '1') {
    & $Psql -h $PgHost -p $PgPorta -U postgres -c "CREATE DATABASE producao OWNER producao ENCODING 'UTF8' TEMPLATE template0" | Out-Null
    if ($LASTEXITCODE -ne 0) { Falha 'Não foi possível criar o banco producao.' }
  }
  Remove-Item Env:PGPASSWORD

  $jwt = NovaSenha 48
  @(
    "DATABASE_URL=`"postgresql://producao:$senhaApp@${PgHost}:$PgPorta/producao`""
    "JWT_SECRET=`"$jwt`""
    "PORT=$Porta"
  ) | Set-Content -Path $EnvFile -Encoding ascii
  # Só administradores e o sistema podem ler o arquivo com as senhas.
  # SIDs fixos: Administradores (S-1-5-32-544) e SYSTEM (S-1-5-18), em qualquer idioma do Windows.
  icacls $EnvFile /inheritance:r /grant:r '*S-1-5-32-544:F' '*S-1-5-18:F' | Out-Null
  Write-Host 'Banco "producao" pronto e apps\api\.env criado.'
}

# Lê o .env para os comandos seguintes (Prisma e seed).
Get-Content $EnvFile | ForEach-Object {
  if ($_ -match '^\s*([A-Z_]+)\s*=\s*"?(.*?)"?\s*$') { Set-Item -Path "Env:$($Matches[1])" -Value $Matches[2] }
}

# --- Compilação -----------------------------------------------------------
Passo 'Instalando dependências e compilando (pode levar alguns minutos)'
Push-Location $Raiz
try {
  & npm ci --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { Falha 'npm ci falhou.' }
  & npm run build
  if ($LASTEXITCODE -ne 0) { Falha 'A compilação falhou.' }
} finally { Pop-Location }

Passo 'Aplicando migrações do banco'
Push-Location $Api
try {
  & npx prisma migrate deploy
  if ($LASTEXITCODE -ne 0) { Falha 'Migração do banco falhou.' }

  Passo 'Criando dados iniciais'
  $temAdmin = & npx ts-node prisma/seed.ts --contar-admins
  if ($LASTEXITCODE -ne 0) { Falha 'Não foi possível consultar o banco.' }
  if ([int]($temAdmin | Select-Object -Last 1) -eq 0) {
    Write-Host 'Nenhum administrador cadastrado. Informe os dados do primeiro administrador.'
    $env:ADMIN_NAME = Read-Host 'Nome'
    $env:ADMIN_EMAIL = Read-Host 'E-mail (usado para entrar no sistema)'
    do {
      $s1 = Read-Host 'Senha (mínimo 8 caracteres)' -AsSecureString
      $s2 = Read-Host 'Repita a senha' -AsSecureString
      $p1 = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s1))
      $p2 = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s2))
      if ($p1 -ne $p2) { Write-Host 'As senhas não conferem.' -ForegroundColor Yellow }
      elseif ($p1.Length -lt 8) { Write-Host 'A senha precisa ter pelo menos 8 caracteres.' -ForegroundColor Yellow }
    } while ($p1 -ne $p2 -or $p1.Length -lt 8)
    $env:ADMIN_PASSWORD = $p1
  }
  & npx ts-node prisma/seed.ts
  if ($LASTEXITCODE -ne 0) { Falha 'Falha ao criar os dados iniciais.' }
  Remove-Item Env:ADMIN_PASSWORD -ErrorAction SilentlyContinue
} finally { Pop-Location }

# --- Firewall -------------------------------------------------------------
Passo "Liberando a porta $Porta no firewall (rede privada e domínio)"
$regra = 'Producao Moveleira'
if (-not (Get-NetFirewallRule -DisplayName $regra -ErrorAction SilentlyContinue)) {
  New-NetFirewallRule -DisplayName $regra -Direction Inbound -Protocol TCP -LocalPort $Porta -Action Allow -Profile Domain,Private | Out-Null
}

# --- Início automático ----------------------------------------------------
Passo 'Registrando início automático com o Windows'
$nodeExe = $node.Source
$PastaLogs = Join-Path (Split-Path $PastaBackup -Parent) 'logs'
New-Item -ItemType Directory -Force -Path $PastaLogs | Out-Null
$log = Join-Path $PastaLogs 'sistema.log'
$acao = New-ScheduledTaskAction -Execute 'cmd.exe' `
  -Argument "/c `"`"$nodeExe`" --env-file-if-exists=.env dist\main.js >> `"$log`" 2>&1`"" -WorkingDirectory $Api
$gatilho = New-ScheduledTaskTrigger -AtStartup
$config = New-ScheduledTaskSettingsSet -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$conta = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
if (Get-ScheduledTask -TaskName $NomeTarefa -ErrorAction SilentlyContinue) {
  Stop-ScheduledTask -TaskName $NomeTarefa -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $NomeTarefa -Confirm:$false
}
Register-ScheduledTask -TaskName $NomeTarefa -Action $acao -Trigger $gatilho -Settings $config -Principal $conta `
  -Description 'Produção Moveleira: API e interface web' | Out-Null
Start-ScheduledTask -TaskName $NomeTarefa

# --- Backup diário --------------------------------------------------------
Passo "Agendando backup diário às $HoraBackup em $PastaBackup"
New-Item -ItemType Directory -Force -Path $PastaBackup | Out-Null
$scriptBackup = Join-Path $PSScriptRoot 'backup.ps1'
$acaoB = New-ScheduledTaskAction -Execute 'powershell.exe' `
  -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$scriptBackup`" -PgBin `"$PgBin`" -Destino `"$PastaBackup`""
$gatilhoB = New-ScheduledTaskTrigger -Daily -At $HoraBackup
if (Get-ScheduledTask -TaskName $NomeBackup -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $NomeBackup -Confirm:$false }
Register-ScheduledTask -TaskName $NomeBackup -Action $acaoB -Trigger $gatilhoB -Principal $conta `
  -Settings (New-ScheduledTaskSettingsSet -StartWhenAvailable) -Description 'Backup diário do banco da Produção Moveleira' | Out-Null

# --- Conferência ----------------------------------------------------------
Passo 'Conferindo se o sistema subiu'
$ok = $false
for ($i = 0; $i -lt 30 -and -not $ok; $i++) {
  Start-Sleep -Seconds 2
  try {
    Invoke-WebRequest -Uri "http://localhost:$Porta/api/auth/me" -UseBasicParsing -TimeoutSec 3 | Out-Null
    $ok = $true
  } catch {
    if ($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -eq 401) { $ok = $true }
  }
}
$nome = $env:COMPUTERNAME
if ($ok) {
  Write-Host "`nInstalação concluída." -ForegroundColor Green
  Write-Host "Nos computadores da fábrica, abra: http://${nome}:$Porta  (ou http://<IP do servidor>:$Porta)"
  Write-Host "Backups diários em: $PastaBackup"
  Write-Host "Log do sistema: $log"
} else {
  Write-Host "`nO sistema não respondeu na porta $Porta." -ForegroundColor Yellow
  Write-Host "Teste manualmente: cd `"$Api`"; node --env-file=.env dist\main.js  (a mensagem de erro aparece na tela)"
}
