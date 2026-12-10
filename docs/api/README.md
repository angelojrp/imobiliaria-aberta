# Feed do marketplace

> O feed VRSync para os portais (#174) tem guia próprio: [`vrsync/`](vrsync/README.md). O formato da exportação dos dados do site (#25) está em [`site-export/`](site-export/README.md). O feed de Novidades que o site busca no projeto (#204) está em [`news-feed/`](news-feed/README.md). As consultas de agentes de IA por MCP (#30) estão em [`agents/`](agents/README.md). O envio das estatísticas anônimas da instalação (#205) está em [`install-stats/`](install-stats/README.md). O "Entrar com Google" pelo provedor de identidade (#37, #330) usa OpenID Connect, e o que o provedor precisa oferecer está no [ADR-003](../adr/adr-003-autenticacao-do-painel.md#o-que-o-provedor-de-identidade-precisa-oferecer). O provedor de identidade não é marketplace e não lê o feed.

> **Conexão a vários marketplaces.** O protocolo de conexão pelo OAuth 2.0, com a instalação como servidor de autorização, está especificado em [`marketplace/`](marketplace/README.md) ([ADR-019](../adr/adr-019-conexao-a-marketplaces-por-oauth.md), #329). Desde a #323, o site atende o protocolo: o marketplace se conecta com uma biblioteca comum de cliente OAuth 2.0, e a chave do feed é o token de acesso. Ele substituiu a conexão por redirecionamento da #206, removida na #333. Desde a #331, o site guarda várias conexões, cada uma com a própria chave. O feed não muda.

Contrato que cada instalação oferece ao marketplace ([ADR-004](../adr/adr-004-conexao-com-o-marketplace.md), #27). O documento normativo é o [OpenAPI 3.1](marketplace-feed-v1.openapi.json), gerado dos schemas de [`src/marketplace/contract.ts`](../../src/marketplace/contract.ts). Este guia resume o uso.

## Conectar

A chave é de somente leitura e opaca: trate-a como um texto de até 255 caracteres, sem conferir prefixo nem formato. As chaves novas começam com `imobiliaria_aberta_feed_`, e as emitidas antes da #331, com `ore_feed_`, continuam valendo. O site guarda só o hash dela.

Cada conexão tem a própria chave: o site se conecta a até 10 marketplaces ao mesmo tempo, com uma conexão por origem (#331, [ADR-019](../adr/adr-019-conexao-a-marketplaces-por-oauth.md#6-uma-conexão-por-origem-do-client_id)). Se o dono desligar uma conexão, ou se a mesma origem conectar de novo, a chave anterior dela deixa de valer na hora, e as das outras conexões continuam. O caminho principal para a chave chegar ao marketplace é o [protocolo de conexão](marketplace/README.md) pelo OAuth 2.0 (#323). Fora dele, continua o copiar e colar.

### Pelo OAuth 2.0

O marketplace se conecta pelo [protocolo de conexão](marketplace/README.md), com uma biblioteca comum de cliente OAuth 2.0: a chave do feed é o token de acesso. A conexão pode começar no marketplace (o usuário informa o endereço do site) ou no painel do site: o dono informa o endereço do marketplace, o site lê a [descoberta](marketplace/README.md#descoberta-do-marketplace) dele e leva o navegador a `connect_uri?site=<origem do site>` (#333).

> O fluxo por redirecionamento da #206 (`feed_authorization_endpoint`, `feed_credential_endpoint` e o retorno `/painel/marketplace/retorno`) foi removido na #333. Não a implemente num marketplace novo. A chave que ele entregou continua lendo o feed, como conexão "migrada", até o dono reconectar pelo marketplace.

### Copiando a chave

Para serviços que não implementam o protocolo de conexão:

1. O dono do site abre **Marketplace** no painel, dá um nome à conexão (por exemplo, o nome do marketplace) e clica em "Gerar chave para copiar". Cada vez cria uma conexão manual nova, sem origem.
2. O painel mostra uma vez a chave e o endereço do feed (`https://<site>/api/marketplace/v1/offers`).
3. O dono informa os dois no marketplace.

## Consultar

```http
GET /api/marketplace/v1/offers HTTP/1.1
Host: imobiliaria-exemplo.test
Authorization: Bearer imobiliaria_aberta_feed_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
```

| Resposta | Significado | O que o marketplace faz |
| --- | --- | --- |
| `200` | Feed completo, numa resposta só. | Substitui as ofertas do site pelas da lista. A oferta que saiu da lista foi retirada, ficou indisponível ou deixou de ser divulgada. |
| `401` | Chave ausente, desconhecida ou revogada (conexão desligada ou com a chave trocada). | Retira todas as ofertas do site. |
| `429` | Mais de 60 consultas por minuto com a mesma chave. | Espera os segundos de `retry-after`. |

A resposta sai com `Cache-Control: no-store`. A chave nunca é aceita na URL.

## Conteúdo

O feed traz só ofertas **publicadas, disponíveis e marcadas para divulgação**, com o que o anúncio do site mostra:

- um item por oferta; venda e aluguel do mesmo imóvel compartilham o `propertyId`;
- preço, condomínio e IPTU em centavos de real (`currency` é sempre `BRL`);
- condições só quando marcadas; ausência significa "não informado", nunca uma negativa;
- localização cortada na precisão escolhida pelo corretor (`location.precision`): bairro, referência e ponto vêm `null` quando não autorizados;
- fotos pela URL pública do site, na ordem da galeria;
- campos adicionais públicos (rótulo, valor e unidade);
- corretor responsável só se estiver visível no site;
- datas de publicação, da última confirmação de disponibilidade e da última mudança;
- a versão da Imobiliária Aberta instalada no site (`installationVersion`, desde a `1.1`), para saber se a instalação está atualizada.

Nunca saem: proprietário, observações, endereço oculto, campos adicionais internos, usuários do painel, autor do cadastro, pessoas ocultas da Equipe e estatísticas.

Veja o exemplo completo no OpenAPI (`paths./api/marketplace/v1/offers.get.responses.200`). As conversões para VRSync e RESO estão no [mapeamento](../research/vrsync-reso-mapping.md).

## Versões

| Mudança | Versão |
| --- | --- |
| Campo novo e opcional | Sobe o MINOR de `version` (`1.0` → `1.1`), no mesmo caminho `/v1`. O cliente ignora campos que não conhece. |
| Campo removido, tipo ou sentido alterado | Novo caminho (`/v2`), servido ao lado do `/v1` enquanto houver instalações antigas em uso. |

Depois de mudar o contrato, rode `npm run feed:openapi` e confira o arquivo gerado. O teste [`test/marketplace-feed.test.ts`](../../test/marketplace-feed.test.ts) falha se o OpenAPI ficar diferente do código ou se o exemplo não seguir o schema.
