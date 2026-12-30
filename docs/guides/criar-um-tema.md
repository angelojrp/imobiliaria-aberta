# Como criar um tema

Este guia é para quem quer criar um tema do site público. Você não precisa baixar o projeto nem mudar o código dele: o tema é uma pasta com alguns arquivos, no seu próprio repositório, e o ambiente de prévia vem dentro da imagem publicada. A decisão está no [ADR-030](../adr/adr-030-temas-do-site.md).

Um tema muda cores, cantos, sombras, fontes, imagens e o CSS das páginas do site. Ele não muda o HTML, não tem script e não alcança o painel, o instalador nem os e-mails.

**Você precisa de** Docker com Compose v2, um editor de texto e um navegador. Os comandos são de um terminal do Linux ou do macOS.

## 1. Pegue o kit

Numa pasta vazia, copie o kit de dentro da imagem:

```sh
mkdir temas && cd temas
export THEME_IMAGE=ghcr.io/angelojrp/imobiliaria-aberta:latest
docker pull "$THEME_IMAGE"
docker run --rm --user "$(id -u):$(id -g)" -v "$PWD:/kit" "$THEME_IMAGE" cp -r /app/theme-kit/. /kit/
```

Ficam na pasta:

```text
temas/
├── compose.yaml    ambiente de prévia
└── meu-tema/       o tema modelo: faça dela o seu repositório
    ├── theme.json
    ├── theme.css
    ├── preview.jpg
    └── README.md
```

## 2. Veja o tema no site

```sh
docker compose up -d
```

Espere cerca de um minuto na primeira vez, enquanto o banco é criado, e abra `http://localhost:3000`. O ambiente sobe um site com dados fictícios, já com o tema da pasta `meu-tema`. Edite o `theme.css` ou o `theme.json`, salve e **recarregue a página**: o site lê o tema de novo a cada página.

