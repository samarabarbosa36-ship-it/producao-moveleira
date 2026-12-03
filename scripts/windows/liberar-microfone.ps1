<#
  Libera o microfone do navegador para o sistema (gravar áudio nos chamados).

  Por quê: Chrome e Edge só deixam um site usar o microfone se ele estiver em HTTPS.
  O sistema roda em http://SRV-ZYPHER:3000 (rede interna), então o navegador bloqueia.
  Este script grava uma política do Windows dizendo ao Chrome e ao Edge que este
  endereço é confiável. Só vale para o endereço do sistema, nada mais muda.

  Rode UMA VEZ em cada computador que vai gravar áudio (não precisa no servidor,
  a não ser que alguém use o sistema lá):
    PowerShell como Administrador, na pasta do sistema ou onde estiver o script:
    powershell -ExecutionPolicy Bypass -File .\liberar-microfone.ps1

  Se o pessoal também abre o sistema pelo IP, informe os endereços:
    powershell -ExecutionPolicy Bypass -File .\liberar-microfone.ps1 -Enderecos 'http://SRV-ZYPHER:3000','http://192.168.0.10:3000'

  Para desfazer: rode com -Remover.
#>
param(
  [string[]]$Enderecos = @('http://SRV-ZYPHER:3000'),
  [switch]$Remover
)
$ErrorActionPreference = 'Stop'

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { throw 'Abra o PowerShell como Administrador (botão direito > Executar como administrador) e rode de novo.' }

$Enderecos = $Enderecos | ForEach-Object { $_.Trim().TrimEnd('/').ToLower() } | Where-Object { $_ }
$chaves = @(
  'HKLM:\SOFTWARE\Policies\Google\Chrome\OverrideSecurityRestrictionsOnInsecureOrigin',
  'HKLM:\SOFTWARE\Policies\Microsoft\Edge\OverrideSecurityRestrictionsOnInsecureOrigin'
)

foreach ($chave in $chaves) {
  if (-not (Test-Path $chave)) {
    if ($Remover) { continue }
    New-Item -Path $chave -Force | Out-Null
  }
  # A lista pode já ter outros endereços (de outros sistemas): só acrescenta ou tira os nossos.
  $item = Get-Item $chave
  $atuais = @{}
  foreach ($n in $item.GetValueNames()) { $atuais[$n] = [string]$item.GetValue($n) }
  if ($Remover) {
    foreach ($n in @($atuais.Keys)) {
      if ($Enderecos -contains $atuais[$n].TrimEnd('/').ToLower()) { Remove-ItemProperty -Path $chave -Name $n }
    }
  } else {
    foreach ($e in $Enderecos) {
      if ($atuais.Values | Where-Object { $_.TrimEnd('/').ToLower() -eq $e }) { continue }
      $i = 1
      while ($atuais.ContainsKey([string]$i)) { $i++ }
      New-ItemProperty -Path $chave -Name ([string]$i) -Value $e -PropertyType String -Force | Out-Null
      $atuais[[string]$i] = $e
    }
  }
}

if ($Remover) {
  Write-Host 'Liberação removida.' -ForegroundColor Green
} else {
  Write-Host ("Microfone liberado para: " + ($Enderecos -join ', ')) -ForegroundColor Green
}
Write-Host 'Feche TODAS as janelas do Chrome/Edge e abra de novo para valer.' -ForegroundColor Yellow
Write-Host 'Para conferir: abra edge://policy ou chrome://policy e procure OverrideSecurityRestrictionsOnInsecureOrigin.'
