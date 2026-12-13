# Marca do projeto Imobiliária Aberta

Guia curto de uso do logo, das cores e da fonte do **projeto**, usados na landing page. A decisão e o porquê estão no [ADR-015](../adr/adr-015-identidade-do-projeto.md).

Este guia não vale para os sites instalados pelos corretores, com uma exceção: o [selo do rodapé](#selo-no-site-instalado). Lá, a marca é a do corretor, e o visual segue o [guia de identidade visual](identidade-visual.md) e o [ADR-008](../adr/adr-008-identidade-visual.md).

| | Projeto (este guia) | Site instalado |
| --- | --- | --- |
| Onde aparece | Landing page e selo do rodapé dos sites | Site público e painel do corretor |
| Cor | Índigo `#4338ca`, fixa | A que o corretor escolher |
| Fonte | Inter | Figtree |
| Arquivos | [`site/`](../../site/tokens.css), fora do ZIP da release | `assets/`, parte da aplicação |

## O nome

- Escreva **Imobiliária Aberta**, com as duas iniciais maiúsculas e acento. Sem sigla: "IA" se confunde com inteligência artificial.
- Na primeira vez que o nome aparecer, diga que é um software, por exemplo "Imobiliária Aberta, o site imobiliário de código aberto". Sozinho, o nome pode parecer o de uma imobiliária.
- O repositório, os endereços e os identificadores técnicos usam `imobiliaria-aberta`. O nome antigo, `open-real-estate`, só continua sendo lido onde um site instalado já o tem: veja o [ADR-015](../adr/adr-015-identidade-do-projeto.md#troca-dos-identificadores-antigos-327).

## O símbolo

![Logo horizontal da Imobiliária Aberta](../../site/brand/horizontal-color.svg)

Dois colchetes de código formam uma casa, com a entrada livre embaixo.

## Arquivos

Os SVGs ficam em `site/brand/`, com o nome em curvas. O nome do arquivo é `<formato>-<variante>.svg`.

| Formato | Quando usar |
| --- | --- |
| `horizontal` | Padrão: cabeçalho, rodapé e documentos |
| `symbol` | Espaço pequeno ou quadrado, com o nome do projeto por perto |
| `wordmark` | Quando o símbolo já aparece ao lado |

| Variante | Quando usar |
| --- | --- |
| `color` | Fundo branco ou claro |
| `on-dark` | Faixa escura `#100e26` |
| `black` | Impressão em uma cor, sobre fundo claro |
| `white` | Uma cor, sobre a cor da marca, o degradê ou um fundo escuro |

| Outros arquivos de `site/` | Uso |
| --- | --- |
| `favicon.svg` e `favicon.ico` | Aba do navegador. O desenho é ajustado à grade de 16 px, e o SVG clareia no modo escuro |
| `icons/` e `site.webmanifest` | Ícones de app: iOS (180 px) e Android (192 px, 512 px e adaptável). `lucide.svg` traz os ícones das páginas |
| `*.html`, `landing.css` e `img/` | [Landing page](../../architecture/handbook/handbook-infra.md#7-landing-page-e-link-de-afiliado) e as capturas do produto |
| `og-image.png` | Imagem de compartilhamento, 1200 × 630 |
| `tokens.css` | Cores, tipografia, espaço, raio e sombra |
| `fonts/` | Inter (subconjunto latino) e a licença OFL |

## Regras do logo

- **Respiro:** deixe em volta, no mínimo, um quarto da altura do símbolo.
- **Tamanho mínimo:** 24 px de altura no horizontal e 16 px no símbolo. Em 16 px, use o `favicon.svg`.
- **Não faça:** trocar as cores, girar, esticar, contornar, fechar a abertura de cima ou a de baixo, nem pôr o símbolo dentro de outra moldura além dos ícones de app e do selo abaixo.

## Selo no site instalado

Exceção registrada no [ADR-015 §6](../adr/adr-015-identidade-do-projeto.md#6-alcance). O rodapé do site público mostra o símbolo branco (20 px) e o texto "Feito com Imobiliária Aberta · software livre" dentro de um contorno fino, que é a única moldura permitida fora dos ícones de app. Fundo transparente, cantos retos, sem as cores e a fonte do projeto. O selo não aparece no painel, nos e-mails nem na ficha de impressão.

## Cores

| Token | Valor | Uso |
| --- | --- | --- |
| `--site-brand` | `#4338ca` | Símbolo, foco e destaques |
| `--site-brand-strong` | `#372fa8` | Links, texto da marca e botão |
| `--site-brand-deep` | `#2b2584` | Hover e fim do degradê da chamada final |
| `--site-brand-bright` | `#5b50e6` | Só no degradê dos títulos grandes |
| `--site-brand-soft` | `#eeedfc` | Fundo de selo e texto sobre a chamada final |
| `--site-brand-night` | `#a9a3f7` | Destaque na faixa escura |
| `--site-support` | `#157347` | Confirmações e selos |
| `--site-band` | `#100e26` | Faixa escura |

O índigo é o único acento forte, e o verde não vira cor de botão. A página usa só os tokens de [`tokens.css`](../../site/tokens.css). Um par novo de texto e fundo entra também em [`test/site-brand.test.ts`](../../test/site-brand.test.ts), que confere o contraste AA da WCAG no `make verify`.

## Estilo da página

- Fundo neutro e frio, cartões brancos com cantos de 16 px, borda de 1 px e sombra suave.
- Botões em pílula e cabeçalho fixo translúcido.
- Inter em tudo: títulos em peso 750 com letras mais juntas, texto em 16 px.
- Telas reais do produto em destaque, com dados fictícios.
