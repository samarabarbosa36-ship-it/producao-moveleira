# Instalação no servidor Windows (Windows Server 2022)

Este guia instala a Produção Moveleira no servidor da fábrica, sem Docker, ao lado do Speedy.
Tempo estimado: 30 a 45 minutos. Precisa de internet no servidor durante a instalação.

> **Importante: o Speedy roda neste servidor.** Nada aqui altera o Speedy, mas o servidor é compartilhado.
> Antes de começar, avise quem dá suporte ao Speedy (Neo Point ou o técnico de vocês) e faça a instalação
> fora do horário de produção. Se o Speedy usar um PostgreSQL próprio, **não use o PostgreSQL dele**:
> instale um separado, como explicado no passo 2.

## 0. Conferir o servidor

Abra o **Gerenciador de Tarefas** → aba **Desempenho** e anote:

- Memória total e quanto o Speedy usa em horário de pico. O sistema novo precisa de cerca de **1 GB livre**
  (Node.js + PostgreSQL para 3 usuários).
- Espaço livre no disco **C:**. Reserve pelo menos **10 GB** (sistema, banco e 30 dias de backup).

Se a memória livre no pico for menor que 1 GB, me avise antes de continuar.

## 1. Instalar o Node.js 22

1. Baixe o instalador **LTS 22.x (Windows x64 .msi)** em https://nodejs.org.
2. Instale com as opções padrão. Na tela "Tools for Native Modules" **não** é preciso marcar nada.
3. Abra um **PowerShell novo** e confira: `node -v` deve mostrar `v22...`.

## 2. Instalar o PostgreSQL 16

Primeiro veja se já existe um PostgreSQL no servidor (por exemplo, usado pelo Speedy):
abra **Serviços** (`services.msc`) e procure por serviços com o nome `postgresql`.

- **Não existe nenhum:** instale normalmente (passos abaixo), porta **5432**.
- **Já existe um (do Speedy ou de outro programa):** instale mesmo assim um PostgreSQL 16 novo e,
  na tela de porta, use **5433**. Assim os dois ficam totalmente separados.

Instalação:

1. Baixe o instalador **PostgreSQL 16 para Windows x86-64** em https://www.postgresql.org/download/windows/
   (link "Download the installer", da EDB).
2. Componentes: deixe **PostgreSQL Server** e **Command Line Tools** marcados. pgAdmin e Stack Builder são opcionais.
3. Defina uma senha para o usuário **postgres** e **guarde em local seguro** (ela é pedida uma única vez pelo instalador do sistema).
4. Porta: 5432 (ou 5433, se já havia outro PostgreSQL).
5. Locale: deixe o padrão.

## 3. Copiar o sistema para o servidor

Escolha uma das opções:

- **ZIP (mais simples):** no GitHub, abra o repositório `producao-moveleira`, clique em **Code → Download ZIP**,
  copie o arquivo para o servidor e extraia em `C:\ProducaoMoveleira\app`.
- **Git:** instale o Git para Windows e rode
  `git clone https://github.com/samarabarbosa36-ship-it/producao-moveleira C:\ProducaoMoveleira\app`.

Depois de extrair, confira se existe a pasta `C:\ProducaoMoveleira\app\apps\api`.

## 4. Rodar o instalador

1. Clique com o botão direito no menu Iniciar → **Windows PowerShell (Admin)**.
2. Rode:

   ```powershell
   cd C:\ProducaoMoveleira\app
   powershell -ExecutionPolicy Bypass -File .\scripts\windows\instalar.ps1
   ```

   Se instalou o PostgreSQL na porta **5433**, acrescente `-PgPorta 5433` no fim do comando.
   Se a porta 3000 estiver ocupada, o instalador avisa; use por exemplo `-Porta 3100`.

3. Responda o que ele pedir:
   - a senha do usuário **postgres** (passo 2);
   - nome, e-mail e senha do **primeiro administrador** do sistema (é com eles que você vai entrar).

O instalador cria o banco, gera as senhas internas, compila o sistema, libera a porta no firewall (apenas para
rede privada/domínio), faz o sistema iniciar sozinho com o Windows e agenda um **backup diário às 23h**.

No fim, ele mostra o endereço de acesso, por exemplo `http://SERVIDOR-SPEEDY:3000`.

## 5. Acessar pelos computadores da fábrica

