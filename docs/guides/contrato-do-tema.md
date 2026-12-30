<!-- Gerado por npm run theme:docs a partir de config/theme-contract.json. Não edite à mão. -->

# Contrato 1 dos temas

As variáveis e as classes das páginas públicas em que um tema pode se apoiar. Dentro desta versão, nenhuma muda de nome nem some. O que não está aqui pode mudar sem aviso. Como usá-las: [Como criar um tema](criar-um-tema.md).

## Variáveis que o tema define

Os valores vêm da ficha (`theme.json`): cores, cantos, sombras e fontes. O `theme.css` também pode usá-las.

| Variável | Para que serve |
| --- | --- |
| `--bg` | Fundo da página. |
| `--surface` | Fundo de cartões, campos e cabeçalho. |
| `--surface-2` | Fundo de abas, contadores e itens sob o ponteiro. |
| `--line` | Divisórias e bordas decorativas. |
| `--line-strong` | Borda do botão secundário. |
| `--field` | Borda de campo, com contraste de 3:1 ou mais contra o fundo. |
| `--text` | Texto principal. |
| `--text-2` | Texto de apoio. |
| `--muted` | Rótulos e notas. |
| `--r-sm` | Canto das peças pequenas, como as miniaturas da tela cheia. |
| `--r-md` | Canto de botões, campos, itens do menu e avisos. |
| `--r-lg` | Canto de cartões, caixas, busca e coluna de preço. |
| `--r-xl` | Canto das superfícies grandes: foto principal, galeria e faixa do corretor. |
| `--r-pill` | Canto de selos, contadores e botões redondos. |
| `--sh-1` | Sombra leve, dos cartões e selos sobre a foto. |
| `--sh-2` | Sombra das superfícies em destaque: busca, coluna de preço e menu aberto. |
| `--font` | Fonte do texto, com as reservas. |
| `--font-title` | Fonte dos títulos (h1 e h2) e do nome do site; sem valor próprio, é a do texto. |

## Variáveis que o tema só lê

Vêm da cor que o corretor escolheu ou são cores de estado. Use-as no `theme.css`, sem redefinir.

| Variável | Para que serve |
| --- | --- |
| `--ink` | Texto, links e ícones na cor do corretor, com contraste calculado contra os fundos do tema. |
| `--soft` | Fundo de selo e de item escolhido, num tom suave da cor do corretor. |
| `--focus` | Cor do contorno de foco do teclado. |
| `--brand-fill` | Fundo do botão principal e da faixa do cabeçalho, na cor do corretor. |
| `--brand-hover` | Fundo do botão principal sob o ponteiro. |
| `--brand-contrast` | Texto e ícones sobre --brand-fill. |
| `--ok` | Texto e ícone do estado OK. |
| `--ok-soft` | Fundo do aviso de estado OK. |
| `--err` | Texto e ícone do estado Corrigir. |
| `--err-soft` | Fundo do aviso de estado Corrigir. |

## Classes

### Estrutura

| Classe | Para que serve |
| --- | --- |
| `.wrap` | Largura máxima e margens laterais do conteúdo. |
| `.sec` | Seção da página inicial. |
| `.sec-h` | Linha do título de uma seção. |
| `.page-hero` | Abertura das páginas internas, com título e texto de apoio. |
| `.eyebrow` | Rótulo curto em caixa alta, acima do título. |
| `.lead` | Texto de apoio maior, abaixo do título. |
| `.box` | Caixa que agrupa conteúdo. |
| `.box-soft` | Caixa de destaque, no tom suave da cor do corretor. |
| `.alert` | Aviso com ícone, como a confirmação de um pedido. |
| `.empty` | Estado vazio: ícone, frase e ação. |
| `.avatar` | Foto de pessoa. |

### Botões, selos e campos

| Classe | Para que serve |
| --- | --- |
| `.btn` | Botão, em qualquer variação. |
| `.btn-primary` | Botão da ação principal. |
| `.btn-secondary` | Botão de ação secundária. |
| `.btn-sm` | Botão de 44 px de altura. |
| `.btn-lg` | Botão de 56 px de altura. |
| `.icon-btn` | Botão só de ícone. |
| `.chip` | Selo com texto e, às vezes, ícone. |
| `.chip-brand` | Selo na cor do corretor. |
| `.chip-solid` | Selo sobre a foto. |
| `.field` | Campo com rótulo e dica. |
| `.label` | Rótulo do campo. |
| `.input` | Campo de texto. |
| `.select` | Lista de opções. |
| `.textarea` | Campo de texto longo. |
| `.seg` | Segmento: opções lado a lado, uma escolhida. |

