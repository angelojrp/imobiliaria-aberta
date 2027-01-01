# Identidade visual "Vitrine local"

Guia do sistema visual do site público e do painel de cada instalação (a marca do projeto, usada na landing page, tem o [próprio guia](marca-do-projeto.md)): tokens, componentes, pontos de quebra e o checklist de acessibilidade de cada tela. As decisões e o porquê estão no [ADR-008](../adr/adr-008-identidade-visual.md); as regras normativas, no [blueprint backend](../../architecture/blueprint/blueprint-backend.yaml); os passos de codificação, no [handbook backend](../../architecture/handbook/handbook-backend.md#4-views-tsx).

A referência visual é a [proposta de UX (canvas)](https://claude.ai/artifact/2tZoUzCCeMePJPzP5LcKFm), aprovada em 29/11/2026, com acesso restrito ao mantenedor. Quando este guia e o canvas divergirem, vale este guia; corrija-o no mesmo PR que mudar a regra.

> **Estado:** este guia descreve o alvo. As issues do épico [#61](https://github.com/angelojrp/imobiliaria-aberta/issues/61) implementam cada parte; a seção [Telas](#telas) indica a issue de cada uma. As capturas de cada tela entram aqui junto com a issue que a implementa, tiradas das telas reais com dados e imagens fictícias.

## Princípios

- **Uma cor do corretor, usada com parcimônia:** em ações, selos e detalhes. O resto é neutro (quente no Reto), e a foto do imóvel é a protagonista.
- **Contraste por cálculo:** qualquer cor `#rrggbb` gera um tema que passa no WCAG AA. O corretor nunca recebe aviso de contraste.
- **Mesmo HTML no celular e no desktop:** o layout muda só pelo CSS.
- **Funciona sem JavaScript:** scripts só melhoram a experiência.
- **CSP só com `'self'`:** nenhum `style=`, `<style>` ou `<script>` inline, nenhum recurso de terceiros, nem mapa embutido. A exceção é o vídeo e o tour 360° da página do imóvel, de uma lista fechada de serviços, que só carregam depois do toque ([ADR-008 §11](../adr/adr-008-identidade-visual.md#11-vídeo-e-tour-360-por-link-com-incorporação-após-o-toque)).
- **Dados novos são opcionais:** uma página sem dados não aparece no menu, e um site recém-instalado continua funcionando.

## Temas

O visual do site público é um tema ([ADR-030](../adr/adr-030-temas-do-site.md)). O **Reto** é o visual atual e o padrão, descrito neste guia. O **Suave** vem com o projeto, e terceiros criam os seus. O dono escolhe em **Configurações → Identidade do site**, na aba Marca.

| | Reto | Suave |
| --- | --- | --- |
| Cantos | retos | arredondados; selos em pílula |
| Separação das superfícies | borda | borda clara e sombra leve |
| Fundo claro | `#f7f5f1` | `#ffffff` |
| Títulos | Figtree | Fraunces |

- **Formato:** uma pasta com a ficha `theme.json` (cores, cantos, sombras, fontes e a versão do contrato), `theme.css` opcional, fontes, imagens, miniatura e licença. Os temas de fora ficam em `THEMES_DIR`.
- **O que todo tema preserva:** CRECI, avisos de privacidade, foco visível, alvo de toque de 44 px e cores de estado. O HTML é o mesmo em qualquer tema.
- **Onde vale:** só nas páginas do site público. Painel, entrada, instalador e e-mails ficam no Reto.
- **Cor:** uma cor principal só, escolhida pelo corretor, em qualquer tema. O contraste é calculado contra os fundos do tema em uso.
- **Quando o tema não pode ser usado** (ausente, inválido ou de contrato não aceito): vale o Reto, a escolha fica guardada, e o dono vê a pendência no Início e o motivo em Identidade.
- **Página pública nova ou redesenhada:** confira no Reto e nos temas de `themes/`, no claro e no escuro, em 320 px, com zoom de 200%, sem JavaScript e pelo teclado.

### Ficha do tema

Os campos do `theme.json`, o contraste exigido, os limites e o que o `theme.css` não pode fazer estão no guia [Como criar um tema](../guides/criar-um-tema.md#a-ficha-themejson), a referência para quem escreve um tema. O Suave segue as mesmas regras.

### Contrato do tema

Um tema só pode se apoiar nas variáveis e nas classes do **contrato 1**, em [`config/theme-contract.json`](../../config/theme-contract.json), com uma frase sobre cada uma, e na [referência gerada dele](../guides/contrato-do-tema.md). O que não está lá pode mudar sem aviso.

- **Variáveis:** `use: "define"` marca as que o tema preenche (neutros, cantos, sombras e fontes); `use: "read"`, as que ele só usa, porque o valor vem da cor do corretor ou é uma cor de estado.
- **Classes:** só os componentes das páginas públicas que fazem sentido para um tema, por grupo. O CRECI, os avisos de privacidade e o selo do projeto ficam de fora de propósito.
- **Mudança:** item novo entra no JSON e na cópia dos nomes em [`test/theme-contract.test.ts`](../../test/theme-contract.test.ts). Depois de mudar o JSON, rode `npm run theme:docs`. Tirar ou renomear um item exige a versão 2 do contrato; a seção das notas da versão entra sozinha. O teste também falha se um item sumir das páginas ou do CSS.

### Valores do Suave

Os do Reto são os das seções [Neutros e estados](#neutros-e-estados) e [Espaçamento, raios e sombras](#espaçamento-raios-e-sombras).

| Token | Claro | Escuro |
| --- | --- | --- |
| `--bg` | `#ffffff` | `#151816` |
| `--surface` | `#ffffff` | `#1e2220` |
| `--surface-2` | `#f3f4f1` | `#282d2a` |
| `--line` | `#e3e5df` | `#343a36` |
| `--line-strong` | `#c5c9bf` | `#525a54` |
| `--field` | `#858b7f` | `#7f887f` |
| `--text` | `#20241f` | `#eff2ed` |
| `--text-2` | `#50564e` | `#c6ccc4` |
| `--muted` | `#646a61` | `#a3aaa1` |
| `--sh-1` | `0 1px 2px rgba(32,36,31,.08)` | `0 1px 2px rgba(0,0,0,.4)` |
| `--sh-2` | `0 10px 28px rgba(32,36,31,.12)` | `0 10px 28px rgba(0,0,0,.45)` |

- **Cantos**, iguais nos dois modos: `--r-sm` 8 px, `--r-md` 12 px, `--r-lg` 18 px, `--r-xl` 24 px e `--r-pill` 999 px.
- **Títulos** (`h1`, `h2` e o nome do site): Fraunces (OFL-1.1), peso 600, servida pelo próprio site e baixada só no Suave. Texto e preços continuam em Figtree.

## Tokens

Os tokens são variáveis CSS. As da cor vêm do `/tema.css`, gerado pelo servidor; os neutros do Reto ficam no CSS base estático, e os de outro tema, na ficha dele.

### Derivados da cor do corretor

| Variável | Uso | Regra |
| --- | --- | --- |
| `--brand` | a cor escolhida | sem ajuste; só em superfícies decorativas grandes (faixa do cabeçalho, borda do rodapé) |
| `--brand-contrast` | texto e ícones sobre `--brand-fill` | branco ou `#16130f`, o de maior contraste |
| `--brand-fill` | fundo do botão principal, pontos e passos ativos | ≥ 4,5:1 com `--brand-contrast` |
| `--brand-hover` | botão principal em hover | `--brand-fill` com 12% a mais na mesma direção |
| `--brand-ink` | links, ícones e texto da cor no modo claro | ≥ 4,5:1 contra `#ffffff`, `--bg` e `--brand-soft` |
| `--brand-soft` | fundo de selo, destaque e item de menu atual | 10% da cor sobre branco |
| `--brand-line` | bordas e tracejados decorativos | 30% da cor sobre branco; nunca a única indicação de algo |
| `--brand-ink-d` | links no modo escuro | ≥ 4,5:1 contra `--surface` e `--bg` escuros |
| `--brand-soft-d` | fundo de selo no modo escuro | 20% da cor sobre o fundo escuro |

Os componentes não usam essas variáveis direto para texto: usam os apelidos `--ink`, `--soft` e `--focus`, que o tema aponta para a versão clara ou escura.

Exemplos calculados pela regra:

| Cor | Botão | Links | Observação |
| --- | --- | --- | --- |
| Petróleo `#16707a` | branco sobre `#16707a`, 5,8:1 | `#16707a`, 5,8:1 | a cor já passa; nada muda |
| Terracota `#c4572b` | branco sobre `#c0552a`, 4,6:1 | `#b04e27`, 4,6:1 também sobre o selo | a original dava 4,43:1 |
| Mostarda `#e3b23c` | `#16130f` sobre `#e3b23c`, 9,4:1 | `#886b24`, 4,6:1 | cor clara: o texto do botão fica escuro |
| Petróleo, modo escuro | branco sobre `#16707a`, 5,8:1 | `#5fa3aa`, 5,9:1 | os neutros trocam; a cor clareia só no texto |

### Neutros e estados

Os neutros abaixo são os do tema Reto; os do Suave estão em [Valores do Suave](#valores-do-suave). As cores de estado valem nos dois.

| Variável | Claro | Escuro | Uso |
| --- | --- | --- | --- |
| `--bg` | `#f7f5f1` | `#121314` | fundo da página |
| `--surface` | `#ffffff` | `#1b1d1f` | cartões, campos, cabeçalho |
| `--surface-2` | `#f0ede7` | `#24272a` | trilhos, segmentos, hover |
| `--line` | `#e4dfd6` | `#2f3337` | divisórias decorativas |
| `--line-strong` | `#cbc4b8` | `#4a4f54` | borda do botão secundário |
| `--field` | `#8f877b` | `#7f786e` | borda de campo, ≥ 3:1 |
| `--text` | `#1c1a17` | `#f1efeb` | texto principal, 16,1:1 |
| `--text-2` | `#57524b` | `#c9c4bc` | texto de apoio, 7,1:1 |
| `--muted` | `#6b655d` | `#a8a298` | rótulos e notas, 5,3:1 no `--bg` |
| `--ok` / `--ok-soft` | `#1e7d32` / `#e5f2e7` | `#6cc47e` / `#1b2e20` | OK, publicada, disponível |
| `--warn` / `--warn-soft` | `#9a5b00` / `#fbf0dc` | `#e8b25a` / `#33281a` | Atenção, indisponível |
| `--err` / `--err-soft` | `#b3261e` / `#fbe9e7` | `#f08a80` / `#3a1f1c` | Corrigir, excluir |

O rodapé é grafite fixo (`#1c1a17`, texto `#e9e5de`), com borda superior de 4 px em `--brand-fill`, nos dois modos.

### Tipografia

Figtree (OFL-1.1; no [Suave](#temas), os títulos usam outra fonte), um `woff2` variável com subconjunto latino servido pelo próprio site, com a pilha de reserva `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`. Preços e áreas usam `font-variant-numeric: tabular-nums`. Os títulos `h1` e `h2` e o nome do site usam `--font-title`, que no Reto é igual a `--font`.

| Papel | Tamanho / peso | Exemplo |
| --- | --- | --- |
| Display (hero) | 26 no celular, 44 no desktop / 700 | Seu próximo endereço |
| Título de página (`h1`) | 30 no celular, 40 no desktop / 700 | Casas à venda em Cidade Exemplo |
| Seção (`h2`) | 22 / 700 | Imóveis recentes |
| Subtítulo (`h3`) | 18 / 650 | Casa com quintal no Centro |
| Preço no anúncio | 32 / 800 | R$ 450.000 |
| Preço no cartão | 22 / 750, `/mês` em 15 / 550 | R$ 3.000/mês |
| Texto | 16 / 400, entrelinha 1,5 | descrição do imóvel |
| Apoio | 14 | Centro · Cidade Exemplo |
| Rótulo (eyebrow) | 13 / 650, caixa alta, espaçamento 0,06em | Nossa história |

Texto nunca abaixo de 13 px. As letras de apoio abaixo dos campos (`.hint`) têm 15 px.

### Espaçamento, raios e sombras

- **Espaçamento:** base 4 — 4, 8, 12, 16, 24, 32, 48, 56.
- **Cantos (Reto):** retos em tudo (visual flat, escolha do mantenedor em 08/12/2026). Os tokens `--r-*` valem 0. Só a foto de pessoa (`.avatar`) é redonda. Componente do site público usa sempre um token, porque outro tema muda o valor: `--r-sm` em peças pequenas, `--r-md` em botões, campos e itens de menu, `--r-lg` em cartões e caixas, `--r-xl` em superfícies grandes e `--r-pill` em selos. No celular, a foto do anúncio vai de borda a borda e fica sem canto.
- **Sombras (Reto):** nenhuma; borda e cor de fundo separam as superfícies. Só o diálogo tem sombra (`--sh-3`), porque fica sobre a página.

### Layout e pontos de quebra

- Conteúdo até **1200 px**, centralizado, com margem lateral de **16 px** no celular e **32 px** a partir de 880 px.
- **560 px:** grades de cartões, equipe e fotos passam a 2 colunas.
- **880 px:** cabeçalho com botão de WhatsApp, hero em 2 colunas, cartões em 3 colunas, equipe em 4, anúncio com coluna lateral (que rola com a página), painel com menu lateral.
- **1100 px:** menu do cabeçalho em linha; abaixo disso, no botão de menu.
- Sem rolagem horizontal em 320 px nem com zoom de 200%. Tabelas largas rolam dentro de uma caixa própria.

## Componentes

Cada componente é uma classe no CSS base. Estado, cor e variação são classe ou atributo (`aria-current`, `aria-invalid`, `data-*`), nunca `style=`.

| Componente | Classes | Regras |
| --- | --- | --- |
| Botão | `.btn` + `.btn-primary`, `.btn-secondary`, `.btn-ghost`, `.btn-danger`; tamanhos `.btn-sm` (44 px), padrão (48 px), `.btn-lg` (56 px); `.btn-block` | Principal em `--brand-fill`/`--brand-contrast`; um principal por área. Desabilitado com `disabled`, nunca só pela cor. |
| Botão só de ícone | `.icon-btn`, `.icon-btn.sq`, `.icon-btn.danger` | 44 × 44 px e `aria-label` sempre. |
| Selo | `.chip` + `.chip-brand`, `.chip-solid`, `.chip-ok`, `.chip-warn`, `.chip-err`, `.chip-line`; filtro removível `.chip-x` | Texto e ícone; nunca só cor. |
| Campo | `.field` > `.label` + `.input`/`.select`/`.textarea` + `.hint`/`.err-msg`; `.input-icon` | Altura 48 px, borda `--field`; erro com `aria-invalid` e `aria-describedby` apontando para `.err-msg`. |
| Segmento | `.seg` com `<input type="radio">` dentro de `<label>` | Opções da mesma largura; a escolhida tem fundo `--soft` e linha embaixo em `--ink`. Grupo com `role="radiogroup"` e `aria-label`; foco visível no item. Na busca, com as quatro finalidades (#241), a faixa vira duas linhas de duas abaixo de 560 px. |
| Caixa de seleção e cartão de opção | `.check`, `.radio-card` | Alvo de 44 px; `accent-color: var(--brand-fill)`. |
| Alerta | `.alert` + `.alert-ok`, `.alert-warn`, `.alert-err`, `.alert-info` | Sempre com ícone. No painel, o retorno de uma ação é `<Notice>` com o tom no tipo (#274): `ok` quando deu certo, `warn` quando deu certo em parte ou nada mudou, `err` quando não deu certo; erro nunca em verde. No painel, o `ok` é um toast (`.toast`, `assets/avisos.js`): aparece no alto da tela, some em 6 segundos e a página continua onde estava; sem JavaScript, fica na página. Use `okKeep` quando o sucesso pede uma providência. `warn` e `err` ficam sempre na página. O texto diz o que houve e o que fazer. Resumo de erro de formulário com `role="alert"` só depois do envio. |
| Caixa | `.box`, `.box-soft`, `.divider` | Superfícies de agrupamento. |
| Cabeçalho público | `.hdr-band` (faixa da cor com as cidades) + `.hdr-bar` (logotipo, nome, menu, WhatsApp); `<details class="menu">` no celular | Menu só com as páginas que existem; página atual com `aria-current="page"`. No fim, o link discreto `.nav-staff` "Área do corretor" para `/painel`, igual para todos os visitantes e com menos destaque que o WhatsApp. |
| Cartão do imóvel | `.card` > `.card-media` (foto 4:3, `.card-badges`, `.card-count`) + `.card-body` (`.price`, `.card-title` com `.card-link`, `.loc`, `.feats`, `.also`) | Um cartão por imóvel, com todas as ofertas (#74). A foto em pé ou quadrada é cortada na moldura 4:3, e os cartões de uma linha têm a mesma altura (#609). O corte mostra o centro da foto, ou o topo (`img.focus-top`) ou a base (`img.focus-bottom`), como o corretor escolher no painel (#615). O título é o único link e cobre o cartão inteiro (`.card-link::after`): cursor de link e contorno de foco no cartão. A foto é decorativa (`alt=""`) porque o título está no texto. O cartão não repete o que não ajuda a escolher (#610): o preço e o total mensal saem sem os centavos quando são zero (regra de todo preço anunciado; "Quanto custa por mês" continua com os centavos); o local é só o bairro quando todos os imóveis publicados são do mesmo município (sem bairro autorizado, o município); o aviso de consultar datas da temporada fica só no anúncio. `.feats` usa 13 px (o mínimo) e pouco espaço entre os itens, para quartos, banheiros, vaga e área caberem numa linha em 1440 px. |
| Busca | `.search`, `.search-fields`, `details.more` ("Mais filtros"), `.more-field`, `.type-pills`, `.filter-chips`, `.field-hoods`, `.sort-links` | Quartos e vagas (mínimo), preço a partir de e os bairros (caixas de marcação, vários) entram em "Mais filtros" (#235); a ordem (mais recentes, menor e maior preço) são links `.sort-links` com `aria-current`, que mantêm os filtros. Os parâmetros antigos da busca não mudam. No celular aparecem finalidade, localidade e Buscar; os `.more-field` abrem em "Mais filtros", que já vem aberto com um filtro de dentro ativo (#256). No computador, o topo da home mostra finalidade, localidade, tipo e Buscar, com os outros em "Mais filtros" (#611); a página de resultados mostra todos. No topo da home, a grade segue a ordem do HTML (localidade e "Mais filtros"; tipo e Buscar), sem `order`, para o foco seguir o que se vê. Os `.more-field` ficam depois do `<details>`, não dentro dele: assim os resultados mostram todos, em qualquer navegador. Filtro novo entra como mais um `.more-field`. |
| Topo da home | `.hero`, `.hero-grid`, `.hero-copy`, `.hero-media`, `.hero-tag` | Chamada e busca; o nome do site não se repete ali, porque já está no cabeçalho (#611). A partir de 880 px, a foto fica ao lado, com a altura da coluna de texto. A foto é a capa enviada pelo corretor; sem capa, a principal de outro imóvel que não o primeiro da lista, de preferência deitada, com a etiqueta que leva ao anúncio (com um imóvel só com foto, é a dele). A foto do imóvel segue o enquadramento escolhido no painel (#615); a capa enviada pelo corretor fica no centro. Sem foto nenhuma, não há coluna da foto (`.hero-grid` sem `data-photo`) e o texto ocupa a largura toda. |
| Informação sem repetição no anúncio (#614) | `.pp-head .loc`, `[data-seasonal-notice]` | A seção "Localização" só aparece quando acrescenta algo à linha abaixo do título: a referência ou o ponto no mapa. Com só o ponto, ela traz os links e as coordenadas, sem repetir o endereço. Na temporada, o aviso de consultar datas e valores fica só junto do preço, e o bloco "Hospedagem" só aparece quando há o que informar. |
| Imóveis parecidos (#613) | `.similar` > `h2` + `ul.cards` (`SimilarListings`) | No fim do anúncio, "Imóveis parecidos": até três, pela mesma regra do e-mail do pedido (finalidade, tipo e preço próximo; com preço sob consulta, os mais recentes). Na página do imóvel indisponível, "Outros imóveis que podem interessar": até três da mesma finalidade e tipo, os mais recentes, sem nada do imóvel que saiu. Usa o cartão do site, e o bloco não aparece sem imóveis. |
| Páginas | `.pages`, componente `Pagination` (`src/views/pagination.tsx`) | Links "Anterior" e "Próxima" com "Página 2 de 5" no meio, sem JavaScript. Com uma página só, não aparece. Na home e nos resultados, 12 imóveis por página (`?pagina=2`), cada página com canônico próprio e só a primeira no mapa do site; o link leva ao começo da lista (`#lista`). Anúncio sem foto vem depois dos que têm. |
| Carrossel, mosaico e lightbox | `.gal`, `.gal-track`, `.gal-slide`, `.gal-nav`, `.gal-full`, `.gal-all`, `.gal-thumbs`; `dialog.lb` | Carrossel no celular. A partir de 880 px, o mesmo HTML vira um mosaico com até três fotos e "Ver N fotos" (#257). A altura do mosaico vem da altura da janela, para o preço e o WhatsApp caberem na primeira tela. Ver a issue #21 e o [ADR-008 §6](../adr/adr-008-identidade-visual.md#6-javascript-só-como-melhoria-progressiva). |
| Preço e contato do anúncio | `.pp-aside`, `.pp-buy`, `details.visit` + `.contact-req`, `.cta-bar`, `.facts` | A partir de 880 px, uma coluna lateral com preço, total mensal, WhatsApp e "Marcar uma visita". No celular, o preço e o WhatsApp ficam abaixo do título, e a barra fixa (`.cta-bar`) só aparece quando o botão do topo sai da tela (`assets/barra-contato.js`). Num anúncio em que o botão não cabe inteiro na primeira tela (título longo, várias ofertas), a barra aparece só com o botão enquanto o preço do topo está à vista; para os dois caberem, o topo do anúncio tem menos espaço no celular e miniaturas menores (52 px de altura); sem JavaScript, a barra fica sempre à vista e o botão do topo não aparece (#614). Em toda largura, o formulário começa recolhido em "Marcar uma visita" ("Consultar datas" na temporada) e abre no toque, quando o envio tem erro e quando o link leva a `#pedido`, sem JavaScript (#257, #614). `.facts` é uma linha de características que quebra conforme a largura. |
| Faixa do corretor | `.agent-band`, `.avatar` (`.av-48` a `.av-112`) | WhatsApp como ação principal. |
| Foto da equipe sem foto | `.member-nophoto` | Iniciais (primeira letra do primeiro e do último nome, sem "de", "da", "do", "dos", "das" e "e") em `--ink` sobre `--soft`, na mesma moldura da foto, no site e no painel (#612). São decorativas (`aria-hidden`), porque o nome está ao lado. Sem foto profissional, a identidade do site não mostra ícone no lugar. |
| Equipe no Contato | `.contact-lines` | O bloco "Prefere alguém da equipe?" não aparece com uma pessoa só cujo WhatsApp é o do site, para não repetir o botão principal (#612). |
| Deixe o site pronto | `.setup-list` | Passos só do dono. "Sua foto e seu logotipo" leva à Identidade do site e fica completo com um dos dois (#612). |
| Rodapé | `.ftr`, `.ftr-bottom`, `.ftr-badge` | Contatos, redes, cidades e CRECI quando houver. No fim, o selo do projeto ([exceção do ADR-015](../adr/adr-015-identidade-do-projeto.md#6-alcance)): link com contorno de 1 px `#4a453e`, fundo transparente, canto `--r-md`, símbolo branco de 20 px e alvo de 44 px; o texto quebra em tela estreita. |
| Estado vazio | `.empty` | Ícone, frase curta e uma ação. |
| Painel | `.pn`, `.pn-side`, `.pn-nav`, `.pn-group` (com `.pn-group-title`), `.pn-link`, `.pn-bar` (item da barra inferior do celular), `.pn-count` (contatos novos), `.shortcuts`/`.shortcut` (destinos de Configurações), `.pn-main`, `.pn-head`, `.tabs`/`.tab`, `.view-switch` (alternância Lista / Etapas), `.board`/`.board-col`/`.board-card` (quadro de etapas dos contatos, #170), `.month-summary`, `.prop-row`, `.offer`, `.form-grid`, `.drop`, `.ph-grid`/`.ph-item`, `.chk` (verificações do instalador), `.steps`, `.update` | Menu lateral a partir de 880 px; no celular, barra inferior. As abas rolam na horizontal no celular. |
| Tabela de dados | `.table-wrap` > `table.data-table`; `.num` nas colunas de números; `.cell-sub` para a linha de apoio sob o nome | `th scope="col"` no cabeçalho e `th scope="row"` no nome de cada linha. A caixa rola na horizontal no celular; a página não. |
| Barras de proporção | `ul.bars` > `li` com `.bar-label` e `meter.bar` | O número (e a porcentagem) fica em texto; o `<meter>` é decorativo (`aria-hidden`). Sem `style=`: a largura vem de `value` e `max`. |
| Divulgar nas redes (#172) | `.share-grid`, `.share-tabs` (com `.media-tab`), `.share-panel`, `.share-text`, `.share-previews`/`.share-preview` (`.share-feed`, `.share-story`) | As abas e os botões de copiar e compartilhar nascem do `assets/divulgar.js`; sem ele, os três textos aparecem em sequência. As prévias são `<canvas>` com `role="img"` e `aria-label`. |
| Enquadramento da capa (#615) | `.cover-frame` > `.cover-form` (`.cover-preview` e `.cover-options` com `.seg`) + `.alert-info` | Na aba Fotos e vídeo, antes da galeria. Prévia da foto principal em 4:3, como no cartão, e a escolha Topo, Centro (padrão) ou Base. A prévia acompanha a opção marcada só com CSS (`:has()`), e nada muda no site antes de **Salvar enquadramento**. Com a capa em pé e uma foto deitada na galeria, o aviso sugere a troca, com um botão; é só uma sugestão. |
| Edição do imóvel (#251) | `.property-tabs`, `.offer-cards`/`.offer-card`, `.offer-more` ("Mais ações"), `.check-list` (o que falta no anúncio), `.ph-menu` (opções da foto; duas fotos por linha no celular), `.fold` (bloco opcional recolhido), `.field-row` | Uma página por aba. `.offer-more`, `.ph-menu` e `.fold` são `<details>`. Os dois primeiros abrem por cima da página, sem empurrar o conteúdo, e fecham com um toque fora ou Esc; no celular, as opções da foto sobem do rodapé. O município e o bairro são um campo só cada (`.combo`), que filtra a lista ao digitar. |
| Lista de ajustes (#274) | `.item-group`, `.item-list` (`ItemList`) | Uma linha por item, inteira clicável, em duas colunas a partir de 880 px. O item salvo volta marcado, no meio da tela. Com até 10 itens, sem busca. |
| Escolha do tema (#590) | `.theme-grid`, `.theme-card` (rádio com `.theme-preview` ou `.theme-no-preview` e `.theme-info`), `.theme-refused` | Um cartão por tema, com miniatura 4:3, nome, autor e versão. O cartão inteiro é o rótulo do rádio, e funciona sem JavaScript. Os recusados ficam numa lista à parte, com o motivo. |
| Instalação de tema (#594) | `.theme-review` (`.theme-preview` e `.theme-sheet`), `.theme-problems` | A miniatura e a ficha do tema enviado, lado a lado se couber, antes de confirmar. Numa recusa, os motivos ficam no aviso de erro, com os excedentes recolhidos. |
| Diálogo | `<dialog class="dlg">` + `.dlg-acts` | `showModal()`, foco inicial em "Cancelar", Esc fecha e o foco volta ao botão de origem. Sem JavaScript, a confirmação é uma página. No painel, use `ConfirmLink` e `ConfirmContent` de `src/views/panel.tsx`; o `assets/confirmar.js` monta o diálogo, com a mesma pergunta e a mesma consequência da página. |
| Estrutura do painel | `PanelPage`, `PanelHead`, `Chip` (`src/views/panel.tsx`); `.pn`, `.pn-side`, `.pn-main`, `.tabs`, `.prop-row`, `.offer`, `.ph-grid`, `.drop`, `.list`, `.auth-card` | Menu lateral a partir de 880 px. Abaixo disso, o topo tem só o nome do site, e a barra inferior (#250) tem Início, Imóveis, Contatos, Agenda e Mais, com o mesmo HTML. A barra ocupa lugar no fim da página e reserva a área segura do celular; em tela com até 420 px de altura (teclado aberto, celular deitado) ou menos de 310 px de largura (zoom alto), deixa de ser fixa. Outro elemento fixo no rodapé do painel precisa ficar acima dela. Os campos sem classe dos formulários do painel ganham o visual do sistema. |

### Foco e movimento

- Foco visível em todo elemento interativo: `outline: 3px solid var(--focus)` com 2 px de afastamento (1 px em campos). Nunca `outline: none` sem substituto.
- `@media (prefers-reduced-motion: reduce)` desliga `scroll-behavior: smooth` e as transições.

### Ícones

Sprite em `/assets/icones.svg` (desenhos do Lucide, ISC), usado pelo componente `Icon` de `src/views/icons.tsx`: `<Icon name="bed" />` gera `<svg class="i" aria-hidden="true"><use href="/assets/icones.svg?v=<hash>#bed"/></svg>`, em 16, 18, 20 (padrão), 24 ou 28 px, na cor do texto (`currentColor`).

| Nome | Uso | Nome | Uso |
| --- | --- | --- | --- |
| `menu` | abrir menu | `close` | fechar, remover filtro |
| `search` | busca | `plus` | cadastrar |
| `pin` | localização | `edit` | editar, rascunho |
| `bed`, `bath`, `car`, `area`, `land` | características | `trash` | excluir |
| `house`, `building`, `store`, `tree` | tipos de imóvel | `eye`, `eye-off` | ver no site, retirada |
| `photo` | contagem de fotos | `check`, `check-circle`, `x-circle` | OK, disponível, corrigir |
| `chat` | WhatsApp | `alert`, `info` | atenção, informação |
| `phone`, `mail`, `clock`, `map` | contato | `shield`, `logout`, `user`, `users` | segurança, sair, minha conta, equipe |
| `share`, `external` | compartilhar, abrir fora | `list`, `tag`, `palette`, `settings` | menu e Configurações do painel |
| `up`, `down` | subir e descer foto | `star` | foto principal |
| `refresh` | trocar chave ou endereço | `x-circle` em botão | desligar, revogar |
| `chevron-left`, `chevron-right`, `chevron-down` | navegação | `instagram`, `facebook`, `youtube` | redes sociais |

Ícone novo: copie o desenho do Lucide 0.469.0 para um `<symbol>` em `assets/icones.svg` e acrescente o nome em `ICON_NAMES`.

## Imagens

| Imagem | Versões | Onde aparece |
| --- | --- | --- |
| Foto do imóvel | 480, 800, 1200 e 1600 px de largura; 160 px para miniaturas | cartão (`sizes` até 400 px), carrossel, lightbox, painel |
| Imagem de compartilhamento | 1200 × 630, recorte central da foto principal, sem o enquadramento da capa | `og:image` |
| Retrato (foto profissional, equipe, Sobre) | 400 e 800 px, 1:1 | faixa do corretor, equipe, contato |
| Logotipo | 128 px de altura, PNG ou WebP se houver transparência | cabeçalho e rodapé, num quadrado branco (`.logo-tile`) para continuar legível no modo escuro |

Toda `<img>` tem `width` e `height`; fora da primeira dobra, `loading="lazy"`. A primeira foto da página tem `fetchpriority="high"`. A foto de destaque da home só aparece no computador e leva também `loading="lazy"`, para o celular não a baixar (#256).

## Telas

Cada linha aponta para a prancheta do canvas (acesso restrito) e para a issue que implementa a tela.

| Tela | Prancheta | Issue |
| --- | --- | --- |
| Fundamentos: tokens, tipografia, componentes | [Main](https://claude.ai/artifact/2tZoUzCCeMePJPzP5LcKFm#artboard-Main), [Cores](https://claude.ai/artifact/2tZoUzCCeMePJPzP5LcKFm#artboard-Cores) | #63 |
| Home | [Home](https://claude.ai/artifact/2tZoUzCCeMePJPzP5LcKFm#artboard-Home), [Home-desktop](https://claude.ai/artifact/2tZoUzCCeMePJPzP5LcKFm#artboard-Home-desktop) | #65 |
| Resultados da busca | [Busca](https://claude.ai/artifact/2tZoUzCCeMePJPzP5LcKFm#artboard-Busca), [Busca-desktop](https://claude.ai/artifact/2tZoUzCCeMePJPzP5LcKFm#artboard-Busca-desktop) | #65 |
| Estados vazios e de erro | [Estados](https://claude.ai/artifact/2tZoUzCCeMePJPzP5LcKFm#artboard-Estados) | #65 |
| Página do imóvel, carrossel e lightbox | [Imovel](https://claude.ai/artifact/2tZoUzCCeMePJPzP5LcKFm#artboard-Imovel), [Carrossel](https://claude.ai/artifact/2tZoUzCCeMePJPzP5LcKFm#artboard-Carrossel), [Lightbox](https://claude.ai/artifact/2tZoUzCCeMePJPzP5LcKFm#artboard-Lightbox) | #21 |
| Compartilhamento no WhatsApp | [Compartilhar](https://claude.ai/artifact/2tZoUzCCeMePJPzP5LcKFm#artboard-Compartilhar) | #64, #21 |
| Sobre | [Sobre](https://claude.ai/artifact/2tZoUzCCeMePJPzP5LcKFm#artboard-Sobre) | #66 |
| Equipe | [Equipe](https://claude.ai/artifact/2tZoUzCCeMePJPzP5LcKFm#artboard-Equipe) | #67 |
| Contato | [Contato](https://claude.ai/artifact/2tZoUzCCeMePJPzP5LcKFm#artboard-Contato) | #68 |
| Painel: Entrar, Instalador, Início, Imóveis, Edição, Identidade, Segurança, Excluir | [Painel-Entrar](https://claude.ai/artifact/2tZoUzCCeMePJPzP5LcKFm#artboard-Painel-Entrar) e seguintes | #69 |
| Aparência clara, escura ou automática | [Cores](https://claude.ai/artifact/2tZoUzCCeMePJPzP5LcKFm#artboard-Cores) | #70 |

### Capturas

Telas reais com dados e imagens fictícias, tiradas com a cor padrão em 360 px e 1280 px, na primeira tela. As do lightbox e do modo escuro são anteriores aos cantos retos (#258).

| Tela | Celular | Desktop |
| --- | --- | --- |
| Home | [home-celular.png](capturas/home-celular.png) | [home-desktop.png](capturas/home-desktop.png) |
| Resultados da busca | [busca-celular.png](capturas/busca-celular.png) | [busca-desktop.png](capturas/busca-desktop.png) |
| Sobre | [sobre-celular.png](capturas/sobre-celular.png) | [sobre-desktop.png](capturas/sobre-desktop.png) |
| Página do imóvel | [imovel-celular.png](capturas/imovel-celular.png) | [imovel-desktop.png](capturas/imovel-desktop.png) · [lightbox-desktop.png](capturas/lightbox-desktop.png) |
| Equipe | [equipe-celular.png](capturas/equipe-celular.png) | [equipe-desktop.png](capturas/equipe-desktop.png) |
| Contato | [contato-celular.png](capturas/contato-celular.png) | [contato-desktop.png](capturas/contato-desktop.png) |
| Painel · Entrar | [painel-entrar-celular.png](capturas/painel-entrar-celular.png) | |
| Painel · Início | | [painel-inicio-desktop.png](capturas/painel-inicio-desktop.png) |
| Painel · Imóveis e edição | [painel-imovel-celular.png](capturas/painel-imovel-celular.png) | [painel-imoveis-desktop.png](capturas/painel-imoveis-desktop.png) |
| Modo escuro | [home-escuro-celular.png](capturas/home-escuro-celular.png) | [contato-escuro-desktop.png](capturas/contato-escuro-desktop.png) |

## Checklist WCAG AA

### Todas as telas

- [ ] Texto com contraste ≥ 4,5:1 (≥ 3:1 a partir de 24 px, ou 18,66 px em negrito), nos modos claro e escuro, com a cor padrão e com terracota `#c4572b` e mostarda `#d9a21b`.
- [ ] Bordas de campo e ícones que informam algo com ≥ 3:1.
- [ ] Foco visível de 3 px em todo elemento interativo, na ordem de leitura.
- [ ] Alvos de toque ≥ 44 × 44 px; botões principais com 48 px.
- [ ] Estado nunca só por cor: selos e alertas com ícone e texto.
- [ ] Um `<h1>` por página, títulos em ordem, `<main>`, `<nav aria-label>` e `<footer>`.
- [ ] Imagens informativas com `alt`; decorativas com `alt=""`; ícones com `aria-hidden="true"`; botões só de ícone com `aria-label`.
- [ ] Zoom de 200% e largura de 320 px sem rolagem horizontal.
- [ ] `prefers-reduced-motion` respeitado.
- [ ] `lang="pt-BR"` e `<title>` próprio por página.
- [ ] Funciona sem JavaScript.

### Site público

- [ ] **Cabeçalho:** menu do celular em `<details>` com `<summary aria-label="Abrir menu">`; página atual com `aria-current="page"`.
- [ ] **Busca:** `<form role="search">` com rótulo visível em cada campo; "Mais filtros" abre sem JavaScript e pelo teclado, no celular e no topo da home no computador, com o foco na ordem visual; em 1440 × 900, com sete bairros, o primeiro imóvel da home começa a aparecer sem rolagem (#611); em 390 × 844, o primeiro imóvel da home começa a aparecer sem rolagem; finalidade em `role="radiogroup"`; total de resultados em `role="status"`; filtros removíveis com o nome do filtro no rótulo ("Remover filtro Casa").
- [ ] **Cartão:** um único link por cartão, com o título do imóvel no texto; preço com `tabular-nums`.
- [ ] **Página do imóvel:** carrossel com `aria-roledescription="carrossel"` e slides "3 de 6"; setas e miniaturas com `aria-label`; sem autoplay; lightbox em `<dialog>` com Esc, botão "Fechar" e foco de volta no link que o abriu; em 1280 × 800, preço e botão do WhatsApp sem rolagem, com ou sem fotos e vídeo; barra de WhatsApp fixa não cobre conteúdo nem o foco.
- [ ] **Sobre:** texto com quebras de linha preservadas (`white-space: pre-line`), sem HTML do corretor.
- [ ] **Equipe:** cada botão de WhatsApp com o nome da pessoa no rótulo ("Conversar com Ana Exemplo no WhatsApp").
- [ ] **Contato:** links `tel:`, `mailto:`, `geo:` e de mapa web com o texto visível do contato; nenhum formulário.
- [ ] **Estados:** catálogo vazio, nenhum resultado e erro de filtro com uma frase clara e uma ação.

### Painel

- [ ] **Entrar e instalador:** erros ligados ao campo por `aria-describedby`; verificações com ícone e as palavras OK, Atenção ou Corrigir.
- [ ] **Lista de imóveis:** busca (`.list-search`) com rótulo acessível, acima das abas; sem resultado, o texto buscado e "Limpar busca"; abas com `aria-current`; selos de situação e disponibilidade com ícone e texto; data da última confirmação em texto.
- [ ] **Cadastro do imóvel (#253):** sete campos, sem rolagem em 1280 × 800 e em 390 × 844; a lista "Depois, no rascunho" diz o que fica para as abas.
- [ ] **Edição do imóvel (#251):** uma página por aba, com `aria-current="page"`; um formulário principal por aba; erro de validação reabre a mesma aba. As ações de cada foto (principal, subir, descer, substituir, excluir) ficam no `<details class="ph-menu">` (#252), todas com `aria-label` que cita a posição da foto; contador de fotos em texto.
- [ ] **Identidade:** escolha da cor com rótulo e valor em texto; prévia do tema não depende só de cor.
- [ ] **Menu:** grupos com título ligado por `aria-labelledby`; contatos novos em número e em texto para leitor de tela; item atual com `aria-current`. Na barra inferior, cada item tem ícone, texto e alvo de 44 px ou mais em 320 px, e a barra não cobre o foco (`scroll-padding-bottom`).
- [ ] **Minha conta:** sessões identificadas por navegador e sistema em texto.
- [ ] **Excluir:** confirmação antes de excluir, com foco inicial em "Cancelar"; sem JavaScript, uma página de confirmação.
