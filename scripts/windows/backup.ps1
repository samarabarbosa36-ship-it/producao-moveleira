<#
  Backup do banco da Produção Moveleira (formato custom do pg_dump, compactado).
  Agendado pelo instalar.ps1 para rodar todo dia. Pode ser rodado à mão a qualquer momento:
    powershell -ExecutionPolicy Bypass -File .\scripts\windows\backup.ps1

  -CopiaExtra: pasta adicional (HD externo, pasta sincronizada com Google Drive/OneDrive, outro
               computador da rede) para guardar uma segunda cópia. Recomendado.

  Cópia na nuvem (Cloudflare R2): depois de rodar uma vez o nuvem-configurar.ps1, este script também
  envia o banco e os arquivos novos para a nuvem, sozinho. Ver docs\COPIA-NA-NUVEM.md.
  O resultado de cada cópia fica em backup-status.json e nuvem-status.json (a tela
  Configurações › Cópia de segurança mostra os dois).
#>
param(
  [string]$PgBin = 'C:\Program Files\PostgreSQL\16\bin',
  [string]$Destino = 'C:\ProducaoMoveleira\backups',
  [string]$CopiaExtra = '',
  [int]$ManterDias = 30,
  # Pasta dos arquivos enviados (fotos, vídeos, PDFs). Copiada inteira na 1ª vez; depois só o que é novo.
  [string]$Arquivos = 'C:\ProducaoMoveleira\arquivos',
  # Pasta com o rclone e a configuração da nuvem (criada pelo nuvem-configurar.ps1).
  [string]$PastaNuvem = 'C:\ProducaoMoveleira\nuvem',
  [int]$ManterDiasNuvem = 30,
  # Não envia para a nuvem desta vez (o atualizar.ps1 usa, para não demorar).
  [switch]$SemNuvem
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'nuvem-comum.ps1')
New-Item -ItemType Directory -Force -Path $Destino | Out-Null
$inicio = Get-Date
try {
$Api = (Resolve-Path (Join-Path $PSScriptRoot '..\..\apps\api')).Path
$linha = Get-Content (Join-Path $Api '.env') | Where-Object { $_ -match '^\s*DATABASE_URL\s*=' } | Select-Object -First 1
if ($linha -notmatch 'postgresql://([^:]+):([^@]+)@([^:/]+):(\d+)/([^"?\s]+)') { throw 'DATABASE_URL não encontrada em apps\api\.env' }
$usuario, $senha, $hostPg, $porta, $banco = $Matches[1], $Matches[2], $Matches[3], $Matches[4], $Matches[5]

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
# Arquivos enviados ao sistema: cópia incremental (robocopy só copia o que mudou; apagados no sistema ficam no backup).
if (Test-Path $Arquivos) {
  foreach ($pasta in @($Destino, $CopiaExtra) | Where-Object { $_ }) {
    & robocopy $Arquivos (Join-Path $pasta 'arquivos') /E /XD tmp /R:1 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { Write-Warning "Cópia dos arquivos para $pasta falhou (robocopy $LASTEXITCODE)" }
  }
  $global:LASTEXITCODE = 0
}
Write-Host "Backup gravado: $arquivo"
Gravar-Status (Join-Path $Destino 'backup-status.json') @{ ok = $true; em = (Get-Date).ToString('o'); inicio = $inicio.ToString('o'); arquivo = (Split-Path $arquivo -Leaf); tamanho = (Get-Item $arquivo).Length }
} catch {
  Gravar-Status (Join-Path $Destino 'backup-status.json') @{ ok = $false; em = (Get-Date).ToString('o'); erro = "$($_.Exception.Message)" }
  throw
}

# --- Cópia na nuvem (só se o nuvem-configurar.ps1 já foi rodado) ---------------------------
if ($SemNuvem) {
  Write-Host 'Cópia na nuvem pulada desta vez (-SemNuvem).'
} elseif (Test-Path (Join-Path $PastaNuvem 'rclone.conf')) {
  Enviar-Para-Nuvem -PastaNuvem $PastaNuvem -Dump $arquivo -Arquivos $Arquivos -Destino $Destino -ManterDias $ManterDiasNuvem
} else {
  Write-Host 'Cópia na nuvem ainda não configurada (ver docs\COPIA-NA-NUVEM.md).' -ForegroundColor Yellow
}
