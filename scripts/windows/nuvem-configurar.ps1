<#
  Liga a cópia de segurança na nuvem (Cloudflare R2). Rode UMA vez, no PowerShell como Administrador,
  na pasta C:\ProducaoMoveleira\app, com os dados que a Cloudflare mostra (passo a passo em docs\COPIA-NA-NUVEM.md):

    powershell -ExecutionPolicy Bypass -File .\scripts\windows\nuvem-configurar.ps1 `
      -ContaId 'xxxxxxxx' -ChaveId 'xxxxxxxx' -ChaveSecreta 'xxxxxxxx' -Bucket 'paracatu-backup'

  Depois disso, o backup de todo dia (23:00) também manda para a nuvem:
    - o banco inteiro (guarda os últimos 30 dias + 1 por mês durante 13 meses);
    - os arquivos enviados ao sistema (fotos, vídeos, PDFs), só o que é novo.

  A chave secreta é como uma senha: não mande por WhatsApp, e-mail ou chat.
  Ela fica guardada em C:\ProducaoMoveleira\nuvem, que só administradores conseguem abrir.

  Opções:
    -LimiteBanda '2M'   limita o envio a 2 MB/s (para não pesar a internet; vazio = sem limite)
    -SemEnviarAgora     só configura e testa, sem rodar o backup agora (use num servidor NOVO, antes de restaurar)
    -RcloneZip 'C:\...\rclone-...-windows-amd64.zip'  se o servidor não conseguir baixar o rclone sozinho
#>
param(
  [Parameter(Mandatory = $true)][string]$ContaId,
  [Parameter(Mandatory = $true)][string]$ChaveId,
  [Parameter(Mandatory = $true)][string]$ChaveSecreta,
  [string]$Bucket = 'paracatu-backup',
  [string]$LimiteBanda = '',
  [string]$Pasta = 'C:\ProducaoMoveleira\nuvem',
  [string]$RcloneZip = '',
  [string]$PgBin = 'C:\Program Files\PostgreSQL\16\bin',
  [string]$PastaBackup = 'C:\ProducaoMoveleira\backups',
  [switch]$SemEnviarAgora
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'nuvem-comum.ps1')
function Passo([string]$t) { Write-Host "`n==> $t" -ForegroundColor Cyan }

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { throw 'Abra o PowerShell como Administrador (botão direito > Executar como administrador) e rode de novo.' }

# Aceita o ID da conta puro ou o endereço inteiro (https://<id>.r2.cloudflarestorage.com).
$ContaId = $ContaId.Trim().Trim("'").Trim('"')
if ($ContaId -match '([0-9a-fA-F]{32})') { $ContaId = $Matches[1].ToLower() } else { throw 'O ID da conta tem 32 letras e números (aparece na página do R2, em "Account Details").' }
$ChaveId = $ChaveId.Trim().Trim("'").Trim('"')
$ChaveSecreta = $ChaveSecreta.Trim().Trim("'").Trim('"')
if ($ChaveId.ToLower() -eq $ContaId) {
  throw 'O ID da conta e o Access Key ID estão iguais. O -ContaId é o "Account ID" que aparece em R2 > Account Details (não é o Access Key ID da chave).'
}
$Bucket = $Bucket.Trim().ToLower()
if ($Bucket -notmatch '^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$') { throw "Nome do bucket inválido: '$Bucket' (só letras minúsculas, números e hífen)." }

Passo "Preparando a pasta $Pasta (só administradores)"
New-Item -ItemType Directory -Force -Path $Pasta | Out-Null
# S-1-5-32-544 = Administradores, S-1-5-18 = SISTEMA (o backup agendado roda como SISTEMA).
& icacls $Pasta /inheritance:r /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Não consegui proteger a pasta (icacls).' }

