# Consultas de agentes de IA (MCP)

Contrato que cada site oferece a agentes de IA pelo MCP (Model Context Protocol), decidido no [ADR-018](../../adr/adr-018-consultas-de-agentes-de-ia.md) (#30). O documento normativo é o [`mcp-tools.json`](mcp-tools.json), gerado de [`src/agents/contract.ts`](../../../src/agents/contract.ts) por `npm run agents:schema`.

Este contrato é o do **próprio site**, com as ofertas de um anunciante. A busca que um marketplace oferece a agentes, com ofertas de vários sites, tem [contrato próprio](../marketplace/agent-search/README.md) ([ADR-026](../../adr/adr-026-ofertas-a-agentes-por-marketplaces.md)).

## Conectar

O passo a passo para o dono do site, com o que muda em cada assistente, está no [guia para ligar um assistente de IA](../../guides/assistentes-de-ia.md).

1. O dono do site abre **Google e Agentes de IA › Agentes de IA** no painel e liga o acesso.
2. No cliente MCP, informe o endereço `https://<site>/mcp`, do tipo HTTP ("Streamable HTTP"), sem autenticação.

O servidor fala as versões `2026-07-28`, `2025-11-25` e `2025-06-18` do MCP. Não há sessão nem SSE.

## O que um agente consulta

| Ferramenta | Entrada | Resposta |
| --- | --- | --- |
| `search_offers` | **Pelo menos um** entre `purpose`, `type` e `locality`; opcionais para refinar: `maxPrice`, `minBedrooms`, `minGuests`, `acceptsFinancing`, `acceptsPets`; paginação com `limit` (até 50, padrão 10) e `offset` (até 49) | `total` e o resumo das ofertas, cada um com o link (`url`) do anúncio no site |
| `get_offer` | `id` da oferta | Descrição, custos, hospedagem (temporada), condições, localização autorizada, fotos e corretor |
| `get_advertiser` | nenhuma | Nome, CRECI, cidades e contatos públicos |

Os valores são em **reais** (o feed do marketplace usa centavos). Toda oferta traz `priceUnit`: `total` na venda, `month` no aluguel e `day` na temporada (`purpose: "seasonal"`, desde a versão 1.1), em que `price` é a diária "a partir de" e datas e valor final se combinam com o corretor. Desde a versão 1.3, `price` pode ser `null`: o anúncio diz "Preço sob consulta", o valor só sai com o anunciante e a oferta fica fora de qualquer `maxPrice` (#526). `maxPrice` compara a diária só com `purpose: "seasonal"`; sem ele, a temporada fica fora da faixa. `minGuests` só encontra temporada, e `get_offer` traz a hospedagem em `stay` (`null` nas outras finalidades). Só entram ofertas **publicadas, disponíveis e liberadas para agentes**. Bairro, referência e coordenadas vêm `null` quando o anúncio não os mostra, e a busca também não os usa.

## Tetos contra a cópia do catálogo

Desde a versão 1.2 (#334), o MCP não é um caminho mais fácil para copiar o catálogo do que o próprio site ([ADR-018](../../adr/adr-018-consultas-de-agentes-de-ia.md#atualização--tetos-contra-a-cópia-do-catálogo-334)):

| Teto | Valor | Ao estourar |
| --- | --- | --- |
| Filtro obrigatório em `search_offers` | `purpose`, `type` ou `locality` | `isError: true`, com a lista dos filtros aceitos |
| Ofertas por busca, somando as páginas | 50 | a paginação para; `offset` 50 ou maior é recusado |
| Pedidos por minuto, por IP | 120 | `429` |
| Pedidos por hora, de todos os clientes | 1.200 | `429` |

`total` continua dizendo quantas ofertas atendem aos filtros; para ver outras, o agente refina a busca. A recusa `429` é um erro JSON-RPC de código `-32000`, com o cabeçalho `retry-after` em segundos. Só o `/mcp` para; o site continua no ar. Os contadores ficam na memória de cada processo.

Nunca saem: interessados, visitas, alertas, proprietários, demandas, usuários do painel, estatísticas, campos adicionais internos e endereço oculto.

## Exemplos

Dados fictícios, com as respostas resumidas. Os exemplos da versão atual do MCP usam estes cabeçalhos:

```http
POST /mcp HTTP/1.1
Host: imobiliaria-exemplo.test
Content-Type: application/json
Accept: application/json, text/event-stream
MCP-Protocol-Version: 2026-07-28
Mcp-Method: tools/call
Mcp-Name: search_offers
```

### Autorizada: casas à venda no Centro até R$ 500 mil

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "search_offers",
    "arguments": { "purpose": "sale", "type": "house", "locality": "Centro", "maxPrice": 500000 },
    "_meta": {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientCapabilities": {}
    }
  }
}
```

Resposta `200`, com o resultado em `result.structuredContent` (e o mesmo JSON, como texto, em `result.content`):

```json
{
  "total": 1,
  "offset": 0,
  "offers": [
    {
      "id": "6f1c2a7e-0000-4000-8000-000000000101",
      "propertyId": "6f1c2a7e-0000-4000-8000-000000000001",
      "url": "https://imobiliaria-exemplo.test/imoveis/6f1c2a7e-0000-4000-8000-000000000001?finalidade=sale",
      "purpose": "sale",
      "price": 450000,
      "priceUnit": "total",
      "type": "house",
      "title": "Casa de 3 quartos com quintal",
      "bedrooms": 3,
      "bathrooms": 2,
      "parkingSpaces": 1,
      "builtArea": 120,
      "landArea": 300,
      "city": "Porto Seguro",
      "state": "BA",
      "neighborhood": "Centro"
    }
  ]
}
```

### Negada: oferta que o dono ocultou

`get_offer` com o `id` de uma oferta oculta. A resposta é a mesma para rascunho, retirada, indisponível ou inexistente:

```json
{
  "jsonrpc": "2.0",
  "id": 2,
  "result": {
    "resultType": "complete",
    "content": [{ "type": "text", "text": "Oferta não encontrada ou não liberada para agentes." }],
    "isError": true
  }
}
```

### Negada: busca sem filtro

`search_offers` sem `purpose`, `type` nem `locality`, mesmo com outros filtros, responde com `isError: true` e:

> Informe pelo menos um filtro: purpose (sale, rent ou seasonal), type (house, apartment, land, commercial ou rural) ou locality (município, bairro ou referência). Os demais filtros só refinam a busca.

### Negada: dado fora do contrato

Não há ferramenta para contatos. Chamar `list_contacts` responde:

```json
{ "jsonrpc": "2.0", "id": 3, "error": { "code": -32602, "message": "Unknown tool" } }
```

Um filtro desconhecido, como `{ "status": "draft" }` em `search_offers`, volta com `isError: true` e "Argumentos inválidos."

### Negada: acesso desligado

Todo pedido a `/mcp` responde `404`, como um endereço que não existe.

## Outras respostas

| Resposta | Significado |
| --- | --- |
| `400` | JSON malformado, versão do MCP não aceita ou cabeçalho diferente do corpo |
| `403` | Pedido de um navegador em outra origem |
| `405` | Método diferente de `POST` |
| `413` | Corpo acima de 16 KiB |
| `429` | Mais de 120 pedidos por minuto de um IP, ou mais de 1.200 por hora no total; espere os segundos de `retry-after` |

## Experimento: WebMCP na página inicial

Experimento da #295 ([ADR-018](../../adr/adr-018-consultas-de-agentes-de-ia.md#atualização--experimento-de-webmcp-na-busca-pública-295)), fora deste contrato e sujeito a mudar. Com `WEBMCP_EXPERIMENTAL=true` e o acesso ligado, a página inicial registra a ferramenta `search_listings` no navegador que oferece `document.modelContext`. Sem suporte, a página funciona como antes.

A entrada são os filtros do formulário: `purpose`, `type`, `locality`, `neighborhoods`, `minPrice`, `maxPrice`, `minBedrooms`, `minParkingSpaces`, `minGuests`, `acceptsFinancing`, `acceptsPets`, `sort` (`recent`, `price-asc`, `price-desc`) e `page` (12 anúncios por página, até 5). Valem os [tetos contra a cópia do catálogo](#tetos-contra-a-cópia-do-catálogo): pelo menos um entre `purpose`, `type`, `locality` e `neighborhoods`, e só os primeiros 50 imóveis de cada busca (`total` continua completo). O script consulta `POST /webmcp/search`, sem cookies:

```json
{ "purpose": "sale", "neighborhoods": ["centro"], "maxPrice": 500000 }
```

Resposta, com dados fictícios:

```json
{
  "total": 1,
  "page": 1,
  "pages": 1,
  "searchUrl": "https://imobiliaria-exemplo.test/?finalidade=sale&bairro=centro&preco=500.000",
  "listings": [
    {
      "url": "https://imobiliaria-exemplo.test/imoveis/6f1c2a7e-0000-4000-8000-000000000001?finalidade=sale",
      "title": "Casa de 3 quartos com quintal",
      "type": "house",
      "city": "Porto Seguro",
      "state": "BA",
      "neighborhood": "Centro",
      "bedrooms": 3,
      "bathrooms": 2,
      "parkingSpaces": 1,
      "builtArea": 120,
      "landArea": 300,
      "offers": [{ "purpose": "sale", "price": 450000, "priceUnit": "total" }]
    }
  ]
}
```

São os anúncios do formulário, na mesma ordem e com a localização que o anúncio mostra, menos as ofertas ocultadas dos agentes e o que passa dos tetos. Um filtro desconhecido ou inválido responde `400` com o motivo em `error`; uma busca sem resultado responde `200` com `listings` vazia. Os limites de origem, corpo e pedidos por minuto e por hora são os do `/mcp`; o contador por hora é próprio.

## Versões

Campo ou filtro novo e opcional sobe o MINOR de `version`. Tirar um campo ou mudar o sentido dele pede uma ferramenta com outro nome. A 1.2 foi a exceção registrada: restringe o uso de `search_offers` sem tirar nem mudar campo, e um cliente que buscava sem filtro passa a receber a recusa que explica o que informar. O teste [`test/agents.test.ts`](../../../test/agents.test.ts) cobre os exemplos acima e falha se o `mcp-tools.json` ficar diferente do código.
