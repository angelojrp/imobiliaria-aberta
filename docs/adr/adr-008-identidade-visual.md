# ADR-008 — Identidade visual derivada de uma cor

- **Status:** Aceito · proposta de UX aprovada pelo mantenedor em 2026-11-29; implementação nas issues #63 a #71 · [revisão de 2026-12-30](#revisão-de-2026-12-30): dois temas do site, decididos pelo mantenedor e ainda não implementados (épico #591)
- **Data:** 2026-11-29
- **Deciders:** mantenedor (angelojrp), na aprovação da proposta de UX; redação e detalhes técnicos pelo agente autônomo na issue #62, a confirmar na revisão do PR
- **Escopo:** backend
- **Relacionado:** [ADR-002](adr-002-stack-da-aplicacao.md), [ADR-005](adr-005-licenca-do-projeto.md), épico [#61](https://github.com/angelojrp/imobiliaria-aberta/issues/61), issue [#62](https://github.com/angelojrp/imobiliaria-aberta/issues/62), [guia de identidade visual](../design/identidade-visual.md), [blueprint-backend.yaml](../../architecture/blueprint/blueprint-backend.yaml)

---

## Contexto

O site público e o painel precisam de uma aparência bonita, acessível e fácil de manter, para corretores que não são técnicos e para visitantes que chegam pelo celular. O corretor escolhe uma única cor no instalador e em Identidade; qualquer cor `#rrggbb` é aceita.

Restrições que valem para toda a interface:

- **CSP só com `'self'`** (`src/csp.ts`): nenhum `style=`, `<style>`, `<script>` inline nem recurso de terceiros. A única exceção é o vídeo e o tour 360° incorporados na página do imóvel, após o toque do visitante ([§11](#11-vídeo-e-tour-360-por-link-com-incorporação-após-o-toque)).
- **Hospedagem compartilhada** ([ADR-002](adr-002-stack-da-aplicacao.md)): sem etapa de build de front-end e sem biblioteca nativa.
- **Sem dados de visitantes**: o site não guarda nada de quem só visita. O que o visitante envia por um formulário (pedido de visita, alerta) segue o [ADR-011](adr-011-dados-pessoais-de-terceiros.md).
- **Sem dados de visitantes**: o site não guarda nada de quem visita. Os contadores de visualizações e cliques por oferta, dia e origem ([ADR-010](adr-010-estatisticas-sem-rastrear-visitantes.md)) são números agregados, não dados de quem visitou.
- **Licenças compatíveis com a Apache-2.0** ([ADR-005](adr-005-licenca-do-projeto.md)).

A [proposta de UX (canvas)](https://claude.ai/artifact/2tZoUzCCeMePJPzP5LcKFm), aprovada em 29/11/2026, define o sistema visual "Vitrine local". O canvas tem acesso restrito ao mantenedor; este ADR e o [guia de identidade visual](../design/identidade-visual.md) são a versão escrita e pública das regras.

### O que existe hoje (e por que não basta)

O `/tema.css` (`src/routes/theme.ts`) emite `--brand`, `--brand-contrast` e um CSS base mínimo. A cor do corretor é usada direto em links e botões: uma cor clara (mostarda, por exemplo) deixa links ilegíveis sobre o fundo claro, e cores intermediárias (terracota `#c4572b`, 4,43:1 com branco) ficam abaixo de 4,5:1 sem aviso. Não há componentes, modo escuro, versões reduzidas das imagens nem páginas institucionais. Na rodada de testes de 29/11/2026, o logotipo exibido com 64 px era servido com 1024 px (612 KB).

---

## Decisão

### 1. Tema derivado de uma cor, com contraste por cálculo

O servidor deriva da cor do corretor (`--brand`) nove variáveis, calculadas pelo contraste WCAG 2.x com misturas em sRGB (`src/site/palette.ts`, issue #63):

| Variável | Uso | Regra |
| --- | --- | --- |
| `--brand` | a cor original | sem ajuste |
| `--brand-contrast` | texto sobre botões da cor | branco ou quase preto, o de maior contraste (`contrastColor`) |
| `--brand-fill` | fundo de botão principal | `--brand` misturada para longe de `--brand-contrast` até ≥ 4,5:1 com ele |
| `--brand-hover` | botão em hover | `--brand-fill` com 12% a mais da mesma direção |
| `--brand-ink` | links, ícones e texto da cor sobre claro | `--brand` escurecida até ≥ 4,5:1 contra branco, `--bg` e `--brand-soft` |
| `--brand-soft` | fundo de selo e destaque | 10% da cor sobre branco |
| `--brand-line` | bordas e tracejados decorativos | 30% da cor sobre branco |
| `--brand-ink-d` | links no modo escuro | `--brand` clareada até ≥ 4,5:1 contra os fundos escuros |
| `--brand-soft-d` | fundo de selo no modo escuro | 20% da cor sobre o fundo escuro |

O contraste é **garantido pelo cálculo**, nunca por aviso ao corretor: qualquer cor válida produz um tema que passa no AA. Os neutros (fundo `#f7f5f1`, superfícies, texto, bordas de campo `--field` `#8f877b` com 3:1, rodapé grafite) e as cores de estado (OK, Atenção, Corrigir) são fixos e já passam no AA. Desde a [revisão de 2026-12-30](#revisão-de-2026-12-30), esses neutros são os do tema Reto, e o tema Suave tem os seus, também fixos.

### 2. CSS base estático; `/tema.css` só com as variáveis

- O CSS dos componentes vira um arquivo estático versionado, servido em `/assets/site.css?v=<hash>` com cache de um ano (`immutable`). A versão é o hash do conteúdo, calculado na inicialização, então qualquer mudança no arquivo troca o endereço (mesmo entre versões de desenvolvimento, em que o número da aplicação não muda). O mesmo vale para a fonte e o sprite de ícones; o endereço sem a versão atual recebe cache de 1 hora.
- O `/tema.css` passa a emitir só as variáveis da cor e da aparência (cerca de 400 bytes), com `Cache-Control: no-cache` e `ETag` pelo hash da cor e da aparência. A troca da cor no painel aparece na próxima página, sem cache velho.
- Variações de estado, cor e aparência viram classe ou atributo `data-*`, nunca `style=`.

### 3. Aparência clara, escura ou automática

O dono escolhe em Identidade (issue #70); o padrão é automática. O `<html>` das páginas públicas recebe `data-aparencia="clara"` ou `"escura"` quando a escolha não é automática. As telas do painel e do instalador usam `data-aparencia="clara"` até o redesenho do painel decidir o contrário. O tema aplica os neutros escuros em `@media (prefers-color-scheme: dark)` sob `:root:not([data-aparencia=clara])`, e em `:root[data-aparencia=escura]`. Nenhum script é necessário.

### 4. Fonte Figtree servida pelo próprio site

- Figtree, um único `woff2` variável com subconjunto latino (cerca de 20 kB), em `assets/fonts/`, com `font-display: swap` e `<link rel="preload">`. A pilha de reserva é `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`: a hierarquia depende de peso e tamanho, não da família.
- **Licença:** a Figtree é distribuída sob a SIL Open Font License 1.1 (OFL-1.1). A OFL não está na lista de licenças de dependências do [ADR-005](adr-005-licenca-do-projeto.md#3-licenças-aceitas-nas-dependências), e este ADR registra a exceção: **OFL-1.1 é aceita só para arquivos de fonte** copiados em `assets/fonts/`, nunca para código. A OFL permite embutir e redistribuir a fonte com software sob qualquer licença, desde que o arquivo vá acompanhado do aviso de copyright e do texto da licença, e que a fonte não seja vendida sozinha. Por isso o arquivo entra com `assets/fonts/OFL.txt` ao lado e uma linha no `NOTICE`. A fonte não é pacote npm: o `make license-check` confere o `package-lock.json` e, para os arquivos de terceiros em `assets/`, a presença da licença e do aviso. O [ADR-015](adr-015-identidade-do-projeto.md#4-fonte-inter-servida-do-próprio-site) estende a exceção às fontes da landing page, em `site/fonts/`.
- Nada é carregado de serviço de fontes de terceiros (CSP e privacidade do visitante).

### 5. Ícones num sprite SVG próprio

Os ícones ficam num único arquivo `/assets/icones.svg`, com um `<symbol>` por ícone (identificadores em inglês, como `bed`), usados pelo componente `Icon` (`src/views/icons.tsx`), que gera `<svg aria-hidden="true"><use href="/assets/icones.svg?v=<hash>#bed"/></svg>`. Ícone decorativo leva `aria-hidden`; botão só de ícone leva `aria-label`. Os desenhos vêm do Lucide 0.469.0 (ISC, com parte derivada do Feather, MIT), com a licença em `assets/icons-LICENSE.txt` e o aviso no `NOTICE`. O `make license-check` confere a licença e o aviso de cada arquivo de terceiros em `assets/`.

### 6. JavaScript só como melhoria progressiva

Todo o site e o painel funcionam sem JavaScript. Scripts pequenos, sem dependências, são arquivos em `/assets` carregados com `defer`:

- `passkey.js` e `photos.js`, como hoje;
- `galeria.js` (público, cerca de 2 kB): carrossel com miniaturas e lightbox (issue #21);
- `confirmar.js` (painel, cerca de 1 kB): troca a página de confirmação de exclusão por um `<dialog>` com foco inicial em "Cancelar" (issue #69).

Sem `<script>` inline, sem `onclick=` e sem biblioteca de componentes.

### 7. Layout único para celular e desktop

O mesmo HTML serve as duas telas; o layout muda só pelo CSS, a partir de **880 px**. Conteúdo até 1200 px, margem lateral de 16 px no celular e 32 px no desktop. A página funciona com zoom de 200% e em 320 px de largura sem rolagem horizontal.

### 8. Versões reduzidas das imagens, geradas no servidor

- **Fotos do imóvel:** 480, 800 e 1200 px de largura (1600 px para o lightbox), e 160 px para o painel e as miniaturas. **Retratos** (foto profissional, equipe): 400 e 800 px, 1:1. **Logotipo:** 128 px de altura, em PNG quando a original é PNG ou WebP (mantém a transparência). **Imagem de compartilhamento (Open Graph):** 1200 × 630, recortada ao centro da foto principal. Nenhuma variante amplia a original. As demais variantes são JPEG (qualidade 80), com a transparência sobre fundo branco.
- **Geração na primeira leitura:** cada variante sai do arquivo já limpo por `sanitizeImage`, com a orientação da câmera aplicada aos pixels, e é gravada sem nenhum metadado (nem EXIF, nem GPS) ao lado da original, com o nome `<uuid>-<variante>.<ext>` (`src/media/variants.ts`). É gerada na primeira vez que alguém a pede e lida do armazenamento depois. Assim as fotos já enviadas ganham variantes sem migração, e o envio continua rápido. Numa foto de 2048 px, cada variante leva de 150 a 230 ms.
- **Geração ao salvar, em segundo plano (#388):** depois de gravar uma foto de imóvel (envio ou troca pelo painel, importação de dados), as variantes de `PHOTO_VARIANTS` entram numa fila (`src/media/pregenerate.ts`) e são geradas depois da resposta, uma foto por vez, por uma tarefa de `createBackgroundTasks`, que o desligamento espera. Assim um cliente que pede o catálogo inteiro de uma vez, como um marketplace na primeira cópia, não espera o redimensionamento. A geração na primeira leitura continua para as fotos antigas e para as variantes que falharam ou ainda não ficaram prontas. Um pedido que chega enquanto a mesma variante é gerada espera essa geração, e o arquivo não é gerado duas vezes. Uma falha só vai para o log: a foto continua salva. Retratos e logotipo continuam gerados só na primeira leitura.
- **Sem binário nativo:** leitura de JPEG com o `@jsquash/jpeg` e de WebP com o `@jsquash/webp` (Apache-2.0, WebAssembly carregado só quando aparece o primeiro arquivo do formato), gravação de JPEG com o `jpeg-js` (BSD-3-Clause, JavaScript puro) e PNG com o `pngjs` (MIT, JavaScript puro). O `jpeg-js` também lê o JPEG em CMYK, que o `@jsquash/jpeg` não aceita, com um teto de memória menor. O JPEG com mais de 100 varreduras não é lido. A geração roda um arquivo por vez e só para imagens de até 25 megapixels, conferidas pelas dimensões gravadas no banco, antes de ler o arquivo. Acima disso, se o codec não ler o arquivo ou se os dados de um PNG passarem do que as dimensões declaram, a rota envia a original. O arquivo que não pôde ser lido não é tentado de novo enquanto o processo estiver no ar. A regra do blueprint "o servidor não decodifica pixels" passa a ser "o servidor só decodifica pixels para gerar variantes". O navegador continua reduzindo a foto antes do envio ([ADR-002 §3](adr-002-stack-da-aplicacao.md#3-fotos)).
- **Cache:** a chave muda a cada troca (UUID novo), então o endereço nunca serve uma versão velha. A resposta tem o mesmo cache da original (`public, max-age=3600`): a foto de uma oferta retirada sai do ar em até uma hora. Substituir ou excluir apaga a original e todas as variantes.
- As páginas usam `srcset`, `sizes`, `width` e `height`, e `loading="lazy"` fora da primeira dobra. A página inicial publica `og:image` com a variante de compartilhamento da foto principal do anúncio mais recente.

### 9. Mapa sem iframe

O site não embute mapa de terceiros (iframe ou tiles), que exigiria liberar a CSP e enviaria dados do visitante a um provedor. O ponto do imóvel ou o endereço do escritório viram um link web de mapas aberto (sem chave de API) e um link `geo:` (que abre o aplicativo de mapas do celular), respeitando a precisão de localização escolhida pelo corretor ([ADR-006](adr-006-modelo-do-catalogo.md)).

### 10. Acessibilidade WCAG 2.x AA como critério de aceite

Toda tela passa no checklist do [guia de identidade visual](../design/identidade-visual.md#checklist-wcag-aa): texto ≥ 4,5:1, bordas de campo ≥ 3:1, foco visível de 3 px, alvos de toque ≥ 44 px, estado nunca indicado só por cor, diálogos com `<dialog>` e `showModal()`, erros ligados por `aria-describedby`, respeito a `prefers-reduced-motion`.

### 11. Vídeo e tour 360° por link, com incorporação após o toque

Vídeo não cabe na hospedagem compartilhada. O corretor cola, no cadastro do imóvel, o link do vídeo e o do tour 360° (`properties.video_url` e `tour_url`, só `https`, até 500 caracteres); o arquivo fica no serviço de origem. A decisão complementa o §9: o mapa continua sem iframe, e o vídeo é a exceção, porque o visitante o pede.

- **Abas e toque:** a página do imóvel ganha as abas **Fotos (N) / Vídeo / Tour 360°** (só as que existem). O vídeo aparece como uma imagem do próprio site (a primeira foto) com o botão de play e o aviso "só carrega quando você tocar no botão". Nada do serviço externo é pedido antes: o `<iframe>` é criado por `assets/midia.js` no clique. Sem JavaScript, o botão abre o link fora do site.
- **Lista fechada:** YouTube (por `youtube-nocookie.com`) e Vimeo para vídeo; Matterport e Kuula para tour. O endereço do iframe é montado pelo servidor a partir do identificador validado por expressão estrita, nunca do texto digitado (`src/catalog/media-links.ts`). A miniatura não vem do serviço, para não gerar pedido externo antes do toque.
- **Outros links são aceitos** (qualquer `https` com nome de domínio, sem usuário e senha) e viram o botão "Abrir vídeo" ou "Abrir tour 360°", que abre o link em outra página.
- **CSP:** só a resposta de `/imoveis/:id` com mídia incorporada acrescenta `frame-src`, e só com as origens dos serviços usados naquele anúncio (`contentSecurityPolicy` em `src/csp.ts`). Todas as demais respostas, inclusive `/imoveis/:id/fotos` e o anúncio sem mídia da lista, mantêm a CSP só com `'self'`. O iframe leva `sandbox`, `referrerpolicy` e `allow` mínimos.
- **Privacidade:** o serviço externo só recebe o IP do visitante depois do toque, e o aviso nomeia o serviço.

### Revisão de 2026-12-27

Vocabulário e letras de apoio ([#529](https://github.com/angelojrp/imobiliaria-aberta/issues/529)). Em avaliações do painel com perfis de corretor, os termos técnicos foram a segunda maior barreira, depois da instalação.

- As telas usam as palavras do corretor, sem sigla nem nome de protocolo ou formato. "Passkey" é "entrar com a digital ou o rosto", com o termo entre parênteses na primeira vez que aparece na tela. A demanda ([ADR-013](adr-013-demandas-de-compra-ou-aluguel.md)) é a "procura", sob o menu "Clientes procurando".
- O que só serve para configurar outro sistema, como o endereço para agentes de IA e o formato do arquivo dos portais, fica num bloco "Avançado" fechado.
- Guias de instalação e ADRs mantêm o termo técnico. Endereços das páginas, nomes da exportação e identificadores no código não mudam.
- As letras de apoio abaixo dos campos (`.hint`) passam de 13 px para 15 px, com a mesma cor e, portanto, o mesmo contraste.

### Revisão de 2026-12-30

Dois temas para o site público ([#588](https://github.com/angelojrp/imobiliaria-aberta/issues/588), épico [#591](https://github.com/angelojrp/imobiliaria-aberta/issues/591)), por decisão do mantenedor. A implementação está nas issues [#589](https://github.com/angelojrp/imobiliaria-aberta/issues/589) (cantos e neutros dependendo só do tema, sem mudança visual) e [#590](https://github.com/angelojrp/imobiliaria-aberta/issues/590) (o tema novo e a escolha em Identidade).

**Os dois temas.** **Reto** é o visual atual, com cantos retos e bordas, e continua como padrão. **Suave** tem cantos arredondados, sombra leve, fundo branco e títulos com serifa. Os valores de cada um estão no [guia de identidade visual](../design/identidade-visual.md#temas). São dois, mantidos pelo projeto: cada tema precisa ser conferido em todas as páginas públicas, nos modos claro e escuro, e com só dois esse custo é conhecido. CSS livre, temas de terceiros e editor visual continuam fora (alternativa B).

| Um tema pode mudar | Um tema nunca muda |
| --- | --- |
| Neutros claros e escuros | HTML e ordem das informações |
| Cantos | Cores de estado (OK, Atenção, Corrigir) |
| Sombras | Foco visível e alvo de toque de 44 px |
| Fonte dos títulos | Contraste AA |
| | CRECI, avisos de privacidade e dados estruturados |

**Onde vale.** Só nas páginas do site público. Painel, entrada, instalador e e-mails ficam no Reto.

**Como chega à página.** `data-tema="suave"` no `<html>`, como já acontece com `data-aparencia` ([§3](#3-aparência-clara-escura-ou-automática)). Sem o atributo, vale o Reto. Os tokens de cada tema ficam no CSS base estático, sem `style=` e sem mudança na CSP. O dono escolhe o tema em Identidade, a escolha vai na exportação dos dados ([ADR-012](adr-012-exportacao-e-importacao-dos-dados.md)), e um valor desconhecido, no banco ou na importação, vale Reto.

**Cor e contraste.** O corretor continua escolhendo uma única cor principal, a mesma nos dois temas, e a aparência clara, escura ou automática vale nos dois. A paleta do [§1](#1-tema-derivado-de-uma-cor-com-contraste-por-cálculo) é calculada contra os fundos do tema em uso: os fundos escuros do Suave são mais claros que os do Reto, e a cor calculada para um não garante o AA no outro.

**Fonte dos títulos.** No Suave, os títulos (`h1`, `h2` e o nome do site) usam Fraunces, peso 600; texto e preços continuam em Figtree. A Fraunces é OFL-1.1 e entra pela mesma exceção e com as mesmas regras do [§4](#4-fonte-figtree-servida-pelo-próprio-site): arquivo em `assets/fonts/`, com a licença ao lado e o aviso no `NOTICE`, servido pelo próprio site. Ela só é baixada no Suave.

---

## Alternativas consideradas

### A — Avisar o corretor quando a cor tem pouco contraste — *rejeitada porque* transfere ao corretor uma decisão técnica e não protege o visitante quando o aviso é ignorado. O cálculo ajusta só o necessário e mantém a cor reconhecível.

### B — Temas livres ou de terceiros, ou várias cores escolhidas pelo corretor — *rejeitada porque* multiplica as combinações a testar, sem limite conhecido. Os [dois temas do projeto](#revisão-de-2026-12-30), com uma cor só e neutros fixos em cada um, não têm esse problema: o conjunto é fechado e conferido por quem o mantém.

### C — Fonte de um serviço de terceiros — *rejeitada porque* exige liberar a CSP e envia o IP do visitante a outro provedor.

### D — Fonte de ícones ou pacote npm de ícones — *rejeitada porque* a fonte de ícones é pior para leitores de tela, e um pacote inteiro traz centenas de ícones para usar cerca de 40.

### E — Biblioteca nativa de imagem — *rejeitada porque* o build da hospedagem compartilhada pode não ter os binários ([ADR-002](adr-002-stack-da-aplicacao.md)).

### F — Variantes geradas só no navegador — *rejeitada porque* não cobre o envio sem JavaScript nem as fotos já enviadas, e o servidor teria de confiar em várias imagens vindas do cliente.

### G — Framework de CSS com etapa de build — *rejeitada porque* acrescenta uma etapa de build e dependências para um conjunto pequeno de componentes, que cabe num arquivo CSS escrito à mão.

### H — Mapa embutido de terceiros — *rejeitada pela CSP e pelo princípio de não depender de provedor nem compartilhar dados do visitante.*

### I — Incorporar o vídeo ao abrir a página, ou usar a miniatura do serviço — *rejeitada porque* envia o IP do visitante ao serviço sem ele pedir.

### J — Liberar a CSP do site inteiro, ou aceitar qualquer link incorporado — *rejeitada porque* amplia a superfície de ataque (XSS por frame) além da página que precisa. A lista fechada e a CSP por resposta limitam o efeito.

---

## Consequências

### Positivas

- Qualquer cor válida resulta num site legível, sem trabalho do corretor.
- O CSS base vai para cache longo; a cada página, só o `/tema.css` de cerca de 400 bytes é revalidado.
- A CSP continua só com `'self'` em todo o site, exceto na página do imóvel com vídeo ou tour de um serviço da lista, que libera só esses domínios (§11). O site não envia dados do visitante a terceiros antes do toque.
- O celular baixa imagens no tamanho em que aparecem.

### Negativas / trade-offs

- A cor exibida em botões e links pode ser um pouco mais escura (ou mais clara) que a escolhida.
- A fonte acrescenta cerca de 20 kB na primeira visita e uma exceção de licença para arquivos de fonte.
- Decodificar imagens em JavaScript ou WebAssembly é mais lento e usa mais memória que uma biblioteca nativa.
- O CSS, os ícones e a fonte passam a ser arquivos do repositório, mantidos à mão.
- Com dois temas ([revisão de 2026-12-30](#revisão-de-2026-12-30)), toda mudança visual nas páginas públicas precisa ser conferida nos dois, e o Suave baixa mais um arquivo de fonte (cerca de 36 kB no protótipo).

---

## Plano de execução

| Issue | Entrega |
| --- | --- |
| #62 | Este ADR, o [guia de identidade visual](../design/identidade-visual.md), o blueprint e o handbook |
| #63 | `palette.ts`, `/tema.css` só com variáveis, CSS base em `/assets`, fonte, ícones e componentes |
| #64 | Versões reduzidas das imagens e imagem de compartilhamento; escolha da biblioteca |
| #65 | Home, resultados da busca, cabeçalho e rodapé |
| #66, #67, #68 | Páginas Sobre, Equipe e Contato |
| #69 | Painel no novo sistema visual, com confirmação antes de excluir |
| #70 | Aparência clara, escura ou automática |
| #71 | Corretor responsável pelo imóvel |

A página do imóvel, com carrossel e lightbox, é entregue na issue #21, seguindo este ADR.

---

## Riscos

- **Memória ao decodificar imagens grandes:** uma foto de 25 megapixels ocupa cerca de 100 MB decodificada, mais as áreas de trabalho da leitura e da redução. Medido em 2026-12-30, em três versões seguidas da mesma foto: o processo cresceu cerca de 550 MB com um JPEG comum, 700 MB com um progressivo e 470 MB com um PNG de 25 megapixels, e cerca de 300 MB com um JPEG de 12 megapixels. A foto reduzida pelo navegador (até 2048 px) usa bem menos. A geração é serializada (uma por vez) e recusa imagens maiores, que continuam servidas pela original. Se o plano de referência mostrar falta de memória, o limite baixa em `VARIANT_MAX_PIXELS`.
- **Primeira visita mais lenta:** a primeira página que pede uma variante espera a geração (cerca de 0,2 s por imagem, em fila). O painel pede as miniaturas logo depois do envio, o que costuma gerar as variantes antes do primeiro visitante.
- **Cores no limite do cálculo:** cores muito saturadas podem exigir ajuste grande. Os testes da #63 cobrem cores claras, escuras e de contraste difícil (terracota `#c4572b`, mostarda `#d9a21b`).
- **Divergência entre canvas e código:** o canvas não é versionado no repositório. Mudanças de regra entram neste ADR, no guia e no blueprint.
