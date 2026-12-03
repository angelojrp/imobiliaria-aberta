# Feed do marketplace

> O feed VRSync para os portais (#174) tem guia próprio: [`vrsync/`](vrsync/README.md). O formato da exportação dos dados do site (#25) está em [`site-export/`](site-export/README.md). O "Entrar com Google" pela conta do marketplace (#37) usa OpenID Connect, e o que o marketplace precisa oferecer está no [ADR-003](../adr/adr-003-autenticacao-do-painel.md#o-que-o-marketplace-precisa-oferecer).

Contrato que cada instalação oferece ao marketplace ([ADR-004](../adr/adr-004-conexao-com-o-marketplace.md), #27). O documento normativo é o [OpenAPI 3.1](marketplace-feed-v1.openapi.json), gerado dos schemas de [`src/marketplace/contract.ts`](../../src/marketplace/contract.ts). Este guia resume o uso.

## Conectar

1. O dono do site abre **Marketplace** no painel e clica em "Conectar ao marketplace".
2. O painel mostra uma vez a chave (`ore_feed_...`) e o endereço do feed (`https://<site>/api/marketplace/v1/offers`).
3. O dono informa os dois no marketplace.

A chave é de somente leitura. O site guarda só o hash dela. Se o dono trocar a chave ou desligar a conexão, a chave antiga deixa de valer na hora.

## Consultar

```http
GET /api/marketplace/v1/offers HTTP/1.1
Host: imobiliaria-exemplo.test
Authorization: Bearer ore_feed_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
```

| Resposta | Significado | O que o marketplace faz |
| --- | --- | --- |
| `200` | Feed completo, numa resposta só. | Substitui as ofertas do site pelas da lista. A oferta que saiu da lista foi retirada, ficou indisponível ou deixou de ser divulgada. |
| `401` | Chave ausente, desconhecida ou revogada. | Retira todas as ofertas do site. |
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
- datas de publicação, da última confirmação de disponibilidade e da última mudança.

Nunca saem: proprietário, observações, endereço oculto, campos adicionais internos, usuários do painel, autor do cadastro, pessoas ocultas da Equipe e estatísticas.

Veja o exemplo completo no OpenAPI (`paths./api/marketplace/v1/offers.get.responses.200`). As conversões para VRSync e RESO estão no [mapeamento](../research/vrsync-reso-mapping.md).

## Versões

| Mudança | Versão |
| --- | --- |
| Campo novo e opcional | Sobe o MINOR de `version` (`1.0` → `1.1`), no mesmo caminho `/v1`. O cliente ignora campos que não conhece. |
| Campo removido, tipo ou sentido alterado | Novo caminho (`/v2`), servido ao lado do `/v1` enquanto houver instalações antigas em uso. |

Depois de mudar o contrato, rode `npm run feed:openapi` e confira o arquivo gerado. O teste [`test/marketplace-feed.test.ts`](../../test/marketplace-feed.test.ts) falha se o OpenAPI ficar diferente do código ou se o exemplo não seguir o schema.
