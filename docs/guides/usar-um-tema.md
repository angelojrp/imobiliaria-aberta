# Usar um tema no site

Este guia é para o dono do site. O tema muda o visual das páginas que o visitante vê: cores, cantos, sombras e letras. O painel não muda, e os seus imóveis, contatos e textos também não.

O site já vem com o **Reto** (o padrão) e o **Suave**: escolha em **Painel → Configurações → Identidade do site**, na aba **Marca**, em **Tema do site**. Os passos abaixo são para temas feitos por outras pessoas.

## Onde os temas ficam

Numa pasta própria da sua instalação, separada das fotos, que as atualizações do site não apagam. Sites instalados pelo assistente, pelo roteiro atual ou por Docker já a têm. Se a tela de Identidade disser que os temas de fora não estão ativados, [crie a pasta](updating.md#pasta-dos-temas-em-sites-já-instalados), ou peça a quem cuida da sua hospedagem.

## Instalar

1. Baixe o tema do endereço do autor, em ZIP.
2. No gerenciador de arquivos da hospedagem, abra a pasta dos temas (a da variável `THEMES_DIR`), envie o ZIP e extraia ali. Cada tema fica numa subpasta própria, com um arquivo `theme.json` dentro.
3. Abra **Identidade do site**, escolha o tema em **Tema do site** e salve.
4. Abra o site e confira algumas páginas, no celular e no computador.

Num servidor com Docker, copie a pasta do tema para o volume com o [comando do guia do VPS](docker.md#temas-de-fora-do-projeto).

Se o tema aparecer como recusado, a tela diz o motivo: envie esse texto ao autor. O site continua no ar.

## Atualizar

1. Apague a subpasta do tema e extraia a versão nova no lugar. A escolha continua guardada.
2. Abra **Identidade do site**, para o site ler a versão nova, e confira se o número da versão do tema mudou.

Enquanto a pasta estiver faltando ou pela metade, o site usa o Reto.

## Remover

1. Em **Identidade do site**, escolha outro tema e salve.
2. Apague a subpasta do tema.

Se a subpasta do tema em uso for apagada antes, o site volta ao Reto e o Início mostra a pendência.

## Em quem confiar

Um tema não roda programas, não lê os dados do painel e não busca nada em outros endereços. Mas ele controla a aparência das suas páginas: um tema malfeito ou mal-intencionado pode **esconder** informações, como o CRECI e os avisos de privacidade, ou **escrever** na tela coisas que você não escreveu. A conferência do site não percebe isso.

- Instale só temas de quem você conhece ou de um autor identificado, com um endereço onde dá para ver o histórico e tirar dúvidas.
- Veja a licença do tema.
- Depois de instalar ou atualizar, confira no seu site o CRECI, o preço, o contato, os avisos de privacidade e os formulários.
- Algo estranho? Volte ao Reto em **Identidade do site**. O tema não alcança o painel, então você sempre consegue trocar.

O projeto não revisa nem recomenda temas de terceiros.
