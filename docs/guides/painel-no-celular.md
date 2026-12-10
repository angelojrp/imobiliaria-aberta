# Painel no celular

O painel pode ser instalado no celular como um aplicativo: ganha um ícone na tela de início e abre sem a barra do navegador. Não precisa de loja de aplicativos. A decisão e os limites estão no [ADR-021](../adr/adr-021-painel-instalavel.md).

## Antes de instalar

- **Use o endereço definitivo do site.** O aplicativo fica preso ao endereço em que foi instalado. Se o site mudar de domínio (por exemplo, de um endereço provisório da hospedagem para o domínio próprio), apague o ícone e instale de novo pelo endereço novo.
- **Tenha uma forma de entrar.** No iPhone, o aplicativo não usa a sessão do Safari: você entra de novo depois de instalar. Use a passkey ou o código que vem no e-mail de acesso.

## Como instalar

A tela **Minha conta › Instalar no celular** (`/painel/aplicativo`) traz o mesmo passo a passo, com o endereço do site.

**Android (Chrome):** abra `seu-dominio/painel`, toque em **Instalar o painel** (o botão aparece quando o navegador permite) ou no menu **⋮** e depois em **Instalar app** (ou **Adicionar à tela inicial**). Confirme.

**iPhone (Safari):** abra `seu-dominio/painel`, toque em **Compartilhar** e depois em **Adicionar à Tela de Início**. Se aparecer **Abrir como app**, deixe ligado. Toque em **Adicionar**. Abra o painel pelo ícone e entre.

O ícone é o logotipo do site sobre fundo branco (um logotipo branco com fundo transparente some: use uma versão escura ou com fundo). Sem logotipo, é a inicial do nome sobre a cor do site. Para trocar o ícone de um aparelho que já instalou, troque o logotipo em Configurações › Identidade do site, apague o ícone e instale de novo (o celular guarda o ícone da instalação).

## Entrar no aplicativo

- **Passkey:** funciona como no navegador. No iPhone, cadastre a passkey em Minha conta depois de entrar no aplicativo, se ainda não tiver uma sincronizada.
- **E-mail:** peça o acesso por e-mail na tela de entrada. O e-mail traz um link e um código de 8 números. No aplicativo, digite o código na tela que aparece depois do pedido, ou em **Já recebi o e-mail: digitar o código**. O link e o código valem por 15 minutos e uma vez só; depois de três erros, o código deixa de valer e é preciso pedir outro e-mail.
- **Google:** no iPhone, a entrada com Google pode abrir fora do aplicativo e não voltar com a sessão. Prefira a passkey ou o código.

## O que muda em relação ao navegador

| Tarefa | No aplicativo |
| --- | --- |
| Atualizações do site | Chegam sozinhas. O aplicativo sempre abre a versão que está no servidor, sem reinstalar. |
| Sem internet | O painel não abre: aparece só o aviso **Você está sem conexão**, com o botão para tentar de novo. Nada do painel fica guardado no aparelho. |
| Enviar fotos de um imóvel | Igual ao navegador: o botão abre a câmera ou a galeria. Compartilhar fotos da galeria direto para um imóvel não é possível. |
| Abrir o WhatsApp | O WhatsApp abre como no navegador. No iPhone, ele pode passar antes por uma janela do Safari dentro do aplicativo; toque em abrir no WhatsApp. |
| Baixar a exportação dos dados | No Android, o arquivo vai para Downloads. No iPhone, baixe pelo Safari: o aplicativo instalado pode não salvar o arquivo. |
| Imprimir a ficha do imóvel | No Android, o botão Imprimir abre a impressão. No iPhone, imprima pelo Safari: o aplicativo instalado pode não abrir a impressão. |
| Sair | Minha conta › Sair, como no navegador. Encerrar a sessão de outro aparelho também é em Minha conta. |

## Se o celular for perdido

Nenhum dado do painel fica guardado no aparelho, só a sessão. Em outro aparelho, entre no painel e encerre a sessão do celular perdido em **Minha conta › Suas sessões**. Remova também a passkey dele, se ela não for sincronizada com outros aparelhos.

## Para quem mantém o site

- O manifesto (`/aplicativo/manifesto.webmanifest`), os ícones (`/aplicativo/icone-*.png`) e o service worker (`/aplicativo/sw.js`) são servidos pela aplicação, sem configuração. O site precisa de HTTPS, como já exige a passkey.
- O service worker não guarda páginas, fotos nem dados: só mostra o aviso de sem conexão. Ele é servido sem cache, então uma versão nova vale na abertura seguinte do aplicativo.
- As páginas públicas não oferecem instalação: só o painel e a tela de entrada ligam o manifesto.
