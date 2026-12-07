# ADR-015 — Nome e identidade visual do projeto

- **Status:** Aceito · nome e direção visual escolhidos pelo mantenedor em 2026-12-07
- **Data:** 2026-12-07
- **Deciders:** mantenedor (angelojrp), na escolha do nome e da direção; redação e detalhes técnicos pelo agente autônomo na issue #219, a confirmar na revisão do PR
- **Escopo:** transversal
- **Relacionado:** [ADR-005](adr-005-licenca-do-projeto.md), [ADR-008](adr-008-identidade-visual.md), [ADR-009](adr-009-wizard-de-instalacao.md), issues [#219](https://github.com/angelojrp/imobiliaria-aberta/issues/219), [#220](https://github.com/angelojrp/imobiliaria-aberta/issues/220) e [#57](https://github.com/angelojrp/imobiliaria-aberta/issues/57), [guia da marca do projeto](../design/marca-do-projeto.md), [blueprint-infra.yaml](../../architecture/blueprint/blueprint-infra.yaml)

---

## Contexto

A landing page (#57) apresenta o projeto a corretores e precisa de logo, cores e fonte próprios. O mantenedor quer o mesmo estilo do [Lardaqui](https://lardaqui.com.br), outro site dele, sem que um seja confundido com o outro.

### O que existe hoje (e por que não basta)

O [ADR-008](adr-008-identidade-visual.md) trata dos sites instalados, em que a marca e a cor são do corretor. O instalador (`wizard/`) usa um verde e um ícone genérico de casa. O projeto não tem logo.

O nome Open Real Estate também não serve bem ao público: "real estate" não é um termo usado no Brasil, e existe um [CMS imobiliário com o mesmo nome](https://open-real-estate.info/en/about-open-real-estate).

---

## Decisão

### 1. Nome: Imobiliária Aberta

O projeto passa a se chamar **Imobiliária Aberta**, com o repositório `imobiliaria-aberta`. O nome diz o ramo em português, e "aberta" fala do código aberto. A #219 aplica o nome à marca; a #220 troca os textos do produto, os endereços e o repositório.

Os identificadores gravados em dados ou usados em criptografia (formato da exportação, salts, chaves de armazenamento) continuam `open-real-estate`, para não invalidar dados de sites já instalados.

### 2. Símbolo: casa em colchetes

Dois colchetes de código formam uma casa, com a entrada livre embaixo. O mantenedor escolheu esta direção entre três, num protótipo que as comparou com o Lardaqui em 1280 px e 360 px.

### 3. Cores: índigo, com verde de apoio

O índigo `#4338ca` é o único acento forte, e o verde `#157347` fica para confirmações e selos. Os neutros são frios. Os valores ficam em [`site/tokens.css`](../../site/tokens.css), e `test/site-brand.test.ts` confere o contraste AA dos pares usados.

### 4. Fonte: Inter, servida do próprio site

A Inter (subconjunto latino, cerca de 48 kB) fica em `site/fonts/`. Este ADR estende a exceção do [ADR-008 §4](adr-008-identidade-visual.md#4-fonte-figtree-servida-pelo-próprio-site): a OFL-1.1 também é aceita para **arquivos de fonte** em `site/fonts/`, com o `OFL.txt` ao lado e o aviso no `NOTICE`, conferidos pelo `make license-check`.

### 5. Arquivos em `site/`, fora do ZIP da release

A pasta `assets/` faz parte da aplicação instalada; a `site/`, não. Ela entra como `export-ignore` no `.gitattributes`, como o `wizard/`.

### 6. Alcance

O nome vale para o projeto todo. O logo, as cores e a fonte valem para a landing: não mudam os sites instalados nem o visual do `wizard/`.

---

## Alternativas consideradas

### A — Porta aberta, em verde-petróleo — *não escolhida pelo mantenedor.* Casa maciça com a porta aberta, na cor do instalador. Tinha a melhor leitura em 16 px.

### B — Chave com uma casa no lugar do furo, em framboesa — *não escolhida pelo mantenedor.* Chave é comum no ramo imobiliário, e os dentes ficam finos em 16 px.

### C — Usar a identidade dos sites instalados (ADR-008) — *rejeitada porque* ali a cor é do corretor, e a landing precisa de uma marca fixa do projeto.

### D — Fonte de um serviço de terceiros — *rejeitada porque* exige liberar a CSP e envia o IP do visitante a outro provedor.

### E — Manter o nome Open Real Estate — *rejeitada pelo mantenedor porque* o termo não é usado no Brasil.

### F — Casaberta — *rejeitada pelo mantenedor porque* o nome deve ter a palavra "imóveis" ou "imobiliária".

### G — Open Imóveis, Imobiliária Livre, Imobiliária Open Source e Imóveis Abertos — *não escolhidas pelo mantenedor.*

---

## Consequências

### Positivas

- O nome é claro para o corretor brasileiro.
- A landing tem uma marca própria, com contraste conferido a cada `make verify`.
- O ZIP da release não cresce, e os sites instalados não mudam.

### Negativas / trade-offs

- Até a #220, o projeto convive com os dois nomes.
- O repositório passa a ter duas fontes e dois conjuntos de tokens, um por público.
- A landing em índigo e o instalador em verde ficam com cores diferentes. Se isso incomodar, o ajuste do `wizard/` vai para uma issue própria.

---

## Plano de execução

A issue #219 entrega a marca, os tokens, a fonte, o guia e as regras no blueprint e no handbook. A #220 troca o nome no produto e no repositório. A página e a publicação são da #57.

### Identificadores que continuam com o nome antigo ([#220](https://github.com/angelojrp/imobiliaria-aberta/issues/220))

| Identificador | Por que não muda |
| --- | --- |
| Formato `open-real-estate/site-export` | Exportações antigas deixariam de ser importadas. |
| Salts de HKDF e AAD | A senha SMTP gravada, os links já enviados e o endereço do feed dos portais deixariam de valer. |
| Chaves do progresso do instalador no navegador | Uma instalação em andamento não seria retomada. |
| `open-real-estate-vX.Y.Z.zip` | O instalador reconhece por ele a versão no ar, para atualizar e para voltar. |
| `User-Agent: open-real-estate` | Faz parte dos contratos do [ADR-014](adr-014-novidades-e-estatisticas-da-instalacao.md). |
| Nome do pacote (`package.json`, release-please), projeto do Compose e banco local | São internos; trocá-los só criaria risco no fluxo de release e bancos locais órfãos. |

---

## Riscos

- **Parecer uma imobiliária:** no rodapé de um site instalado, o nome pode ser lido como o de uma empresa concorrente. Os textos sempre dizem que é um software, e a #220 muda o rodapé.
- **Renomear o repositório:** o GitHub Pages não redireciona o endereço do instalador, e o aviso de versão nova dos sites já instalados recusa redirecionamento. A #220 trata os dois casos.
- **Marca registrada:** a busca por nomes e símbolos parecidos foi básica, na web e no GitHub, e não substitui a consulta ao INPI.
