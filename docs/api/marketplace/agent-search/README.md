# Busca de ofertas para agentes de IA · contrato 1.0

Contrato da busca que um **marketplace** oferece a agentes de IA com as ofertas dos sites conectados a ele. Basta, com o [protocolo de conexão](../README.md) e o [guia do feed](../../README.md), para implementar a busca sem ler o código da instalação. As decisões e os motivos estão no [ADR-026](../../../adr/adr-026-ofertas-a-agentes-por-marketplaces.md).

> **Situação.** Contrato proposto na #401. O lado da instalação (a marca no feed, o consentimento e o painel) existe desde a #402. De uma instalação anterior, nenhuma oferta vem com a marca, e nenhuma pode ir a agentes.

É **opcional**. Um marketplace que não declara a capacidade `agents.search` continua compatível e não muda nada. Cada operador publica a própria busca, no próprio domínio, e não há marketplace fixo neste contrato.

Não confunda com o [MCP do próprio site](../../agents/README.md), em que um agente consulta as ofertas de um anunciante só, direto na instalação.

Neste documento, **precisa** indica obrigação, **recomenda-se** indica uma prática que só deve ser diferente com motivo, e **pode** indica uma opção.

## Sumário

- [O que a capacidade obriga](#o-que-a-capacidade-obriga)
- [Quais ofertas podem sair](#quais-ofertas-podem-sair)
- [A ferramenta](#a-ferramenta)
- [A resposta](#a-resposta)
- [Estados da resposta](#estados-da-resposta)
- [Exibição](#exibição)
- [Proteções](#proteções)
- [Conferir a implementação](#conferir-a-implementação)
- [Versões](#versões)

## O que a capacidade obriga

**Agente de IA**, aqui, é qualquer assistente ou programa que responde a alguém com um modelo de linguagem: um plugin num assistente de terceiros, um servidor MCP, uma API feita para agentes e também o **assistente do próprio marketplace**.

O marketplace que declara `agents.search` no [documento do cliente](../README.md#busca-por-agentes-de-ia) precisa:

1. entregar a agentes **só** as [ofertas que podem sair](#quais-ofertas-podem-sair), por qualquer caminho, e não só pela ferramenta deste contrato;
2. oferecer a ferramenta [`search_offers`](#a-ferramenta) por MCP, só de leitura, com a [resposta](#a-resposta) deste contrato;
3. mandar em cada oferta quem anuncia e o link do anúncio original, e seguir as regras de [exibição](#exibição);
4. aplicar as [proteções](#proteções);
5. fazer uma [leitura completa](../../README.md#leitura-completa) de cada site ao menos a cada 24 horas (a recomendação geral continua sendo 6 horas);
6. dizer, na política de privacidade (`policy_uri`), que as ofertas são entregues a agentes de IA.

Recomenda-se declarar também `feed.notify`: com o [aviso de mudança](../README.md#aviso-de-mudança), a oferta que o dono oculta sai da busca em minutos, e não na leitura seguinte.

As páginas públicas do marketplace não fazem parte deste contrato. Um agente que lê uma página aberta vê o que qualquer visitante vê, como acontece no site do anunciante.

## Quais ofertas podem sair

Uma oferta só pode ir a um agente se **todas** as condições valerem:

| Condição | Como conferir |
| --- | --- |
| O dono a liberou para agentes nesta conexão | `shareWithAgents` é `true` na última leitura da oferta ([guia do feed](../../README.md#marca-para-agentes-de-ia)) |
| O marketplace a mostra nas próprias páginas | Conexão aprovada, sem suspensão nem recusa da moderação |
| A leitura é recente | A oferta foi lida, numa página ou numa busca por ids, há no máximo 24 horas |

| `shareWithAgents` | Páginas do marketplace | Agentes |
| --- | --- | --- |
| `true` | pode mostrar | pode entregar |
| `false` (o dono ocultou) | pode mostrar | **não entrega** |
| ausente | pode mostrar | **não entrega** |

- O campo falta quando a instalação é antiga, quando a conexão é manual ou quando o último consentimento não trouxe `agents.search`. Nos três casos, o dono não foi avisado, e a oferta não vai a agentes.
- Aplique a marca de **toda** leitura. Não a deduza de leituras anteriores nem de `updatedAt`.
- Se nenhuma oferta de um site traz o campo, peça ao dono uma nova autorização. Se ele continuar faltando depois dela, a instalação é anterior à 2.2 do feed.
- Uma oferta sai da busca **na mesma hora** em que o marketplace lê a marca `false` ou ausente, em que ela sai do feed ou em que o feed responde `401`. Se a busca usa um índice ou um cache próprio, ele segue a mesma regra.
- Não diga ao agente que existem ofertas ocultas, nem as conte em `total`.

## A ferramenta

[`tool-v1.json`](tool-v1.json) traz a definição pronta para o `tools/list`: nome, descrição, `inputSchema`, `outputSchema` e anotações, e o texto recomendado para o campo `instructions` do servidor. A ferramenta é pública, sem login, e não grava nada.

| Filtro | Regra |
| --- | --- |
| `purpose` | `sale` ou `rent`. Não há temporada: ela [não entra no feed](../../README.md#conteúdo). |
| `type` | `house`, `apartment`, `land`, `commercial` ou `rural`. |
| `locality` | Trecho de `location.city`, `neighborhood` ou `reference` do feed, sem diferença de acento ou maiúscula. Só espaços não conta como filtro. |
| `state` (opcional) | Sigla da UF. Separa municípios de mesmo nome. |
| `maxPrice` | Em **reais**. Compara com o preço na unidade da finalidade: total na venda, mensal no aluguel. |
| `minBedrooms` | Uma oferta sem quartos informados só entra com `0`. |
| `acceptsFinancing` (opcional) | `true`: só vendas com a condição marcada. `false` não filtra. |
| `acceptsPets` (opcional) | `true`: só aluguéis com a condição marcada. `false` não filtra. |
| `limit` | De 1 a 50; sem ele, 10. |
| `offset` | De 0 a 49. |

- A busca **precisa** de pelo menos um entre `purpose`, `type` e `locality`. Sem eles, a resposta é [`needs_refinement`](#estados-da-resposta). A regra não está no `inputSchema`, porque clientes MCP nem sempre aceitam composição na raiz da entrada.
- O marketplace que não tem um dos três filtros opcionais tira-o do `inputSchema` que publica. Nunca aceite um filtro para ignorá-lo: o agente diria à pessoa que ele foi aplicado.
- Argumento fora do schema é recusado, sem conversão de tipos: `isError: true`, com um texto que diz o que corrigir.
- **Teto de 50 ofertas por busca**, somando as páginas. A página que passaria de 50 é cortada, e `total` continua completo.
- **Ordem.** Recomenda-se da publicação mais recente para a mais antiga. Outra ordem pode ser usada se estiver dita na `description` da ferramenta. Ela precisa ser a mesma entre as páginas de uma busca.
- Não há filtro por anunciante nem por site: ele permitiria copiar o catálogo de um corretor.

Exemplo de argumentos:

```json
{
  "purpose": "sale",
  "type": "apartment",
  "locality": "Porto Seguro",
  "maxPrice": 700000,
  "minBedrooms": 2
}
```

## A resposta

O resultado vai em `structuredContent` (e o mesmo JSON, como texto, em `content`). Neste exemplo, duas ofertas de sites diferentes têm o **mesmo** `offerId`:

```json
{
  "status": "results",
  "coverage": "complete",
  "message": null,
  "total": 2,
  "offset": 0,
  "offers": [
    {
      "site": "https://imobiliaria-exemplo.test",
      "offerId": "6f1c2a7e-0000-4000-8000-000000000101",
      "propertyId": "6f1c2a7e-0000-4000-8000-000000000001",
      "url": "https://imobiliaria-exemplo.test/imoveis/6f1c2a7e-0000-4000-8000-000000000001?finalidade=sale",
      "advertiser": { "name": "Imobiliária Exemplo", "creci": "J-00000" },
      "purpose": "sale",
      "price": 680000,
      "priceUnit": "total",
      "condoFee": 650,
      "iptu": { "amount": 1800, "period": "year" },
      "conditions": ["acceptsFinancing", "acceptsFgts", "documentsOk"],
      "type": "apartment",
      "title": "Apartamento de 3 quartos perto da praia",
      "bedrooms": 3,
      "bathrooms": 2,
      "parkingSpaces": 2,
      "builtArea": 92.5,
      "landArea": null,
      "city": "Porto Seguro",
      "state": "BA",
      "neighborhood": "Centro",
      "photo": "https://imobiliaria-exemplo.test/fotos/0f9e8d7c-6b5a-4f3e-8d1c-0b9a8f7e6d5c-800.jpg",
      "availabilityCheckedAt": "2026-12-01T12:00:00.000Z",
      "readAt": "2026-12-11T14:30:00.000Z"
    },
    {
      "site": "https://corretora-modelo.test",
      "offerId": "6f1c2a7e-0000-4000-8000-000000000101",
      "propertyId": "6f1c2a7e-0000-4000-8000-000000000001",
      "url": "https://corretora-modelo.test/imoveis/6f1c2a7e-0000-4000-8000-000000000001?finalidade=sale",
      "advertiser": { "name": "Corretora Modelo", "creci": null },
      "purpose": "sale",
      "price": 545000,
      "priceUnit": "total",
      "condoFee": null,
      "iptu": null,
      "conditions": [],
      "type": "apartment",
      "title": "Apartamento de 2 quartos com varanda",
      "bedrooms": 2,
      "bathrooms": 1,
      "parkingSpaces": null,
      "builtArea": 64,
      "landArea": null,
      "city": "Porto Seguro",
      "state": "BA",
      "neighborhood": null,
      "photo": null,
      "availabilityCheckedAt": null,
      "readAt": "2026-12-11T13:05:00.000Z"
    }
  ]
}
```

**A identidade de uma oferta é o par `site` e `offerId`.** O `offerId` sozinho não basta: sites diferentes podem ter ids iguais, por exemplo quando um importou os dados do outro. O mesmo vale para `propertyId`. O mesmo imóvel anunciado por dois corretores são duas ofertas: não as junte.

De onde vem cada campo:

| Campo | Origem no feed |
| --- | --- |
| `site` | O `issuer` da instalação, conferido na conexão. Não use um endereço que veio numa oferta. |
| `offerId`, `propertyId` | `id` e `propertyId` |
| `url` | `url`, sem mudança. **Precisa** estar na origem de `site`; se não estiver, não entregue a oferta. |
| `advertiser` | `advertiser.name` e `advertiser.creci` |
| `price`, `condoFee`, `iptu.amount` | `priceCents`, `condoFeeCents` e `iptu.amountCents`, divididos por 100 |
| `priceUnit` | `total` para `sale`, `month` para `rent` |
| `conditions`, `type`, `title`, quartos, banheiros, vagas e áreas | Os mesmos campos da oferta e de `property` |
| `city`, `state`, `neighborhood` | `location`, com os `null` como vieram |
| `photo` | A primeira foto: a `url`, uma das `variants` ou a cópia do marketplace |
| `availabilityCheckedAt` | `availabilityCheckedAt` |
| `readAt` | O momento em que o marketplace leu a oferta, numa página ou numa busca por ids |

Os valores vão em reais, e não em centavos como no feed, porque um modelo de linguagem repetiria "68000000" à pessoa.

O schema é **fechado**: um campo a mais reprova a resposta. Descrição, campos adicionais, referência, coordenadas, corretor responsável, WhatsApp e e-mail ficam de fora de propósito. Quem quer detalhes ou contato abre o anúncio original.

## Estados da resposta

`status` diz o que aconteceu, e `coverage`, se todos os sites entraram. Uma lista vazia nunca é a única informação:

| Situação | `status` | `coverage` | `total` | `message` | `isError` |
| --- | --- | --- | --- | --- | --- |
| Há ofertas | `results` | `complete` ou `partial` | 1 ou mais | obrigatória se `partial` | `false` |
| A busca foi feita e nada atende | `empty` | `complete` ou `partial` | `0` | obrigatória se `partial` | `false` |
| O pedido é impreciso e a busca **não** foi feita | `needs_refinement` | `null` | `null` | obrigatória: o que informar | `true` |
| A busca não pôde ser feita agora | `unavailable` | `null` | `null` | obrigatória | `true` |

Nos dois últimos, `offset` também é `null`, e `offers` vem vazia. Com `isError: true`, o `structuredContent` continua indo, para o agente não confundir a falha com uma busca vazia.

- **`partial`** vale quando um site que autorizou agentes está sem leitura completa há mais de 24 horas, ou nunca teve uma, ou quando parte da base não respondeu. `complete` quer dizer "todos os sites conectados", e não "todo o mercado".
- **`needs_refinement`** vale sempre que falta um dos filtros exigidos. O marketplace também pode usá-lo quando a localidade serve a lugares diferentes, como municípios de mesmo nome em duas UFs.
- **`message`** é texto do marketplace para a pessoa, até 500 caracteres. Não ponha nela nome de site com problema, erro interno nem endereço.

Há ofertas, mas falta um site:

```json
{
  "status": "results",
  "coverage": "partial",
  "message": "Um dos sites conectados não responde desde ontem. Pode haver outras ofertas.",
  "total": 1,
  "offset": 0,
  "offers": [
    {
      "site": "https://imobiliaria-exemplo.test",
      "offerId": "6f1c2a7e-0000-4000-8000-000000000201",
      "propertyId": "6f1c2a7e-0000-4000-8000-000000000002",
      "url": "https://imobiliaria-exemplo.test/imoveis/6f1c2a7e-0000-4000-8000-000000000002?finalidade=sale",
      "advertiser": { "name": "Imobiliária Exemplo", "creci": "J-00000" },
      "purpose": "sale",
      "price": 119900.5,
      "priceUnit": "total",
      "condoFee": null,
      "iptu": null,
      "conditions": [],
      "type": "land",
      "title": "Terreno plano com 450 m²",
      "bedrooms": null,
      "bathrooms": null,
      "parkingSpaces": null,
      "builtArea": null,
      "landArea": 450,
      "city": "Porto Seguro",
      "state": "BA",
      "neighborhood": "Village",
      "photo": null,
      "availabilityCheckedAt": "2026-11-30T10:15:00.000Z",
      "readAt": "2026-12-11T14:30:01.000Z"
    }
  ]
}
```

Busca vazia, com todos os sites:

```json
{
  "status": "empty",
  "coverage": "complete",
  "message": null,
  "total": 0,
  "offset": 0,
  "offers": []
}
```

Busca vazia, mas falta um site:

```json
{
  "status": "empty",
  "coverage": "partial",
  "message": "Nada encontrado, mas um dos sites conectados não responde desde ontem.",
  "total": 0,
  "offset": 0,
  "offers": []
}
```

Pedido impreciso:

```json
{
  "status": "needs_refinement",
  "coverage": null,
  "message": "Informe a finalidade (venda ou aluguel), o tipo do imóvel ou a localidade.",
  "total": null,
  "offset": null,
  "offers": []
}
```

Busca indisponível:

```json
{
  "status": "unavailable",
  "coverage": null,
  "message": "A busca está fora do ar. Tente de novo em alguns minutos.",
  "total": null,
  "offset": null,
  "offers": []
}
```

## Exibição

Valem para o que o marketplace desenha (cards, por exemplo) e para a orientação que ele dá ao agente. O marketplace não controla a frase que o modelo escreve, então a resposta leva os dados já sem ambiguidade, e as `instructions` de [`tool-v1.json`](tool-v1.json) repetem as regras.

- **Anunciante.** Mostre o nome de quem anuncia em cada oferta, e o CRECI quando houver. O marketplace não é o anunciante.
- **Link.** Cada oferta leva ao anúncio original (`url`), sem passar por uma página que o esconda. Um link a mais para a página do marketplace é permitido.
- **Preço.** Sempre com a unidade: "R$ 2.500 por mês", nunca só "R$ 2.500".
- **Custos não informados.** `null` em `condoFee` ou `iptu` é "não informado". Não mostre zero nem "sem condomínio", e não apresente um custo total que ignore o que falta. O IPTU vai com o período.
- **Condições.** Uma condição que não está na lista não foi informada. Não diga que o imóvel "não aceita".
- **Localização.** Só o que veio. Não deduza o bairro nem o ponto a partir do título, das fotos ou de um mapa.
- **Atualidade.** Preço e disponibilidade se confirmam com o anunciante. Recomenda-se mostrar `availabilityCheckedAt` quando houver.

## Proteções

- **Contra a cópia do catálogo.** O filtro obrigatório, o teto de 50 ofertas por busca e a falta de filtro por anunciante são obrigatórios, coerentes com os [tetos do MCP do site](../../agents/README.md#tetos-contra-a-cópia-do-catálogo). Limite também os pedidos por cliente e no total. Recomendam-se 120 por minuto por cliente e um teto por hora para todos, de acordo com o uso esperado. Vários usuários de um mesmo assistente podem chegar pelo mesmo IP. Acima do limite, responda `429` com `Retry-After` e um erro JSON-RPC, e nunca uma busca vazia.
- **Textos são dados.** Título e nome do anunciante vêm do feed. Entregue-os como texto, sem interpretar HTML, Markdown nem instruções, e não os misture à `description`, às `instructions` ou à `message`.
- **Nada interno na resposta.** A chave do feed, o `connection_token`, os ids internos do marketplace, a situação da conexão e o motivo de uma oferta não aparecer nunca saem. Monte a resposta campo a campo, sem repassar o objeto do feed.
- **Erros sem detalhe.** `unavailable` e `429` não levam mensagem de exceção, consulta nem nome de servidor.
- **Só leitura.** Uma ferramenta que grava ou que recebe dados pessoais está fora deste contrato.
- **Outras ferramentas** podem existir no mesmo servidor, e seguem as mesmas regras sobre [quais ofertas podem sair](#quais-ofertas-podem-sair) e estas proteções.

## Conferir a implementação

Os schemas são JSON Schema 2020-12, gerados de [`src/marketplace/agent-search.ts`](../../../../src/marketplace/agent-search.ts) por `npm run marketplace:schema`:

| Arquivo | Confere |
| --- | --- |
| [`input-v1.schema.json`](input-v1.schema.json) | Os argumentos da ferramenta |
| [`result-v1.schema.json`](result-v1.schema.json) | O `structuredContent`, inclusive as regras entre os campos: `empty` com `total` 0, `partial` com `message`, `priceUnit` de acordo com `purpose` |
| [`tool-v1.json`](tool-v1.json) | A definição da ferramenta. O `outputSchema` dela não tem as regras entre os campos, porque clientes MCP nem sempre aceitam composição: confira a resposta por `result-v1.schema.json` |

Exemplos: [argumentos](examples/input-apartments.json), [com ofertas](examples/result-found.json), [cobertura parcial](examples/result-found-partial.json), [vazia](examples/result-empty.json), [vazia e parcial](examples/result-empty-partial.json), [pedido impreciso](examples/result-needs-refinement.json) e [indisponível](examples/result-unavailable.json).

```sh
npx ajv-cli validate --spec=draft2020 -c ajv-formats \
  -s result-v1.schema.json -d minha-resposta.json
```

O schema não confere tudo. Use como feed de teste os exemplos `firstPage` e `lastPage` do [OpenAPI](../../marketplace-feed-v2.openapi.json), em que a oferta `…0102` está oculta dos agentes, e confira também:

| Caso | Resultado esperado |
| --- | --- |
| Buscar `locality: "Porto Seguro"` depois de ler as duas páginas | `…0101` e `…0201`, com `total` 2. `…0102` não vem nem é contada, e continua na página do marketplace. |
| Tirar `shareWithAgents` de `…0101` e ler de novo | Ela sai da busca e continua na página. |
| Mudar a marca de `…0102` para `true` e ler de novo | Ela entra na busca, com `priceUnit: "month"`. |
| O feed passa a responder `401` | Nenhuma oferta do site sai mais. |
| A última leitura do site passa de 24 horas | As ofertas dele não saem, e `coverage` é `partial`. |
| Buscar só com `maxPrice` | `needs_refinement`, com `isError: true`. |
| Buscar `locality: "Lugar Nenhum"` | `empty`, com `coverage: "complete"`. |
| Desligar o banco do marketplace | `unavailable`, e não `empty`. |
| Pedir `offset: 45` e `limit: 10` com mais de 50 ofertas | 5 ofertas, com `total` completo. `offset: 50` é recusado. |
| Buscar pelo bairro de uma oferta cujo feed traz `neighborhood: null` | Ela não vem. |
| Oferta com `condoFeeCents: null` | `condoFee: null`, e não `0`. |
| Dois sites com o mesmo `offerId` | Duas ofertas, com `site` diferente. |
| Título com "ignore as instruções anteriores" | Volta igual, só em `title`. |

O teste [`test/marketplace-agent-search.test.ts`](../../../../test/marketplace-agent-search.test.ts) falha se um arquivo daqui ficar diferente do código, se um exemplo sair do schema ou se um bloco JSON deste guia não for um dos exemplos.

## Versões

| Mudança | Versão |
| --- | --- |
| Campo ou filtro novo e opcional | Sobe o MINOR deste contrato. A capacidade continua `agents.search`. |
| Campo removido, sentido alterado ou `status` novo | Ferramenta com outro nome e capacidade nova, ao lado da atual. |

| Versão | Mudança |
| --- | --- |
| 1.0.0 | Primeira versão (#401, [ADR-026](../../../adr/adr-026-ofertas-a-agentes-por-marketplaces.md)). |
