<#
  Libera o acesso ao sistema de fora da fábrica (celular no 4G, casa) usando o Tailscale,
  uma rede privada: só os aparelhos que você autorizar conseguem entrar. Nada fica aberto na internet.

  O que o script faz no servidor:
    1. instala o Tailscale (se ainda não estiver instalado);
    2. conecta o servidor à sua conta do Tailscale (abre o navegador para você entrar);
    3. deixa o Tailscale ligado mesmo sem ninguém logado no Windows (modo "unattended");
    4. publica o sistema em HTTPS, num endereço do tipo https://srv-zypher.xxxx.ts.net
       (com HTTPS o microfone dos chamados funciona sem o liberar-microfone.ps1).

  Uso (PowerShell como Administrador, na pasta raiz do sistema):
    powershell -ExecutionPolicy Bypass -File .\scripts\windows\acesso-externo-tailscale.ps1

  Se o servidor não conseguir baixar o instalador, baixe o .msi em https://pkgs.tailscale.com/stable/#windows
  (versão amd64) e informe o caminho:
    powershell -ExecutionPolicy Bypass -File .\scripts\windows\acesso-externo-tailscale.ps1 -Msi 'C:\Users\...\tailscale-setup-x.y.z-amd64.msi'

  Para desligar o acesso externo: rode com -Desligar (o Tailscale continua instalado, só para de publicar o sistema).
#>
param(
  [int]$Porta = 3000,
  [string]$Msi = '',
  [switch]$Desligar
)
$ErrorActionPreference = 'Stop'

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { throw 'Abra o PowerShell como Administrador (botão direito > Executar como administrador) e rode de novo.' }

$Exe = Join-Path $env:ProgramFiles 'Tailscale\tailscale.exe'

function Ts {
  & $Exe @args
  if ($LASTEXITCODE -ne 0) { throw "O comando 'tailscale $($args -join ' ')' falhou. Veja a mensagem acima." }
}

if ($Desligar) {
  if (-not (Test-Path $Exe)) { Write-Host 'O Tailscale não está instalado. Nada a desligar.'; exit 0 }
  Ts serve reset
  Write-Host 'Acesso externo desligado. Na fábrica continua tudo igual (http://SRV-ZYPHER:3000).' -ForegroundColor Green
  exit 0
}

# 1. Instalar
if (-not (Test-Path $Exe)) {
  if (-not $Msi) {
    Write-Host '==> Baixando o instalador do Tailscale' -ForegroundColor Cyan
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $nome = $null
    try {
      $info = Invoke-RestMethod -UseBasicParsing 'https://pkgs.tailscale.com/stable/?mode=json'
      if ($info.MSIs -and $info.MSIs.amd64) { $nome = [string]$info.MSIs.amd64 }
    } catch { }
    if (-not $nome) {
      $html = (Invoke-WebRequest -UseBasicParsing 'https://pkgs.tailscale.com/stable/').Content
      $m = [regex]::Matches($html, 'tailscale-setup-[0-9.]+-amd64\.msi') | Select-Object -Last 1
      if ($m) { $nome = $m.Value }
    }
    if (-not $nome) { throw 'Não achei o instalador. Baixe o .msi (amd64) em https://pkgs.tailscale.com/stable/#windows e rode de novo com -Msi <caminho>.' }
    $Msi = Join-Path $env:TEMP $nome
    Invoke-WebRequest -UseBasicParsing "https://pkgs.tailscale.com/stable/$nome" -OutFile $Msi
  }
  if (-not (Test-Path $Msi)) { throw "Arquivo não encontrado: $Msi" }
  Write-Host "==> Instalando o Tailscale ($([IO.Path]::GetFileName($Msi)))" -ForegroundColor Cyan
  $p = Start-Process msiexec.exe -ArgumentList @('/i', "`"$Msi`"", '/quiet', '/norestart', 'TS_NOLAUNCH=yes', 'TS_UNATTENDEDMODE=always') -Wait -PassThru
  if ($p.ExitCode -ne 0 -and $p.ExitCode -ne 3010) { throw "A instalação do Tailscale falhou (código $($p.ExitCode))." }
  for ($i = 0; $i -lt 30 -and -not (Test-Path $Exe); $i++) { Start-Sleep -Seconds 1 }
  if (-not (Test-Path $Exe)) { throw "Tailscale instalado, mas não achei $Exe." }
} else {
  Write-Host '==> Tailscale já instalado' -ForegroundColor Cyan
}
Set-Service -Name Tailscale -StartupType Automatic -ErrorAction SilentlyContinue
Start-Service -Name Tailscale -ErrorAction SilentlyContinue

# 2. Conectar à conta (se ainda não estiver conectado)
$estado = $null
for ($i = 0; $i -lt 15; $i++) {
  try { $estado = (& $Exe status --json 2>$null | Out-String | ConvertFrom-Json).BackendState } catch { }
  if ($estado -and $estado -ne 'NoState') { break }
  Start-Sleep -Seconds 1
}
if ($estado -ne 'Running') {
  Write-Host ''
  Write-Host '==> Conectando o servidor à sua conta do Tailscale' -ForegroundColor Cyan
  Write-Host '    Vai aparecer um link abaixo (ou abrir o navegador). Abra o link, entre com a MESMA conta' -ForegroundColor Yellow
  Write-Host '    que vai usar nos celulares (ex.: o Google da empresa) e clique em Connect.' -ForegroundColor Yellow
  Write-Host '    O script continua sozinho quando você terminar.' -ForegroundColor Yellow
  Ts up --unattended=true
}

# 3. Ligado mesmo sem ninguém logado no Windows
Ts set --unattended=true

# 4. Publicar o sistema em HTTPS dentro da rede do Tailscale
Write-Host ''
Write-Host "==> Publicando o sistema (porta $Porta) em HTTPS" -ForegroundColor Cyan
Write-Host '    Se aparecer um link pedindo para ativar "Serve" ou "HTTPS", abra o link, clique em Enable' -ForegroundColor Yellow
Write-Host '    e espere: o script continua sozinho.' -ForegroundColor Yellow
Ts serve --bg $Porta

$dns = $null
try { $dns = ((& $Exe status --json | Out-String | ConvertFrom-Json).Self.DNSName).TrimEnd('.') } catch { }
$url = if ($dns) { "https://$dns" } else { '(rode: tailscale serve status)' }

Write-Host ''
Write-Host 'Pronto! Endereço do sistema fora da fábrica:' -ForegroundColor Green
Write-Host "    $url" -ForegroundColor Green
Write-Host ''
Write-Host 'Nos celulares: instale o app Tailscale, entre com a mesma conta, ligue o botão e abra o endereço acima.'
Write-Host 'Importante: no painel do Tailscale (login.tailscale.com > Machines), clique nos "..." do servidor'
Write-Host 'e escolha "Disable key expiry". Sem isso o servidor desconecta sozinho depois de alguns meses.'
