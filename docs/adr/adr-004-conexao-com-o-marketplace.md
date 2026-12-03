# ADR-004 — Conexão com o marketplace

- **Status:** Proposto · lado da instalação implementado na #27 · feed para os portais (VRSync) na #174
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

## Atualização — feed para os portais (#174)

Esta seção registra como a #174 aplicou a decisão ao feed VRSync, lido pelos portais imobiliários. É uma proposta para revisão no PR; o status do ADR continua com o dono do produto.

O corretor cadastra o mesmo imóvel no site e em cada portal, e a disponibilidade fica desatualizada em algum lugar. Os portais brasileiros aceitam a carga por um arquivo XML no padrão VRSync, que eles baixam de um endereço. O mecanismo é o mesmo do §1: o portal busca, a instalação publica.

### Endereço e chave

- **Os portais só aceitam um endereço.** Não enviam cabeçalho de autorização, então a chave vai na querystring: `GET /feed/vrsync.xml?chave=<chave>`. O log da aplicação já descarta a querystring.
- **A chave não é guardada.** Ela é o HMAC-SHA256 do id aleatório da linha ativa de `portal_feed_keys`, com uma chave derivada do `AUTH_SECRET` (HKDF), e é comparada em tempo constante. Assim a tela mostra o endereço com o botão "Copiar" sempre que o dono precisar, e quem lê só o banco não monta o endereço. Trocar o `AUTH_SECRET` muda o endereço; a tela mostra o novo.
- **Autorização revogável.** O feed começa desligado. O dono gera o endereço em **Google e portais › Publicar em portais** (`/painel/portais`, só o dono). "Trocar a chave" revoga a linha e cria outra na mesma transação: o endereço antigo responde **404** na leitura seguinte. "Desligar o feed" faz o mesmo sem criar outra.
- Chave errada, trocada, ausente ou feed desligado respondem 404, como um endereço que não existe. Limite de 60 leituras por minuto por chave. A tela mostra quando o feed foi lido pela última vez ("Ativo · lido há 3 h"); a leitura é gravada no máximo a cada 5 minutos.

### Ofertas e pendências

- Cada oferta tem a caixa "Enviar" (`offers.share_on_portals`, padrão: todas, como no §2). Entram as publicadas, disponíveis, marcadas **e sem pendência**. A indisponível, a retirada e a desmarcada saem na leitura seguinte, sem ação do corretor.
- **Pendências.** O VRSync exige o que o site não exige: bairro no anúncio, CEP, subtipo (no tipo Comercial), título de 10 a 100 caracteres, descrição de 50 a 3.000, 5 fotos em JPG, área e, conforme o tipo, quartos e banheiros. A tela mostra cada pendência por oferta ("Falta o CEP: os portais recusam sem ele"), e a oferta com pendência não entra. Uma função só calcula as pendências para a tela e para o feed. Sem o e-mail do site, que o portal exige do anunciante, nenhuma oferta entra.
- **Conversões.** Um `Listing` por imóvel, com venda e aluguel juntos (`Sale/Rent`). Preços em reais inteiros e áreas em m² inteiros. Condomínio e IPTU vêm do aluguel quando o imóvel tem as duas ofertas. Foto PNG, WebP ou JPEG acima de 7 MB vai pela variante JPEG de 1600 px. Os detalhes estão no [mapeamento VRSync e RESO](../research/vrsync-reso-mapping.md).
- **Esquema.** O XSD oficial do VRSync não é público. O projeto mantém um esquema escrito a partir da documentação pública ([`docs/api/vrsync/vrsync.xsd`](../api/vrsync/vrsync.xsd)), e os testes validam o feed contra ele.

### O que vai e o que nunca vai

O feed leva o que o anúncio do site mostra, cortado por `publicLocation`, com uma exceção registrada: **o CEP**. O VRSync o exige em todo anúncio, e a precisão mais comum, "bairro", não autoriza mostrar a rua que o CEP às vezes identifica. O CEP vai ao portal quando o anúncio mostra o bairro, sempre com `displayAddress="Neighborhood"` e sem rua nem número, para o portal mostrar só o bairro. O formulário do imóvel e a tela dos portais avisam isso. Com a precisão "só o município", a oferta fica com pendência e não vai. No site, o CEP só aparece a partir da precisão "referência".

Nunca vão: proprietário, interessados, usuários do painel, referência, campos adicionais e as condições sem equivalente no VRSync.

### Alternativas consideradas

- *Reaproveitar a credencial do marketplace (Bearer):* rejeitada. Os portais não enviam cabeçalho; e a chave do marketplace é mostrada uma vez só.
- *Guardar a chave cifrada com `encryptSecret`:* rejeitada. Derivar do `AUTH_SECRET` dá a mesma proteção sem guardar segredo nenhum no banco.
- *Responder 401 com a chave errada:* rejeitada. O critério da #174 pede 404, e um endereço que não existe não revela se há um feed.
- *Truncar título e descrição fora dos limites do VRSync:* rejeitada. O corretor deixaria de ver o texto que o portal mostra; a pendência pede o ajuste no cadastro.

### Riscos

- **Vazamento do endereço.** A chave aparece no log de acesso do servidor web à frente da aplicação e nas telas do portal. Mitigação: só leitura de dados que o site já mostra (mais o CEP), chave de 256 bits, troca imediata pela tela.
- **Esquema próprio desatualizado.** Se o portal mudar as regras, o XML pode ser recusado mesmo validando no esquema do projeto. Mitigação: o relatório de integração do portal e a atualização conjunta do XSD e de `src/portals/vrsync.ts`.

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
