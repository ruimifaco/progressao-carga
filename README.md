# Progressão de Carga

App pessoal de musculação em português, com quatro treinos iniciais editáveis, sessão em andamento e histórico. A PWA usa IndexedDB e guarda a build de produção no dispositivo para funcionar offline.

## Rodar no computador

Use Node.js 22.18 ou superior.

```sh
npm ci
npm run dev
```

Abra `http://localhost:5173`. Para testar o cache offline no computador, gere e abra a build de produção.

```sh
npm run build
npm run preview
```

Abra `http://localhost:4173` e aguarde **Disponível offline** no topo.

## Instalar no iPhone pela rede local

1. Conecte o Mac e o iPhone à mesma rede Wi-Fi. Instale o [mkcert](https://github.com/FiloSottile/mkcert) com Homebrew e execute estes comandos na pasta do projeto. Se sua interface Wi-Fi tiver outro nome, substitua `en0` ou use o endereço Wi-Fi mostrado em Ajustes do Sistema.

   ```sh
   brew install mkcert
   npm ci
   npm run build
   mkdir -p .certs
   mkcert -install
   MAC_WIFI_IP="$(ipconfig getifaddr en0)"
   echo "https://${MAC_WIFI_IP}:8443/"
   mkcert -cert-file .certs/server.pem -key-file .certs/server-key.pem "$MAC_WIFI_IP" localhost 127.0.0.1
   open "$(mkcert -CAROOT)"
   ```

2. Envie **somente** o arquivo público `rootCA.pem` ao próprio iPhone por AirDrop. Instale o perfil em **Ajustes → Perfil Baixado**. Em **Ajustes → Geral → Sobre → Certificados Confiáveis**, ative a confiança total para essa autoridade local. Mantenha `rootCA-key.pem` e `.certs/server-key.pem` no Mac. A pasta `.certs` e arquivos `.pem` são ignorados pelo Git. [Instruções da Apple sobre confiança em certificados](https://support.apple.com/pt-br/102390)
3. Sirva a build pelo HTTPS local.

   ```sh
   npm run serve:https
   ```

4. No Safari do iPhone, abra o endereço HTTPS impresso no passo 1. Em **Compartilhar**, toque em **Adicionar à Tela de Início** e ative **Abrir como App da Web** se a opção estiver disponível. [Instruções da Apple para adicionar à Tela de Início](https://support.apple.com/pt-br/guide/iphone/iph42ab2f3a7/ios)
5. Abra pelo ícone na Tela de Início com o Mac ainda ligado. Aguarde **Disponível offline** nesse app. Pare o servidor, ative o modo avião, confirme que o Wi-Fi está desligado e reabra pelo ícone. Faça um treino curto, feche o app e abra o histórico para conferir o registro.

Para instalar uma atualização, mantenha o mesmo endereço e porta, rode `npm run build` e exponha a nova build com `npm run serve:https`. A origem HTTPS identifica o armazenamento. Se precisar mudar o IP ou a porta, exporte o JSON antes da mudança e importe-o na nova instalação. O histórico também pode ser perdido se o armazenamento do app for apagado pelo usuário ou pelo sistema. O backup inclui a ficha e qualquer sessão em andamento.

## Publicar no GitHub Pages

Crie um repositório vazio no GitHub e envie o código deste projeto para a branch `main`. O workflow **Publicar no GitHub Pages** instala as dependências, testa e publica a pasta `dist`. No repositório, em **Settings → Pages → Build and deployment**, selecione **GitHub Actions** como fonte. Abra **Actions → Publicar no GitHub Pages → Run workflow** para a primeira publicação após selecionar a fonte.

Use o link que aparece em **Settings → Pages** para acessar a versão publicada no celular. As próximas alterações enviadas para `main` disparam a publicação automaticamente. O endereço do GitHub Pages é uma nova origem, com dados locais próprios. Para levar fichas e histórico de uma instalação já existente, exporte nessa instalação e importe no app aberto pelo novo endereço.

O GitHub Pages serve a ficha inicial incluída no código. Os registros e os ajustes feitos no app ficam no navegador de cada pessoa. Mantenha chaves locais e backups exportados fora do repositório.

## Durante o treino

- O padrão é **10 s**. Antes de começar um exercício, você pode escolher **0 s**, **5 s** ou **10 s** em **Contagem antes da série**. O app guarda as escolhas explícitas por exercício.
- A contagem começa ao tocar em **Iniciar série**. Nas opções de 5 s e 10 s, o app toca um bip por segundo nos últimos 5 s, com o mesmo som da contagem final do descanso. Em seguida o app toca um sinal de duas notas. Ao fim do sinal começam o cronômetro de execução e a fase de cadência configurada. A opção de 0 s mantém o sinal. A cadência pode ser desativada no editor. Os sons são gerados no próprio aparelho. Abra **Sons** no topo para ajustar o **Volume dos sinais** de 0 a 100%. A preferência fica salva nesse navegador e controla somente os sinais do app.
- Se o app for recarregado ou sair do primeiro plano durante a contagem, use **Retomar contagem** ou **Dar sinal e iniciar** quando o prazo já tiver passado. Durante a execução, use **Retomar guia sonoro** ou **Reiniciar guia sonoro** para voltar à fase correspondente ao tempo real. Na excêntrica, o guia toca um bip no início e outro na metade. Um bip mais agudo marca o início da concêntrica. As duas fases se alternam diretamente. Se o navegador não liberar o áudio, o app oferece os indicadores visuais.
- **Terminei a série** inicia o descanso imediatamente. O app emite um aviso sonoro 10 s antes de cada tempo de descanso distinto, seja o mínimo, o padrão, o máximo ou o tempo fixo previsto. Se o áudio estiver suspenso ao voltar ao app, toque em **Ativar avisos sonoros** para ouvir os próximos avisos.
- Registre os números durante a pausa. Os últimos 5 s do tempo previsto têm contagem regressiva. Toque em outro marco para usar esse tempo na contagem. O próximo início fica disponível após o mínimo e o registro. O descanso real termina quando a série seguinte entra em execução, incluindo o tempo de preparação. Na última série, você pode concluir assim que salvar o registro.
- Use os botões dos exercícios entre séries para mudar a ordem e abrir os registros daquele exercício. A carga vem da última série do mesmo exercício e equipamento na sessão ou de um registro comparável no histórico. As reps do guia são estimadas por ciclos completos, e você pode copiá-las para o campo editável ou digitar as reps realizadas.
- Em **Editar ficha**, escolha a unidade do equipamento entre **kg totais**, **kg por halter** e **kg por lado**. Use **Carga planejada** para definir uma carga por série e equipamento. Quando preenchida, ela aparece antes da série na unidade escolhida e substitui a sugestão do último registro no formulário. No histórico, abra a sessão e a série para corrigir carga, reps, RIR ou nota. Para remover somente uma sessão, abra-a, toque em **Apagar sessão** e confirme.

## Verificação

```sh
npm test
npm run build
npx playwright install chromium
npm run test:browser
```

Os testes de domínio cobrem a ficha inicial, a ordem e os parâmetros por série, os alvos de reps e RIR, a contagem por exercício, a retomada e o tempo real de descanso, o término duplicado, o histórico após edição e a validação do backup.

O roteiro em Chromium usa a build de produção, viewport de celular e relógio avançado para simular descansos longos. Verifica os sinais antes da execução e dos marcos de descanso, a retomada do áudio sem avisos acumulados, a escolha de contagem persistida e um treino completo com o servidor desligado. Também verifica a reabertura do histórico, a restauração por backup e a exclusão de uma sessão sem afetar as demais. A instalação pela Tela de Início, a audibilidade e a retomada após bloquear a tela precisam ser verificadas em um iPhone físico.
