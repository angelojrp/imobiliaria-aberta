# ADR-006 — Modelo do catálogo: imóvel e oferta

- **Status:** Aceito · implementado na issue #15 · atualizado em 2026-12-01 com o papel de corretor (#139); em 2026-12-02 com as UFs e os municípios do IBGE (#163) e com os custos e as condições da oferta (#153); e em 2026-12-03 com o mapeamento VRSync e RESO (#26), com o bairro padronizado e as páginas por bairro (#176) e com o CEP e o subtipo (#174); em 2026-12-10 com a temporada (#241); e em 2026-12-27 com o preço sob consulta (#526)
- **Data:** 2026-11-29
- **Deciders:** agente autônomo na issue #15, a confirmar pelo dono do produto (angelojrp) na revisão do PR
- **Escopo:** backend
- **Relacionado:** [ADR-002](adr-002-stack-da-aplicacao.md), [ADR-003](adr-003-autenticacao-do-painel.md), [ADR-004](adr-004-conexao-com-o-marketplace.md), issue [#15](https://github.com/angelojrp/imobiliaria-aberta/issues/15), [blueprint-backend.yaml](../../architecture/blueprint/blueprint-backend.yaml), [padrões a estudar](../research/existing-standards.md)

---

## Contexto

O corretor precisa criar, editar, publicar e retirar ofertas de venda ou aluguel ([MVP](../product/mvp.md)). O modelo de dados do catálogo é a base das fotos (#16), da localização (#17), dos campos adicionais por tipo (#18), da disponibilidade (#19), da busca (#20), da página da oferta (#21), da exportação (#25) e do feed do marketplace ([ADR-004](adr-004-conexao-com-o-marketplace.md)). Um erro aqui se propaga para todas essas peças.

Restrições: MySQL 8.4 e MariaDB 11.4 sem recursos específicos de um deles ([ADR-002](adr-002-stack-da-aplicacao.md)); telas simples para quem não é técnico; o site público nunca pode mostrar uma oferta que o corretor não publicou.

### O que existe hoje (e por que não basta)

Antes desta decisão, o banco só tinha as tabelas da instalação e da autenticação, e a página inicial dizia "Instalação em configuração".

---

## Decisão

### 1. Imóvel e oferta são registros separados

- **Imóvel** (`properties`): o que descreve o bem e não muda com a negociação. Tipo, título, descrição e características (quartos, banheiros, vagas, área útil e área do terreno, em m² com até uma casa decimal). As características são opcionais, porque um terreno não tem quartos.
- **Oferta** (`offers`): a negociação do imóvel. Finalidade, preço e estado de publicação. Pertence a um imóvel e sai junto com ele (chave estrangeira em cascata).
- Um imóvel tem **no máximo uma oferta por finalidade** (índice único em `property_id, purpose`). O mesmo imóvel pode estar à venda e para alugar ao mesmo tempo, com preços e publicação independentes.

Localização (#17), fotos (#16), disponibilidade (#19) e campos adicionais (#18, [ADR-007](adr-007-campos-adicionais-por-tipo.md)) acrescentam colunas ou tabelas a esse modelo nas próprias issues. A localização e as fotos pertencem ao imóvel; a disponibilidade pertence à oferta.

### 2. Vocabulário fechado, guardado como código

Os códigos ficam em inglês no banco (`varchar`) e os rótulos em português nas telas, num só arquivo (`src/catalog/model.ts`). O banco não usa `ENUM`: acrescentar um valor não exige migração.

| Campo | Códigos | Rótulos |
| --- | --- | --- |
| Tipo do imóvel | `house`, `apartment`, `land`, `commercial`, `rural` | Casa, Apartamento, Terreno ou lote, Comercial, Rural (chácara, sítio ou fazenda) |
| Finalidade | `sale`, `rent`, `seasonal` (desde a [#241](#atualização--temporada-241)) | Venda, Aluguel, Temporada |
| Estado da oferta | `draft`, `published`, `withdrawn` | Rascunho, Publicada, Retirada |

A lista de tipos é pequena de propósito. Ela deve ser revista com os exemplos do piloto e com o mapeamento VRSync/RESO (#26), que pode pedir tipos novos ou a divisão de algum deles.

### 3. Preço em centavos

O preço é um inteiro em centavos de real (`price_cents bigint unsigned`), positivo, até R$ 10 bilhões. Na venda é o valor total; no aluguel, o valor mensal. Inteiro evita erro de arredondamento e lê como `number` no Drizzle. O formulário aceita o formato brasileiro (`450.000`, `2.500,00`), em que o ponto separa milhares e a vírgula separa centavos.

Aluguel por temporada (diária), condomínio, IPTU e "preço sob consulta" ficam fora do MVP. Quando entrarem, serão uma finalidade nova ou colunas novas na oferta. Condomínio e IPTU entraram com a [#153](#atualização--custos-e-condições-da-oferta-153); a temporada, como finalidade nova, com a [#241](#atualização--temporada-241), em que o preço é a diária "a partir de"; e o preço sob consulta, como coluna da oferta, com a [#526](#atualização--preço-sob-consulta-526).

### 4. Ciclo de publicação

```text
rascunho ──publicar──▶ publicada ──retirar──▶ retirada
                           ▲                      │
                           └──────publicar────────┘
```

- Toda oferta nasce em **rascunho**.
- **Publicar** grava a data em `published_at`; publicar uma oferta já publicada não muda nada.
- **Retirar** tira a oferta do site sem apagá-la. Ela continua no painel e pode ser publicada de novo.
- Mudar preço ou dados do imóvel não altera o estado: uma oferta publicada continua publicada, com os valores novos.
- Não há exclusão no MVP. Retirar cobre o caso de uso, preserva o histórico para a exportação (#25) e evita perda de dados por engano.

### 5. Uma consulta pública só

O site público só lê o catálogo por `listPublishedOffers` (`src/catalog/catalog.ts`), que filtra `status = 'published'` e seleciona apenas campos públicos. A busca (#20), a página da oferta (#21) e o feed (ADR-004) partem dela ou de variações no mesmo arquivo, que acrescentam os próprios filtros (disponibilidade, divulgação no marketplace) sem relaxar o de publicação.

### 6. Quem cadastra

Dono e assistente cadastram, editam, publicam e retiram ofertas de todos os imóveis ([ADR-003](adr-003-autenticacao-do-painel.md): o assistente "gerencia todos os imóveis e fotos"). O corretor faz o mesmo só nos próprios imóveis (ver [Atualização — papel de corretor](#atualização--papel-de-corretor-139)). As rotas ficam em `/painel/imoveis`, dentro do plugin do painel, com sessão e CSRF conferidos.

---

## Alternativas consideradas

### A — Uma tabela só, com o imóvel e a oferta juntos — *rejeitada porque* o mesmo imóvel à venda e para alugar viraria dois cadastros com fotos e localização duplicadas, e as duas cópias divergiriam com o tempo.

### B — Várias ofertas por finalidade, com histórico de preços — *rejeitada por ora porque* o MVP não precisa de histórico e duas ofertas de venda ativas para o mesmo imóvel confundiriam o visitante. O histórico pode entrar depois numa tabela própria.

### C — Preço em `decimal(12,2)` — *rejeitada porque* o Drizzle devolve `decimal` como texto, o que espalha conversões pelo código. Centavos inteiros são exatos e simples de comparar.

### D — Estado como `ENUM` no banco — *rejeitada porque* cada valor novo exigiria migração com `ALTER TABLE`, e o comportamento de `ENUM` difere em detalhes entre MySQL e MariaDB.

### E — Excluir ofertas e imóveis pelo painel — *adiada porque* retirar já atende o MVP e a exclusão é irreversível. Se o piloto mostrar a necessidade, entra como ação restrita ao dono, com confirmação.

---

## Consequências

### Positivas

- O mesmo imóvel pode ter venda e aluguel, com fotos e localização num lugar só.
- A regra "só ofertas publicadas aparecem no site" fica numa consulta, coberta por testes.
- Tipos, finalidades e estados mudam sem migração.

### Negativas / trade-offs

- Os códigos fechados exigem validação na aplicação, porque o banco aceita qualquer texto na coluna.
- O formulário de cadastro junta imóvel e primeira oferta; a segunda oferta é criada na página do imóvel. Desde a [#253](#atualização--rascunho-com-7-campos-253), ele pede só o essencial.
- Sem exclusão, imóveis cadastrados por engano ficam no painel como rascunho.

---

## Plano de execução

- #15: tabelas `properties` e `offers`, painel em `/painel/imoveis` e lista de ofertas publicadas na página inicial.
- #16, #17, #18 e #19 estendem o modelo nas próprias issues; #20 e #21 usam a consulta pública.
- #26 revisa os tipos de imóvel e as finalidades à luz do VRSync e do RESO (ver [Atualização — mapeamento VRSync e RESO](#atualização--mapeamento-vrsync-e-reso-26)).

---

## Riscos

- **Vazamento de oferta não publicada** por uma consulta pública nova escrita fora de `src/catalog/catalog.ts`. Mitigação: regra no blueprint e no handbook e teste de que rascunho e oferta retirada não aparecem no site.
- **Tipos de imóvel insuficientes** para o mercado local. Mitigação: revisão com os exemplos do piloto e com o mapeamento #26; acrescentar um código não exige migração.

## Atualização — disponibilidade (#19)

A oferta ganhou `available` (padrão verdadeiro) e `availability_checked_at` (null até a primeira verificação). Confirmar ou marcar como indisponível grava a data; `listPublishedOffers` passou a filtrar `available = true`. Disponibilidade é independente do estado de publicação: a oferta indisponível continua publicada e volta ao site quando confirmada de novo. Desde a #75, publicar ou republicar uma oferta disponível também grava a data, como a confirmação; publicar uma indisponível mantém a data anterior.

## Atualização — localização (#17)

O imóvel ganhou a localização, com seis colunas:

| Coluna | Conteúdo |
| --- | --- |
| `city` | Município, obrigatório no formulário. Vazio só em imóveis cadastrados antes desta atualização. Desde a #163, só guarda o texto antigo; veja [UFs e municípios do IBGE](#atualização--ufs-e-municípios-do-ibge-163). |
| `neighborhood` | Bairro ou localidade (distrito, povoado), opcional. Desde a #176, só guarda o texto antigo; veja [Bairro padronizado](#atualização--bairro-padronizado-e-páginas-por-bairro-176). |
| `reference` | Referência para chegar (rua, número, ponto conhecido), opcional. |
| `latitude`, `longitude` | Ponto opcional, `decimal(9,6)` em graus decimais. Os dois vêm juntos ou nenhum. |
| `location_precision` | Quanto da localização o site pode mostrar. |

A precisão é um vocabulário fechado em `src/catalog/model.ts`, cumulativo:

| Código | O anúncio mostra |
| --- | --- |
| `city` | Só o município |
| `neighborhood` | Município e bairro ou localidade |
| `reference` | Município, bairro e referência |
| `point` | Município, bairro, referência e o ponto no mapa |

- O corretor escolhe a precisão em cada imóvel; o formulário não tem valor padrão, para que a escolha seja explícita. Imóveis anteriores recebem `city`, o nível que menos expõe.
- Escolher um nível exige o dado do nível: `neighborhood` exige o bairro, `reference` a referência e `point` as coordenadas. Os dados não exibidos continuam guardados no painel.
- Publicar não exige coordenadas.
- O corte acontece em `publicLocation` (`src/catalog/model.ts`), chamado por `listPublishedOffers`. O que não foi autorizado não sai do módulo do catálogo; a busca (#20), a página da oferta (#21) e o feed ([ADR-004](adr-004-conexao-com-o-marketplace.md)) usam o mesmo corte.
- O site mostra o ponto como texto e como link web de mapas e link `geo:`, que abre o aplicativo de mapas do celular sem depender de um serviço de mapas externo. Um mapa embutido fica para a página da oferta (#21), se o piloto pedir.
- O corretor não precisa digitar as coordenadas (#527): o painel lê o ponto do link de mapa ou do endereço `geo:` colado, sem acessar o endereço (o link encurtado é recusado), ou da localização do navegador, pedida só no clique em "Usar onde estou". Informar o ponto não muda a precisão exibida.
- O formulário aceita coordenadas com ponto ou vírgula decimal (`-16,2861`), até seis casas.

Fora do escopo: estado (UF) e CEP, porque a instalação atende um mercado local (a UF entrou com a #163, abaixo); geocodificação de endereço, que dependeria de um serviço externo; e ponto aproximado (deslocado), que pode entrar como mais um nível de precisão.

## Atualização — papel de corretor (#139)

O imóvel ganhou `created_by_user_id`, opcional, com `ON DELETE SET NULL`: quem cadastrou pelo painel. Os imóveis cadastrados antes ficam sem autor.

Com o papel de corretor ([ADR-003](adr-003-autenticacao-do-painel.md#papel-de-corretor-139)), o catálogo passou a ter escopo por pessoa:

- O corretor mantém um imóvel se o **cadastrou** ou se a pessoa da Equipe ligada a ele é a **responsável** (`responsible_member_id`, #71). A regra vale para o imóvel e tudo o que é dele: ofertas, fotos, campos adicionais, localização e disponibilidade. Dono e assistente mantêm todos.
- A regra fica numa função só, `canManageProperty` (`src/catalog/access.ts`), chamada por um hook de todas as rotas do catálogo, das ofertas e das fotos que levam o imóvel na URL, antes de ler o corpo. Para o corretor, o imóvel de outro e o que não existe recebem o mesmo 404, sem revelar que ele existe. A lista, os filtros e os contadores do painel usam a mesma regra em SQL (`managedPropertiesFilter`).
- Ao cadastrar, o corretor vira o responsável. Ele não troca o responsável e não exclui imóveis; a exclusão continua fora do MVP para todos.
- Remover o acesso do corretor deixa o autor em branco. Os imóveis continuam no catálogo e no site, e o responsável segue as regras de quando a pessoa é ocultada ou excluída.
- Imóveis antigos, sem autor nem responsável, ficam só com o dono e o assistente até alguém escolher o responsável.

**Alternativa considerada:** *conferir o escopo dentro de cada consulta de gravação (`WHERE` com o autor ou o responsável):* rejeitada por ora. Espalharia a regra por todas as funções de `catalog.ts` e das fotos; o hook único cobre todas as rotas, e um teste confere que nenhuma rota com o imóvel na URL fica de fora. A janela entre a checagem e a gravação é a da própria requisição.

## Atualização — UFs e municípios do IBGE (#163)

O município do imóvel era texto livre. O mesmo lugar aparecia escrito de jeitos diferentes ("Porto Seguro", "porto seguro", "P. Seguro"), a busca por localidade errava e os padrões externos pedem UF e município: VRSync e RESO (#26), dados estruturados do Google (#152) e feed para portais.

**Tabelas de referência.** `states` (sigla, código do IBGE de 2 dígitos e nome) e `cities` (código do IBGE de 7 dígitos, nome oficial e UF) guardam a lista oficial do IBGE. A fonte são os arquivos versionados [`data/ibge/`](../../data/ibge/README.md), com a data de referência e a licença; a migração 0011 cria as tabelas e a 0012, gerada desses arquivos por `scripts/ibge-localidades.ts`, as carrega com `INSERT ... ON DUPLICATE KEY UPDATE` pelo código do IBGE. Rodar a carga de novo não duplica nada, e o site no ar nunca consulta o IBGE. Quando o IBGE criar ou renomear um município, o mesmo script baixa a lista e gera uma migração nova.

**Imóvel.** A coluna `city_code` (referência a `cities`, sem cascata) é a fonte do município: o nome e a UF exibidos vêm da tabela, e o site mostra "Município – UF". O formulário tem a UF e o município; o imóvel só é salvo com um município da lista e da UF escolhida. Sem JavaScript, o botão "Atualizar municípios" remonta o formulário com a lista da UF; com JavaScript, a lista muda ao escolher a UF, e o próprio campo do município filtra a lista ao digitar. A precisão de localização não muda: o município aparece em todos os níveis.

**UF padrão do site.** O dono escolhe a UF padrão na identidade do site (`site.state`). O formulário do imóvel já começa nela.

**Imóveis existentes.** `city` passa a guardar só o texto antigo, enquanto `city_code` for nulo. Depois das migrações, `linkLegacyCities` liga o texto igual ao nome de um município, sem diferença de acento, caixa ou espaços (a mesma normalização da busca). Ele também aceita a UF escrita no fim ("Bom Jesus - PI"). Se o nome existe em mais de uma UF, vale a UF padrão do site, e escolher a UF padrão depois roda a ligação de novo. O que não casar continua no site com o texto antigo, sem UF, e aparece no painel com "Confirme o município". O filtro `pendingCityFilter` identifica esses imóveis; por ora a marca fica na lista de imóveis do painel, e as pendências do início (#156), que tratam só de ofertas, ainda não os mostram. Salvar o imóvel com um município da lista apaga o texto antigo.

**Alternativas consideradas:**

- *Consultar a API do IBGE no formulário:* rejeitada. Ela depende de rede com o site no ar, o que a hospedagem compartilhada não garante, e o cadastro pararia se o serviço caísse.
- *Carregar os CSV no início da aplicação, fora das migrações:* rejeitada. Seria um mecanismo novo de inicialização, além das migrações que o CI já testa em MySQL e MariaDB.
- *Casar os imóveis antigos em SQL, com uma colação sem acento:* rejeitada. As colações diferem entre MySQL e MariaDB e dependem do charset da instalação, e a UF padrão ainda não existe na hora da migração. Em TypeScript, a regra é a mesma da busca e roda de novo quando o dono escolhe a UF.

## Atualização — custos e condições da oferta (#153)

Condomínio, IPTU e "aceita financiamento?" são as primeiras perguntas do interessado, e só cabiam na descrição livre. Pertencem à negociação, não ao bem, então ficam na **oferta**: uma venda e um aluguel do mesmo imóvel têm condições diferentes. Os campos são colunas de `offers`, não campos adicionais por tipo ([ADR-007](adr-007-campos-adicionais-por-tipo.md)), porque a busca filtra por eles em SQL e o ADR-007 guarda valores por imóvel e por tipo.

| Coluna | Conteúdo |
| --- | --- |
| `condo_fee_cents` | Condomínio por mês, em centavos como o preço (`bigint unsigned`). Nulo = não informado. |
| `iptu_cents` | IPTU, em centavos, no período de `iptu_period`. Nulo = não informado. |
| `iptu_period` | `month` (padrão) ou `year`. O anúncio sempre mostra o IPTU por mês (valor anual ÷ 12, arredondado). |
| `accepts_financing`, `accepts_fgts`, `accepts_exchange` | Condições da **venda**: financiamento, FGTS e permuta. |
| `accepts_pets`, `furnished`, `surety_insurance`, `security_deposit` | Condições do **aluguel**: animais, mobiliado, seguro-fiança e caução. |
| `documents_ok` | Documentação em dia, nas duas finalidades. |

As condições são `boolean NOT NULL DEFAULT false`: desmarcada e "nunca informada" são a mesma coisa. Os códigos e os rótulos ficam em `src/catalog/model.ts` (`SALE_CONDITIONS`, `RENT_CONDITIONS`, `COMMON_CONDITIONS`).

- **Migração 0014:** só acrescenta colunas nulas ou com padrão. As ofertas existentes seguem como estavam: sem custos e sem condições. A migração foi conferida num banco com ofertas gravadas na estrutura anterior.
- **Só o que vale para a finalidade:** `parseTerms` descarta as condições de outra finalidade (marcar "aceita animais" numa venda não grava nada), e `markedConditions` repete o corte na leitura.
- **Anúncio:** o bloco "Quanto custa por mês" mostra condomínio e IPTU por mês e, no aluguel, o **total estimado** (aluguel + condomínio + IPTU mensal, `monthlyCosts`). Na venda não há total: o preço é único. O bloco some quando a oferta não tem condomínio nem IPTU, como nas ofertas antigas. A lista "Condições" mostra só as marcadas. O cartão de aluguel da busca traz o total mensal.
- **Busca:** dois filtros, `financiamento=1` (vendas que aceitam financiamento) e `animais=1` (aluguéis que aceitam animais). A consulta confere a finalidade além da marcação. Num imóvel com venda e aluguel, o filtro tira da lista a oferta que não combina e destaca a que combina. Os dois juntos não encontram nada, pois as condições são de finalidades diferentes.
- **Painel:** o formulário de imóvel novo e o de oferta nova recebem os campos; a oferta existente ganha "Custos e condições" em `POST /painel/imoveis/:id/ofertas/:offerId/custos`, sob a checagem de escopo do corretor. Desde a [#251](#atualização--edição-em-abas-251), preço, custos e condições vão juntos em `POST …/ofertas/:offerId`.

**Alternativas consideradas:**

- *Condições como lista ou JSON numa coluna só:* rejeitada. O filtro precisaria de `JSON_CONTAINS` ou de `LIKE`, que diferem entre MySQL e MariaDB, e uma coluna por condição lê e filtra com `WHERE`.
- *Usar os campos adicionais por tipo (ADR-007):* rejeitada. Eles valem por imóvel e por tipo, não por finalidade, e a busca não os filtra.
- *Total mensal gravado em coluna:* rejeitada. É derivado do preço, do condomínio e do IPTU; gravar convida à divergência quando o preço muda.
- *Condomínio e IPTU zero como "isento":* adiada. Em branco já significa "não mostrar"; o valor precisa ser positivo, como o preço.

Fora do escopo: mapeamento dos custos e das condições para VRSync e RESO (#26).

## Atualização — mapeamento VRSync e RESO (#26)

O [mapeamento VRSync e RESO](../research/vrsync-reso-mapping.md) revisou o vocabulário deste ADR. Nada muda no modelo por ora; o estudo registra propostas para as issues seguintes:

- **Finalidades:** venda e aluguel continuam. A temporada existe nos dois padrões, mas segue fora do MVP.
- **Tipos:** os cinco tipos continuam. Para o VRSync, eles são largos demais, sobretudo "Comercial". A proposta é um subtipo opcional com vocabulário fechado por tipo, decidido na #174, que é a primeira a precisar dele.
- **Lacunas para os portais:** CEP (previsto na #174), bairro em toda oferta, 5 fotos em JPG e limites de tamanho do título e da descrição. A precisão "só o município" não tem equivalente no VRSync.
- **Custos e condições (#153):** condomínio e IPTU têm equivalente nos dois padrões. Documentação em dia e FGTS não têm em nenhum; o feed próprio (#27) deve levá-los. Uma condição desmarcada nunca vira valor negativo nos padrões.

## Atualização — bairro padronizado e páginas por bairro (#176)

Quem procura imóvel busca pelo bairro ou pela praia, e o site só tinha a busca geral. Com o bairro em texto livre, o mesmo lugar aparecia escrito de jeitos diferentes ("Centro", "centro", "Centro Histórico"), e não havia como montar uma página por bairro nem pôr cada uma no mapa do site (#152).

**Lista de bairros.** A tabela `neighborhoods` guarda a lista que o dono mantém: `id`, `city_code` (o município da lista do IBGE, sem cascata), `name`, `slug` (o endereço da página, único no site) e `description` (um texto curto, até 600 caracteres, opcional). O bairro pertence a um município, porque o mesmo nome se repete entre municípios e o site pode atender mais de um. O nome é único no município sem diferença de acento, caixa ou espaços; a conferência é feita na aplicação, como a da busca (`normalizeSearchText`), porque as colações diferem entre MySQL e MariaDB. O endereço vem do nome ("Arraial d'Ajuda" → `arraial-d-ajuda`); se outro bairro já o usa, ganha o município (`centro-santa-cruz-cabralia`) e, em último caso, um número. Renomear o bairro muda o endereço, e o antigo redireciona ([#274](#atualização--unir-bairros-e-endereços-antigos-274)).

**Imóvel.** A coluna `neighborhood_id` (referência a `neighborhoods`, sem cascata) é a fonte do bairro: o site mostra o nome da lista. A coluna `neighborhood` passa a guardar só o texto antigo, enquanto `neighborhood_id` é nulo. O formulário do imóvel escolhe o bairro numa lista com os bairros de todos os municípios, agrupados por município, que funciona sem JavaScript; o servidor confere que o bairro é do município escolhido. Escolher um bairro apaga o texto antigo. A precisão de localização não muda: `neighborhood` agora exige um bairro da lista.

**Quem mantém.** Só o dono cria, renomeia, escreve o texto e exclui bairros, em `/painel/imoveis/bairros`. Dono, assistente e corretor escolhem o bairro do imóvel na lista. Bairro com imóvel não é excluído (a chave estrangeira sem cascata garante isso mesmo com gravações simultâneas).

**Migração do texto livre.** A migração 0017 só cria a tabela e a coluna. Depois das migrações, `linkLegacyNeighborhoods` (`src/catalog/neighborhoods.ts`) leva para a lista os bairros digitados: para cada imóvel com o município confirmado e o bairro só em texto, usa o bairro do mesmo município com o mesmo nome normalizado ou, sem ele, cria o bairro (sem texto) com o nome digitado; depois liga o imóvel e apaga o texto. Grafias iguais a menos de acento, caixa ou espaços viram um bairro só; grafias diferentes viram bairros diferentes, que o dono pode renomear. O imóvel cujo município ainda falta confirmar (#163) fica com o texto, que o formulário mostra como dica; a ligação roda de novo quando o dono escolhe a UF padrão e depois de salvar um imóvel. Rodar de novo não muda nada, e a data de alteração do imóvel não muda.

**Páginas públicas.**

- `/bairros/:slug`: trilha Início › Bairros › nome, o município, o título "Imóveis em <bairro>", o texto do corretor, a contagem por finalidade ("8 à venda · 3 para alugar"), até 6 cartões e o link "Ver os N imóveis do bairro", que abre a busca já filtrada (`/?bairro=<slug>`).
- `/bairros`: a lista dos bairros com página, com as contagens. "Bairros" entra no menu do site quando há pelo menos um.
- **Quais ofertas contam:** só as publicadas e disponíveis de imóveis ligados ao bairro cuja precisão mostra o bairro no anúncio (`neighborhood`, `reference` ou `point`; `NEIGHBORHOOD_PRECISIONS` em `model.ts`). Listar no bairro um imóvel com "só o município" revelaria o bairro que o corretor escondeu. Bairro sem oferta que conte responde 404, fica fora do menu e do mapa do site e sai deles na hora em que a última oferta sai do ar.
- **Mapa do site:** `/bairros` e cada `/bairros/:slug` com oferta no ar, com a data da alteração mais recente entre o bairro, os imóveis e as ofertas.
- **Busca:** o filtro `bairro=<slug>` vale depois do corte de `publicLocation`, como a localidade. Um endereço fora da lista ou do formato responde 400, como os outros filtros.
- **Título:** "Imóveis em <bairro>", e não "no", que erra o gênero de praias e localidades ("no Praia do Forte").

**Alternativas consideradas:**

- *Lista de bairros sem município:* rejeitada. "Centro" existe em quase todo município, e o site pode atender mais de um.
- *Deixar o texto antigo solto até o dono confirmar cada imóvel:* rejeitada. As páginas de bairro nasceriam vazias e o dono teria de recadastrar o que já digitou. Criar a lista a partir dos textos preserva o trabalho; juntar grafias diferentes fica com o dono, renomeando.
- *Conferir o nome único com um índice no banco:* rejeitada. A comparação sem acento dependeria da colação, que difere entre MySQL e MariaDB. O índice único fica no endereço, que já é normalizado.
- *Endereço fixo, que não muda ao renomear:* rejeitada por ora. Um endereço que não acompanha o nome confunde quem compartilha o link; desde a #274, o endereço antigo redireciona para o novo.
- *Página com todos os imóveis do bairro, sem a busca:* rejeitada. A busca já tem os filtros de finalidade, tipo e condições; a página do bairro apresenta e leva até ela.

Fora do escopo: mapa ou polígono do bairro e o bairro no feed dos portais (#174), que o [mapeamento VRSync e RESO](../research/vrsync-reso-mapping.md) aponta como lacuna.

## Atualização — unir bairros e endereços antigos (#274)

A lista juntava grafias diferentes do mesmo bairro ("S. José" e "São José"), sem jeito de uni-las, e renomear um bairro quebrava os links já compartilhados.

- **Unir:** `mergeNeighborhoods` passa imóveis, demandas e alertas de um bairro para outro do mesmo município, numa transação, e tira o primeiro da lista. O dono confere os números antes. Os parecidos são só uma sugestão (`similarityKey`: abreviações, acento e partículas; numeral diferente separa).
- **Alertas:** cada inscrição continua sendo a mesma linha, para o link de descadastro já enviado valer. Quem se inscreveu pode receber os imóveis que já estavam no outro bairro.
- **Endereços antigos:** a tabela `neighborhood_slugs` (migração 0034) guarda o endereço de antes do novo nome e o do bairro unido. `/bairros/<antigo>` e `/?bairro=<antigo>` respondem 301 para o atual, com `no-cache`, porque um bairro novo pode passar a usar o endereço: o atual sempre vence. Sem página pública no destino, `/bairros/<antigo>` responde 404, como o atual. Vão na exportação (formato 1.3).
- **Bairro que falta:** no cadastro e na aba Localização, o dono escreve o nome e o bairro nasce ao salvar; o igual é aproveitado. A regra de quem pode fica em `canCreateNeighborhoods`.
- **Município inicial:** imóvel, demanda e bairro novos começam no município do último imóvel da pessoa ou, sem ele, na primeira cidade de atuação da Identidade que estiver na UF padrão.
- **Excluir:** continua só para bairro sem imóveis; a confirmação diz quantas demandas ficam sem bairro e quantos alertas se perdem.

## Atualização — CEP e subtipo (#174)

O feed para os portais (#174, [ADR-004](adr-004-conexao-com-o-marketplace.md#atualização--feed-para-os-portais-174)) precisa de dois dados que o modelo não tinha. As duas colunas são opcionais e não mudam o site para os imóveis existentes (migração 0019).

**CEP.** `properties.postal_code`, `char(8)`, só os dígitos; o formulário aceita `45810-000`, `45810000` ou `45.810-000` (`parsePostalCode`). O VRSync o exige em todo anúncio. Como em muitos municípios o CEP identifica a rua, ele segue a precisão da localização de dois jeitos:

- **no site**, `publicLocation` só o devolve a partir da precisão `reference`, junto da referência;
- **nos portais**, ele vai quando o anúncio mostra o bairro, porque o VRSync não aceita anúncio sem CEP e o portal recebe o pedido de mostrar só o bairro. É a única exceção ao "nada além do que o site mostra", registrada no ADR-004, e o formulário avisa o corretor.

**Subtipo.** `properties.subtype`, `varchar(30)`, sem `ENUM`, com o vocabulário fechado por tipo em `src/catalog/model.ts` (`PROPERTY_SUBTYPES`), conforme a proposta do [mapeamento VRSync e RESO](../research/vrsync-reso-mapping.md#revisão-dos-tipos-e-das-finalidades). Os cinco tipos continuam a servir à busca e às telas; o subtipo só classifica o anúncio nos portais. Em branco vale o padrão do tipo (`PROPERTY_SUBTYPE_DEFAULTS`); o tipo Comercial não tem padrão, porque nenhum valor serve a sala, loja e galpão, e sem subtipo a oferta comercial fica com pendência nos portais.

| Tipo | Subtipos (o primeiro é o padrão, exceto em Comercial) |
| --- | --- |
| Casa | Casa, Sobrado, Casa de condomínio, Casa de vila |
| Apartamento | Apartamento, Cobertura, Kitnet ou conjugado, Studio, Flat, Loft |
| Terreno ou lote | Lote residencial, Lote comercial |
| Comercial | Sala ou escritório, Loja ou ponto comercial, Galpão ou depósito, Consultório, Prédio comercial (sem padrão) |
| Rural | Chácara, sítio ou fazenda |

O formulário lista os subtipos de todos os tipos, agrupados por tipo, para funcionar sem JavaScript; o servidor recusa um subtipo de outro tipo. Se o tipo mudar e o subtipo gravado deixar de ser dele, `effectiveSubtype` o ignora e volta ao padrão do tipo.

Fora do escopo: mostrar o subtipo no site e levá-lo, com o CEP, ao feed próprio do marketplace (#27), o que pede um MINOR no contrato.

**Alternativas consideradas:**

- *Tipos novos em vez de subtipo:* rejeitada. Multiplicaria os atalhos e os filtros da busca por valores que só os portais distinguem.
- *CEP só a partir da precisão `reference`, também nos portais:* rejeitada. A precisão mais usada é `neighborhood`, e quase nenhuma oferta iria aos portais sem expor a referência no site.

## Atualização — edição em abas (#251)

A página do imóvel empilhava todos os formulários, e salvar um perdia o que estava digitado nos outros. A edição passa a ter seis abas (Resumo, Preço e condições, Dados, Fotos e vídeo, Localização e Proprietário), cada uma com endereço próprio, montada no servidor. O banco não muda.

- **Gravação por aba:** os dados (com os campos adicionais do [ADR-007](adr-007-campos-adicionais-por-tipo.md)), a localização, os links de mídia e cada oferta têm rota própria e gravam só as próprias colunas.
- **Município por confirmar (#163):** continua pendente até salvar a aba Localização. As outras abas podem ser salvas antes disso; o anúncio segue no site.
- **Campos adicionais ao trocar o tipo:** os do tipo anterior são ignorados no envio e continuam gravados.
- **Ficha e QR Code (#155):** saem da página do imóvel e ficam na tela Divulgar.

## Atualização — rascunho com 7 campos (#253)

O cadastro pede só finalidade, tipo, preço, título, UF, município e bairro (opcional). O imóvel nasce em rascunho e abre a aba Preço e condições, o primeiro passo depois do Resumo (#274); o resto se completa nas abas.

- **Precisão inicial:** sem uma escolha da pessoa, o anúncio mostra o bairro, se houver, ou só o município. A referência e o ponto no mapa continuam a exigir escolha explícita na aba Localização.

## Atualização — temporada (#241)

O site só anunciava venda e aluguel mensal, e o corretor que trabalha com temporada precisa mostrar o preço da diária e receber o contato. Esta atualização revê o §3, que deixou a temporada fora do MVP. As datas continuam combinadas direto com o corretor: o site **não controla** calendário, reservas nem pagamento.

**Finalidade.** `seasonal` ("Temporada") entra em `OFFER_PURPOSES`. Como as outras, é uma oferta do imóvel, então o mesmo imóvel pode estar à venda, para alugar e para temporada, com preços e publicação independentes (o índice único continua sendo `property_id, purpose`). O código cabe no `varchar(10)` e não pede migração.

**Preço.** `price_cents` guarda a diária "a partir de": o menor valor, que o corretor informa sabendo que as datas mudam o preço. A diária sai sempre com a unidade (`formatOfferPrice`: "R$ 500/diária", sem os centavos quando são zero, #610) e, sozinha, com o "a partir de" (`offerPriceLabel`: "A partir de R$ 500/diária"). O anúncio leva o aviso "Consulte datas e valores com o corretor."

**Hospedagem.** Quatro colunas de `offers`, nulas nas outras finalidades (migração 0042, que só acrescenta colunas nulas):

| Coluna | Conteúdo |
| --- | --- |
| `max_guests` | Máximo de hóspedes, de 1 a 99. Obrigatório para salvar a oferta na aba Preço e condições e para publicá-la. |
| `min_nights` | Mínimo de noites, de 1 a 90, opcional. |
| `cleaning_fee_cents` | Taxa de limpeza em centavos, opcional. |
| `seasonal_rules` | "Valores e regras", texto de até 2.000 caracteres, opcional: alta temporada, feriados, horários e regras da casa. |

- **Condições.** Só "aceita animais", na mesma coluna do aluguel (`accepts_pets`). Condomínio, IPTU, garantias do aluguel mensal e "documentação em dia" não valem para a temporada: `parseTerms` os descarta e `monthlyCosts` devolve `null`, então o anúncio não mostra "Quanto custa por mês".
- **Rascunho.** O cadastro do rascunho ([#253](#atualização--rascunho-com-7-campos-253)) continua com 7 campos, e a temporada nasce sem o máximo de hóspedes. `publishOffer` recusa publicar a oferta de temporada sem ele (devolve `incomplete`), e o painel leva à aba que o pede. A regra fica na gravação, para nenhum caminho publicar sem ele.
- **Lembrete da lei.** O formulário lembra que a locação para temporada vai até 90 dias (Lei 8.245/1991, art. 48) e que o condomínio pode ter regras próprias.
- **Disponibilidade.** Continua só a marca que põe ou tira o anúncio do ar. Na temporada, os botões e a confirmação perguntam se o imóvel ainda é anunciado ("Continua anunciado", "Não anuncia mais"), não se há datas livres, e o anúncio não mostra o selo "Disponível".

**Site.** O cartão e a página do imóvel mostram a diária com o "a partir de", o aviso e o bloco "Hospedagem". O contato usa o WhatsApp e o formulário de sempre, com o texto da temporada ("Quero alugar para temporada", "Quais datas estão livres?") e sem campos de data. Título, descrição e dados estruturados levam a diária como diária: no JSON-LD, a oferta é `LeaseOut` com a unidade `DAY` e `minPrice`, e a residência ganha `occupancy` com o máximo de hóspedes. A página do bairro ("2 para temporada"), o mapa do site (`/?finalidade=seasonal`), a ficha, os textos e as imagens de divulgação, as demandas, os alertas, as estatísticas e a exportação reconhecem a finalidade.

**Busca.**

- `?finalidade=seasonal` e `?hospedes=N` (máximo de hóspedes de ao menos N). Como `financiamento=1` só encontra venda, `hospedes` só encontra temporada.
- A faixa de preço (`preco`, `preco_min`) vale para a diária só quando a finalidade escolhida é a temporada. Sem finalidade, ou com venda ou aluguel, a oferta de temporada fica fora da faixa, para a diária não se misturar com o preço de venda ou o aluguel mensal (`listPublishedOffers` recebe em `pricePurpose` a finalidade da faixa).
- A ordem por preço (`ordem=menor-preco|maior-preco`, #235) segue a mesma regra: sem finalidade, os imóveis com a temporada em destaque vêm depois dos demais, na mesma ordem de preço, para a diária não passar à frente de um aluguel mensal ou de uma venda.
- `animais=1` passa a valer para aluguel e temporada.

**Fora dos feeds e dos agentes.** *(Os agentes passaram a receber a temporada na [#364](adr-018-consultas-de-agentes-de-ia.md#atualização--temporada-no-contrato-11-364), com a unidade do preço; o parágrafo abaixo vale para os feeds.)* A temporada não vai ao feed do marketplace, ao feed dos portais nem às consultas de agentes de IA ([ADR-004](adr-004-conexao-com-o-marketplace.md#atualização--temporada-fora-dos-feeds-241), [ADR-018](adr-018-consultas-de-agentes-de-ia.md)). O contrato `/v1` só conhece venda e aluguel mensal, o VRSync não aceita aluguel mensal e temporada no mesmo anúncio, e o contrato dos agentes tem a finalidade em lista fechada. Os três contratos usam `SHARED_PURPOSES` (venda e aluguel), e `listPublishedOffers` descarta a temporada quando recebe `marketplace`, `portals` ou `agents`. As telas de escolha desses canais não listam a oferta de temporada, e a demanda de temporada não é compartilhada.

**Exportação.** O formato sobe para 1.5, com `maxGuests`, `minNights`, `cleaningFeeCents` e `seasonalRules` opcionais na oferta ([ADR-012](adr-012-exportacao-e-importacao-dos-dados.md)). Pacotes antigos continuam sendo importados. Uma instalação anterior à 1.5 não conhece a finalidade e pula o imóvel que tem oferta de temporada.

**Alternativas consideradas:**

- *Tabela própria para a hospedagem:* rejeitada. São quatro valores por oferta, sem lista; colunas nulas seguem o modelo dos custos (#153), e a busca filtra os hóspedes com `WHERE`.
- *Diária numa coluna nova, com `price_cents` só para venda e aluguel:* rejeitada. A busca, a ordem e os textos já leem `price_cents`; uma coluna à parte espalharia exceções. A unidade vem da finalidade.
- *Máximo de hóspedes no cadastro do rascunho:* rejeitada. O cadastro pede só o essencial (#253); a publicação é que exige o campo.
- *Mandar a temporada aos feeds com `RentalPrice period="Daily"`:* adiada. O contrato `/v1` pede um MINOR com a unidade do preço, e o VRSync teria de separar o anúncio de temporada do de aluguel mensal.

Fora do escopo: calendário, datas ocupadas, reserva, pagamento, cadastro de hóspedes e integração com outros sites de temporada.

## Atualização — preço sob consulta (#526)

- **Data:** 2026-12-27
- **Decidido por:** agente autônomo na issue #526, a confirmar na revisão do PR

O corretor pode anunciar uma oferta sem mostrar o preço. A opção "Não mostrar o preço" fica na aba Preço e condições, em cada oferta: o mesmo imóvel pode mostrar o aluguel e esconder a venda. O valor continua obrigatório, porque o painel o usa para cruzar demandas, e nunca sai numa resposta sem login.

**Dados.** `offers.hide_price` (booleano, padrão falso, migração 0062). As ofertas existentes seguem mostrando o preço, sem recadastro. Mudar a opção não altera o estado da oferta.

**O corte fica na consulta pública.** `listPublishedOffers` devolve `priceCents: null` na oferta marcada, e o tipo obriga cada saída a tratar a ausência. O valor só existe em `listPanelOffers`, que o devolve em outro campo (`panelPriceCents`) e só é usado por rotas com sessão. No painel, o preço aparece com a nota "(não aparece no site)"; nas demandas, só para quem mantém o imóvel.

| Saída | O que acontece |
| --- | --- |
| Anúncio, cartões, bairros, título, prévia do link, textos, imagens, ficha, seleção por link, e-mails | "Preço sob consulta" no lugar do valor |
| Total por mês do aluguel | Não aparece: com o condomínio à vista, a conta revelaria o aluguel |
| Dados estruturados | A `Offer` sai sem `price`, `priceCurrency` e `priceSpecification` |
| Busca com faixa de preço e alerta com preço máximo | A oferta fica de fora, qualquer que seja a faixa |
| Ordem por preço | A oferta vai para o fim nas duas ordens, da mais recente à mais antiga |
| Imóveis parecidos | A oferta não entra entre as de preço próximo; no pedido dela, vão os mais recentes, sem faixa |
| Agentes de IA e WebMCP | `price: null`, e fora de `maxPrice` ([ADR-018](adr-018-consultas-de-agentes-de-ia.md#atualização--preço-sob-consulta-no-contrato-13-526)) |
| Feeds dos marketplaces e dos portais | A oferta não vai, porque os formatos exigem o preço; a tela de cada destino mostra a pendência ([ADR-024 §7](adr-024-destinos-de-divulgacao.md#7-pendências-e-contagem-pelo-formato-do-destino)) |
| Postagem nas redes | A legenda e as imagens seguem o anúncio; esconder ou voltar a mostrar o preço conta como mudança de preço |
| Demandas, no painel | O cruzamento usa o valor |
| Exportação | `hidePrice` em cada oferta, desde a 1.11, com o valor ([ADR-012](adr-012-exportacao-e-importacao-dos-dados.md)) |

**Alternativas consideradas:**

- *Deixar o preço opcional:* rejeitada. O painel perderia o cruzamento com as demandas, e voltar a mostrar o preço pediria digitá-lo de novo.
- *Manter o valor na consulta pública, com uma marca ao lado:* rejeitada. Cada saída teria de lembrar da marca, e um esquecimento publicaria o valor. Com `null`, o esquecimento não compila.
- *Tirar a oferta das consultas de agentes:* rejeitada. O anúncio é público; o agente pode levá-lo ao cliente e dizer que o preço é com o anunciante.
- *Mandar a oferta aos portais sem valor ou com valor simbólico:* fora do escopo. Os formatos exigem o preço, e um valor falso enganaria quem busca.

**Trade-offs:** o que o corretor escreve no título, na descrição e nas regras da temporada é dele: o formulário lembra de conferir, e o site não procura valores no texto. Uma postagem, uma imagem ou um e-mail que já saiu com o preço não muda. No painel, quem não mantém o imóvel não vê o valor, mas a demanda dele combina por ele: o corretor da mesma equipe pode deduzir a faixa. Sem preço, o buscador pode não mostrar o resultado enriquecido do anúncio.