Em qualquer computador da rede, abra o Chrome ou Edge e digite o endereço mostrado no fim da instalação
(`http://<nome-do-servidor>:3000` ou `http://<IP-do-servidor>:3000`). Entre com o administrador criado e cadastre
os outros usuários em **Usuários**.

Se não abrir de outro computador:
- teste no próprio servidor `http://localhost:3000`. Se abrir lá, o problema é de rede/firewall:
  confira se a rede do servidor está como **Privada** ou **Domínio** (não "Pública");
- se não abrir nem no servidor, veja o log em `C:\ProducaoMoveleira\logs\sistema.log`.

**Fora da fábrica (celular no 4G, casa):** veja [ACESSO-EXTERNO.md](ACESSO-EXTERNO.md) (Tailscale, grátis,
e com HTTPS o microfone dos chamados funciona sem liberar nada).

### Gravar áudio nos chamados (liberar o microfone)

Chrome e Edge só deixam um site usar o microfone quando ele está em HTTPS. Como o sistema roda em
`http://SRV-ZYPHER:3000` (rede interna), o botão **Gravar áudio** dos chamados fica bloqueado até liberar.

- **Computadores (Windows):** em cada computador que vai gravar áudio, copie `scripts\windows\liberar-microfone.ps1`
  (ou abra a pasta do sistema pela rede), abra o PowerShell **como Administrador** e rode:
  `powershell -ExecutionPolicy Bypass -File .\liberar-microfone.ps1`.
  Depois feche todas as janelas do Chrome/Edge e abra de novo. Se o pessoal acessa pelo IP, passe os dois endereços:
  `-Enderecos 'http://SRV-ZYPHER:3000','http://192.168.0.10:3000'`. Para desfazer: `-Remover`.
  O script grava a política `OverrideSecurityRestrictionsOnInsecureOrigin` só para o endereço do sistema.
- **Celular Android:** o botão **Gravar áudio** abre o gravador do próprio celular e o áudio volta anexado.
  Para gravar direto na página, no Chrome do celular abra `chrome://flags`, procure
  *Insecure origins treated as secure*, coloque `http://SRV-ZYPHER:3000`, ative e reinicie o Chrome.
- **Sem liberar nada:** dá para anexar um áudio já gravado (ex.: áudio do WhatsApp) pelo botão **Arquivo**.

## Backup

- Automático todo dia às 23h em `C:\ProducaoMoveleira\backups` (mantém 30 dias).
- **Recomendado:** ter uma segunda cópia fora do servidor. Edite a tarefa agendada
  `ProducaoMoveleira-Backup` e acrescente `-CopiaExtra "D:\Backup"` (HD externo) ou uma pasta sincronizada
  com Google Drive/OneDrive.
- Backup manual a qualquer momento:
  `powershell -ExecutionPolicy Bypass -File C:\ProducaoMoveleira\app\scripts\windows\backup.ps1`

### Restaurar um backup

Só faça com orientação, pois substitui todos os dados atuais:

```powershell
Stop-ScheduledTask -TaskName ProducaoMoveleira
& "C:\Program Files\PostgreSQL\16\bin\pg_restore.exe" -h localhost -p 5432 -U postgres --clean --if-exists -d producao "C:\ProducaoMoveleira\backups\producao_AAAA-MM-DD_HHMM.dump"
Start-ScheduledTask -TaskName ProducaoMoveleira
```

## Atualizar para uma nova versão

1. Substitua os arquivos em `C:\ProducaoMoveleira\app` pela nova versão (novo ZIP ou `git pull`),
   **mantendo o arquivo `apps\api\.env`** (ele guarda as senhas do banco).
2. PowerShell como Administrador:

   ```powershell
   cd C:\ProducaoMoveleira\app
   powershell -ExecutionPolicy Bypass -File .\scripts\windows\atualizar.ps1
   ```

   O script faz um backup antes, para o sistema, compila, aplica as mudanças no banco e inicia de novo.

## Onde fica cada coisa

| Item | Local |
| --- | --- |
| Sistema | `C:\ProducaoMoveleira\app` |
| Senhas internas (não apagar, não compartilhar) | `C:\ProducaoMoveleira\app\apps\api\.env` |
| Backups | `C:\ProducaoMoveleira\backups` |
| Log do sistema | `C:\ProducaoMoveleira\logs\sistema.log` |
| Início automático | Agendador de Tarefas → `ProducaoMoveleira` |
| Backup diário | Agendador de Tarefas → `ProducaoMoveleira-Backup` |
