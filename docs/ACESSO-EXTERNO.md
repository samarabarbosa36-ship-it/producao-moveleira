# Acessar o sistema fora da fábrica (celular no 4G, casa)

O sistema roda no servidor da fábrica e o endereço `http://SRV-ZYPHER:3000` só existe dentro da rede da fábrica.
Para usar de qualquer lugar há duas opções. A escolhida (18/12) é a **Opção A: link oficial com o domínio da empresa**.

# Opção A: link oficial (ex.: https://sistema.paracatumadeiras.com.br)

Funciona em qualquer celular ou computador, **sem instalar nada**, com cadeado (HTTPS).
Com HTTPS também funcionam a **trena Bluetooth** (Chrome/Android) e o **microfone** dos chamados.
O servidor **não abre porta no roteador**: um programa da Cloudflare (o *cloudflared*) liga do servidor para a Cloudflare,
e a Cloudflare entrega o site para quem acessar o link. A Cloudflare é gratuita para isso; só o domínio é pago.

Leva uns 40 minutos, mais a espera da troca de DNS (de minutos até algumas horas). Faça uma vez só.

## A1. Registrar o domínio (registro.br)

1. Entre em https://registro.br com o CPF/CNPJ da empresa e procure o nome (ex.: `paracatumadeiras.com.br`).
   Se a empresa já tem site, ela **já tem domínio**: use o mesmo e pule para A2 (o link vai ser `sistema.<seu domínio>`).
2. Pague o registro (cerca de R$ 40 por ano).

## A2. Colocar o domínio na Cloudflare (grátis)

1. Crie uma conta em https://dash.cloudflare.com/sign-up com o e-mail da empresa.
2. Clique em **Adicionar um domínio** (Add a domain), digite o domínio e escolha o plano **Free**.
3. A Cloudflare mostra **dois servidores DNS** (algo como `xxx.ns.cloudflare.com` e `yyy.ns.cloudflare.com`). Anote.
4. No registro.br, abra o domínio > **DNS** > **Alterar servidores DNS** e troque pelos dois da Cloudflare. Salve.
5. Volte na Cloudflare e clique em **Verificar**. Quando ficar **Ativo** (chega um e-mail), siga para A3.
   Atenção: se o domínio já tinha site ou e-mail, a Cloudflare copia os registros antigos sozinha. Confira se estão lá antes de trocar o DNS.

## A3. Criar o túnel

1. No painel da Cloudflare, abra **Zero Trust** > **Networks** > **Tunnels** > **Create a tunnel**.
2. Tipo **Cloudflared**. Nome: `fabrica`. Salvar.
3. Na tela de instalação, escolha **Windows**. Aparece um comando com um código longo que começa com `eyJ`.
   **Copie só esse código** (é a "senha" do túnel: não mande por WhatsApp, e-mail ou chat).
4. Ainda nessa tela, em **Public hostname** (ou **Route traffic**):
   - Subdomain: `sistema`
   - Domain: o seu domínio
   - Service: tipo **HTTP**, URL `localhost:3000`
   Salve.

## A4. Ligar no servidor

1. No servidor, abra o **PowerShell como Administrador**.
2. Rode (troque `eyJ...` pelo código copiado):

```powershell
cd C:\ProducaoMoveleira\app
powershell -ExecutionPolicy Bypass -File .\scripts\windows\acesso-externo-cloudflare.ps1 -Token 'eyJ...'
```

3. Em **Zero Trust > Networks > Tunnels**, o túnel `fabrica` deve aparecer como **HEALTHY**.
4. No celular, **desligue o Wi-Fi** e abra `https://sistema.<seu domínio>`. Deve aparecer a tela de login.
5. No celular: menu do Chrome > **Adicionar à tela inicial**, para abrir como aplicativo.

Para desligar o link da internet: rode o mesmo script com `-Desligar`.

## Segurança (o sistema fica aberto na internet)

- Cada pessoa precisa de **login e senha próprios**. A senha criada em Usuários é provisória: no primeiro acesso a pessoa é obrigada a criar a própria. Troque senhas fracas (Meu perfil) e desative quem saiu da empresa (Usuários).
- Depois de 8 senhas erradas seguidas no mesmo e-mail, o login fica bloqueado por 15 minutos. Toda entrada fica na Auditoria, com o endereço de internet.
- Arquivos grandes (vídeos) vão em pedaços de 32 MB, porque a Cloudflare grátis aceita no máximo 100 MB por envio. Isso é automático.
- Se quiser uma porta a mais, a Cloudflare Access pode pedir um código por e-mail antes da tela de login (opcional, grátis até 50 pessoas).

## Opção B: Tailscale (rede privada, precisa do app em cada celular)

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
