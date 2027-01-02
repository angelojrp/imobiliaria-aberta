# Exportação dos dados do site

Formato do pacote que o painel baixa em **Exportar e importar** (`/painel/dados`) e que outra instalação importa ([ADR-012](../../adr/adr-012-exportacao-e-importacao-dos-dados.md), #25). O documento normativo é o [JSON Schema](site-export-v1.schema.json), gerado dos schemas de [`src/portability/format.ts`](../../../src/portability/format.ts) por `npm run export:schema`. Este guia resume o uso. Para trazer imóveis de outro sistema, veja [Montar o pacote a partir de outro sistema](#montar-o-pacote-a-partir-de-outro-sistema).

## Pacote

Um arquivo `.zip` (sem ZIP64, métodos "armazenado" ou "deflate") com:

| Entrada | Conteúdo |
| --- | --- |
| `manifest.json` | `format` (`imobiliaria-aberta/site-export`; a importação também aceita o anterior à [#327](../../adr/adr-015-identidade-do-projeto.md#troca-dos-identificadores-antigos-327), `open-real-estate/site-export`, e uma instalação anterior à #327 não reconhece o novo), `version` (`MAJOR.MINOR`), `appVersion`, `exportedAt`, `siteName` e as contagens (`$defs.Manifest`). |
| `data.json` | `site`, `team`, `neighborhoods`, `attributes`, `properties`, desde a 1.1, `demands`, desde a 1.6, `terms`, desde a 1.8, `messageTemplates` e, desde a 1.9, `contactLists` (`$defs.Data`). |
| `media/<uuid>.<jpg\|png\|webp>` | Arquivo original de cada imagem citada em `data.json` pelo campo `file`. |

Os nomes seguem o modelo do projeto, com os mesmos códigos do [feed do marketplace](../README.md) (`sale`, `rent`, `house`, `published`...). Preços em centavos de real; datas em ISO 8601 (UTC); coordenadas em graus decimais, como texto.

## O que vai e o que fica

Vai: identidade do site com as imagens, equipe (sem a ligação com acessos), bairros, campos adicionais, imóveis com a localização completa e, desde a 1.2, os links de vídeo e tour, ofertas (inclusive rascunhos e retiradas) com custos, condições e escolhas de divulgação (nos marketplaces e portais, só o [ponto de partida](#divulgação-nos-marketplaces-e-portais)), valores dos campos, fotos na ordem da galeria, desde a 1.1, as demandas de compra ou aluguel ([ADR-013](../../adr/adr-013-demandas-de-compra-ou-aluguel.md)) com o nome e o contato do cliente (a demanda ligada a uma ficha de cliente vai só com os critérios, com esses campos e as observações vazios) e, desde a 1.6, os [termos](#termos). Desde a 1.8, vão os modelos de mensagem do WhatsApp mudados no painel, do site e das pessoas da equipe (#494); os modelos iniciais não vão. Desde a 1.9, vão as [etapas do atendimento](#etapas-do-atendimento) e os motivos de perda mudados pelo dono (#491). Desde a 1.10, vai o corretor parceiro anotado no imóvel (#528). Desde a 1.12, vai o identificador do [tema do site](#tema-do-site). Desde a 1.13, cada foto de imóvel leva o enquadramento escolhido para a capa (#615). Os contatos e as fichas de cliente não vão, nem o parceiro anotado neles.

Fica de fora: os arquivos dos temas de fora do projeto, usuários, sessões e passkeys, e-mail de envio, conexões a marketplaces e portais (endereços, chaves, tokens e a seleção de ofertas de cada um), estatísticas e preferências do resumo semanal. O pacote tem endereço exato, contatos da equipe, dos corretores parceiros e dos clientes das demandas: guarde-o como um documento.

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
- O corretor parceiro que não passa nas regras do painel é pulado, e o imóvel entra sem ele.
- Um modelo de mensagem já mudado no site de destino não é sobrescrito; o de uma pessoa que não entrou na equipe é pulado.
- Cada registro passa pelas regras do painel. O que não passa é pulado e aparece no relatório da tela.
- O pacote inteiro é recusado quando não é ZIP, não tem um `manifest.json` deste formato, vem de um MAJOR mais novo ou tem `data.json` ilegível.
- A identidade só é substituída com a opção marcada na tela.
- Limites: 512 MB por pacote, 64 MB para o `data.json` descompactado, 10 MB por imagem e 20 fotos por imóvel.

## Montar o pacote a partir de outro sistema

Para quem converte os imóveis de outro sistema (um programa, um script ou um agente de IA) e quer importá-los aqui. Esta seção, o [JSON Schema](site-export-v1.schema.json) e as [listas do IBGE](../../../data/ibge/README.md) bastam para montar o pacote: não é preciso ler o código. Com um agente de IA, comece pelo [guia para trazer os imóveis](../../guides/trazer-imoveis-com-ia.md), que diz como receber os dados e o que perguntar.

**Passar no JSON Schema não garante a importação.** O schema confere a estrutura e os códigos; os limites, os subtipos e as regras entre campos abaixo são conferidos na importação, e o registro que foge deles é pulado, com o motivo no relatório.

Comece pelo [exemplo mínimo](examples/README.md): um imóvel, uma oferta em rascunho e uma foto, com dados fictícios.

### Passo a passo

1. Leia os dados do sistema de origem e separe um registro por imóvel. Dois anúncios do mesmo imóvel, um de venda e um de aluguel, viram **um** imóvel com duas ofertas. O título, a descrição e as fotos são do imóvel: escolha os que servem às duas ("Cobertura para alugar" não serve à venda).
2. Crie os [identificadores](#identificadores-sempre-iguais) a partir do código de origem.
3. Ache o [município no IBGE](#município-e-bairro) e monte a lista de bairros.
4. Preencha o `data.json`, com toda oferta em **rascunho**: `status` com `draft` e `publishedAt` com `null`. Quem publica é o corretor, no painel, depois de conferir.
5. Baixe as [fotos](#fotos) para `media/`.
6. Escreva o `manifest.json`: `format` com `imobiliaria-aberta/site-export` e `version` com a versão deste guia que você seguiu (a última da [tabela](#versões)). Em `appVersion`, que não é conferido, diga que o pacote veio de uma conversão, e em `siteName`, o nome do sistema ou do site de origem.
7. Confira os dois arquivos com o JSON Schema (`$defs.Manifest` e `$defs.Data`) e com as regras desta seção.
8. Compacte com o `manifest.json` e o `data.json` **na raiz** do ZIP, e não dentro de uma pasta. Os JSON são UTF-8 sem BOM.
9. O dono importa o arquivo em **Exportar e importar** (`/painel/dados`), com a opção de substituir a identidade desmarcada, e lê o relatório.

Não leve dados de proprietários nem de clientes (nome, telefone, documento), e não copie o texto de observações internas para nenhum campo, inclusive o título, a descrição e a referência. Um dado do próprio anúncio que só está ali, como o máximo de hóspedes ou a taxa de limpeza, pode ir para o campo dele; avise o corretor para conferir.

### O que pode ir vazio

Todo campo que o schema marca como obrigatório precisa estar no JSON, mesmo sem valor. Um campo que falta faz o registro ser pulado.

| Campo | Sem valor | O que acontece |
| --- | --- | --- |
| `site` | `null` | O site mantém a própria identidade. É o recomendado: o dono a preenche no painel. |
| `team`, `neighborhoods`, `attributes` | `[]` | Nada é criado. |
| `demands`, `terms`, `messageTemplates`, `contactLists` | Não inclua | São dados de um site da Imobiliária Aberta. |
| `properties[].offers` | `[]` | O imóvel entra sem oferta. Use quando a origem não diz o preço ("Consulte"): não invente um nem ponha zero, e avise o corretor da finalidade que faltou. Se o preço é conhecido e só não deve aparecer, crie a oferta com ele e com `hidePrice` em `true`. |
| `properties[].attributeValues`, `properties[].photos` | `[]` | O imóvel entra sem eles. |
| `properties[].subtype` | `null` | Vale o [subtipo padrão](#tipos-e-subtipos) do tipo. Num terreno, isso é lote residencial: se a origem não diz o uso, avise o corretor. |
| `properties[].description`, `seoTitle`, `seoDescription` | `""` | A descrição fica para o corretor escrever; os textos para o Google são gerados. |
| `bedrooms`, `bathrooms`, `parkingSpaces`, `builtArea`, `landArea` | `null` | O anúncio não mostra o dado. Zero é um valor: "nenhuma vaga" é `0`, e "não sei" ou "não se aplica" (quartos de um terreno ou de uma sala) é `null`. |
| `location.cityCode` | `null` | O imóvel entra, e o painel pede o município. Ponha o nome em `cityText`. |
| `location.neighborhoodId` | `null` | Sem bairro, ou com o nome em `neighborhoodText`. |
| `location.reference`, `cityText`, `neighborhoodText` | `""` | Nada é mostrado. |
| `location.latitude`, `longitude`, `postalCode` | `null` | Sem ponto no mapa ou sem CEP. |
| `properties[].responsibleMemberId` | `null` | O corretor escolhe o responsável no painel. |
| `properties[].partner`, `videoUrl`, `tourUrl` | `null` ou não inclua | O imóvel entra sem eles. |
| `offers[].condoFeeCents`, `iptuCents` | `null` | Não informado. `iptuPeriod` continua obrigatório: use `month`. |
| `offers[].cleaningFeeCents` | `null` ou não inclua | Sem taxa de limpeza, ou não informada. Com `0`, o anúncio mostra "Taxa de limpeza R$ 0,00". |
| `offers[].availabilityCheckedAt`, `publishedAt` | `null` | Ninguém confirmou nem publicou ainda. |

As datas `createdAt` e `updatedAt` são obrigatórias e levam o fuso: `2026-11-01T12:00:00.000Z`. Se a origem não as tem, use a data da conversão: ela pode mudar a cada vez, porque só o `id` diz o que já entrou.

`available` também é obrigatório: `true`, a não ser que a origem diga que o imóvel foi vendido, alugado ou está reservado.

### Tipos e subtipos

`subtype` só aceita um código da linha do próprio `type`. Com um código de outro tipo, o imóvel é pulado.

| `type` | `subtype` aceitos | Com `null`, vale |
| --- | --- | --- |
| `house` | `house` (Casa), `sobrado` (Sobrado), `condo_house` (Casa de condomínio), `village_house` (Casa de vila) | `house` |
| `apartment` | `apartment` (Apartamento), `penthouse` (Cobertura), `kitnet` (Kitnet ou conjugado), `studio` (Studio), `flat` (Flat), `loft` (Loft) | `apartment` |
| `land` | `residential_lot` (Lote residencial), `commercial_lot` (Lote comercial) | `residential_lot` |
| `commercial` | `office` (Sala ou escritório), `store` (Loja ou ponto comercial), `warehouse` (Galpão ou depósito), `clinic` (Consultório), `commercial_building` (Prédio comercial) | nenhum |
| `rural` | `farm` (Chácara, sítio ou fazenda) | `farm` |

### Limites

Nos textos de uma linha (todos, menos a descrição do imóvel, a do bairro e as regras da temporada), espaços e quebras de linha repetidos viram um espaço antes da contagem. Cada emoji conta como dois caracteres ou mais. Os textos são puros: a marcação HTML e os códigos como `&ecirc;` apareceriam escritos no anúncio. Converta-os, com uma linha em branco (`\n\n`) entre os parágrafos da descrição. A importação não corta o texto longo: pula. Corte o título numa palavra inteira antes de montar o pacote e leve para a descrição o que ficar de fora.

| Campo | Limite | Fora do limite |
| --- | --- | --- |
| `properties[].title` | 3 a 120 caracteres | Imóvel pulado |
| `properties[].description` | até 5.000 caracteres | Imóvel pulado |
| `properties[].seoTitle` | até 70 caracteres | Imóvel pulado |
| `properties[].seoDescription` | até 160 caracteres | Imóvel pulado |
| `properties[].bedrooms`, `bathrooms`, `parkingSpaces` | inteiro de 0 a 99 | Imóvel pulado |
| `properties[].builtArea`, `landArea` | 0 a 100.000.000 m² | Imóvel pulado |
| `properties[].videoUrl`, `tourUrl` | endereço `https` de até 500 caracteres | Imóvel pulado |
| `properties[].location.reference` | até 200 caracteres | Imóvel pulado |
| `properties[].photos` | até 20 fotos | Fotos a mais puladas |
| `properties[].offers[].priceCents`, `condoFeeCents`, `iptuCents`, `cleaningFeeCents` | inteiro de 0 a 1.000.000.000.000 centavos | Oferta pulada |
| `properties[].offers[].maxGuests` | inteiro de 1 a 99 | Oferta pulada |
| `properties[].offers[].minNights` | inteiro de 1 a 90 | Oferta pulada |
| `properties[].offers[].seasonalRules` | até 2.000 caracteres | Oferta pulada |
| `properties[].attributeValues[].value` (texto) | 1 a 200 caracteres | Valor pulado |
| `properties[].attributeValues[].value` (número) | inteiro de 0 a 999.999.999 | Valor pulado |
| `attributes[]` | até 20 por tipo de imóvel | Campo pulado, com os valores |
| `attributes[].label` | 2 a 60 caracteres | Campo pulado, com os valores |
| `attributes[].unit` | até 20 caracteres | Campo pulado, com os valores |
| `neighborhoods[].name` | 1 a 100 caracteres | Bairro pulado |
| `neighborhoods[].description` | até 600 caracteres | Bairro pulado |
| `team[]` | até 50 pessoas | Pessoa pulada |
| `team[].name` | 1 a 120 caracteres | Pessoa pulada |
| `team[].role` | até 80 caracteres | Pessoa pulada |
| `team[].creci` | até 30 caracteres | Pessoa pulada |
| `media/*` | até 10 MB, 10.000 pixels por lado e 50.000.000 pixels no total | Foto pulada |

Um número negativo, ou com casas decimais onde se pede um inteiro, não passa no schema, e o **imóvel inteiro** é pulado, mesmo que o erro esteja numa oferta. A área pode vir com mais de uma casa decimal: a importação arredonda para uma.

Os limites do pacote estão em [Importação](#importação).

A pessoa da equipe só entra com um `whatsapp` brasileiro válido, com DDD. Se a origem não o tiver, deixe `team` vazio: o dono cadastra a equipe no painel.

### Regras entre campos

| Regra | Se não for seguida |
| --- | --- |
| Uma oferta por finalidade (`purpose`) em cada imóvel. | Só a primeira entra. |
| O subtipo é do mesmo tipo do imóvel. | Imóvel pulado |
| `latitude` e `longitude` vêm juntas, como texto em graus decimais com até 6 casas (`"-16.449800"`). Arredonde o que tiver mais. | Imóvel pulado |
| `postalCode` tem 8 dígitos, sem hífen. | Imóvel pulado |
| O bairro citado em `neighborhoodId` está em `neighborhoods` e é do mesmo município do imóvel. | O imóvel entra com o nome do bairro, que é criado no município dele; sem o bairro na lista, entra sem bairro. |
| O campo citado em `attributeId` está em `attributes` e é do tipo do imóvel; o valor é texto ou número, como o `valueType`. | Valor pulado |
| A pessoa citada em `responsibleMemberId` está em `team` ou já existe no site. | O imóvel entra sem responsável. |
| Cada `id` de oferta é único no pacote e no site. | Imóvel pulado |
| A condição marcada é da [finalidade](#condições-por-finalidade) da oferta. | A condição é desmarcada. |
| `maxGuests`, `minNights`, `cleaningFeeCents` e `seasonalRules` só valem em `seasonal`; `condoFeeCents` e `iptuCents`, só em `sale` e `rent`. | O valor é ignorado. |

Uma oferta de temporada entra em rascunho sem `maxGuests`, mas só pode ser publicada depois que o corretor o informar.

`priceCents` é o preço total em `sale`, o valor por mês em `rent` e a **menor diária** em `seasonal`. Se a origem dá o preço da temporada por pacote ou fim de semana, ou não diz a unidade, avise o corretor para conferir.

A rua, o número e o ponto conhecido vão em `location.reference`. O site só os mostra com `precision` em `reference` ou `point`.

Em `location.precision`, use `neighborhood` quando a origem não disser o que o proprietário autorizou mostrar: o site mostra o município e o bairro, e o corretor muda depois. `city` mostra só o município; `reference` soma a referência e o CEP; `point` soma o ponto no mapa.

`shareOnMarketplace`, `shareOnPortals` e `shareWithAgents` com `true` são o padrão de uma oferta criada no painel. Um rascunho não sai do painel, seja qual for o valor.

#### Condições por finalidade

Os oito campos de `conditions` são obrigatórios. Marque `true` só no que a origem afirma.

| `purpose` | Condições que valem |
| --- | --- |
| `sale` | `acceptsFinancing`, `acceptsFgts`, `acceptsExchange`, `documentsOk` |
| `rent` | `acceptsPets`, `furnished`, `suretyInsurance`, `securityDeposit`, `documentsOk` |
| `seasonal` | `acceptsPets` |

### Município e bairro

`cityCode` é o `codigo_ibge`, de 7 dígitos, de [`data/ibge/municipios.csv`](../../../data/ibge/municipios.csv), com as colunas `codigo_ibge,nome,uf`. Procure pelo nome **e** pela UF, sem diferença de acento nem de maiúsculas, porque há municípios de mesmo nome em estados diferentes:

```sh
grep -i ',porto seguro,BA$' data/ibge/municipios.csv
# 2925303,Porto Seguro,BA
```

Um distrito ou povoado não está na lista: use o município a que ele pertence e ponha o distrito como bairro. Sem certeza do município, deixe `cityCode` com `null` e o nome em `cityText` (até 100 caracteres; o resto é cortado). Com um código que não está na lista, o imóvel é pulado.

Ponha cada bairro uma vez em `neighborhoods`, com o `cityCode` e o nome, e cite o `id` dele no imóvel. O site de destino casa o bairro pelo município e pelo nome, sem diferença de acento nem de maiúsculas. Escreva o nome como deve aparecer no site ("Centro", e não "CENTRO"): bairros que só diferem na grafia são um só. Em `slug`, use o nome em minúsculas, sem acento, com hífens (`arraial-d-ajuda`). O mesmo `slug` pode se repetir em municípios diferentes.

### Identificadores sempre iguais

O imóvel, a oferta e a pessoa da equipe mantêm o `id` do pacote, e é por ele que a importação sabe o que já entrou. Se cada conversão sortear identificadores novos, importar de novo **duplica** os imóveis. Gere cada um a partir do código de origem, com UUID versão 5 ([RFC 9562](https://www.rfc-editor.org/rfc/rfc9562#name-uuid-version-5)), que dá sempre o mesmo resultado para o mesmo texto:

1. O espaço de nomes da conversão é o UUID v5 do endereço do sistema de origem, no espaço de nomes de URL da RFC (`6ba7b811-9dad-11d1-80b4-00c04fd430c8`).
2. Cada identificador é o UUID v5 de um nome, nesse espaço. O nome junta o tipo do registro e o código de origem: na oferta, o código do **imóvel** e a finalidade; na foto, o código do imóvel e o nome do arquivo na origem, antes de qualquer conversão; no bairro, o código do município e o `slug`.

```python
import uuid

origin = uuid.uuid5(uuid.NAMESPACE_URL, "https://sistema-antigo.example")

property_id = str(uuid.uuid5(origin, "property:CA-102"))
offer_id = str(uuid.uuid5(origin, "offer:CA-102:sale"))
```

O [exemplo](examples/README.md) usa o endereço acima. Confira a sua conversão com ele:

| Registro | Nome | Identificador |
| --- | --- | --- |
| Espaço de nomes | `https://sistema-antigo.example` | `0e850ea8-8834-5ca1-930b-b10459409e43` |
| Imóvel | `property:CA-102` | `d619105a-644d-53ec-876a-1f4de480adf2` |
| Oferta | `offer:CA-102:sale` | `82429beb-cb41-51ac-bfb6-d4a1c9881467` |
| Foto (nome do arquivo) | `photo:CA-102:fachada.png` | `529f6a3a-30a2-568b-a52f-757add3cd907` |
| Bairro | `neighborhood:2925303:centro` | `6e27a046-b6ae-5401-8465-d06108728ab0` |

- Use o código que não muda na origem: a referência do imóvel ou o número no endereço da página. Não use o título, o preço nem a posição na lista.
- Anote o endereço usado no passo 1 e escreva-o sempre igual: com `http` em vez de `https`, com `www.` ou com barra no fim, o resultado é outro.
- Se a origem repete o código em dois imóveis, acrescente algo que os diferencie e que também não mude.
- Quando um imóvel junta dois anúncios, escolha o código de um deles para o imóvel e as duas ofertas, e guarde a escolha junto do conversor. Mantenha-a mesmo que esse anúncio saia da origem: com outro código, o imóvel duplica.
- Se duas fotos do imóvel têm o mesmo nome de arquivo na origem (`101/grande.jpg` e `102/grande.jpg`), use o caminho ou o endereço completo no lugar do nome, em todas as fotos dele. Antes de compactar, confira que nenhum `file` se repete em `photos`: a importação não avisa, e uma foto toma o lugar da outra.
- Escreva os identificadores em minúsculas.

**Importar de novo pula o que já entrou; não atualiza.** Um preço novo ou uma foto nova na origem não chega ao imóvel que já está no site: mude-o no painel. **O painel não exclui imóveis**, e por isso uma importação errada não se desfaz por ele: importe primeiro um pacote com dois ou três imóveis, de preferência num site de teste, confira o resultado e só então importe o pacote completo.

### Fotos

- Cada foto é um arquivo `media/<uuid>.<extensão>`, com o UUID em minúsculas e a extensão `jpg` (não `jpeg`), `png` ou `webp`. Em `format`, use `jpeg`, `png` ou `webp`.
- O formato vale pelo conteúdo do arquivo, não pelo nome. Converta HEIC, GIF, AVIF e SVG antes; imagem animada é pulada.
- `width` e `height` são obrigatórios, em pixels. A importação mede a foto de novo.
- A ordem da lista é a da galeria, e a primeira foto é a capa. Com mais de 20, escolha as melhores. Não há tamanho mínimo, mas uma foto com menos de 1.200 pixels de largura fica ruim na capa.
- Leve a maior versão que a origem tiver, sem passar de 10 MB. O site gera as menores e tira os metadados, como a localização da câmera.
- Foto que não foi baixada fica fora de `photos`: citá-la sem o arquivo só gera um aviso no relatório.

### Conferir o resultado

A tela mostra quantos registros entraram e a lista dos ignorados, com o motivo de cada um. O registro pulado não desfaz o resto, e o conserto depende do que foi pulado:

- **O imóvel inteiro:** corrija-o no pacote e importe o arquivo inteiro de novo. O que já entrou aparece como "já existe neste site; não foi alterado", e isso é o esperado.
- **Só uma oferta, uma foto ou um valor de campo, e o imóvel entrou:** complete-o no painel. Importar de novo não resolve, porque o imóvel que já existe é pulado com tudo o que traz.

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

Um campo novo e opcional sobe o MINOR; a instalação ignora os campos que não conhece. Tirar um campo ou mudar o tipo ou o sentido dele sobe o MAJOR, e a instalação mais antiga recusa o pacote.
