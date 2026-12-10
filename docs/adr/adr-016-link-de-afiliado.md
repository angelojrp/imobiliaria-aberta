# ADR-016 — Link de afiliado de hospedagem na landing page

- **Status:** Aceito · implementado na issue #57 · [revisão de 2026-12-10](#revisão-de-2026-12-10): botão de instalação por Docker no README (#242)
- **Data:** 2026-12-07
- **Deciders:** mantenedor (angelojrp), nas regras da issue #158; redação e detalhes (marcados com *detalhe a confirmar*) pelo agente autônomo, a confirmar na revisão do PR
- **Escopo:** transversal
- **Relacionado:** [ADR-002](adr-002-stack-da-aplicacao.md#plano-de-referência), [ADR-009](adr-009-wizard-de-instalacao.md#6-nomes-de-provedores), [ADR-015](adr-015-identidade-do-projeto.md), [visão](../product/vision.md), épico [#94](https://github.com/angelojrp/imobiliaria-aberta/issues/94), issues [#158](https://github.com/angelojrp/imobiliaria-aberta/issues/158) e [#57](https://github.com/angelojrp/imobiliaria-aberta/issues/57), [blueprint-infra.yaml](../../architecture/blueprint/blueprint-infra.yaml)

---

## Contexto

A landing page (#57) apresenta o projeto a corretores, e quem decide instalar precisa contratar uma hospedagem. Um programa de afiliado paga ao projeto uma comissão pela contratação feita a partir de um link.

### O que existe hoje (e por que não basta)

O [AGENTS.md](../../AGENTS.md) proíbe citar provedores de hospedagem, com duas exceções: o [plano de referência](adr-002-stack-da-aplicacao.md#plano-de-referência) do ADR-002 e o wizard ([ADR-009 §6](adr-009-wizard-de-instalacao.md#6-nomes-de-provedores)). Nenhuma delas é recomendação: a primeira registra onde a validação foi feita, e a segunda lista as opções em ordem alfabética. Um link de afiliado é uma recomendação com interesse financeiro, então precisa de decisão e de regras próprias.

---

## Decisão

A landing page pode ter um **link de afiliado de hospedagem**, identificado como tal. É a **terceira exceção** à regra de não citar provedores.

### 1. Onde o provedor pode ser citado

Só na landing page (`site/`), em dois lugares:

- a seção **"O que contratar"**;
- a seção do **instalador**, junto da hospedagem com instalação automática.

Fora deles a página não cita o provedor, nem no título, nos metadados ou nas imagens (*detalhe a confirmar*). O rodapé explica a comissão (item 2).

O provedor citado precisa ter um **adaptador automático** no wizard, validado até o `/instalar` (*detalhe a confirmar*). Hoje é o do plano de referência.

### 2. Transparência

- O link sempre leva, ao lado e visível, o rótulo **"link de afiliado"**.
- O link sempre tem `rel="sponsored"`.
- O rodapé explica que o projeto recebe comissão pela contratação feita pelo link, sem custo a mais para o corretor. Antes de configurar o link, o mantenedor confere nos termos do programa que isso é verdade (*detalhe a confirmar*).
- O link é um endereço comum. O programa de afiliado não traz para a página script, pixel, banner nem outro recurso de terceiro (*detalhe a confirmar*).

### 3. Neutralidade

- A página sempre diz que o site funciona em **qualquer hospedagem compatível** e mostra os [requisitos genéricos](../../README.md#requisitos-de-hospedagem), com ou sem o link.
- O texto não chama o provedor de melhor ou obrigatório, não o compara com outros e não informa preço, que muda com frequência (*detalhe a confirmar*).
- O wizard continua listando os provedores em ordem alfabética e oferecendo "Outro provedor". **O link de afiliado não entra no wizard**, na aplicação instalada nem em outro material do projeto.

### 4. Configuração

- A URL vem da **variável de repositório** `HOSTING_AFFILIATE_URL` do GitHub Actions e é inserida na publicação da landing. Ela **nunca fica em arquivo do repositório**; testes e exemplos usam um endereço fictício.
- Sem a variável (ou com ela vazia), a página sai **sem o link e sem o nome do provedor** nas duas seções, e sem o aviso de comissão no rodapé. O texto genérico continua (*detalhe a confirmar* para o nome e o aviso).
- A publicação aceita só um endereço `https://` e o escreve escapado no atributo `href` (*detalhe a confirmar*).

A variável não é um segredo: a URL aparece na página publicada. Ela fica fora do repositório para que uma cópia (fork) não publique o link do projeto sem querer.

### 5. O que continua genérico

README, roteiros, guias, os demais ADRs, blueprints e handbooks. Este ADR também não cita o provedor: o nome fica só no texto da landing.

### 6. Troca e retirada

- Quem decide entrar, trocar ou sair de um programa de afiliado é o **mantenedor**. Trocar de provedor exige um PR que mude o nome na landing, junto com a troca da variável. Um link novo do mesmo provedor muda só a variável, seguido de nova publicação.
- Se o provedor deixar de ser o de referência, perder o adaptador automático ou deixar de atender aos requisitos, o mantenedor **esvazia a variável e publica de novo** (*detalhe a confirmar*). O link só volta depois de um provedor que cumpra o item 1.
- Ser afiliado não muda a escolha do plano de referência nem a ordem ou o conteúdo dos adaptadores.

---

## Alternativas consideradas

### A — Não ter link de afiliado — *rejeitada porque* o projeto abriria mão de uma receita que não aumenta o custo do corretor nem limita a escolha dele. É a opção sem conflito de interesse, e volta a valer se as regras deste ADR não puderem ser cumpridas.

### B — Acrescentar a exceção ao ADR-009 — *rejeitada porque* o ADR-009 trata do wizard e afirma que citar um provedor ali não é recomendação. Misturar as duas coisas enfraqueceria essa garantia.

### C — Link sem citar o nome do provedor — *rejeitada porque* o corretor não saberia o que está contratando antes de clicar, o que é pior para a transparência.

---

## Consequências

### Positivas

- O projeto ganha uma fonte de receita sem cobrar do corretor e sem criar servidor, cadastro ou rastreamento.
- Quem não sabe o que contratar tem um caminho que combina com a instalação automática.
- O interesse financeiro fica declarado onde a recomendação aparece.

### Negativas / trade-offs

- **Relação com a [visão](../product/vision.md):** o corretor continua livre para escolher a hospedagem, e nada no produto depende do provedor do link. Mas o projeto passa a ter interesse numa das escolhas e já não pode dizer que não indica nenhuma. O princípio "sem provedor preferido" passa a ser "sem provedor obrigatório".
- Há mais um lugar para manter: o nome na landing e a variável precisam apontar para o mesmo provedor.
- O provedor reconhece pela URL que a visita veio do projeto e trata o visitante conforme as próprias regras dele depois do clique.

---

## Plano de execução

Este ADR só registra a decisão. A página, a inserção da URL na publicação e os testes (link com rótulo e `rel`, página sem a variável, URL fora do repositório) são da [#57](https://github.com/angelojrp/imobiliaria-aberta/issues/57). As regras estão no [blueprint de infra](../../architecture/blueprint/blueprint-infra.yaml) (`hosting_affiliate`) e no [handbook de infra](../../architecture/handbook/handbook-infra.md#7-landing-page-e-link-de-afiliado).

---

## Riscos

- **A página parecer uma propaganda do provedor** e afastar quem já tem hospedagem. Mitigação: só dois lugares, requisitos genéricos sempre visíveis e nenhum superlativo.
- **O nome no texto e a variável apontarem para provedores diferentes.** Mitigação: a troca é um PR junto com a variável, e o mantenedor confere a página publicada.
- **Os termos do programa mudarem** (preço pelo link, regras de rótulo, fim do programa). Mitigação: o mantenedor esvazia a variável, e a página volta a ser genérica.

---

## Revisão de 2026-12-10

### Botão de instalação por Docker no README ([#242](https://github.com/angelojrp/imobiliaria-aberta/issues/242))

O [ADR-020](adr-020-instalacao-por-docker-compose.md) cria a instalação por Docker Compose num servidor próprio. Um provedor de VPS oferece um botão que abre a instalação do `docker-compose.yml` no painel dele, e o programa de parceria desse provedor pede o botão no README. Decisões do mantenedor, na issue #242:

- **Exceção nova, só no botão.** A seção "Instalar com Docker (VPS)" do README pode ter **um** botão de instalação de um provedor de VPS, com o nome dele no botão. É o único lugar do README, dos guias, dos ADRs, dos blueprints e dos handbooks onde o provedor aparece por causa deste ADR.
- **Transparência.** Ao lado do botão, visível, o rótulo **"link de afiliado"**, e a frase **"funciona em qualquer VPS com Docker"**, com o link para o [guia do VPS](../guides/docker.md). O guia continua genérico.
- **Quando entra.** Só depois de a imagem estar publicada e a prova num VPS real (ADR-020) passar.

Detalhes, a confirmar na revisão do PR e na prova:

- **A URL fica no README.** O README é lido no próprio repositório, sem etapa de publicação, então a regra do item 4 (URL só pela variável do GitHub Actions) não vale para o botão. Uma cópia (fork) leva o botão junto; o risco é aceito, porque o botão instala a imagem do projeto. O formato do botão (a página do programa e a ajuda do provedor mostram endereços diferentes) sai da prova.
- **Mesmas regras de neutralidade do item 3:** sem superlativo, comparação nem preço, sem script, pixel nem imagem de rastreamento. A imagem do botão, se houver, fica no repositório.
- **Troca e retirada como no item 6:** se o provedor deixar o programa ou o botão parar de abrir a instalação, o botão sai do README num PR.

