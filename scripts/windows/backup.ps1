<#
  Backup do banco da Produção Moveleira (formato custom do pg_dump, compactado).
  Agendado pelo instalar.ps1 para rodar todo dia. Pode ser rodado à mão a qualquer momento:
    powershell -ExecutionPolicy Bypass -File .\scripts\windows\backup.ps1

  -CopiaExtra: pasta adicional (HD externo, pasta sincronizada com Google Drive/OneDrive, outro
               computador da rede) para guardar uma segunda cópia. Recomendado.
#>
param(
  [string]$PgBin = 'C:\Program Files\PostgreSQL\16\bin',
  [string]$Destino = 'C:\ProducaoMoveleira\backups',
  [string]$CopiaExtra = '',
  [int]$ManterDias = 30
)
$ErrorActionPreference = 'Stop'
$Api = (Resolve-Path (Join-Path $PSScriptRoot '..\..\apps\api')).Path
$linha = Get-Content (Join-Path $Api '.env') | Where-Object { $_ -match '^\s*DATABASE_URL\s*=' } | Select-Object -First 1
if ($linha -notmatch 'postgresql://([^:]+):([^@]+)@([^:/]+):(\d+)/([^"?\s]+)') { throw 'DATABASE_URL não encontrada em apps\api\.env' }
$usuario, $senha, $hostPg, $porta, $banco = $Matches[1], $Matches[2], $Matches[3], $Matches[4], $Matches[5]

New-Item -ItemType Directory -Force -Path $Destino | Out-Null
$arquivo = Join-Path $Destino ("producao_{0}.dump" -f (Get-Date -Format 'yyyy-MM-dd_HHmm'))
$env:PGPASSWORD = $senha
try {
  & (Join-Path $PgBin 'pg_dump.exe') -h $hostPg -p $porta -U $usuario -F c -f $arquivo $banco
  if ($LASTEXITCODE -ne 0) { throw "pg_dump falhou (código $LASTEXITCODE)" }
} finally { Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue }

if ((Get-Item $arquivo).Length -lt 1024) { throw "Backup suspeito: $arquivo tem menos de 1 KB" }
if ($CopiaExtra) {
  New-Item -ItemType Directory -Force -Path $CopiaExtra | Out-Null
  Copy-Item $arquivo $CopiaExtra
}
# Apaga backups com mais de $ManterDias dias (só os gerados por este script).
foreach ($pasta in @($Destino, $CopiaExtra) | Where-Object { $_ }) {
  Get-ChildItem $pasta -Filter 'producao_*.dump' |
    Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-$ManterDias) } |
    Remove-Item
}
Write-Host "Backup gravado: $arquivo"