### Cabeçalho

| Classe | Para que serve |
| --- | --- |
| `.hdr-band` | Faixa do alto, com as cidades e o WhatsApp. |
| `.hdr-bar` | Barra com logotipo, nome, menu e WhatsApp. |
| `.brand` | Link da marca: logotipo e nome do site. |
| `.logo-tile` | Quadro branco do logotipo. |
| `.brand-name` | Nome do site. |
| `.hdr-nav` | Menu em linha, no computador. |
| `.hdr-cta` | Botão de WhatsApp do cabeçalho. |
| `.menu` | Menu recolhido, no celular. |
| `.menu-panel` | Lista de links do menu recolhido. |

### Página inicial e busca

| Classe | Para que serve |
| --- | --- |
| `.hero` | Abertura da página inicial. |
| `.hero-grid` | Disposição do texto e da foto na abertura. |
| `.hero-copy` | Título, texto e busca da abertura. |
| `.hero-media` | Foto principal, só no computador. |
| `.hero-tag` | Etiqueta do imóvel sobre a foto principal. |
| `.search` | Caixa da busca. |
| `.search-fields` | Disposição dos campos da busca. |
| `.type-pills` | Fila de atalhos por tipo de imóvel. |
| `.type-pill` | Atalho de um tipo de imóvel. |
| `.results-bar` | Título e total dos resultados da busca. |
| `.filter-chips` | Filtros em uso, que podem ser removidos. |
| `.pages` | Navegação entre as páginas da lista. |
| `.agent-band` | Faixa do corretor, com foto e WhatsApp. |

### Cartão do imóvel

| Classe | Para que serve |
| --- | --- |
| `.cards` | Grade de cartões. |
| `.card` | Cartão de um imóvel. |
| `.card-media` | Foto do cartão. |
| `.card-badges` | Selos sobre a foto do cartão. |
| `.card-count` | Número de fotos, sobre a foto do cartão. |
| `.card-body` | Textos do cartão. |
| `.card-title` | Título do imóvel no cartão. |
| `.price` | Preço no cartão. |
| `.loc` | Bairro e cidade. |
| `.feats` | Características resumidas, como quartos e vagas. |

### Página do imóvel

| Classe | Para que serve |
| --- | --- |
| `.crumbs` | Linha de volta à lista e de compartilhar. |
| `.gal` | Galeria de fotos. |
| `.gal-track` | Fotos da galeria: carrossel no celular e mosaico no computador. |
| `.gal-slide` | Uma foto da galeria. |
| `.gal-count` | Posição da foto, no celular. |
| `.gal-nav` | Seta da galeria, no celular. |
| `.gal-thumbs` | Fila de miniaturas, no celular. |
| `.gal-thumb` | Uma miniatura. |
| `.media-stage` | Quadro do vídeo e do tour 360°. |
| `.pp` | Disposição do conteúdo e da coluna de preço. |
| `.pp-head` | Selos, título e endereço do imóvel. |
| `.pp-main` | Coluna do conteúdo. |
| `.pp-aside` | Coluna de preço e contato. |
| `.price-lg` | Preço em destaque. |
| `.facts` | Linha de características do imóvel. |
| `.contact-req` | Formulário de visita ou informação. |
| `.agent-card` | Corretor responsável pelo imóvel. |
| `.cta-bar` | Barra fixa com preço e WhatsApp, no celular. |

### Páginas institucionais

| Classe | Para que serve |
| --- | --- |
| `.about-grid` | Disposição da foto e do texto em Sobre. |
| `.about-photo` | Foto da página Sobre. |
| `.about-story` | Texto da página Sobre. |
| `.team` | Grade da equipe. |
| `.member` | Cartão de uma pessoa da equipe. |
| `.contact-grid` | Disposição da página Contato. |
| `.contact-main` | Caixa principal de contato. |
| `.contact-line` | Linha com um meio de contato. |
| `.nb-list` | Lista de bairros. |
| `.nb-item` | Um bairro da lista. |

### Rodapé

| Classe | Para que serve |
| --- | --- |
| `.ftr` | Rodapé, sempre escuro. |
| `.ftr-about` | Marca, cidades e CRECI. |
| `.ftr-contact` | Contato e redes sociais. |
| `.ftr-h` | Título de um grupo do rodapé. |
| `.soc` | Ícones das redes sociais. |
| `.ftr-bottom` | Última linha: direitos, privacidade e selo do projeto. |
