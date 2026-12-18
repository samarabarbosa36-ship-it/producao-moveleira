<#
  Traz de volta da nuvem (Cloudflare R2) o backup do banco e os arquivos do sistema.
  Use quando o servidor quebrar, for trocado ou para conferir uma cópia antiga.

  1) Só baixar o backup mais novo (não mexe no sistema):
       powershell -ExecutionPolicy Bypass -File .\scripts\windows\restaurar-da-nuvem.ps1

  2) Ver a lista de backups na nuvem:
       ... restaurar-da-nuvem.ps1 -Listar

  3) Colocar o backup no sistema (APAGA os dados atuais e põe os do backup):
       ... restaurar-da-nuvem.ps1 -AplicarNoBanco
     ou um backup específico:
       ... restaurar-da-nuvem.ps1 -Arquivo 'producao_2026-12-18_2300.dump' -AplicarNoBanco

  Servidor novo: instale o sistema (instalar.ps1), rode o nuvem-configurar.ps1 com -SemEnviarAgora
  e depois este script com -AplicarNoBanco. Passo a passo em docs\COPIA-NA-NUVEM.md.
#>
param(
  [string]$Arquivo = '',
  [switch]$Listar,
  [switch]$AplicarNoBanco,
  [switch]$SemArquivos,
  [string]$Pasta = 'C:\ProducaoMoveleira\restauracao',
  [string]$PastaNuvem = 'C:\ProducaoMoveleira\nuvem',
  [string]$Arquivos = 'C:\ProducaoMoveleira\arquivos',
  [string]$PgBin = 'C:\Program Files\PostgreSQL\16\bin',
  [string]$PastaBackup = 'C:\ProducaoMoveleira\backups'
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'nuvem-comum.ps1')
function Passo([string]$t) { Write-Host "`n==> $t" -ForegroundColor Cyan }

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { throw 'Abra o PowerShell como Administrador e rode de novo.' }
$N = Ler-Nuvem $PastaNuvem
$alvo = "nuvem:$($N.Bucket)"

# Lista dos backups (diários e mensais), do mais novo para o mais velho.
$linhas = @()
foreach ($sub in 'banco', 'banco-mensal') {
  $txt = ''
  try { $txt = Rclone $N @('lsf', "$alvo/$sub", '--format', 'pst', '--separator', ';') } catch { }  # pasta pode não existir
  foreach ($l in ($txt -split "`r?`n" | Where-Object { $_ -match '^producao_.*\.dump;' })) {
    $p = $l.Split(';')
    $linhas += [pscustomobject]@{ Nome = $p[0]; MB = [math]::Round([int64]$p[1] / 1MB, 1); Data = $p[2]; Pasta = $sub }
  }
}
$linhas = $linhas | Sort-Object Nome -Descending -Unique
if (-not $linhas) { throw "Nenhum backup encontrado no bucket '$($N.Bucket)'." }

if ($Listar) {
  Write-Host "Backups no bucket '$($N.Bucket)' (o mais novo primeiro):"
  foreach ($b in $linhas) { Write-Host ('  {0,-34} {1,8} MB   {2}' -f $b.Nome, $b.MB, $(if ($b.Pasta -eq 'banco-mensal') { 'mensal' } else { 'diário' })) }
  exit 0
}

$escolhido = if ($Arquivo) { $linhas | Where-Object { $_.Nome -eq $Arquivo } | Select-Object -First 1 } else { $linhas | Select-Object -First 1 }
if (-not $escolhido) { throw "Backup '$Arquivo' não está na nuvem. Use -Listar para ver os nomes." }

Passo "Baixando $($escolhido.Nome) ($($escolhido.MB) MB) para $Pasta"
New-Item -ItemType Directory -Force -Path $Pasta | Out-Null
$local = Join-Path $Pasta $escolhido.Nome
Rclone $N @('copyto', "$alvo/$($escolhido.Pasta)/$($escolhido.Nome)", $local) -Silencioso
Write-Host "Baixado: $local" -ForegroundColor Green

if (-not $AplicarNoBanco) {
  Write-Host "`nNada foi mudado no sistema. Para colocar este backup no sistema, rode de novo com -AplicarNoBanco."
  exit 0
}

Write-Host "`nATENÇÃO: os dados atuais do sistema serão SUBSTITUÍDOS pelos do backup $($escolhido.Nome)." -ForegroundColor Yellow
$resp = Read-Host 'Para continuar, digite RESTAURAR'
if ($resp -ne 'RESTAURAR') { Write-Host 'Cancelado. Nada foi mudado.'; exit 0 }

$Api = (Resolve-Path (Join-Path $PSScriptRoot '..\..\apps\api')).Path
$linha = Get-Content (Join-Path $Api '.env') | Where-Object { $_ -match '^\s*DATABASE_URL\s*=' } | Select-Object -First 1
if ($linha -notmatch 'postgresql://([^:]+):([^@]+)@([^:/]+):(\d+)/([^"?\s]+)') { throw 'DATABASE_URL não encontrada em apps\api\.env' }
$usuario, $senha, $hostPg, $porta, $banco = $Matches[1], $Matches[2], $Matches[3], $Matches[4], $Matches[5]

Passo 'Guardando uma cópia dos dados de agora (por segurança)'
& (Join-Path $PSScriptRoot 'backup.ps1') -PgBin $PgBin -Destino $PastaBackup -SemNuvem

Passo 'Parando o sistema'
Stop-ScheduledTask -TaskName 'ProducaoMoveleira' -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*dist\main.js*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force }

Passo 'Colocando o backup no banco'
$env:PGPASSWORD = $senha
try {
  & (Join-Path $PgBin 'pg_restore.exe') -h $hostPg -p $porta -U $usuario -d $banco --clean --if-exists --no-owner --no-privileges $local
  $codigo = $LASTEXITCODE
} finally { Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue }
if ($codigo -ne 0) { Write-Warning "O pg_restore terminou com avisos (código $codigo). Confira as mensagens acima." }

if (-not $SemArquivos) {
  Passo "Trazendo os arquivos (fotos, vídeos, PDFs) para $Arquivos"
  New-Item -ItemType Directory -Force -Path $Arquivos | Out-Null
  Rclone $N @('copy', "$alvo/arquivos", $Arquivos, '--transfers', '4') -Silencioso
}

Passo 'Ligando o sistema'
Start-ScheduledTask -TaskName 'ProducaoMoveleira'
Write-Host "`nRestauração concluída com o backup $($escolhido.Nome). Abra o sistema e confira." -ForegroundColor Green
Write-Host 'Se precisar voltar como estava antes, o backup de agora está em' $PastaBackup
