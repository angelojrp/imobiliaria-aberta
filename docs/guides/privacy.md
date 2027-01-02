# O que a instalação busca e envia

Este guia é para o dono do site. Ele lista cada comunicação do site com serviços de fora, o que vai em cada uma e como desligá-la. Nenhuma delas leva dados de quem visita o site: as estatísticas dos anúncios ficam só no seu banco ([ADR-010](../adr/adr-010-estatisticas-sem-rastrear-visitantes.md)).

As variáveis citadas aqui são definidas no painel da hospedagem, como as do [roteiro de instalação](installation.md#4-defina-as-variáveis-de-ambiente). Depois de mudar uma variável, reinicie a aplicação.

Os dados que as pessoas deixam nos formulários do seu site ficam só no seu banco. Quem responde por eles e por quanto tempo eles ficam está em [Termos e prazos de guarda](#termos-e-prazos-de-guarda), no fim do guia.

## Resumo

| Comunicação | Sentido | Ligada sem você escolher? | O que sai do site | Como desligar |
| --- | --- | --- | --- | --- |
| Aviso de versão nova | o site busca | sim | a versão instalada, no `User-Agent` | `UPDATE_CHECK_URL` vazia |
| Link do assistente de atualização | você clica | não | o domínio e a versão, na URL | `UPDATE_WIZARD_URL` vazia |
| Entrar com Google pelo provedor de identidade | você entra | não, depende de `IDENTITY_PROVIDER_URL` | o pedido de login | `IDENTITY_PROVIDER_URL` e `MARKETPLACE_URL` vazias |
| Conexão a marketplaces | cada marketplace conectado lê | não: só depois que você conecta | as ofertas marcadas para divulgação e a versão instalada; ao conectar, o site só lê o documento público do marketplace (a descoberta e o documento do cliente), sem enviar dado seu. O marketplace que responde a agentes de IA recebe também a sua escolha sobre agentes em cada oferta | desligar a conexão no painel |
| Agentes de IA, no seu site | o agente lê | não: só depois que você liga | as ofertas liberadas e os contatos públicos do site | desligar em **Painel → Google e Agentes de IA → Agentes de IA** |
| Avisos no celular | o site envia | não: só para os aparelhos em que alguém ativou os avisos | a notificação cifrada para o aparelho (tipo do aviso, imóvel e, no aviso de imóvel compatível, a quantidade de procuras de clientes) e o endereço do site | remover os aparelhos em **Painel → Minha conta → Avisos no celular** |
| Integrador de redes sociais | o site consulta e envia | **não**: só depois que você liga um serviço que contratou, e cada postagem só depois que você a aprova | a sua chave, para consultar as contas ligadas; na postagem aprovada, as fotos, a legenda e o link do anúncio | desligar em **Painel → Configurações → Redes sociais** |
| Novidades do projeto | o site busca | sim | nada além do pedido | `NEWS_FEED_URL` vazia |
| Estatísticas anônimas | o site envia | **não**: só se você escolher "Informar" | a lista fechada abaixo | desligar em **Painel → Configurações → Estatísticas anônimas**, ou `STATS_URL` vazia |
| Lista pública de imobiliárias | o site avisa, e o serviço da lista lê | **não**: só se você aceitar | o endereço do site, no aviso; nome, CRECI e cidades, lidos no seu site | desligar em **Painel → Configurações → Aparecer na lista de imobiliárias**, ou `AGENCY_DIRECTORY_URL` vazia |

Toda busca e todo envio feitos pelo site partem do servidor da hospedagem. Quem recebe vê o endereço IP desse servidor, nunca o seu nem o de quem visita o site.

## Aviso de versão nova

Quando você abre o painel, o site consulta a lista de versões publicadas do projeto, no máximo uma vez por dia. A consulta leva a versão instalada no cabeçalho `User-Agent` e nenhum outro dado do site. Para desligar, crie a variável `UPDATE_CHECK_URL` vazia e acompanhe as versões na página do projeto. Detalhes no [roteiro de atualização](updating.md#como-saber-que-há-versão-nova).

O link **Atualizar com o assistente**, quando aparece no aviso, abre o assistente com o domínio do site e a versão instalada na URL. Isso só acontece se você clicar. Para tirar o link, crie `UPDATE_WIZARD_URL` vazia.

## Entrar com Google

O **Entrar com Google** passa por um provedor de identidade, um serviço que faz a ponte com o Google, no endereço definido em `IDENTITY_PROVIDER_URL` ([ADR-003](../adr/adr-003-autenticacao-do-painel.md#atualização--entrar-com-google-pelo-provedor-de-identidade-37)). O provedor recebe só o pedido de login, com o endereço e o nome do site, e devolve a conta Google de quem entra. Ele não lê ofertas nem nenhum outro dado do site, e não é um marketplace. Com a variável vazia, a opção some, e a entrada é só por passkey e link por e-mail. Instalações antigas que usam `MARKETPLACE_URL` para isso continuam funcionando até trocarem o nome da variável; para desligar, deixe as duas vazias.

O nome mostrado no lugar de "Google" vem de `IDENTITY_PROVIDER_NAME`. Com `IDENTITY_PROVIDER_ONLY`, essa é a única entrada do painel ([como ligar e desligar](installation.md#entrada-só-pelo-provedor-de-identidade)); o que sai do site não muda.

## Marketplace

- **A conexão a marketplaces** começa desligada. Depois que você conecta, cada marketplace lê o feed das ofertas publicadas, disponíveis e marcadas para divulgação, sem proprietário, contatos, visitas, usuários nem estatísticas, e com a versão da Imobiliária Aberta instalada ([ADR-004](../adr/adr-004-conexao-com-o-marketplace.md), [o que o feed leva](../api/README.md#conteúdo)). Você conecta pelo painel: informa o endereço do marketplace, o site lê o documento público de descoberta dele e leva você até lá. Você aprova na própria instalação, e o marketplace recebe a chave direto do site, sem mostrá-la na tela. Se o marketplace não oferecer isso, você dá um nome à conexão, copia a chave e a informa nele. `MARKETPLACE_URL` não conecta marketplaces. Você pode conectar até 10 marketplaces, cada um com a própria chave, e desligar cada conexão quando quiser, na tela **Marketplace** ou em **Equipe e usuários**: as outras continuam.

- **Marketplace que responde a agentes de IA.** Alguns marketplaces têm uma busca própria para assistentes de IA. Quando é o caso, a tela em que você autoriza avisa e diz quantas das suas ofertas estão liberadas ([ADR-026](../adr/adr-026-ofertas-a-agentes-por-marketplaces.md)).
  - **O que pode chegar ao assistente:** as ofertas liberadas em **Agentes de IA**, com os dados do anúncio, o seu nome e CRECI e o link. O marketplace é quem responde, e as regras proíbem a ele entregar uma oferta que você ocultou. O site não tem como conferir se ele cumpre.
  - **Uma conexão feita antes disso não vale para agentes** até você autorizar de novo. **Portais e marketplaces** mostra, em cada conexão, se ela tem essa autorização.
  - **Como limitar:** desmarque a oferta em **Agentes de IA**. Ela continua nas páginas do marketplace e sai das respostas dele a agentes, em minutos se ele recebe avisos do site, ou em até 24 horas. Para tirar todas, desligue a conexão. Desligar o acesso na tela Agentes de IA **não** vale para os marketplaces.
- **Link do assistente de um marketplace.** Começa desligado. Se você escolher mostrá-lo em **Portais e marketplaces**, a página inicial e a busca do seu site ganham um link para o assistente daquele marketplace. A página não carrega nada de fora, e o seu site não conta nem informa o clique: quem clica sai do seu site e passa a seguir a política de privacidade de lá. Com o link ligado, o site consulta o status e o documento público do marketplace depois de um acesso, no máximo de hora em hora, sem enviar nada sobre quem visita.

## Agentes de IA

Esta seção trata das consultas feitas direto ao seu site. As feitas por um marketplace estão [acima](#marketplace). Para ligar um assistente, siga o [guia](assistentes-de-ia.md).

O acesso começa desligado. Depois que você o liga, qualquer agente de IA que conheça o endereço `/mcp` do site pode buscar os imóveis, sem senha e só para leitura ([ADR-018](../adr/adr-018-consultas-de-agentes-de-ia.md), [o que um agente consulta](../api/agents/README.md#o-que-um-agente-consulta)).

- **O que o agente vê:** as ofertas publicadas, disponíveis e liberadas, com a localização que o anúncio mostra, e os contatos públicos do site. Nunca interessados, visitas, proprietários, usuários nem estatísticas.
- **Contra cópia:** a busca exige finalidade, tipo ou localidade, mostra até 50 ofertas e o endereço aceita um número limitado de pedidos. Isso dificulta copiar o catálogo por ali, sem impedir: os anúncios são públicos no site.
- **O que fica no seu banco:** nada sobre quem consultou.
- **Experimento no navegador:** com `WEBMCP_EXPERIMENTAL=true` e o acesso ligado, o assistente de IA do navegador de um visitante também pode usar a busca da página inicial, com os mesmos limites ([detalhes](../api/agents/README.md#experimento-webmcp-na-página-inicial)). Sem a variável, o padrão, isso não existe.
- **Como limitar:** desmarque ofertas na mesma tela ou desligue o acesso, que para na hora. A oferta desmarcada some também das respostas dos marketplaces a agentes; o botão de acesso vale só para o seu site. O anúncio oculto para agentes continua público no site, e um agente ainda pode ler a página dele.

## Avisos no celular

Quem atende os contatos pode receber no celular a notificação de cada pedido novo ([ADR-022](../adr/adr-022-avisos-no-celular.md), [como ativar](painel-no-celular.md#avisos-no-celular)). Nada é enviado enquanto ninguém ativa os avisos num aparelho.

- **Para onde vai:** a notificação não vai direto ao aparelho. O site a entrega ao serviço de notificação do fabricante do navegador daquele aparelho, que a repassa. Só os serviços dos navegadores conhecidos são aceitos; a lista está no [ADR-022](../adr/adr-022-avisos-no-celular.md#2-serviços-de-notificação-aceitos).
- **O que sai do site:** a mensagem cifrada para o aparelho, que o serviço entrega sem conseguir ler, e o endereço do site, como identificação de quem envia. Dentro da mensagem vão só o tipo do pedido ("Novo pedido de visita"), o título do imóvel, o bairro que o anúncio mostra e o caminho da página do contato no painel.
- **Avisos das postagens:** com um [integrador de redes sociais](#integrador-de-redes-sociais) ligado, o dono recebe também um aviso quando uma postagem espera a aprovação ou não sai. Ele leva só a situação, o título do imóvel e o caminho da postagem no painel.
- **Aviso de imóvel compatível:** quem cadastrou uma procura em **Clientes procurando** recebe a notificação quando um imóvel novo combina com ela. Ele leva só a quantidade de procuras, o título do imóvel e o caminho da página no painel, nunca um dado do cliente.
- **O que nunca é enviado:** nome, telefone, e-mail ou mensagem de quem pediu, e o e-mail de quem atende.
- **O que o serviço fica sabendo:** que o site enviou uma notificação àquele aparelho, e quando.
- **O que fica no seu banco:** o endereço de cada aparelho ativado e as chaves dele, e as chaves de envio do site. Nada disso entra na exportação dos dados.
- **Como desligar:** cada pessoa remove os próprios aparelhos em **Painel → Minha conta → Avisos no celular**. Sair da conta num aparelho também encerra os avisos nele. Sem aparelhos ativados, nenhuma notificação sai.

## Integrador de redes sociais

O site pode usar um serviço que você contrata, o integrador, para postar os imóveis no seu Instagram ([como ligar e postar](postar-nas-redes.md), [ADR-028](../adr/adr-028-postagem-nas-redes-por-integrador.md)). Vem desligado, e só o dono liga, em **Painel → Configurações → Redes sociais**.

- **A chave:** a que você criou no integrador é enviada só a ele, para conferir se ela vale e ler as contas do Instagram ligadas. Isso acontece ao salvar a chave, ao abrir a tela e uma vez por dia, depois de um acesso ao painel.
- **As postagens, só depois da sua aprovação:** quando você publica uma oferta pela primeira vez, ou pede na tela **Divulgar**, o site prepara a postagem e a guarda no seu banco. Nada vai ao integrador até você tocar em **Aprovar e postar**. **Dispensar** não envia nada.
- **O que sai em cada postagem aprovada:** até 10 fotos do anúncio, já recortadas, e a legenda que a tela mostra, com o link curto do anúncio. A localização vai só até onde o anúncio mostra.
- **Rascunho no integrador:** alguns integradores recebem a postagem como rascunho e a publicam em seguida. Isso também só acontece depois da sua aprovação. Se a conexão cair ou o anúncio mudar no meio do envio, o rascunho, com as fotos e a legenda, pode ficar guardado na sua conta lá, sem ser publicado. O site não o apaga: apague-o na tela do integrador.
- **O que nunca sai:** dados de interessados, proprietários e clientes, a referência interna e as coordenadas do imóvel.
- **Para quem vai:** o integrador que você escolheu, que publica no seu Instagram. A postagem é pública, e as regras do Instagram passam a valer para ela.
- **Depois do envio:** o site pergunta ao integrador se a postagem saiu e guarda o link. Ele não sabe se ela continua no ar. Se o anúncio sair do ar ou mudar de preço, o painel avisa, e você corrige ou apaga a postagem no Instagram.
- **O que fica no seu banco:** a chave cifrada, o Instagram escolhido, a data da última conferência e, de cada postagem, a legenda, a situação, o link, as datas, o nome do integrador e quem aprovou. De um serviço compatível, também o endereço e os links que ele informou. Trocar ou desligar o integrador não apaga as postagens do painel. Nada disso entra na exportação dos dados.
- **Outro serviço compatível:** você também pode informar o endereço de um serviço que não está na lista ([contrato](../api/social-integrator/README.md)). Ao conferir o endereço, o site só lê a apresentação dele, sem enviar nenhum dado seu. A tela mostra o endereço, o que será enviado e a política de privacidade, e só depois você autoriza com a chave. O projeto não avalia esses serviços.
- **A conta no integrador é sua:** valem o preço, os termos e a política de privacidade dele, que a tela mostra antes de você ligar. Ele pode guardar dados fora do Brasil.
- **Como desligar:** na mesma tela, escolha **Desligar**. A chave é apagada do site na hora, e nenhuma postagem sai mais. Desligar não apaga o que já foi postado. Revogue a chave também no integrador e, se quiser, peça a ele a exclusão dos seus dados.

## Novidades do projeto

> Até o serviço do projeto estar no ar, `NEWS_FEED_URL` fica vazia e nada é buscado. A versão que ligar o serviço avisa nas notas, em Configuração.

O painel mostra avisos do projeto: falhas de segurança explicadas, dicas de uso e comunicados. Ficam no cartão **Novidades** do Início e na página da lista completa; um aviso de segurança aparece numa faixa no Início até você lê-lo. As Novidades da semana também entram no resumo semanal por e-mail.

- **O que é buscado:** um arquivo de avisos, no máximo uma vez por dia, no primeiro acesso do dia ao painel.
- **O que sai do site:** nada além do pedido. A busca não leva id, cookie, domínio, versão nem qualquer dado do site, e não serve para contar instalações.
- **Quem vê o quê:** cada aviso pode valer só para uma versão, uma UF, um município, um papel ou para sites conectados ao marketplace. Quem decide o que mostrar é o seu site, com os dados dele; o serviço não sabe o que cada site mostra.
- **Segurança:** os avisos são assinados pelo projeto, e o site descarta um arquivo sem assinatura válida. O texto aparece escapado, sem HTML, e os links só levam a endereços do projeto.
- **O que fica no seu banco:** o último arquivo válido e quais avisos cada pessoa já leu. Nada sobre leitura volta ao projeto, e nada disso entra na exportação dos dados.
- **Como desligar:** crie `NEWS_FEED_URL` vazia. O painel continua funcionando, sem Novidades.

## Estatísticas anônimas da instalação

> O site já vem com o endereço do serviço do projeto (`https://rede.imobiliariaaberta.com.br`), e por isso a pergunta aparece sem você criar nenhuma variável. O envio continua desligado até você escolher "Informar". A regra está no [ADR-014](../adr/adr-014-novidades-e-estatisticas-da-instalacao.md), e o formato do envio, no [contrato publicado](../api/install-stats/README.md).

Com elas, o projeto sabe quantas instalações estão em uso, em quais versões e com qual banco, para priorizar correções e manter a lista de compatibilidade.

- **Só com a sua escolha:** o último passo do `/instalar` pergunta, sem opção marcada. Em um site que já existe, o Início pergunta ao dono uma única vez. Sem a resposta "Informar", nada é enviado.
- **Quando:** uma vez por semana, no primeiro acesso ao site na semana (a partir de segunda-feira, horário de Brasília), depois da resposta à página. O envio tem tempo-limite de 5 segundos e não leva cookie; se falhar, o site funciona normalmente e tenta de novo uma hora depois. A resposta do serviço é ignorada, exceto se deu certo ou não.
- **O que é enviado, e nada além disso:**
  - um id aleatório do site, que não tem ligação com o domínio nem com você (desligar apaga o id, e ligar de novo cria outro);
  - a semana do envio;
  - a versão da Imobiliária Aberta;
  - o banco (MySQL ou MariaDB) e a versão dele, e a versão do Node.js, sem o último número;
  - a forma de instalação (assistente automático, assistente guiado, roteiro manual ou Docker);
  - a faixa de ofertas no ar: 0, 1 a 10, 11 a 50 ou mais de 50;
  - se o site está conectado ao marketplace, se há algum portal ligado e se há mais de uma pessoa na equipe (sim ou não);
  - a UF, só se você marcar essa opção à parte.
- **O que nunca é enviado:** domínio, nome comercial, contatos, município, números exatos, e-mails, nomes, dados de quem visita, de interessados ou de proprietários, e as estatísticas dos anúncios.
- **Ver o que foi enviado:** em **Painel → Configurações → Estatísticas anônimas**, "Ver o que é enviado" mostra o conteúdo exato do último envio, com a data e o resultado, e uma prévia do próximo.
- **Como desligar:** em **Painel → Configurações → Estatísticas anônimas**, a qualquer momento; o envio para na hora, e o id e o registro do último envio são apagados. A variável `STATS_URL`, criada vazia, desliga a pergunta e o envio para todo o site, qualquer que seja a escolha.

A exportação dos dados ([ADR-012](../adr/adr-012-exportacao-e-importacao-dos-dados.md)) não leva a escolha nem o id: um site novo, criado com os dados importados, pergunta de novo.

## Lista pública de imobiliárias

> O site já vem com o endereço do serviço do projeto (`https://rede.imobiliariaaberta.com.br`, onde fica a página da lista), e por isso a opção aparece sem você criar nenhuma variável. Ela vem desligada: sem o seu aceite, o site não publica nem envia nada para a lista. A regra está no [ADR-025](../adr/adr-025-lista-publica-de-imobiliarias.md), e o formato, no [contrato publicado](../api/agency-directory/README.md).

É uma página aberta a todos, com as imobiliárias e os corretores que usam a Imobiliária Aberta e aceitaram aparecer, e um link para o site de cada um. Ao contrário das estatísticas anônimas, ela **mostra quem você é**. Por isso tem uma escolha própria: aceitar uma não liga a outra.

- **Só com o seu aceite:** a opção fica em **Painel → Configurações → Aparecer na lista de imobiliárias**, só para o dono, e vem desligada. Antes de aceitar, você vê exatamente o que será publicado. Faltando o nome, o CRECI ou a cidade, a tela diz o que completar.
- **O que sai do site:** só o endereço dele, para avisar o serviço da lista quando você liga ou desliga e para consultar a situação.
- **Quando:** o aviso sai logo depois que você liga ou desliga, ou até uma hora depois, se as estatísticas anônimas acabaram de sair. Com a opção ligada, ele também sai de novo, no máximo uma vez por dia, se o serviço responder que não tem o seu site. Se falhar, o painel funciona normalmente, e o site tenta de novo uma hora depois, num acesso seguinte; depois de desligar, as tentativas param em 24 horas. A situação é consultada só com a opção ligada, quando você abre a tela, no máximo uma vez por hora. As duas requisições têm tempo-limite de 5 segundos e não levam cookie.
- **Situação:** a tela mostra **em análise**, **na lista**, **recusado** ou **fora da lista**, com a data da última leitura. Na primeira hora depois do aviso, ainda não há resposta.
- **O que fica no seu banco:** o aceite (texto, data e quem aceitou), o último aviso e a última situação. Desligar apaga o aceite e a situação.
- **O que o serviço lê no seu site:** nome comercial, CRECI, e cidades e UF de atuação, num endereço público que só existe com o seu aceite. São dados que o site já mostra.
- **O que aparece na lista:** esses dados e o link para o site. Cada site novo passa por uma análise antes de aparecer.
- **O que nunca aparece:** WhatsApp, telefone, e-mail, endereço do escritório, pessoas da equipe, imóveis, quantidade de ofertas e versão do sistema.
- **O que ela não autoriza:** ler os seus imóveis nem conectar o site a um marketplace.
- **Como sair:** na mesma tela, escolha **Sair da lista**. O endereço público para de responder na hora, e o site sai da lista em até 24 horas, com os dados apagados. A variável `AGENCY_DIRECTORY_URL`, criada vazia, também fecha o endereço e tira a opção do painel. Sem acesso ao painel, peça a retirada pelo canal que a página da lista informa.
- **O que a saída não alcança:** cópias que buscadores ou outras pessoas tenham feito da página enquanto o site estava nela.
- **Quem responde pela lista:** quem opera o serviço, identificado na página da lista. Você continua respondendo pelo seu site.
- **Separação das estatísticas anônimas:** o serviço do projeto pode receber as duas, em tabelas separadas e sem nada que ligue uma à outra. O seu site nunca manda as duas com menos de uma hora de intervalo, e o id das estatísticas não aparece na lista.

A exportação dos dados não leva o aceite, e um site em outro endereço pergunta de novo.

## Termos e prazos de guarda

Quem pede uma visita, cria um alerta ou oferece um imóvel deixa dados pessoais no seu site. **Você decide o que é feito com eles e responde por isso** (é o controlador, na Lei Geral de Proteção de Dados). A regra está no [ADR-011](../adr/adr-011-dados-pessoais-de-terceiros.md).

- **Textos:** cada formulário mostra um texto de autorização ao lado da caixa de aceite, e a página `/privacidade` explica o que o site guarda. O site grava qual versão do texto a pessoa aceitou e quando.
- **Os textos que vêm com o sistema são um ponto de partida, não orientação jurídica.** Consulte um advogado para saber se eles servem ao seu negócio. Você pode [mudar cada um pelo painel](#mudar-os-textos).
- **Confira a página `/privacidade`:** o texto inicial não sabe o que você contratou. Veja a [lista do que conferir](#o-que-conferir-na-página-de-privacidade).
- **O que a pessoa aceitou:** a página de cada contato, em **Painel → Contatos**, mostra o texto exato que ela leu, com a data.
- **Contato que você registra:** em **Painel → Contatos → Novo contato**, entra quem ligou, chamou no WhatsApp ou veio de um portal. Registre só quem pediu o contato. Essa pessoa não marcou a autorização do site, e a página do contato diz isso, com o nome de quem registrou. O prazo e a exclusão são os mesmos dos pedidos do site. A confirmação por e-mail só sai se você marcar que a pessoa informou o endereço para isso.
- **Contatos, pedidos de proprietários e visitas:** nome, telefone, e-mail e mensagem são apagados 6 meses depois do fim do atendimento, ou depois de 6 meses sem nenhuma alteração. Na visita marcada só com um nome, o nome sai 6 meses depois da data. Esse prazo [pode mudar](#mudar-o-prazo-de-guarda).
- **Alertas de imóvel novo:** o que não foi confirmado sai em 7 dias. O confirmado fica até a pessoa cancelar.
- **Proprietário de imóvel do painel:** fica enquanto o imóvel existir, ou até você usar "Apagar dados do proprietário".
- **Ficha de cliente:** em **Painel → Clientes**, ou pelo botão **Criar ficha** de um contato ou de uma procura, você junta os contatos, as visitas e as procuras de quem atende. Ela só existe se você a criar, depois de falar com a pessoa e de registrar que ela concordou com o texto da tela. É apagada 24 meses depois do último atendimento, e o Início avisa 30 dias antes. Os contatos e as visitas ligados seguem o prazo dela. O pedido do site que não vira ficha continua no prazo dele. A regra está no [ADR-011](../adr/adr-011-dados-pessoais-de-terceiros.md#emenda--ficha-de-cliente-486).
- **Clientes procurando:** a procura sem ficha guarda o nome, o contato e as observações de quem pediu para ser avisado. Eles são apagados 6 meses depois que você encerra a procura ou, se ela continuar ativa, 6 meses depois da última alteração. Esse prazo é o dos contatos e [pode mudar](#mudar-o-prazo-de-guarda). O Início avisa 30 dias antes, com o botão **Ainda procura**, que recomeça o prazo; só abrir a procura não o muda. Depois, a procura fica encerrada, só com o que era procurado. Para apagar antes, use **Apagar agora** na procura. A ligada a uma ficha segue a ficha.
- **Procuras de antes desta regra:** nada é apagado na atualização. As que já passaram do prazo ficam por mais 30 dias, e o Início e o resumo semanal mostram a você a data e quantas são. O mesmo vale para as que entram por um arquivo de exportação antigo.
- **Histórico do atendimento:** o contato e a ficha guardam as notas e os retornos ("Liguei", "Mandei mensagem", "Não atendeu") de quem atende. Eles seguem o prazo do contato ou da ficha e são apagados junto. Não anote documentos, dados bancários nem informações de saúde, religião ou política. Quem escreveu uma nota, você e o assistente podem apagá-la antes. Converter o pedido de um proprietário em imóvel também apaga o histórico do pedido.
- **Tarefas do atendimento:** a tarefa de um contato ou de uma ficha segue o prazo dele e é apagada junto, com o texto. A de um imóvel fica enquanto o imóvel existir, então não anote nela dados de cliente. O lembrete, por e-mail e no celular, não leva o texto da tarefa nem dados do cliente.
- **A pedido:** use "Apagar agora" no painel a qualquer momento. Os e-mails enviados à pessoa também trazem um link para ela mesma apagar. Se o contato está ligado a uma ficha, esse link apaga também a ficha. O "Apagar agora" da ficha tira a identificação de tudo o que está ligado a ela, e o de um contato apaga só ele.

- **Se os dados vazarem ou alguém perguntar por eles:** siga o guia [Vazamento de dados e pedidos sobre dados pessoais](vazamento-e-pedido-de-dados.md), com os prazos, o que fazer no painel e modelos de aviso e de resposta.

### Mudar os textos

Os textos ficam em **Painel → Configurações → Termos e privacidade**, só para o dono: a autorização do pedido do anúncio, a do alerta de imóvel novo, a do pedido do proprietário, a da ficha de cliente e a página `/privacidade`.

1. Toque em **Editar** no texto que quer mudar.
2. Escreva. A autorização é uma frase curta, de até 500 caracteres, porque fica ao lado da caixa de aceite. A página de privacidade aceita títulos, listas, negrito e links, com as marcas explicadas na tela.
3. Toque em **Ver como fica** para conferir. Nada é publicado nesse passo.
4. Toque em **Publicar**. O site mostra o texto novo na hora.

- **Campos entre chaves:** onde está `{prazo}`, o site escreve o prazo de guarda em vigor, como "6 meses". Mantenha esse campo: sem ele, o texto que promete um prazo não é publicado. Não escreva o número à mão, porque ele não acompanha uma mudança do prazo. Na página de privacidade, há campos também para o nome, o CRECI, os contatos e o prazo da ficha de cliente (`{prazo-ficha}`).
- **Quem já deixou os dados** continua com o texto que aceitou. O site não avisa essas pessoas da mudança. Veja com o seu advogado se você precisa avisar.
- **Versões:** cada publicação vira uma versão, e nenhuma é apagada. A tela compara o texto em vigor com o anterior, ou com qualquer outro, e diz quantos registros aceitaram cada um. Os alertas de imóvel novo entram nessa conta.
- **Voltar ao texto inicial:** o site volta a mostrar o texto que vem com o sistema. O seu continua guardado, e você pode publicá-lo de novo.
- **Quando uma atualização traz um texto inicial novo:** se você nunca editou, o site passa a usá-lo. Se editou, o seu continua, e o Início pede para comparar os dois. Se o sistema passar a guardar um dado novo, a seção que o explica aparece no fim da sua página de privacidade até você publicar um texto a partir dela.

### O que conferir na página de privacidade

Abra `/privacidade` e confira, no seu caso:

- **Onde fica a hospedagem.** A seção "Dados fora do Brasil" diz que os dados podem ficar ou passar fora do país. Veja no contrato ou no painel da hospedagem onde ficam o banco, as fotos e as cópias de segurança, e ajuste a frase. Se você usa um bucket para as fotos, confira a região dele também.
- **Qual é o serviço de e-mail.** Os e-mails do site passam pelo servidor que você configurou para o envio. Veja onde a empresa guarda as mensagens e, se for fora do Brasil, mantenha isso no texto.
- **Qual é o canal de contato.** O fim da página mostra o WhatsApp, o e-mail, o telefone e o endereço de **Configurações → Identidade do site**. Confira se alguém lê o canal indicado, porque é por ele que chegam os pedidos para ver, corrigir ou apagar dados.

Se você já editou a página, as seções "Dados fora do Brasil" e "Proprietário cadastrado pela equipe" aparecem no fim dela. A seção "Como apagar e seus direitos" continua como você a deixou: compare com o texto inicial, que agora cita a confirmação de que há dados e a reclamação à Autoridade Nacional de Proteção de Dados (ANPD).

### Mudar o prazo de guarda

Os 6 meses são o padrão. Para usar outro prazo, crie a variável `CONTACT_RETENTION_MONTHS` na hospedagem, com um número inteiro de 6 a 60 (meses), e reinicie o site. Ela vale para os contatos, os pedidos de proprietários, as visitas e os dados do cliente nas procuras sem ficha. O das fichas de cliente, com os contatos e as visitas ligados a elas, é outro: `CUSTOMER_RETENTION_MONTHS`, também de 6 a 60, com 24 meses de padrão. As regras abaixo valem para as duas. Os outros prazos são fixos.

O prazo em vigor fica em **Painel → Configurações → Prazos de guarda**, só para o dono e só para leitura. Os textos de autorização e a página `/privacidade` mostram o mesmo número.

- **Prazo maior:** vale só para quem deixar os dados depois da mudança. Quem já aceitou "6 meses" continua sendo apagado em 6 meses, porque foi isso que o texto prometeu.
- **Prazo menor:** vale na hora para os registros novos. Os antigos ficam no prazo anterior por mais 30 dias. Nesse tempo, o Início e o resumo semanal mostram ao dono a data e quantos registros vão ser apagados.
- **Desistiu de diminuir?** Volte a variável ao valor anterior e reinicie o site antes dessa data. Nada é apagado por causa da mudança. Depois da data, **o que foi apagado não volta**.
- **Valor errado** (por exemplo, `3` ou `doze`): o site continua no ar, usa o padrão (6 meses, ou 24 na ficha) e avisa o dono. Se o prazo de antes era maior, os 30 dias também valem.
