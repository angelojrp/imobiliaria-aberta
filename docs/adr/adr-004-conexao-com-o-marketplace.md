# ADR-004 — Conexão com o marketplace

- **Status:** Proposto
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
