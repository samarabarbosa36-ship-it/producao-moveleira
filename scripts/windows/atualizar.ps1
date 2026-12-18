<#
  Atualiza o sistema para uma nova versão, mantendo banco, senhas e configurações.
  Se o sistema foi instalado com git, o script baixa a versão nova sozinho (git pull).
  Se foi instalado por ZIP, antes de rodar substitua os arquivos pela nova versão,
  SEM apagar o arquivo apps\api\.env.

  Uso (PowerShell como Administrador, na pasta raiz do sistema):
    powershell -ExecutionPolicy Bypass -File .\scripts\windows\atualizar.ps1
#>
param([string]$PgBin = 'C:\Program Files\PostgreSQL\16\bin', [string]$PastaBackup = 'C:\ProducaoMoveleira\backups')
$ErrorActionPreference = 'Stop'
$Raiz = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$Api = Join-Path $Raiz 'apps\api'
if (-not (Test-Path (Join-Path $Api '.env'))) { throw 'apps\api\.env não encontrado. Copie o .env da instalação anterior antes de atualizar.' }

# Instalado com git: baixa a versão nova sozinho. Instalado por ZIP: os arquivos já devem ter sido trocados.
if ((Test-Path (Join-Path $Raiz '.git')) -and (Get-Command git -ErrorAction SilentlyContinue)) {
  Write-Host '==> Baixando a versão nova (git pull)' -ForegroundColor Cyan
  & git -C $Raiz pull --ff-only; if ($LASTEXITCODE -ne 0) { throw 'git pull falhou. Veja a mensagem acima.' }
} else {
  Write-Host 'Instalação sem git: confirme que você já copiou os arquivos da versão nova para esta pasta.' -ForegroundColor Yellow
}

Write-Host '==> Backup de segurança antes de atualizar' -ForegroundColor Cyan
& (Join-Path $PSScriptRoot 'backup.ps1') -PgBin $PgBin -Destino $PastaBackup -SemNuvem

Write-Host '==> Parando o sistema' -ForegroundColor Cyan
Stop-ScheduledTask -TaskName 'ProducaoMoveleira' -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*dist\main.js*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force }

Get-Content (Join-Path $Api '.env') | ForEach-Object {
  if ($_ -match '^\s*([A-Z_]+)\s*=\s*"?(.*?)"?\s*$') { Set-Item -Path "Env:$($Matches[1])" -Value $Matches[2] }
}
Write-Host '==> Compilando a nova versão' -ForegroundColor Cyan
Push-Location $Raiz
try {
  & npm ci --no-audit --no-fund; if ($LASTEXITCODE -ne 0) { throw 'npm ci falhou' }
  & npm run build; if ($LASTEXITCODE -ne 0) { throw 'compilação falhou' }
} finally { Pop-Location }
Push-Location $Api
try {
  & npx prisma migrate deploy; if ($LASTEXITCODE -ne 0) { throw 'migração do banco falhou' }
  & npx ts-node prisma/seed.ts; if ($LASTEXITCODE -ne 0) { throw 'dados iniciais falharam' }
} finally { Pop-Location }

Write-Host '==> Iniciando o sistema' -ForegroundColor Cyan
Start-ScheduledTask -TaskName 'ProducaoMoveleira'
Write-Host 'Atualização concluída.' -ForegroundColor Green
