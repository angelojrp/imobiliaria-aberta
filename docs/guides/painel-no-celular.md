# Painel no celular

O painel pode ser instalado no celular como um aplicativo: ganha um ícone na tela de início e abre sem a barra do navegador. Não precisa de loja de aplicativos. A decisão e os limites estão no [ADR-021](../adr/adr-021-painel-instalavel.md).

## Antes de instalar

- **Use o endereço definitivo do site.** O aplicativo fica preso ao endereço em que foi instalado. Se o site mudar de domínio (por exemplo, de um endereço provisório da hospedagem para o domínio próprio), apague o ícone e instale de novo pelo endereço novo.
- **Tenha uma forma de entrar.** No iPhone, o aplicativo não usa a sessão do Safari: você entra de novo depois de instalar. Use a digital ou o rosto (passkey), ou o código que vem no e-mail de acesso.

## Como instalar

A tela **Minha conta › Instalar no celular** (`/painel/aplicativo`) traz o mesmo passo a passo, com o endereço do site.

**Android (Chrome):** abra `seu-dominio/painel`, toque em **Instalar o painel** (o botão aparece quando o navegador permite) ou no menu **⋮** e depois em **Instalar app** (ou **Adicionar à tela inicial**). Confirme.

**iPhone (Safari):** abra `seu-dominio/painel`, toque em **Compartilhar** e depois em **Adicionar à Tela de Início**. Se aparecer **Abrir como app**, deixe ligado. Toque em **Adicionar**. Abra o painel pelo ícone e entre.

O ícone é o logotipo do site sobre fundo branco (um logotipo branco com fundo transparente some: use uma versão escura ou com fundo). Sem logotipo, é a inicial do nome sobre a cor do site. Para trocar o ícone de um aparelho que já instalou, troque o logotipo em Configurações › Identidade do site, apague o ícone e instale de novo (o celular guarda o ícone da instalação).

## Entrar no aplicativo

- **Digital ou rosto:** funciona como no navegador. No iPhone, cadastre o aparelho em Minha conta depois de entrar no aplicativo, se o cadastro ainda não estiver sincronizado.
- **E-mail:** peça o acesso por e-mail na tela de entrada. O e-mail traz um link e um código de 8 números. No aplicativo, digite o código na tela que aparece depois do pedido, ou em **Já recebi o e-mail: digitar o código**. O link e o código valem por 15 minutos e uma vez só; depois de três erros, o código deixa de valer e é preciso pedir outro e-mail.
- **Google:** no iPhone, a entrada com Google pode abrir fora do aplicativo e não voltar com a sessão. Prefira a digital, o rosto ou o código.

## Avisos no celular

Quando chega um contato pelo site, o celular mostra uma notificação, mesmo com o painel fechado, e o toque abre o contato. A notificação diz só o tipo do pedido e o imóvel ("Novo pedido de visita"); os dados de quem pediu ficam no painel, que pede login. Ela chega para os mesmos pedidos do aviso por e-mail, e os dois canais são independentes. A decisão e os limites estão no [ADR-022](../adr/adr-022-avisos-no-celular.md).

Com um integrador de redes sociais ligado, o dono recebe também um aviso quando uma postagem espera a aprovação dele, não sai ou precisa ser conferida. O toque abre a postagem no painel ([ADR-028](../adr/adr-028-postagem-nas-redes-por-integrador.md)).

Quando um imóvel é publicado pela primeira vez e combina com alguma procura de **Clientes procurando**, quem a cadastrou recebe um aviso como "1 imóvel novo combina com 3 procuras de clientes", com o título do anúncio e sem dados de cliente. O toque abre a lista das procuras, para enviar o link ou copiar a mensagem ([ADR-013](../adr/adr-013-demandas-de-compra-ou-aluguel.md#6-imóvel-compatível-492)).

As suas tarefas também geram um lembrete, com o horário e o imóvel, sem o que fazer nem dados do cliente. O toque abre a tarefa. O lembrete sai no primeiro acesso ao site, de qualquer pessoa, depois da hora marcada. Por isso, **num site com poucos acessos ele pode atrasar**, a não ser que o dono ligue as [tarefas agendadas](scheduled-tasks.md). A tarefa vencida aparece no Início do painel de qualquer jeito. O mesmo lembrete vai por e-mail, e cada pessoa o desliga em **Minha conta › Lembretes de tarefas** ([ADR-011](../adr/adr-011-dados-pessoais-de-terceiros.md#emenda--tarefas-do-atendimento-499)).

**Para ativar:** no celular, abra **Minha conta › Avisos no celular** (`/painel/avisos-no-celular`) e toque em **Receber avisos neste celular**. O navegador pede a permissão de notificações nessa hora. Depois, use **Enviar aviso de teste** para conferir.

- **Android (Chrome):** não é preciso instalar o painel.
- **iPhone:** só funciona no painel instalado na Tela de Início, com o iOS 16.4 ou mais novo. Instale primeiro, abra o painel pelo ícone e ative por lá.
- **Computador:** também funciona, nos navegadores que mostram notificações de sites.

A tela lista os aparelhos ativados, com **Enviar aviso de teste** e **Remover** em cada um. O assistente também tem essa tela: ele não recebe o aviso de contato novo, mas recebe os lembretes das tarefas dele.

**O que desliga os avisos num aparelho:** sair da conta nele, encerrar a sessão dele em Minha conta, remover o aparelho da lista ou perder o acesso ao painel. Depois de entrar de novo, ative outra vez. Se a sessão só venceu por falta de uso, os avisos continuam, e entrar de novo no mesmo aparelho os mantém.

**Se o endereço do site mudar,** cada pessoa precisa ativar os avisos de novo, em cada aparelho: a permissão do navegador vale para o endereço.

**Se a notificação não chega:** confira se as notificações do navegador (ou do painel instalado) estão liberadas nas configurações do aparelho e se a economia de bateria não bloqueia o navegador em segundo plano. O aviso de teste diz quando o serviço de notificação recusou o envio.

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

Nenhum dado do painel fica guardado no aparelho, só a sessão. Em outro aparelho, entre no painel e encerre a sessão do celular perdido em **Minha conta › Suas sessões**: isso também encerra os avisos nele. Em **Entrar com a digital ou o rosto**, remova também o aparelho perdido, se o cadastro dele não for sincronizado com outros aparelhos.

Se você não tem outro aparelho para entrar, siga o guia [Perdi meu celular](perdi-meu-celular.md).

## Para quem mantém o site

- O manifesto (`/aplicativo/manifesto.webmanifest`), os ícones (`/aplicativo/icone-*.png`) e o service worker (`/aplicativo/sw.js`) são servidos pela aplicação, sem configuração. O site precisa de HTTPS, como já exige a passkey.
- O service worker não guarda páginas, fotos nem dados: só mostra o aviso de sem conexão. Ele é servido sem cache, então uma versão nova vale na abertura seguinte do aplicativo.
- As páginas públicas não oferecem instalação: só o painel e a tela de entrada ligam o manifesto.
- Os avisos no celular não pedem configuração: o site gera as próprias chaves de envio na primeira vez que alguém abre a tela. O servidor precisa conseguir fazer requisições HTTPS de saída aos serviços de notificação dos navegadores, listados no [ADR-022](../adr/adr-022-avisos-no-celular.md#2-serviços-de-notificação-aceitos). Trocar o `AUTH_SECRET` ou o endereço do site desliga os avisos até cada pessoa ativar de novo.
