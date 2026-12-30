# Oferecer uma biblioteca de temas

Este guia é para quem hospeda sites da Imobiliária Aberta e oferece aos clientes um conjunto de temas. O formato e as regras dos temas estão em [Como criar um tema](criar-um-tema.md).

## Onde os temas vão

Cada instalação tem a sua pasta de temas, a da variável `THEMES_DIR`: um caminho absoluto, fora da pasta da aplicação e da pasta das fotos, só de temas, com uma subpasta por tema. Na imagem Docker, ela é `/data/themes`, num volume próprio. O site precisa apenas **ler** a pasta.

A escolha do tema é do dono do site, em **Identidade do site**. Todos os temas da pasta aparecem para ele, junto com os do projeto.

## Colocar e atualizar

Confira cada tema com a imagem da versão que os sites usam, antes de distribuí-lo:

```sh
docker run --rm -v "$PWD/meu-tema:/tema:ro" ghcr.io/angelojrp/imobiliaria-aberta:X.Y.Z node dist/themes/cli.js check /tema
```

Ponha uma cópia em cada instalação. Para o site nunca ler um tema pela metade, copie primeiro para uma subpasta oculta, que ele ignora, e troque o nome no fim:

```sh
cd "$THEMES_DIR"
cp -r /caminho/da/biblioteca/meu-tema .meu-tema.novo
[ ! -e meu-tema ] || mv meu-tema .meu-tema.antigo
mv .meu-tema.novo meu-tema
rm -rf .meu-tema.antigo
```

Num servidor com Docker, use o [comando do guia do VPS](docker.md#temas-de-fora-do-projeto).

O site guarda na memória o que leu. Um tema **novo** aparece quando o dono abre Identidade. Depois de **atualizar** um tema em uso, reinicie a aplicação para a mudança valer logo; sem isso, ela vale quando o dono abrir o Início ou Identidade.

Antes de atualizar os sites para uma versão nova, veja se as notas dela têm a seção **Contrato do tema** e rode o `check` da imagem nova em cada tema da biblioteca.

## Só os temas que você mantém

A variável `THEMES_INSTALL=false` ([ADR-030 §4](../adr/adr-030-temas-do-site.md#4-trava-para-quem-hospeda)) é a trava para o dono não instalar outros temas pelo painel. Ela chega junto com a instalação por ZIP no painel ([#594](https://github.com/angelojrp/imobiliaria-aberta/issues/594)). Em versões sem a instalação por ZIP, o painel não instala temas: só quem tem acesso aos arquivos põe um tema na pasta, e não há o que travar.

A trava vale para o painel. Se o cliente tem acesso aos arquivos da hospedagem, ele ainda pode copiar um tema para a pasta.

## Retirar um tema em uso

O site que o usa continua no ar, no **Reto** (o visual padrão). A escolha do dono fica guardada, ele vê a pendência no Início e o motivo em Identidade, e pode escolher outro tema. Se a pasta voltar, o tema volta sozinho.

Avise os clientes antes de retirar um tema: a mudança de visual é imediata. Quando der, deixe a versão antiga no lugar e apenas pare de oferecê-la em instalações novas.

## Mudança de hospedagem

Os temas de fora não vão no [pacote de mudança](hosting-package.md) nem na exportação dos dados. Copie a pasta à parte. A licença de cada tema vale para a redistribuição: confira se ela permite que você o ofereça.
