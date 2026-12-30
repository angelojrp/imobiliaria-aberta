# Usar um tema no site

Este guia é para o dono do site. O tema muda o visual das páginas que o visitante vê: cores, cantos, sombras e letras. O painel não muda, e os seus imóveis, contatos e textos também não.

O site já vem com o **Reto** (o padrão) e o **Suave**: escolha em **Painel → Configurações → Identidade do site**, na aba **Marca**, em **Tema do site**. Os passos abaixo são para temas feitos por outras pessoas.

## Onde os temas ficam

Numa pasta própria da sua instalação, separada das fotos, que as atualizações do site não apagam. Sites instalados pelo assistente, pelo roteiro atual ou por Docker já a têm. Se a tela de Identidade disser que os temas de fora não estão ativados, [crie a pasta](updating.md#pasta-dos-temas-em-sites-já-instalados), ou peça a quem cuida da sua hospedagem.

## Instalar

1. Baixe o tema do endereço do autor, em ZIP, sem abrir o arquivo.
2. No painel, em **Identidade do site**, aba **Marca**, vá até **Temas de fora do projeto** e clique em **Instalar tema**.
3. Envie o ZIP. O site confere o arquivo e mostra o nome, o autor, a versão, a licença e a miniatura. Nada muda até você confirmar em **Instalar tema**.
4. Escolha o tema em **Tema do site** e salve.
5. Abra o site e confira algumas páginas, no celular e no computador.

O ZIP pode ter até 10 MB. Serve o que o autor publicou e também o que o GitHub gera em **Code → Download ZIP**, quando o repositório tem só o tema. Se o arquivo for recusado, a tela diz o motivo: envie esse texto ao autor. O site continua como estava.

### Sem o botão Instalar tema

A tela diz o motivo:

- **O site não tem a pasta dos temas:** [crie a pasta](updating.md#pasta-dos-temas-em-sites-já-instalados).
- **O site só pode ler a pasta:** quem cuida da hospedagem libera a gravação ou copia o tema à mão.
- **A instalação está desligada:** quem cuida da hospedagem escolhe os temas. Peça a essa pessoa o tema que você quer.

### Copiar à mão

O resultado é o mesmo. No gerenciador de arquivos da hospedagem, abra a pasta dos temas (a da variável `THEMES_DIR`), envie o ZIP e extraia ali. Cada tema fica numa subpasta própria, com um arquivo `theme.json` dentro. Num servidor com Docker, use o [comando do guia do VPS](docker.md#temas-de-fora-do-projeto).

## Atualizar

Envie o ZIP da versão nova em **Instalar tema**, como na instalação. O site reconhece o tema, mostra a versão de antes e a nova, e troca uma pela outra quando você confirma. A escolha continua guardada. Se o tema está em uso, a versão nova vale na hora: abra o site e confira.

Mudanças que você fez à mão nos arquivos do tema se perdem.

À mão: apague a subpasta do tema, extraia a versão nova no lugar e abra **Identidade do site**, para o site ler a versão nova. Enquanto a pasta estiver faltando ou pela metade, o site usa o Reto.

## Remover

1. Em **Identidade do site**, escolha outro tema e salve. O tema escolhido não pode ser removido.
2. Em **Temas de fora do projeto**, clique em **Remover** no tema e confirme. À mão, apague a subpasta dele.

Se a subpasta do tema em uso for apagada à mão antes, o site volta ao Reto e o Início mostra a pendência.

## Em quem confiar

Um tema não roda programas, não lê os dados do painel e não busca nada em outros endereços. Mas ele controla a aparência das suas páginas: um tema malfeito ou mal-intencionado pode **esconder** informações, como o CRECI e os avisos de privacidade, ou **escrever** na tela coisas que você não escreveu. A conferência do site não percebe isso.

- Instale só temas de quem você conhece ou de um autor identificado, com um endereço onde dá para ver o histórico e tirar dúvidas.
- Veja a licença do tema.
- Depois de instalar ou atualizar, confira no seu site o CRECI, o preço, o contato, os avisos de privacidade e os formulários.
- Algo estranho? Volte ao Reto em **Identidade do site**. O tema não alcança o painel, então você sempre consegue trocar.

O projeto não revisa nem recomenda temas de terceiros.
