# ADR-015 — Nome e identidade visual do projeto

- **Status:** Aceito · nome e direção visual escolhidos pelo mantenedor em 2026-12-07
- **Data:** 2026-12-07
- **Deciders:** mantenedor (angelojrp), na escolha do nome e da direção; redação e detalhes técnicos pelo agente autônomo na issue #219, a confirmar na revisão do PR
- **Escopo:** transversal
- **Relacionado:** [ADR-005](adr-005-licenca-do-projeto.md), [ADR-008](adr-008-identidade-visual.md), [ADR-009](adr-009-wizard-de-instalacao.md), issues [#219](https://github.com/angelojrp/imobiliaria-aberta/issues/219), [#220](https://github.com/angelojrp/imobiliaria-aberta/issues/220), [#327](https://github.com/angelojrp/imobiliaria-aberta/issues/327) e [#57](https://github.com/angelojrp/imobiliaria-aberta/issues/57), [guia da marca do projeto](../design/marca-do-projeto.md), [blueprint-infra.yaml](../../architecture/blueprint/blueprint-infra.yaml)

---

## Contexto

A landing page (#57) apresenta o projeto a corretores e precisa de logo, cores e fonte próprios. O mantenedor quer uma página com cara de plataforma de software, com identidade própria.

### O que existe hoje (e por que não basta)

O [ADR-008](adr-008-identidade-visual.md) trata dos sites instalados, em que a marca e a cor são do corretor. O instalador (`wizard/`) usa um verde e um ícone genérico de casa. O projeto não tem logo.

O nome Open Real Estate também não serve bem ao público: "real estate" não é um termo usado no Brasil, e existe um [CMS imobiliário com o mesmo nome](https://open-real-estate.info/en/about-open-real-estate).

---

## Decisão

### 1. Nome: Imobiliária Aberta

O projeto passa a se chamar **Imobiliária Aberta**, com o repositório `imobiliaria-aberta`. O nome diz o ramo em português, e "aberta" fala do código aberto. A #219 aplica o nome à marca; a #220 troca os textos do produto, os endereços e o repositório.

Na #220, os identificadores gravados em dados ou usados em criptografia (formato da exportação, salts, chaves de armazenamento) continuaram `open-real-estate`, para não invalidar dados de sites já instalados. A #327 trocou também esses identificadores pelo espaço de nomes `imobiliaria-aberta`, e a leitura continua aceitando o nome antigo onde há dado ou consumidor de antes (veja [Troca dos identificadores antigos](#troca-dos-identificadores-antigos-327)). Prefixos curtos não usam a sigla "IA", que se confunde com inteligência artificial.

### 2. Símbolo: casa em colchetes

Dois colchetes de código formam uma casa, com a entrada livre embaixo. O mantenedor escolheu esta direção entre três, num protótipo que as comparou em 1280 px e 360 px.

### 3. Cores: índigo, com verde de apoio

O índigo `#4338ca` é o único acento forte, e o verde `#157347` fica para confirmações e selos. Os neutros são frios. Os valores ficam em [`site/tokens.css`](../../site/tokens.css), e `test/site-brand.test.ts` confere o contraste AA dos pares usados.

### 4. Fonte: Inter, servida do próprio site

A Inter (subconjunto latino, cerca de 48 kB) fica em `site/fonts/`. Este ADR estende a exceção do [ADR-008 §4](adr-008-identidade-visual.md#4-fonte-figtree-servida-pelo-próprio-site): a OFL-1.1 também é aceita para **arquivos de fonte** em `site/fonts/`, com o `OFL.txt` ao lado e o aviso no `NOTICE`, conferidos pelo `make license-check`.

### 5. Arquivos em `site/`, fora do ZIP da release

A pasta `assets/` faz parte da aplicação instalada; a `site/`, não. Ela entra como `export-ignore` no `.gitattributes`, como o `wizard/`.

### 6. Alcance

O nome vale para o projeto todo. O logo, as cores e a fonte valem para a landing: não mudam os sites instalados nem o visual do `wizard/`.

**Exceção: selo no rodapé do site público** ([#397](https://github.com/angelojrp/imobiliaria-aberta/issues/397)). O rodapé de todas as páginas públicas instaladas mostra um selo com o símbolo e o texto "Feito com Imobiliária Aberta · software livre", com link para a [página do projeto](https://angelojrp.github.io/imobiliaria-aberta/), para quem se interessa chegar até ele. Para não disputar atenção com a marca do corretor:

- contorno fino, fundo transparente, cantos retos e símbolo em branco; as cores e a fonte do projeto não entram;
- o símbolo é servido pela própria instalação (`assets/project-symbol.svg`, cópia de `site/brand/symbol-white.svg`), porque `site/` fica fora do ZIP;
- o link leva `rel="nofollow noopener noreferrer"`, e nada é carregado de outro domínio;
- o endereço fica numa constante única, `PROJECT_PAGE_URL` (`src/project.ts`).

Painel, e-mails e ficha de impressão ficam sem o selo, e não há opção para ocultá-lo.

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

### Identificadores que continuaram com o nome antigo na #220

Registro histórico: a [#327](#troca-dos-identificadores-antigos-327) trocou todos eles.

| Identificador | Por que não mudou na #220 |
| --- | --- |
| Formato `open-real-estate/site-export` | Exportações antigas deixariam de ser importadas. |
| Salts de HKDF e AAD | A senha SMTP gravada, os links já enviados e o endereço do feed dos portais deixariam de valer. |
| Chaves do progresso do instalador no navegador | Uma instalação em andamento não seria retomada. |
| `open-real-estate-vX.Y.Z.zip` | O instalador reconhece por ele a versão no ar, para atualizar e para voltar. |
| `User-Agent: open-real-estate` | Faz parte dos contratos do [ADR-014](adr-014-novidades-e-estatisticas-da-instalacao.md). |
| Nome do pacote (`package.json`, release-please), projeto do Compose e banco local | São internos; trocá-los só criaria risco no fluxo de release e bancos locais órfãos. |

### Troca dos identificadores antigos ([#327](https://github.com/angelojrp/imobiliaria-aberta/issues/327))

Decisão do mantenedor, item a item. Nenhum identificador novo usa `open-real-estate` nem a sigla `ORE`. O nome antigo só fica no código como constante de leitura (`LEGACY_*`), para o que um site já tem.

**Trocados direto** (sem dado gravado nem consumidor externo):

| Antes | Agora | Efeito |
| --- | --- | --- |
| `open-real-estate` no `package.json`, no release-please, no Compose de desenvolvimento e no blueprint | `imobiliaria-aberta`; no `compose.dev.yaml`, `imobiliaria-aberta-dev`, para não se confundir com o projeto `imobiliaria-aberta` do `docker-compose.yml` de produção ([ADR-020](adr-020-instalacao-por-docker-compose.md)) | O volume do banco local do Compose muda de nome: quem desenvolve recria o banco local. |
| Banco `open_real_estate` no `.env.example` | `imobiliaria_aberta` | Só o exemplo; o `.env` de cada um continua como está. |
| Cookies `ore.session_token`, `ore.csrf` (`__Host-ore.csrf`) e `ore.respondido` | prefixo `imobiliaria-aberta` | Depois da atualização, a equipe entra de novo no painel uma vez, e um formulário aberto no momento da atualização pede reenvio. |
| Cabeçalho interno `x-ore-client-ip`, plugins `ore-demo-session` e `ore-installer-session`, pasta temporária `ore-envio-` | `x-imobiliaria-aberta-client-ip`, `imobiliaria-aberta-demo-session`, `imobiliaria-aberta-installer-session`, `imobiliaria-aberta-envio-` | Nenhum: não são gravados. |
| `User-Agent: open-real-estate` (Novidades e estatísticas) e `open-real-estate/<versão>` (aviso de versão nova) | `imobiliaria-aberta` e `imobiliaria-aberta/<versão>` | Quem recebe as Novidades e as estatísticas precisa aceitar os dois valores antes da release que leva a troca, se filtrar pelo User-Agent. |
| Banco criado pelo instalador: `<conta>_ore` + 5 letras | `<conta>_imob` + 5 letras | Só nas instalações novas; os bancos já criados não mudam. |

**Trocados com leitura do nome antigo:**

| Antes | Agora | Leitura do antigo |
| --- | --- | --- |
| Salt HKDF `open-real-estate` (links por e-mail, selo dos formulários, termo da busca do painel, chave do feed dos portais) | `imobiliaria-aberta` (`src/auth/derived-keys.ts`) | A conferência tenta a chave do salt novo e depois a do antigo. Os links enviados e o endereço que os portais já têm continuam valendo; o painel passa a mostrar o endereço do feed com a chave nova, e trocar a chave pelo painel invalida as duas. |
| Senha SMTP e demais segredos de `encryptSecret`: formato `v1`, salt e AAD com `open-real-estate` | Formato `v2`, salt e AAD com `imobiliaria-aberta` | O `v1` gravado continua sendo decifrado e vira `v2` quando o valor é salvo de novo. Não há migração que regrave, porque ela precisaria do `AUTH_SECRET`. |
| Formato da exportação `open-real-estate/site-export` | `imobiliaria-aberta/site-export` | A importação aceita os dois. Uma exportação nova não entra numa instalação anterior à #327. |
| Formato das Novidades `ore-signed-json` | `imobiliaria-aberta/signed-json` | A instalação aceita os dois. Quem publica continua emitindo o antigo enquanto houver instalações anteriores à #327, que só o conhecem. |
| Marca das notas `<!-- open-real-estate:notas -->` | `<!-- imobiliaria-aberta:notas -->` | O `mergeNotes` reconhece as duas e não repete as seções de uma release antiga. |
| ZIP da release `open-real-estate-vX.Y.Z.zip` | `imobiliaria-aberta-vX.Y.Z.zip` | O `release.json` do wizard traz o nome do ZIP de cada versão (`zip`, dos arquivos da release); sem ele, vale o nome antigo. A versão no ar é reconhecida pelos dois nomes, para atualizar e para voltar. |
| Pasta do clone `ore-release-vX.Y.Z-<6 letras>` | `imobiliaria-aberta-vX.Y.Z-<6 letras>` | A volta à versão anterior reconhece as duas pastas, com qualquer um dos dois nomes de ZIP. |
| Chaves `open-real-estate:wizard:*` do navegador | `imobiliaria-aberta:wizard:*` | Sem progresso na chave nova, o wizard lê o da antiga, passa para a nova e apaga a antiga. |

**Ordem com os serviços externos:** quem publica as Novidades e quem recebe as estatísticas precisa aceitar o User-Agent novo antes da release. O formato novo das Novidades só pode ser emitido quando não houver mais instalações anteriores à #327 que confiem numa chave do projeto. Na data da #327, `NEWS_PUBLIC_KEYS` está vazia e `NEWS_FEED_URL` e `STATS_URL` não têm padrão: nenhuma instalação recebe Novidades nem envia estatísticas ao projeto, e os serviços podem nascer já com o formato e o User-Agent novos.

---

## Riscos

- **Parecer uma imobiliária:** no rodapé de um site instalado, o nome pode ser lido como o de uma empresa concorrente. Os textos sempre dizem que é um software, e a #220 muda o rodapé.
- **Renomear o repositório:** o GitHub Pages não redireciona o endereço do instalador, e o aviso de versão nova dos sites já instalados recusa redirecionamento. A #220 trata os dois casos.
- **Marca registrada:** a busca por nomes e símbolos parecidos foi básica, na web e no GitHub, e não substitui a consulta ao INPI.
