# ADR-030 — Temas do site e formato para terceiros

- **Status:** Aceito · decidido pelo mantenedor em 2026-12-30; implementado no épico [#591](https://github.com/angelojrp/imobiliaria-aberta/issues/591): o contrato ([#589](https://github.com/angelojrp/imobiliaria-aberta/issues/589)), a leitura e a conferência ([#595](https://github.com/angelojrp/imobiliaria-aberta/issues/595)), a pasta nas instalações ([#596](https://github.com/angelojrp/imobiliaria-aberta/issues/596)), o uso do tema no site, com o Suave e a escolha em Identidade ([#590](https://github.com/angelojrp/imobiliaria-aberta/issues/590)), os guias, o tema modelo e os comandos de quem faz temas ([#593](https://github.com/angelojrp/imobiliaria-aberta/issues/593)) e a instalação por ZIP no painel ([#594](https://github.com/angelojrp/imobiliaria-aberta/issues/594))
- **Data:** 2026-12-30
- **Deciders:** mantenedor (angelojrp); redação e detalhes técnicos pelo agente autônomo na issue #588, a confirmar na revisão do PR
- **Escopo:** backend
- **Relacionado:** [ADR-008](adr-008-identidade-visual.md), [ADR-002](adr-002-stack-da-aplicacao.md), [ADR-005](adr-005-licenca-do-projeto.md), [ADR-012](adr-012-exportacao-e-importacao-dos-dados.md), [ADR-020](adr-020-instalacao-por-docker-compose.md), [ADR-027](adr-027-pacote-de-mudanca-de-hospedagem.md), issue [#588](https://github.com/angelojrp/imobiliaria-aberta/issues/588), [guia de identidade visual](../design/identidade-visual.md#temas), [blueprint-backend.yaml](../../architecture/blueprint/blueprint-backend.yaml)

---

## Contexto

O corretor muda a cor e a aparência clara ou escura do site, e nada mais. O [ADR-008](adr-008-identidade-visual.md) rejeitava temas prontos, porque multiplicam as combinações a testar. O mantenedor decidiu oferecer temas e deixar que terceiros criem e instalem os seus, sem fork e sem mudar o código do projeto. Manter um tema compatível com a evolução do projeto é responsabilidade de quem o escreveu.

Restrições: instalação individual em hospedagem compartilhada, sem etapa de build na versão instalada ([ADR-002](adr-002-stack-da-aplicacao.md)); CSP só com `'self'`; o painel guarda dados pessoais de terceiros.

### O que existe hoje (e por que não basta)

Os cantos e as sombras já são variáveis (`--r-*`, `--sh-*`), mas parte dos componentes tem cantos fixos, os neutros estão no CSS e de novo na paleta, e nada diz quais variáveis e classes são estáveis.

---

## Decisão

### 1. Reto, Suave e os temas de terceiros

- **Reto** é o visual atual, com cantos retos e bordas. É a base do CSS do projeto, continua como padrão e não precisa de pasta.
- **Suave** tem cantos arredondados, sombra leve, fundo branco e títulos com serifa. Vem com o projeto, em `themes/suave/`, no mesmo formato dos temas de terceiros: se ele precisar de algo fora do formato, um tema de fora também vai precisar. O código não o cita pelo nome. Os valores estão no [guia de identidade visual](../design/identidade-visual.md#valores-do-suave).
- **Temas de terceiros** são escritos, publicados e mantidos fora do projeto.

### 2. Formato: uma pasta por tema

```text
meu-tema/
├── theme.json     ficha (obrigatória)
├── theme.css      opcional
├── fonts/         opcional: woff2
├── images/        opcional: png, jpg, webp
├── preview.jpg    miniatura da escolha no painel
└── LICENSE
```

A ficha `theme.json` traz o identificador, o nome, a versão, o autor, a licença, a versão do contrato, as cores (neutros claros e escuros), os cantos, as sombras e as fontes. O schema, definido na [#595](https://github.com/angelojrp/imobiliaria-aberta/issues/595), está em [`src/themes/model.ts`](../../src/themes/model.ts) e é o mesmo para os temas do projeto e os de fora: os campos estão no [guia de identidade visual](../design/identidade-visual.md#ficha-do-tema). O `theme.css` vem depois do CSS do projeto e pode mudar a disposição, os tamanhos, o cabeçalho e os cartões, respeitado o [§6](#6-o-que-um-tema-deve-preservar).

### 3. Onde fica

- Os temas do projeto ficam em `themes/`, no repositório, no ZIP da versão e na imagem Docker.
- Os externos ficam na pasta de `THEMES_DIR`: só de temas, própria de cada instalação, fora do projeto e fora de `MEDIA_DIR`. Cada subpasta com um `theme.json` válido é um tema. Sem a variável, o site usa só os temas do projeto, e Identidade explica como ativar os de fora.
- Em produção, o caminho precisa ser absoluto. Um caminho relativo, ou que seja, contenha ou fique dentro da pasta do projeto ou de `MEDIA_DIR`, não é usado: o site continua no ar com os temas do projeto, e o dono vê o motivo.
- Na imagem Docker e no `docker-compose.yml`, a pasta é `/data/themes`, em volume próprio. Na hospedagem compartilhada, uma pasta ao lado da das fotos, criada pelo wizard ou por quem segue o guia. No wizard, a variável é gravada com as outras, e o `/instalar` cria a pasta que faltar, sem bloquear a instalação (#596).
- Um tema externo com o identificador de um tema do projeto, inclusive `reto`, é ignorado, com aviso. Entre dois externos com o mesmo identificador, vale o primeiro, pela ordem do nome da pasta.

**Por que separada das fotos:** as mídias podem estar em disco ou no S3, e o tema precisa de uma pasta local nos dois casos; a pasta das fotos recebe o que o painel envia e é administrada pelo sistema, e a dos temas é administrada por quem cuida do site (`git clone`, ZIP ou cópia). Separadas, um envio de foto nunca vira arquivo de tema, e atualizar o site não apaga os temas.

### 4. Trava para quem hospeda

`THEMES_INSTALL`, variável de ambiente, com o padrão `true`. Com `false`, o painel não instala, não atualiza e não remove temas, o servidor recusa as três ações antes de ler o envio, e o dono escolhe entre os temas do projeto e os que estão na pasta. Assim, uma hospedagem oferece só os temas que mantém. É variável de ambiente, e não opção do painel, porque uma opção do painel o próprio dono poderia religar.

### 5. Contrato versionado e compatibilidade

O **contrato** é a lista publicada das variáveis e das classes das páginas públicas que um tema pode usar. A lista do contrato 1, definida na [#589](https://github.com/angelojrp/imobiliaria-aberta/issues/589), fica em [`config/theme-contract.json`](../../config/theme-contract.json), com teste que falha se um item sumir. O que não está na lista pode mudar sem aviso.

- Dentro do contrato 1, nenhum item muda de nome nem some.
- Uma quebra sobe a versão do contrato e entra nas notas da versão.
- **Tema ausente, inválido ou de contrato não aceito:** o site usa o Reto e continua no ar. A escolha fica guardada, e o dono vê a pendência no Início e o motivo em Identidade.

| O projeto responde por | O autor do tema responde por |
| --- | --- |
| Manter os itens do contrato e avisar quando ele mudar | Publicar uma versão nova quando o contrato mudar |
| Conferir o tema ([§7](#7-segurança)) e voltar ao Reto quando não puder usá-lo | O tema funcionar em todas as páginas públicas, no claro e no escuro |
| Contraste das cores da ficha e da cor do corretor | Tudo o que o `theme.css` mudar ([§6](#6-o-que-um-tema-deve-preservar)) |
| Os temas que vêm com o projeto | A licença e os arquivos do próprio tema |

### 6. O que um tema deve preservar

CRECI e avisos de privacidade visíveis, foco visível, alvo de toque de 44 px e as cores de estado (OK, Atenção, Corrigir). O HTML, a ordem das informações no documento e os dados estruturados são do projeto, e um tema não os altera. Cores, cantos, sombras e fontes da ficha são conferidos; o que o `theme.css` faz não tem como ser garantido por cálculo, e a tela diz isso.

### 7. Segurança

- **Tipos aceitos:** `json`, `css`, `woff2`, `png`, `jpg`, `webp` e textos (`LICENSE`, `.md` e `.txt`, que o site não serve). Sem script, HTML e SVG. O conteúdo das fontes e das imagens precisa ser do tipo que o nome diz. Há limites de tamanho e de quantidade, em `src/themes/reader.ts`. Arquivos e pastas ocultos, como o `.git` de um `git clone`, não fazem parte do tema e nunca são lidos.
- **CSS sem busca externa:** `@import` e endereço externo são recusados, além de já bloqueados pela CSP. `url()` só aceita um arquivo do próprio tema (nem `data:`), e `image-set()`, `image()` e `src()` não são aceitas, porque buscam um endereço que pode vir de uma variável. A conferência lê os tokens do CSS como o navegador, então escape e comentário não escondem uma busca.
- **Nada fora da pasta:** um link simbólico dentro de um tema nunca é seguido: para fora da pasta, reprova o tema; para dentro, é ignorado. Nenhum arquivo é lido fora da pasta do tema. A própria pasta do tema pode ser um link, para o desenvolvedor.
- **Contraste AA por cálculo**, nos modos claro e escuro: os textos e as bordas de campo da ficha contra os fundos dela, o texto principal contra os fundos dos avisos, os textos principal e de apoio contra os fundos na cor do corretor (convites, avisos e a faixa dele), as cores de estado contra o fundo da página e o dos cartões e a cor do corretor, qualquer que seja, derivada pela paleta ([ADR-008 §1](adr-008-identidade-visual.md#1-tema-derivado-de-uma-cor-com-contraste-por-cálculo)) contra os fundos do tema em uso. Isso exige fundos claros no modo claro e escuros no escuro. Ficha que não passa é recusada, com a lista do que corrigir.
- **Conferência a cada leitura**, e não só no envio, porque a pasta pode mudar por fora. O site relê a pasta quando o dono abre Identidade ou grava a escolha e, em desenvolvimento, a cada página. Também relê sozinho: no máximo uma vez por minuto, com um tema de fora ou do projeto escolhido, para notar a troca feita por outro processo do site ou à mão; e quando o endereço pedido é de outra versão ou o arquivo não é mais o que foi conferido (esse arquivo não é entregue).
- Os arquivos do tema são servidos pelo próprio site, em `/temas/<id>/<versão>/`, com a versão tirada do conteúdo. A ficha e o `theme.css` viram uma folha só, ligada depois do CSS do projeto; o `/tema.css`, que o painel também usa, não muda. A CSP não muda. As fontes de um tema só são baixadas quando ele está em uso.
- **Envio por ZIP** ([#594](https://github.com/angelojrp/imobiliaria-aberta/issues/594)): as mesmas regras de uma pasta copiada, só para o dono, em duas etapas: enviar e conferir; ver o nome, o autor, a versão, a licença e a miniatura; e confirmar.
  - O lugar, o nome e o tamanho de cada arquivo são conferidos antes de gravar qualquer um. Um caminho para fora da pasta, um link ou um arquivo com senha recusa o ZIP inteiro. A ficha fica na raiz do ZIP ou na única pasta dele, como no ZIP que o GitHub gera.
  - O ZIP é aberto numa subpasta oculta de `THEMES_DIR`, que o site não lê, e entra no lugar por troca de nome, no mesmo disco. Um envio interrompido não deixa tema pela metade; se o site cair entre as duas trocas de uma atualização, a versão anterior volta quando ele sobe, mesmo com `THEMES_INSTALL=false`. Um envio não confirmado é apagado depois de 1 hora.
  - Um ZIP com o id de um tema de fora que já está na pasta o substitui, mesmo que ele esteja recusado: é assim que o dono conserta um tema quando o contrato muda.
  - O tema escolhido para o site não pode ser removido, funcionando ou não.
  - Sem `THEMES_DIR`, com a pasta ausente ou só para leitura, a tela explica e não oferece o envio. Na demonstração, fica tudo fechado.

### 8. Onde vale e como se escolhe

- Só as páginas do site público mudam. Painel, entrada, instalador e e-mails ficam no Reto e não carregam o CSS nem as fontes de um tema, então o dono sempre consegue trocar. A única exceção é a miniatura, uma imagem já conferida, mostrada na escolha.
- O dono escolhe em Identidade, e a escolha fica em `site.theme`. Sem escolha, vale o Reto. Um tema escolhido que deixou de funcionar continua marcado na lista, então salvar o nome ou a cor não o troca. Há uma só cor principal, escolhida pelo corretor, em qualquer tema, e a aparência clara, escura ou automática continua valendo.
- A exportação ([ADR-012](adr-012-exportacao-e-importacao-dos-dados.md)) leva o identificador do tema, e a importação grava a escolha e avisa quando ele não está instalado: basta copiar a pasta do tema. Um pacote anterior a esse campo mantém o tema do site. O tema externo em si é copiado à parte, inclusive numa [mudança de hospedagem](adr-027-pacote-de-mudanca-de-hospedagem.md).

### 9. O que um tema não leva: HTML, script e código

As páginas são TypeScript compilado, e a versão instalada não compila. Código de um tema rodaria com acesso ao banco e aos dados pessoais guardados no painel. Se um dia houver modelos de página, entram como **contrato 2**, com decisão própria, sem quebrar os temas do contrato 1.

### 10. Ferramentas de quem faz temas (#593)

- **Sem fork e sem baixar o projeto:** a imagem publicada leva o kit (`theme-kit/`: o tema modelo e um `compose.yaml` de prévia) e os dados fictícios (`demo/`, cerca de 12 MB). A prévia roda em `NODE_ENV=development`, para reler o tema a cada página, e antes do site o `dist/themes/preview.js` carrega os dados num banco vazio, cria um dono fictício e escolhe o tema da pasta. Ele recusa produção e banco com um site que não carregou. O `DEMO_MODE` não serve aqui: restaura os dados a cada 2 horas, o que apagaria a escolha, e põe a faixa de demonstração nas páginas.
- **Comandos** `check` e `zip` (`dist/themes/cli.js`), com as regras do painel. O ZIP é `<id>-<versão>.zip`, com uma pasta `<id>/` e só os arquivos conferidos: extraído na pasta dos temas, já instala. A instalação pelo painel (#594) aceita esse formato.
- **Documentos gerados** (`npm run theme:docs`): a [referência do contrato](../guides/contrato-do-tema.md), da mesma lista que o teste confere contra as páginas, e o [JSON Schema da ficha](../api/themes/theme-v1.schema.json).
- **Aviso de contrato:** as notas da versão ganham sozinhas a seção "Contrato do tema" quando o contrato muda de versão ou ganha um item.

Guias: [criar](../guides/criar-um-tema.md), [usar](../guides/usar-um-tema.md) e [oferecer uma biblioteca](../guides/biblioteca-de-temas.md).

---

## Alternativas consideradas

### A — Só os temas do projeto — *rejeitada porque* quem quer outro visual teria de fazer fork ou esperar o projeto. O custo de teste, que justificava a restrição, passa a ser de quem escreve o tema.

### B — Temas com HTML ou código — *rejeitada pelos motivos do [§9](#9-o-que-um-tema-não-leva-html-script-e-código).*

### C — CSS digitado no painel — *rejeitada porque* não tem versão, autor nem como conferir a compatibilidade, e um erro ficaria sem caminho de volta claro.

### D — Temas dentro da pasta das fotos — *rejeitada pelos motivos do [§3](#3-onde-fica).*

### E — Trava da instalação como opção do painel — *rejeitada porque* o dono poderia religá-la.

---

## Consequências

### Positivas

- Um terceiro cria e mantém um tema no próprio repositório.
- Atualizar o site não apaga os temas externos, e um tema com problema não o tira do ar.

### Negativas / trade-offs

- As variáveis e as classes do contrato não podem ser renomeadas sem subir a versão dele.
- O `theme.css` de um terceiro pode prejudicar a acessibilidade ou esconder informação, e o projeto não tem como garantir o contrário.
- Toda mudança visual nas páginas públicas precisa ser conferida no Reto e no Suave.
- A pasta dos temas fica fora da exportação, do pacote de mudança e da cópia das fotos para o S3.

---

## Plano de execução

| Issue | Entrega |
| --- | --- |
| #588 | Este ADR, a emenda ao ADR-008, o blueprint, o handbook e o guia de identidade visual |
| #589 | Visual dependendo só do tema, neutros do tema na paleta e contrato 1, sem mudança visual |
| #595 | Leitura e conferência das pastas, com `THEMES_DIR`, sem mudança no site |
| #596 | A pasta nas instalações: imagem Docker, `docker-compose.yml`, wizard, guias e pacote de mudança |
| #590 | Tema Suave, uso do tema no site e escolha em Identidade |
| #593 | Guia, tema modelo e conferência para quem faz temas |
| #594 | Instalar, atualizar e remover temas por ZIP no painel, com `THEMES_INSTALL` |

Fora do escopo: loja ou lista de temas, editor visual, ordem das seções e variações de blocos.

---

## Riscos

- **Contrato largo demais** trava a evolução do CSS; **estreito demais** faz os temas dependerem de classes que podem mudar. A #589 lista só o que faz sentido para um tema.
- **Tema que passa na conferência e atrapalha o uso** (texto escondido pelo `theme.css`): o dono volta ao Reto pelo painel, que o tema não alcança.
