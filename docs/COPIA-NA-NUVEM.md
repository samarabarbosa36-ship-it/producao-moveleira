# Cópia de segurança na nuvem (Cloudflare R2)

Hoje o sistema guarda uma cópia do banco todo dia às 23:00 **no próprio servidor**
(`C:\ProducaoMoveleira\backups`). Se o servidor quebrar, for roubado ou pegar vírus, essa cópia vai junto.
Com a nuvem ligada, a mesma cópia (e as fotos, vídeos e PDFs) também vai para o **Cloudflare R2**,
fora da fábrica.

- **Custo:** grátis até 10 GB guardados. Acima disso, cerca de US$ 0,015 por GB por mês.
  A Cloudflare pede um cartão para ligar o R2, mesmo no plano grátis.
- **O que vai:** o banco inteiro todo dia (guarda os últimos 30 dias + 1 cópia por mês durante 13 meses)
  e os arquivos enviados ao sistema (só o que é novo a cada dia).
- **Onde ver:** no sistema, **Configurações › Cópia de segurança**. Se a cópia parar, aparece um aviso
  vermelho na **Visão geral** para os administradores.

## 1. Criar o espaço na Cloudflare (uma vez, ~10 minutos)

Use a mesma conta da Cloudflare do link oficial.

1. No painel da Cloudflare, menu da esquerda: **Storage & databases › R2 object storage › Overview**.
2. Na primeira vez, ele pede para **ativar o R2** (assinatura com o plano grátis; pede o cartão).
3. Clique em **Create bucket**.
   - Nome: `paracatu-backup`
   - Location: **Automatic** (ou "South America" se aparecer)
   - Clique em **Create bucket**.
4. Volte em **R2 › Overview**. Do lado direito, em **Account Details**, copie o **Account ID**
   (32 letras e números).
5. Ainda em **Account Details**, ao lado de **API Tokens**, clique em **Manage** e depois em
   **Create Account API token** (ou "Create API token").
   - Nome: `backup-servidor`
   - Permissions: **Object Read & Write**
   - Specify bucket(s): **Apply to specific buckets only** → `paracatu-backup`
   - TTL: **Forever**
   - Clique em **Create**.
6. A Cloudflare mostra o **Access Key ID** e o **Secret Access Key**. **Copie os dois na hora**:
   o segredo só aparece uma vez. Não mande por WhatsApp, e-mail ou chat.

## 2. Ligar no servidor (uma vez)

No servidor, abra o **PowerShell como Administrador**, entre na pasta do sistema e rode
(trocando pelos seus dados):

```powershell
cd C:\ProducaoMoveleira\app
powershell -ExecutionPolicy Bypass -File .\scripts\windows\nuvem-configurar.ps1 `
  -ContaId 'COLE_O_ACCOUNT_ID' `
  -ChaveId 'COLE_O_ACCESS_KEY_ID' `
  -ChaveSecreta 'COLE_O_SECRET_ACCESS_KEY' `
  -Bucket 'paracatu-backup'
```

O script:
1. baixa o **rclone** (programa gratuito e conhecido para enviar arquivos para a nuvem);
2. guarda a chave em `C:\ProducaoMoveleira\nuvem` (só administradores abrem essa pasta);
3. testa a conexão com a nuvem;
4. já faz a primeira cópia. A primeira vez pode demorar se houver muitos vídeos; depois só vai o que é novo.

Pronto. Daqui para frente, o backup das 23:00 manda para a nuvem sozinho.

Se a internet da fábrica ficar lenta durante a cópia, rode de novo o mesmo comando com
`-LimiteBanda '2M'` (limita o envio a 2 MB/s).

## 3. Se o servidor quebrar (restaurar)

O que você precisa ter guardado: **o login da Cloudflare**. Com ele dá para criar uma chave nova
(passo 1.5) a qualquer momento.

1. Instale o sistema no computador novo com o `instalar.ps1` (ver `INSTALACAO-WINDOWS.md`).
2. Crie uma chave nova na Cloudflare (passo 1.5) e rode o configurar **sem enviar**:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\windows\nuvem-configurar.ps1 `
     -ContaId '...' -ChaveId '...' -ChaveSecreta '...' -Bucket 'paracatu-backup' -SemEnviarAgora
   ```
3. Veja os backups que estão na nuvem:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\windows\restaurar-da-nuvem.ps1 -Listar
   ```
4. Coloque o mais novo no sistema (ele pede para digitar `RESTAURAR` antes):
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\windows\restaurar-da-nuvem.ps1 -AplicarNoBanco
   ```
   Para um backup específico: `-Arquivo 'producao_2026-12-18_2300.dump' -AplicarNoBanco`.

O restaurar guarda antes uma cópia dos dados de agora, para poder voltar atrás. Depois para o sistema,
coloca o backup no banco, baixa as fotos/vídeos/PDFs e liga o sistema de novo.

Só para conferir uma cópia, sem mexer em nada: rode sem `-AplicarNoBanco`. Ele só baixa o arquivo
para `C:\ProducaoMoveleira\restauracao`.

## Perguntas

- **O atualizar.ps1 manda para a nuvem?** Não. Ele faz só a cópia local antes de atualizar, para não
  demorar. A nuvem fica com o backup das 23:00.
- **Rodar uma cópia na nuvem agora, à mão:**
  `powershell -ExecutionPolicy Bypass -File .\scripts\windows\backup.ps1`
- **Onde ver erros:** `C:\ProducaoMoveleira\backups\nuvem-status.json` e `C:\ProducaoMoveleira\nuvem\rclone.log`
  (ou na tela Configurações › Cópia de segurança).
- **Desligar a nuvem:** apague a pasta `C:\ProducaoMoveleira\nuvem`. A cópia local continua.
