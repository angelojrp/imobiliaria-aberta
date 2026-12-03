# ADR-004 — Conexão com o marketplace

- **Status:** Proposto · lado da instalação implementado na #27
- **Data:** 2026-11-28
- **Deciders:** angelojrp (dono do produto)
- **Escopo:** backend
- **Relacionado:** [ADR-001](adr-001-instalacao-individual.md), [ADR-003](adr-003-autenticacao-do-painel.md), [padrões a estudar](../research/existing-standards.md)

---

## Contexto

O corretor administra a própria instalação e pode autorizar o marketplace a buscar seus imóveis para divulgação ([ADR-001](adr-001-instalacao-individual.md)). A hospedagem compartilhada não garante tarefas em segundo plano nem filas, e a instalação pode ficar fora do ar sem que o corretor perceba.

---

## Decisão

### 1. O marketplace busca, a instalação publica um feed

A instalação expõe um **feed autenticado** das ofertas autorizadas. O marketplace consulta esse feed periodicamente. Ao salvar uma oferta, a instalação pode avisar o marketplace com uma chamada HTTP simples, mas o feed continua sendo a fonte de verdade.

### 2. Autorização pelo corretor

- O dono clica em "Conectar ao marketplace", aprova na tela do marketplace e a instalação recebe uma credencial de **somente leitura**, guardada como hash.
- O dono escolhe quais ofertas divulgar (padrão: todas as publicadas e disponíveis).
- Revogar a conexão na tela de Segurança invalida a credencial na hora. O marketplace remove as ofertas na próxima consulta recusada.

### 3. Conteúdo do feed

- Só ofertas publicadas, disponíveis e marcadas para divulgação, com a localização autorizada para o público.
- Sem dados internos: proprietário, observações, endereço oculto e usuários do painel.
- Fotos referenciadas por URL pública do site.
- Contrato versionado em JSON, documentado em OpenAPI, com os campos mapeados para VRSync e RESO conforme os [padrões a estudar](../research/existing-standards.md). O [mapeamento VRSync e RESO](../research/vrsync-reso-mapping.md) (#26) traz as equivalências, as perdas e a proposta dos campos mínimos.

---

## Atualização — implementação do lado da instalação (#27)

Esta seção registra como a #27 implementou a decisão. É uma proposta para revisão no PR; o status do ADR continua com o dono do produto.

### Conexão e credencial

Como o marketplace ainda não existe, a credencial nasce na instalação e o dono a leva até o marketplace:

1. O dono abre **Marketplace** no painel (`/painel/marketplace`, só o dono) e clica em "Conectar ao marketplace". Sem esse clique, não há credencial e o feed recusa toda consulta: a conexão começa desligada.
2. A instalação gera uma chave aleatória de 256 bits (`ore_feed_` + 43 caracteres base64url), mostra-a **uma única vez**, junto com o endereço do feed, e guarda só o SHA-256 (`marketplace_credentials`). A chave nunca vai para a URL nem para o log.
3. O dono cola o endereço do site e a chave no marketplace, que é onde aprova a conexão.
4. Há no máximo uma chave ativa. "Trocar a chave" revoga a anterior na mesma transação.
5. Revogar (em Marketplace ou na tela de Segurança) grava `revoked_at`; a consulta seguinte recebe 401, e o marketplace retira as ofertas.

Quando o marketplace existir, um fluxo com redirecionamento e troca de código pode substituir o copiar e colar sem mudar o feed: a instalação continua emitindo a chave e guardando o hash.

O hash é SHA-256, sem sal nem custo, porque a chave é aleatória e longa; força bruta não é viável. O limite é de 60 consultas por minuto por chave (o balde usa o hash; sem chave, o IP).

### Escolha das ofertas

A oferta ganhou `share_on_marketplace` (padrão verdadeiro). O dono desmarca ou marca cada oferta na tela Marketplace. O feed usa `listPublishedOffers` com o filtro `marketplace`, que se soma a publicada e disponível; a localização passa por `publicLocation`, como no site.

### Contrato

- `GET /api/marketplace/v1/offers`, com `Authorization: Bearer <chave>`. A chave nunca é aceita na URL.
- Um item por oferta, com o `propertyId` para agrupar venda e aluguel, e os campos mínimos propostos no [mapeamento VRSync e RESO](../research/vrsync-reso-mapping.md#feed-próprio-do-marketplace-27--proposta), com os nomes do projeto.
- Versão no caminho (MAJOR) e no corpo (`version`, MAJOR.MINOR). Campo novo e opcional sobe o MINOR; tirar ou mudar um campo exige `/v2`, servido ao lado do `/v1`.
- Os schemas TypeBox de `src/marketplace/contract.ts` são a fonte única: o Fastify serializa a resposta por eles, e o [OpenAPI](../api/marketplace-feed-v1.openapi.json) é gerado a partir deles (`npm run feed:openapi`). Veja o [guia do feed](../api/README.md).
- O aviso ao salvar (§1) ficou para depois: o feed basta como fonte de verdade.

---

## Alternativas consideradas

### A — A instalação envia os dados ao marketplace — *rejeitada como mecanismo principal porque* depende de tarefas em segundo plano e de novas tentativas, que a hospedagem compartilhada não garante.

### B — Feed público sem autenticação — *rejeitada porque* tira do corretor o controle de quem consome os dados.

---

## Consequências

### Positivas

- Funciona em qualquer hospedagem, sem processos em segundo plano.
- O mesmo feed pode servir a outros portais no futuro, com outra credencial.

### Negativas / trade-offs

- Atualizações chegam ao marketplace com atraso, conforme a frequência de consulta (reduzido pelo aviso ao salvar).
- O contrato do feed precisa de versionamento cuidadoso, porque instalações antigas continuarão em uso.

---

## Plano de execução

Entrega prevista para P1 ([MVP](../product/mvp.md#próximas-etapas)). Antes de implementar, definir o contrato a partir de exemplos reais de ofertas coletados no piloto.

---

## Riscos

- Vazamento da credencial do feed. Mitigação: escopo de somente leitura, hash no banco, revogação imediata e limite de requisições.