$exe = Join-Path $Pasta 'rclone.exe'
if (-not (Test-Path $exe)) {
  Passo 'Baixando o rclone (programa gratuito que envia os arquivos para a nuvem)'
  $tmp = Join-Path $env:TEMP ("rclone_" + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Force -Path $tmp | Out-Null
  try {
    $zip = $RcloneZip
    if (-not $zip) {
      [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
      $rel = Invoke-RestMethod -Uri 'https://api.github.com/repos/rclone/rclone/releases/latest' -Headers @{ 'User-Agent' = 'producao-moveleira' }
      $asset = $rel.assets | Where-Object { $_.name -like 'rclone-*-windows-amd64.zip' } | Select-Object -First 1
      if (-not $asset) { throw 'Não achei o rclone para Windows na página de versões.' }
      $zip = Join-Path $tmp $asset.name
      Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $zip -UseBasicParsing
      Write-Host "Versão: $($rel.tag_name)"
    }
    Expand-Archive -Path $zip -DestinationPath $tmp -Force
    $achado = Get-ChildItem $tmp -Recurse -Filter 'rclone.exe' | Select-Object -First 1
    if (-not $achado) { throw 'O ZIP não tem o rclone.exe.' }
    Copy-Item $achado.FullName $exe
  } finally { Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue }
}

Passo 'Gravando a configuração'
$conf = @"
[nuvem]
type = s3
provider = Cloudflare
access_key_id = $ChaveId
secret_access_key = $ChaveSecreta
endpoint = https://$ContaId.r2.cloudflarestorage.com
acl = private
no_check_bucket = true
"@
[System.IO.File]::WriteAllText((Join-Path $Pasta 'rclone.conf'), $conf, (New-Object System.Text.UTF8Encoding $false))
Gravar-Status (Join-Path $Pasta 'nuvem.json') @{ bucket = $Bucket; limiteBanda = $LimiteBanda; contaId = $ContaId; configuradoEm = (Get-Date).ToString('o') }

Passo 'Testando a conexão com a nuvem'
$N = Ler-Nuvem $Pasta
$teste = Join-Path $env:TEMP 'pm-teste-nuvem.txt'
"Teste da Produção Moveleira em $(Get-Date -Format 'dd/MM/yyyy HH:mm')" | Set-Content $teste
try {
  Rclone $N @('copyto', $teste, "nuvem:$Bucket/teste/conexao.txt") -Silencioso -Rapido
  $lista = Rclone $N @('lsf', "nuvem:$Bucket/teste") -Rapido
  if ($lista -notmatch 'conexao.txt') { throw 'O arquivo de teste não apareceu na nuvem.' }
  Rclone $N @('deletefile', "nuvem:$Bucket/teste/conexao.txt") -Silencioso -Rapido
} catch {
  Write-Host "`nA nuvem recusou. Confira:" -ForegroundColor Red
  Write-Host "  - o ID da conta ($ContaId) é o Account ID de R2 > Account Details (começa igual ao endereço do S3 API);"
  Write-Host '    se o erro fala em "tls" ou "handshake", quase sempre é o ID da conta trocado;'
  Write-Host "  - o bucket '$Bucket' existe (R2 > Buckets) e o nome está igual;"
  Write-Host '  - a chave tem permissão "Object Read & Write" para esse bucket;'
  Write-Host '  - o ID da conta, o Access Key ID e o Secret Access Key foram copiados inteiros.'
  throw
} finally { Remove-Item $teste -ErrorAction SilentlyContinue }
Write-Host 'Conexão OK.' -ForegroundColor Green

if ($SemEnviarAgora) {
  Write-Host "`nConfigurado. A primeira cópia vai na próxima vez que o backup rodar (todo dia às 23:00)." -ForegroundColor Green
  exit 0
}
Passo 'Fazendo a primeira cópia agora (a primeira vez pode demorar se houver muitos vídeos)'
& (Join-Path $PSScriptRoot 'backup.ps1') -PgBin $PgBin -Destino $PastaBackup -PastaNuvem $Pasta
$st = Get-Content (Join-Path $PastaBackup 'nuvem-status.json') -Raw | ConvertFrom-Json
if ($st.ok) {
  Write-Host "`nPronto! A cópia na nuvem está ligada. Todo dia às 23:00 o backup vai também para o bucket '$Bucket'." -ForegroundColor Green
  Write-Host 'No sistema: Configurações > Cópia de segurança mostra a última cópia.'
} else {
  Write-Host "`nConfigurado, mas a primeira cópia teve problema: $($st.erro)" -ForegroundColor Yellow
}
