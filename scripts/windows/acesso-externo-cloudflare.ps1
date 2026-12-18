<#
  Link oficial do sistema na internet (ex.: https://sistema.suaempresa.com.br) pela Cloudflare.
  Funciona em qualquer celular ou computador, sem instalar nada, com HTTPS (cadeado).
  O servidor NÃO abre porta no roteador: ele mesmo liga para a Cloudflare (túnel de saída).

  Antes de rodar, siga o passo a passo em docs\ACESSO-EXTERNO.md (registrar o domínio, colocar
  na Cloudflare e criar o túnel). No fim da criação do túnel a Cloudflare mostra um comando com um
  código longo (o "token"). Copie SÓ o código (começa com eyJ...) e rode, no PowerShell como Administrador,
  na pasta C:\ProducaoMoveleira\app:

    powershell -ExecutionPolicy Bypass -File .\scripts\windows\acesso-externo-cloudflare.ps1 -Token 'eyJ...'

  O token é como uma senha do túnel: não mande por WhatsApp, e-mail ou chat.

  O que o script faz:
    1. baixa e instala o cloudflared (programa oficial da Cloudflare), se ainda não estiver instalado;
    2. instala o túnel como serviço do Windows (liga sozinho quando o servidor reinicia);
    3. confere se o sistema responde em http://localhost:3000.

  Se o servidor não conseguir baixar o instalador, baixe cloudflared-windows-amd64.msi em
  https://github.com/cloudflare/cloudflared/releases/latest e rode com -Msi 'C:\caminho\cloudflared-windows-amd64.msi'.

  Para desligar o link da internet: rode com -Desligar (na fábrica continua tudo igual).
#>
param(
  [string]$Token = '',
  [string]$Msi = '',
  [int]$Porta = 3000,
  [switch]$Desligar
)
$ErrorActionPreference = 'Stop'

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { throw 'Abra o PowerShell como Administrador (botão direito > Executar como administrador) e rode de novo.' }

function Achar-Cloudflared {
  $lista = @(
    (Join-Path ${env:ProgramFiles(x86)} 'cloudflared\cloudflared.exe'),
    (Join-Path $env:ProgramFiles 'cloudflared\cloudflared.exe')
  )
  foreach ($p in $lista) { if ($p -and (Test-Path $p)) { return $p } }
  $cmd = Get-Command cloudflared.exe -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  return $null
}

$Exe = Achar-Cloudflared

if ($Desligar) {
  if (-not $Exe) { Write-Host 'O cloudflared não está instalado. Nada a desligar.'; exit 0 }
  & $Exe service uninstall
  Write-Host 'Link da internet desligado. Na fábrica continua tudo igual (http://SRV-ZYPHER:3000).' -ForegroundColor Green
  exit 0
}

$Token = $Token.Trim().Trim("'").Trim('"')
if ($Token -match '--token\s+(\S+)') { $Token = $Matches[1] }
if ($Token -match 'service install\s+(\S+)') { $Token = $Matches[1] }
if (-not $Token -or $Token.Length -lt 50) {
  throw 'Falta o código do túnel. Rode com -Token ''eyJ...'' (o código que a Cloudflare mostra ao criar o túnel; veja docs\ACESSO-EXTERNO.md).'
}

# 1. Instalar o cloudflared
if (-not $Exe) {
  if (-not $Msi) {
    Write-Host '==> Baixando o cloudflared (Cloudflare)' -ForegroundColor Cyan
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $Msi = Join-Path $env:TEMP 'cloudflared-windows-amd64.msi'
    Invoke-WebRequest -UseBasicParsing 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.msi' -OutFile $Msi
  }
  if (-not (Test-Path $Msi)) { throw "Instalador não encontrado: $Msi" }
  Write-Host '==> Instalando o cloudflared' -ForegroundColor Cyan
  $p = Start-Process msiexec.exe -ArgumentList @('/i', "`"$Msi`"", '/qn', '/norestart') -Wait -PassThru
  if ($p.ExitCode -ne 0 -and $p.ExitCode -ne 3010) { throw "A instalação do cloudflared falhou (código $($p.ExitCode))." }
  $Exe = Achar-Cloudflared
  if (-not $Exe) { throw 'O cloudflared foi instalado, mas não achei o cloudflared.exe. Feche e abra o PowerShell e rode de novo.' }
}
Write-Host "cloudflared: $(& $Exe --version)"

# 2. Serviço do Windows com o túnel (se já existir, troca pelo token novo)
$svc = Get-Service -Name 'cloudflared' -ErrorAction SilentlyContinue
if ($svc) {
  Write-Host '==> Já existia um túnel instalado: trocando pelo novo' -ForegroundColor Cyan
  & $Exe service uninstall | Out-Null
  Start-Sleep -Seconds 3
}
Write-Host '==> Instalando o túnel como serviço do Windows' -ForegroundColor Cyan
& $Exe service install $Token
if ($LASTEXITCODE -ne 0) { throw 'Não consegui instalar o túnel. Confira se copiou o código inteiro.' }
Start-Sleep -Seconds 5
$svc = Get-Service -Name 'cloudflared' -ErrorAction SilentlyContinue
if (-not $svc -or $svc.Status -ne 'Running') {
  Start-Service cloudflared -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 3
  $svc = Get-Service -Name 'cloudflared' -ErrorAction SilentlyContinue
}
if (-not $svc -or $svc.Status -ne 'Running') { throw 'O serviço cloudflared não ficou ligado. Veja em services.msc > Cloudflared.' }
Set-Service cloudflared -StartupType Automatic

# 3. O sistema responde aqui dentro?
try {
  $r = Invoke-WebRequest -UseBasicParsing "http://localhost:$Porta/" -TimeoutSec 10
  Write-Host "Sistema respondendo em http://localhost:$Porta (código $($r.StatusCode))."
} catch {
  Write-Host "ATENÇÃO: o sistema não respondeu em http://localhost:$Porta. Confira se o serviço do sistema está ligado." -ForegroundColor Yellow
}

Write-Host ''
Write-Host 'Pronto! O túnel está ligado.' -ForegroundColor Green
Write-Host 'Falta só conferir na Cloudflare (Zero Trust > Networks > Tunnels) que o túnel aparece como HEALTHY'
Write-Host "e que o endereço público aponta para http://localhost:$Porta. Depois abra o seu link no celular, no 4G."
