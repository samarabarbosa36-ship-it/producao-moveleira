# Acessar o sistema fora da fábrica (celular no 4G, casa)

O sistema roda no servidor da fábrica e o endereço `http://SRV-ZYPHER:3000` só existe dentro da rede da fábrica.
Por isso, no 4G o celular diz "servidor não encontrado".

A solução é o **Tailscale**, uma rede privada gratuita: o servidor e os celulares autorizados ficam "na mesma rede",
de qualquer lugar. Nada fica aberto na internet. Quem não estiver na sua conta do Tailscale não consegue nem ver o sistema.
De brinde, o sistema passa a ter HTTPS, então **gravar áudio nos chamados funciona direto no celular**.

Leva uns 15 minutos. Faça uma vez só.

## 1. Criar a conta do Tailscale (no computador ou celular)

1. Abra https://login.tailscale.com/start
2. Entre com uma conta Google (ou Microsoft) da empresa. É essa conta que vai ser usada no servidor e nos celulares.

## 2. Ligar no servidor

1. No servidor, abra o **PowerShell como Administrador** (botão direito > Executar como administrador).
2. Vá para a pasta do sistema e rode o script:

   ```powershell
   cd C:\ProducaoMoveleira\app
   git pull
   powershell -ExecutionPolicy Bypass -File .\scripts\windows\acesso-externo-tailscale.ps1
   ```

3. O script instala o Tailscale e mostra um **link**. Abra o link, entre com a conta do passo 1 e clique em **Connect**.
4. Se aparecer outro link falando de **Serve** ou **HTTPS**, abra, clique em **Enable** e volte para o PowerShell.
5. No fim aparece o endereço, algo como **`https://srv-zypher.tail1234.ts.net`**. Anote.
6. **Importante:** em https://login.tailscale.com/admin/machines clique nos **...** da linha do servidor
   e escolha **Disable key expiry**. Sem isso o servidor se desconecta sozinho depois de alguns meses.

## 3. Ligar em cada celular

1. Instale o app **Tailscale** (Play Store ou App Store).
2. Abra, entre com **a mesma conta** do passo 1 e aceite a permissão de VPN.
3. Deixe o botão do Tailscale **ligado**.
4. No Chrome (ou Safari), abra o endereço anotado (`https://srv-zypher....ts.net`) e entre com seu usuário do sistema.
   Dica: adicione à tela inicial para abrir como um app.

Funciona no Wi-Fi da fábrica e no 4G. Na fábrica, os computadores continuam usando `http://SRV-ZYPHER:3000` normalmente.

## Dúvidas comuns

- **Não abre no celular:** confira se o app do Tailscale está ligado e se o servidor aparece como conectado no app.
- **Abria e parou:** o servidor foi reiniciado e o sistema não subiu, ou faltou o passo 2.6 (key expiry).
  Em https://login.tailscale.com/admin/machines veja se o servidor está "Connected".
- **Alguém saiu da empresa:** em https://login.tailscale.com/admin/machines remova o celular dessa pessoa
  e desative o usuário dela no sistema.
- **Pessoas com contas próprias:** em vez de usar a mesma conta, dá para convidar outras contas em
  https://login.tailscale.com/admin/users. O plano gratuito atende a fábrica.
- **Desligar o acesso de fora:** rode o script com `-Desligar`. O sistema na fábrica não muda.