Se o site aparecer no **Reto** (o visual padrão, de cantos retos), o tema tem um problema. Rode a [conferência](#3-confira-o-tema). O motivo também aparece em `docker compose logs app`, do momento em que o ambiente subiu.

- **Outra pasta ou outra porta:** `THEME_FOLDER=../outro-tema THEME_PORT=3001 docker compose up -d`.
- **Trocou o `id` do tema:** rode `docker compose restart app` para o site passar a usar o `id` novo.
- **Entrar no painel**, para ver a escolha do tema com a miniatura e trocar a cor e a aparência: gere um link de acesso, abra-o no navegador e vá em **Configurações → Identidade do site**, na aba **Marca**. O link vale por 15 minutos e uma vez só.

  ```sh
  docker compose exec app node dist/auth/owner-link.js tema@exemplo.test
  ```
- **Terminar:** `docker compose down -v` apaga o ambiente. A pasta do tema continua.

O ambiente serve só para criar temas: os segredos são fictícios, e o site só responde no seu computador. Não o use como instalação.

## 3. Confira o tema

```sh
docker run --rm -v "$PWD/meu-tema:/tema:ro" "$THEME_IMAGE" node dist/themes/cli.js check /tema
```

A conferência usa as mesmas regras do painel e lista cada problema com o arquivo e o motivo:

```text
Tema recusado: 2 problemas para corrigir.
- theme.json: colors.light.muted: contraste de 3,1:1 com colors.light.bg. O mínimo é 4,5:1.
- theme.css: Linha 12: @import não é aceito. Junte tudo no theme.css.
```

O comando sai com código 1 quando o tema é recusado, então serve também na integração contínua do seu repositório.

A conferência não vê o que o `theme.css` faz com a página. Isso é com você: veja [o que preservar](#o-que-todo-tema-preserva).

## 4. Publique

Guarde o tema num repositório próprio, com a pasta do tema na raiz (`cd meu-tema && git init`). Assim, quem instala pode cloná-lo direto na pasta de temas. Na raiz só pode haver [arquivos aceitos](#a-pasta-do-tema); arquivos e pastas ocultos, como `.git`, `.gitignore` e `.github`, são ignorados.

Para entregar um ZIP, rode na pasta `temas`:

```sh
docker run --rm --user "$(id -u):$(id -g)" -v "$PWD:/kit" "$THEME_IMAGE" node dist/themes/cli.js zip /kit/meu-tema /kit
```

O comando confere o tema e, se ele passar, gera `meu-tema-0.1.0.zip`, com uma pasta `meu-tema/` dentro e só os arquivos do tema. Quem instala envia o ZIP em **Identidade do site → Instalar tema**, ou o extrai dentro da pasta de temas. O ZIP que o GitHub gera do seu repositório também serve, se a raiz dele for a pasta do tema e só tiver arquivos aceitos (os ocultos, como `.github/`, são ignorados). Diga no seu repositório a quem isso se destina: [Usar um tema no site](usar-um-tema.md).

A cada publicação, aumente o `version` da ficha. O `id` não muda: é por ele que o site lembra a escolha do dono.

## A pasta do tema

```text
meu-tema/
├── theme.json     ficha (obrigatória)
├── theme.css      opcional
├── fonts/         opcional: fontes .woff2
├── images/        opcional: imagens .png, .jpg ou .webp
├── preview.jpg    miniatura da escolha no painel, em 4:3 (ou .png, .webp)
├── LICENSE        e outros textos .md ou .txt
```

## A ficha `theme.json`

Os campos são obrigatórios, menos `fonts`. Um campo desconhecido ou fora do formato reprova o tema. Há um [JSON Schema](../api/themes/theme-v1.schema.json) para o editor conferir o formato enquanto você escreve.

| Campo | O que é |
| --- | --- |
| `id` | Identificador, com até 40 letras minúsculas sem acento, números e hifens, como `meu-tema`. Não pode ser `reto` nem o de um tema que vem com o projeto, como `suave`. |
| `name`, `author`, `license` | Nome (até 60 caracteres), autor (até 120) e licença (até 80), em uma linha cada. |
| `version` | Versão do tema, como `1.0.0`. |
| `contract` | Versão do [contrato](#o-que-o-tema-pode-usar): `1`. |
| `colors.light`, `colors.dark` | Neutros de cada aparência, em `#rrggbb`: `bg`, `surface`, `surface2`, `line`, `lineStrong`, `field`, `text`, `text2` e `muted`. |
| `corners` | Cantos em pixels, de 0 a 999: `sm`, `md`, `lg`, `xl` e `pill`. |
| `shadows.light`, `shadows.dark` | `small` (`--sh-1`) e `large` (`--sh-2`): `none` ou até 4 sombras separadas por vírgula, em px e com a cor no fim, como `0 1px 2px rgba(0,0,0,.4)`. |
| `fonts.text`, `fonts.title` | Opcionais. `family` (o nome da fonte), `fallback` (`serif`, `sans-serif` ou `monospace`) e `files`, com até 12 itens: `file` (`fonts/nome.woff2`), `weight` (`"600"` ou `"300 900"`) e `style` (`normal` ou `italic`, opcional). Com `files` vazia, vale a fonte do aparelho do visitante. |

Os neutros viram `--bg`, `--surface`, `--surface-2`, `--line`, `--line-strong`, `--field`, `--text`, `--text-2` e `--muted`. Sem `fonts.text`, o texto continua na fonte do site; sem `fonts.title`, os títulos usam a do texto. Só sirva fontes cuja licença permite a distribuição, e inclua o texto dela em `fonts/`.

**Contraste:** `text`, `text2` e `muted` precisam de 4,5:1 contra `bg`, `surface` e `surface2`; `field`, a borda dos campos, de 3:1. `text` e `text2` precisam de 4,5:1 também sobre os fundos na cor do corretor, dos convites e avisos, seja qual for a cor. Os fundos precisam ser claros no modo claro e escuros no escuro: as cores de estado e a cor de qualquer corretor têm de continuar legíveis sobre eles.

## O que o tema pode usar

O **contrato 1** é a lista das variáveis e das classes das páginas públicas em que um tema pode se apoiar: **[referência do contrato](contrato-do-tema.md)**. O que não está lá, classes, atributos e a ordem dos elementos, pode mudar numa versão nova sem aviso e quebrar o seu tema.

O `theme.css` vem depois do CSS do projeto. Com a mesma especificidade, vale o seu. Ele pode mudar a disposição, os tamanhos, o cabeçalho e os cartões, por exemplo:

```css
.price {
  color: var(--ink);
}

@media (min-width: 880px) {
  .cards {
    gap: 32px;
  }
}
```

Não redefina as variáveis no `theme.css`: os valores do tema vão na ficha, e a cor do corretor, no painel.

## Aparência clara e escura

O dono escolhe aparência clara, escura ou automática (a do aparelho do visitante). O seu tema precisa funcionar nas duas:

- Ponha os valores de cada aparência em `colors` e `shadows`. O site troca as variáveis sozinho.
- No `theme.css`, use as variáveis no lugar de cores fixas. `--ink`, `--soft` e `--focus` já mudam com a aparência.
- Imagens de fundo precisam servir aos dois modos. Os seletores que identificam o modo não fazem parte do contrato 1.

Na prévia, a aparência automática segue a do seu sistema. As ferramentas de desenvolvedor do navegador também simulam o modo escuro (`prefers-color-scheme`).

## O que não pode

- **HTML, script, SVG ou código.** Só entram os arquivos da [pasta do tema](#a-pasta-do-tema), e o conteúdo de fontes e imagens precisa ser do tipo que o nome diz.
- **Buscar algo fora do tema:** `@import`, endereços `http`, `data:`, `image-set()`, `image()` e `src()` são recusados. `url()` só aponta para arquivos de `fonts/`, `images/` ou a miniatura, a partir da pasta do tema, como `url("images/fundo.png")`.
- **Link simbólico** para fora da pasta do tema.
- **Passar dos limites:** 60 arquivos e 10 MB por tema; 64 KB no `theme.json`, 256 KB no `theme.css` e em cada texto, 1 MB por fonte e 2 MB por imagem.
- **Outras pastas** além de `fonts/` e `images/`, e nomes com acento ou espaço.

## O que todo tema preserva

Nada disto é medido pela conferência. Um tema que esconde ou atrapalha qualquer um destes itens não deve ser publicado.

- **CRECI** visível onde o site o mostra.
- **Avisos de privacidade** e o link para a página de privacidade visíveis e legíveis, em especial nos formulários.
- **Foco visível** em tudo o que se alcança pelo teclado. Nunca use `outline: none` sem pôr outro contorno em `var(--focus)`.
- **Área de toque** de pelo menos 44 × 44 px em links e botões.
- **Cores de estado** (`--ok`, `--err` e os fundos delas) com o sentido que têm.
- **Informação e ordem:** não esconda preço, endereço, características nem contato, e não escreva texto pelo CSS (`content`) que pareça informação do anunciante.

Antes de publicar, passe por: início, resultados e busca sem resultado, a página de um imóvel com as fotos, bairros, sobre, equipe, contato, anuncie e privacidade; no claro e no escuro; em 320 px de largura e no computador; com zoom de 200%; e só pelo teclado. Nenhuma página deve rolar para o lado.

## Quando o contrato muda

Dentro do contrato 1, nenhum item muda de nome nem some, e itens novos podem entrar. Uma mudança que quebraria temas sobe a versão do contrato.

- **Como você fica sabendo:** as [notas da versão](https://github.com/angelojrp/imobiliaria-aberta/releases) ganham a seção **Contrato do tema**. Para receber o aviso, acompanhe as releases do repositório (**Watch → Custom → Releases**).
- **O que acontece com o tema:** um site atualizado para um contrato que o seu tema não declara volta ao **Reto**. A escolha do dono fica guardada, ele vê a pendência no Início e o motivo em Identidade, e o seu tema volta assim que ele instalar uma versão compatível.
- **O que fazer:** baixe a imagem nova, ajuste o tema, troque `contract` na ficha, aumente `version` e publique.

Manter o tema compatível é responsabilidade de quem o escreveu. Declare no seu repositório a versão do site em que você o testou.
