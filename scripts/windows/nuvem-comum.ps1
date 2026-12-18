<#
  Funções da cópia na nuvem (Cloudflare R2 com rclone). Usado por backup.ps1,
  nuvem-configurar.ps1 e restaurar-da-nuvem.ps1. Não precisa ser rodado sozinho.
#>

function Gravar-Status([string]$Caminho, [hashtable]$Dados) {
  # JSON sem BOM, para o sistema (Node) ler sem problema.
  $json = ($Dados | ConvertTo-Json -Depth 4)
  [System.IO.File]::WriteAllText($Caminho, $json, (New-Object System.Text.UTF8Encoding $false))
}

function Ler-Nuvem([string]$PastaNuvem) {
  $cfg = Join-Path $PastaNuvem 'nuvem.json'
  if (-not (Test-Path $cfg)) { throw "Cópia na nuvem não configurada: falta $cfg. Rode o nuvem-configurar.ps1." }
  $n = Get-Content $cfg -Raw | ConvertFrom-Json
  return @{
    Rclone = Join-Path $PastaNuvem 'rclone.exe'
    Conf   = Join-Path $PastaNuvem 'rclone.conf'
    Log    = Join-Path $PastaNuvem 'rclone.log'
    Bucket = [string]$n.bucket
    Limite = [string]$n.limiteBanda
  }
}

# Roda o rclone com a configuração da nuvem. Devolve a saída (texto). Lança erro se o rclone falhar.
# -Rapido: desiste logo (usado no teste de conexão, para mostrar o erro na hora em vez de tentar por minutos).
function Rclone([hashtable]$N, [string[]]$Argumentos, [switch]$Silencioso, [switch]$Rapido) {
  $base = @('--config', $N.Conf, '--log-file', $N.Log, '--log-level', 'NOTICE')
  if ($Rapido) { $base += @('--retries', '1', '--low-level-retries', '1', '--contimeout', '20s', '--timeout', '60s') }
  else { $base += @('--retries', '5', '--low-level-retries', '20') }
  if ($N.Limite) { $base += @('--bwlimit', $N.Limite) }
  # O rclone escreve os avisos no rclone.log; aqui só lemos a saída normal.
  $eap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { $saida = & $N.Rclone @Argumentos @base } finally { $ErrorActionPreference = $eap }
  if ($LASTEXITCODE -ne 0) {
    $ultimas = (Get-Content $N.Log -Tail 5 -ErrorAction SilentlyContinue) -join ' | '
    throw "rclone $($Argumentos[0]) falhou (código $LASTEXITCODE). $ultimas"
  }
  if (-not $Silencioso) { return ($saida | Out-String) }
}

# Envia o backup do banco e os arquivos novos. Nunca lança erro: grava o resultado em nuvem-status.json.
function Enviar-Para-Nuvem([string]$PastaNuvem, [string]$Dump, [string]$Arquivos, [string]$Destino, [int]$ManterDias = 30) {
  $status = Join-Path $Destino 'nuvem-status.json'
  $inicio = Get-Date
  try {
    $N = Ler-Nuvem $PastaNuvem
    $alvo = "nuvem:$($N.Bucket)"
    $nome = Split-Path $Dump -Leaf
    Write-Host "==> Enviando o banco para a nuvem ($($N.Bucket))" -ForegroundColor Cyan
    Rclone $N @('copyto', $Dump, "$alvo/banco/$nome") -Silencioso
    # Uma cópia por mês fica guardada por mais tempo (13 meses).
    $mes = (Get-Date).ToString('yyyy-MM')
    $mensais = @()
    try { $mensais = (Rclone $N @('lsf', "$alvo/banco-mensal")) -split "`r?`n" } catch { }  # pasta ainda não existe
    if (-not ($mensais | Where-Object { $_.StartsWith("producao_$mes-") })) { Rclone $N @('copyto', $Dump, "$alvo/banco-mensal/$nome") -Silencioso }

    $arqOk = $true; $arqErro = ''
    if (Test-Path $Arquivos) {
      Write-Host '==> Enviando os arquivos novos (fotos, vídeos, PDFs)' -ForegroundColor Cyan
      # Regra num arquivo (e não na linha de comando) para o asterisco não ser trocado por nomes de arquivos.
      $filtro = Join-Path $PastaNuvem 'filtro-arquivos.txt'
      [System.IO.File]::WriteAllText($filtro, "- /tmp/**`n", (New-Object System.Text.UTF8Encoding $false))
      try { Rclone $N @('copy', $Arquivos, "$alvo/arquivos", '--filter-from', $filtro, '--transfers', '4') -Silencioso }
      catch { $arqOk = $false; $arqErro = "$($_.Exception.Message)" }
    }
    # Apaga da nuvem os backups diários antigos (só depois de enviar o de hoje).
    Rclone $N @('delete', "$alvo/banco", '--min-age', "$($ManterDias)d") -Silencioso
    Rclone $N @('delete', "$alvo/banco-mensal", '--min-age', '400d') -Silencioso
    $tam = $null
    try { $tam = (Rclone $N @('size', $alvo, '--json')) | ConvertFrom-Json } catch { }
    Gravar-Status $status @{
      ok = $arqOk; em = (Get-Date).ToString('o'); inicio = $inicio.ToString('o'); bucket = $N.Bucket
      arquivo = $nome; tamanho = (Get-Item $Dump).Length
      arquivosOk = $arqOk; erro = $(if ($arqOk) { '' } else { "Banco enviado, mas os arquivos falharam: $arqErro" })
      nuvemBytes = $(if ($tam) { [int64]$tam.bytes } else { $null }); nuvemItens = $(if ($tam) { [int64]$tam.count } else { $null })
    }
    if ($arqOk) { Write-Host 'Cópia na nuvem concluída.' -ForegroundColor Green } else { Write-Warning "Arquivos não foram para a nuvem: $arqErro" }
  } catch {
    Gravar-Status $status @{ ok = $false; em = (Get-Date).ToString('o'); inicio = $inicio.ToString('o'); erro = "$($_.Exception.Message)" }
    Write-Warning "A cópia na nuvem falhou: $($_.Exception.Message)"
  }
}
