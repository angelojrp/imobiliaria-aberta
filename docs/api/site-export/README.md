# Exportação dos dados do site

Formato do pacote que o painel baixa em **Exportar e importar** (`/painel/dados`) e que outra instalação importa ([ADR-012](../../adr/adr-012-exportacao-e-importacao-dos-dados.md), #25). O documento normativo é o [JSON Schema](site-export-v1.schema.json), gerado dos schemas de [`src/portability/format.ts`](../../../src/portability/format.ts) por `npm run export:schema`. Este guia resume o uso.

## Pacote

Um arquivo `.zip` (sem ZIP64, métodos "armazenado" ou "deflate") com:

| Entrada | Conteúdo |
| --- | --- |
| `manifest.json` | `format` (`imobiliaria-aberta/site-export`; a importação também aceita o anterior à [#327](../../adr/adr-015-identidade-do-projeto.md#troca-dos-identificadores-antigos-327), `open-real-estate/site-export`, e uma instalação anterior à #327 não reconhece o novo), `version` (`MAJOR.MINOR`), `appVersion`, `exportedAt`, `siteName` e as contagens (`$defs.Manifest`). |
| `data.json` | `site`, `team`, `neighborhoods`, `attributes`, `properties`, desde a 1.1, `demands`, desde a 1.6, `terms`, desde a 1.8, `messageTemplates` e, desde a 1.9, `contactLists` (`$defs.Data`). |
| `media/<uuid>.<jpg\|png\|webp>` | Arquivo original de cada imagem citada em `data.json` pelo campo `file`. |

Os nomes seguem o modelo do projeto, com os mesmos códigos do [feed do marketplace](../README.md) (`sale`, `rent`, `house`, `published`...). Preços em centavos de real; datas em ISO 8601 (UTC); coordenadas em graus decimais, como texto.

## O que vai e o que fica

Vai: identidade do site com as imagens, equipe (sem a ligação com acessos), bairros, campos adicionais, imóveis com a localização completa e, desde a 1.2, os links de vídeo e tour, ofertas (inclusive rascunhos e retiradas) com custos, condições e escolhas de divulgação (nos marketplaces e portais, só o [ponto de partida](#divulgação-nos-marketplaces-e-portais)), valores dos campos, fotos na ordem da galeria, desde a 1.1, as demandas de compra ou aluguel ([ADR-013](../../adr/adr-013-demandas-de-compra-ou-aluguel.md)) só com os critérios (`clientName`, `clientContact` e `notes` vão vazios desde a 1.14, #574) e, desde a 1.6, os [termos](#termos). Desde a 1.8, vão os modelos de mensagem do WhatsApp mudados no painel, do site e das pessoas da equipe (#494); os modelos iniciais não vão. Desde a 1.9, vão as [etapas do atendimento](#etapas-do-atendimento) e os motivos de perda mudados pelo dono (#491). Desde a 1.10, vai o corretor parceiro anotado no imóvel (#528). Desde a 1.12, vai o identificador do [tema do site](#tema-do-site). Desde a 1.13, cada foto de imóvel leva o enquadramento escolhido para a capa (#615). Desde a 1.15, cada imóvel leva a marca que tira o aviso de anúncio sem autorização (#577); o proprietário e a autorização dele não vão. Os contatos e as fichas de cliente não vão, nem o parceiro anotado neles.

Fica de fora: os arquivos dos temas de fora do projeto, usuários, sessões e passkeys, e-mail de envio, conexões a marketplaces e portais (endereços, chaves, tokens e a seleção de ofertas de cada um), estatísticas e preferências do resumo semanal. O pacote tem endereço exato, contatos da equipe e dos corretores parceiros, e o de uma versão anterior à 1.14 tem também o nome e o contato dos clientes das demandas: guarde-o como um documento.

## Tema do site

Desde a 1.12, `site.theme` leva o identificador do tema escolhido ([ADR-030](../../adr/adr-030-temas-do-site.md)); `null` é o visual padrão. Os arquivos do tema não vão no pacote.

Na importação, com a identidade incluída:

- a escolha é gravada mesmo que o tema não esteja instalado: o site fica no visual padrão, o resultado avisa, e copiar a pasta do tema basta para ele valer;
- um pacote sem o campo (anterior à 1.12) mantém o tema do site de destino.

## Divulgação nos marketplaces e portais

Cada conexão de marketplace e cada portal tem a própria seleção de ofertas ([ADR-024](../../adr/adr-024-destinos-de-divulgacao.md#8-exportação-e-importação)). **A seleção de cada destino não vai no pacote**: em outra instalação, o dono conecta os destinos de novo e a refaz.

Cada oferta leva só o **ponto de partida**, em `shareOnMarketplace` e `shareOnPortals`: se ela entra nos marketplaces e nos portais que forem ligados depois. Uma oferta tirada de um só destino continua com a marca do ponto de partida.

Na importação:

- as duas marcas viram o ponto de partida do site de destino, inclusive as de pacotes 1.x anteriores à seleção por destino;
- se o site já tem destinos, a oferta importada entra neles pelo ponto de partida. A marca falsa a deixa fora de todos os destinos daquele tipo, inclusive da seleção guardada de um marketplace desligado.

## Termos

Desde a 1.6, `terms` leva todas as versões dos textos que o titular lê: as autorizações dos formulários (`contact`, `alert`, `owner-lead`) e a página `/privacidade` (`privacy`) ([ADR-011](../../adr/adr-011-dados-pessoais-de-terceiros.md#3-versões-e-prova-do-aceite)). Cada versão tem o tipo, o identificador, a origem (`project` ou `owner`), o texto com os campos que o sistema preenche (`{prazo}`), a versão do projeto que serviu de base, a data e `inForce`, que marca a que o site de origem mostra. Quem publicou não vai.

Na importação:

- as versões do projeto são ignoradas, porque já vêm com o sistema;
- as do dono são acrescentadas. Se o identificador já existe no site de destino com outro texto, ou passa de 20 caracteres, a versão recebe outro número; se o texto já existe, nada é criado;
- a versão do dono que estava em vigor só passa a valer com a opção de substituir a identidade marcada. Se o site de origem seguia o texto do projeto, o termo em vigor no destino não muda;
- um texto que o painel recusaria (vazio, longo, sem `{prazo}` onde ele é obrigatório, com campo desconhecido ou link inseguro) e um tipo que a instalação não conhece são pulados, com o motivo no relatório;
- um pacote sem `terms`, de uma versão anterior, entra como antes e não muda os textos do site.

## Etapas do atendimento

Desde a 1.9, `contactLists` leva cada lista que o dono mudou: as etapas do funil de venda (`sale`), de locação (`rent`, com a temporada) e de captação (`owner`) e os motivos de perda (`lost_reason`), estes dos três funis. Cada item tem `code`, `label` e `active`, na ordem do painel. A lista que segue a inicial não vai, e as etapas fixas (`new`, `closed` e `lost`) também não.

Na importação:

- a lista só entra se a do site de destino ainda for a inicial; a que o dono já mudou não é trocada;
- um item inicial que falte no pacote entra desativado, porque o site pode ter contatos nele;
- a lista inteira é pulada, com o motivo no relatório, se tiver código desconhecido, nome repetido ou mais itens ativos que o permitido (8 etapas por funil, contando as três fixas, e 10 motivos);
- um pacote sem `contactLists`, de uma versão anterior, entra como antes e não muda as etapas.

## Importação

- Acrescenta e não apaga nada. Imóveis, ofertas, demandas e pessoas da equipe mantêm o `id`; o que já existe é pulado. Enviar o mesmo arquivo de novo continua uma importação interrompida.
- Bairros são casados por município e nome, e os endereços que tinham no site de origem levam à página deles; campos adicionais, por tipo e nome. A demanda cita o bairro pelo `id` do pacote; se o bairro não entrar, a demanda é pulada.
- A demanda entra sem quem a cadastrou, porque os acessos não vão no pacote: no site novo, só o dono e o assistente a veem.
- Num pacote anterior à 1.14, a demanda pode trazer o nome, o contato e as observações do cliente. Eles entram com o [prazo de guarda](../../guides/privacy.md#termos-e-prazos-de-guarda) do site de destino, contado das datas do pacote. Os que já passaram do prazo ficam por mais 30 dias, com o aviso ao dono no Início. Uma data no futuro vale como a da importação.
- O corretor parceiro que não passa nas regras do painel é pulado, e o imóvel entra sem ele.
- Um modelo de mensagem já mudado no site de destino não é sobrescrito; o de uma pessoa que não entrou na equipe é pulado.
- Cada registro passa pelas regras do painel. O que não passa é pulado e aparece no relatório da tela.
- O pacote inteiro é recusado quando não é ZIP, não tem um `manifest.json` deste formato, vem de um MAJOR mais novo ou tem `data.json` ilegível.
- A identidade só é substituída com a opção marcada na tela.
- Limites: 512 MB por pacote, 64 MB para o `data.json` descompactado, 10 MB por imagem e 20 fotos por imóvel.

## Versões

| Versão | Mudança |
| --- | --- |
| 1.0 | Primeira versão (#25). |
| 1.1 | `demands` em `data.json` e `counts.demands` no manifest, opcionais (#28). |
| 1.2 | `videoUrl` e `tourUrl` em cada imóvel, opcionais (#173). |
| 1.3 | `previousSlugs` em cada bairro, opcional: os endereços antigos da página (#274). |
| 1.4 | `shareWithAgents` em cada oferta, opcional; ausente vale liberada (#30). |
| 1.5 | Finalidade `seasonal` (temporada) na oferta e na demanda, e `maxGuests`, `minNights`, `cleaningFeeCents` e `seasonalRules` em cada oferta, opcionais (#241). Uma instalação anterior à 1.5 pula o imóvel com oferta de temporada e a demanda de temporada. |
| 1.6 | `terms` em `data.json` e `counts.terms` no manifest, opcionais: as versões dos textos de autorização e de privacidade (#482). |
| 1.7 | `minBedrooms`, `minParkingSpaces` e `minArea` em cada demanda, opcionais (#492). Uma instalação anterior importa a demanda sem os mínimos. |
| 1.8 | `messageTemplates` em `data.json` e `counts.messageTemplates` no manifest, opcionais (#494). Uma instalação anterior importa o resto. |
| 1.9 | `contactLists` em `data.json` e `counts.contactLists` no manifest, opcionais (#491). Uma instalação anterior importa o resto. |
| 1.10 | `partner` em cada imóvel, opcional: o corretor parceiro e a parte dele na comissão (#528). Uma instalação anterior importa o imóvel sem ele. |
| 1.11 | `hidePrice` em cada oferta, opcional: o anúncio diz "Preço sob consulta" e `priceCents` fica só no painel; ausente = o preço aparece (#526). Uma instalação anterior ignora o campo e **mostra o preço** no site: confira as ofertas antes de abrir o site. |
| 1.12 | `theme` em `site`, opcional: o identificador do [tema do site](#tema-do-site) (#590). Uma instalação anterior ignora o campo e fica no visual padrão. |
| 1.13 | `focus` em cada foto de imóvel, opcional: a parte à vista quando a foto é cortada na capa (`top`, `center` ou `bottom`); ausente = centro (#615). Uma instalação anterior ignora o campo e corta pelo centro. |
| 1.14 | `clientName`, `clientContact` e `notes` de cada demanda vão sempre vazios (#574). Os campos continuam obrigatórios, e uma instalação anterior importa a demanda sem os dados do cliente. |
| 1.15 | `authorizationWaiver` em cada imóvel, opcional: a marca que tira o aviso de anúncio sem autorização do proprietário (`external`, a autorização está fora do sistema, ou `own`, imóvel próprio); `null` ou ausente = sem marca (#577). Uma instalação anterior ignora o campo. |

Um campo novo e opcional sobe o MINOR; a instalação ignora os campos que não conhece. Tirar um campo ou mudar o tipo ou o sentido dele sobe o MAJOR, e a instalação mais antiga recusa o pacote.
