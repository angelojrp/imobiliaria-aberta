# Ligar um assistente de IA ao seu site

Com este guia, um assistente de IA passa a consultar os imóveis do seu site. Você pergunta, por exemplo, "quais casas estão à venda no Centro?", e ele responde com os seus imóveis e o link de cada anúncio. Ele só lê: não muda nada no site.

Os exemplos e as imagens usam uma imobiliária fictícia.

## Antes de começar

- **Você precisa ser o dono** no painel. As outras pessoas da equipe não veem a tela que liga a consulta.
- **O site precisa estar na internet**, com um endereço que começa por `https://`. O assistente acessa o site a partir dos computadores da empresa dele, e não do seu: um site que só abre no seu computador ou na sua rede não funciona.
- **Custo.** O sistema não cobra pela consulta. O assistente pode cobrar, e o valor é cobrado pelo serviço, não pelo projeto. Veja o que cada um exige em [Ligar ao assistente](#ligar-ao-assistente).

## 1. Ligue a consulta no painel

1. Entre no painel e abra **Google e Agentes de IA**. No celular, o item fica em **Mais**.
2. Toque no botão **Agentes de IA**.
3. Toque em **Ligar acesso**. A marca muda de **Desligado** para **Ligado**.

![Tela Agentes de IA com o acesso desligado e o botão Ligar acesso](images/assistentes-de-ia/acesso-desligado.png)

4. Abra **Avançado** e toque em **Copiar**. Este é o endereço que você vai colar no assistente. Ele é o endereço do seu site com `/mcp` no final, como `https://imobiliaria-exemplo.com.br/mcp`.

![Tela Agentes de IA com o acesso ligado e o endereço do site para copiar](images/assistentes-de-ia/acesso-ligado.png)

Para conferir o endereço, abra-o no navegador:

- aparece um texto curto com `Method not allowed`: o endereço está certo e a consulta está ligada;
- aparece "página não encontrada": a consulta está desligada ou o endereço está errado.

## 2. Escolha as ofertas

Toda oferta já vem marcada, e só entram as **publicadas** e **disponíveis**. Para deixar uma de fora, desmarque-a em **Ofertas**, na mesma tela, e toque em **Salvar escolha**. A mudança vale já na pergunta seguinte.

![Lista de ofertas com uma oferta desmarcada em Tiradas por você](images/assistentes-de-ia/ofertas.png)

Desmarcar uma oferta não a tira do site: o anúncio continua público, e um assistente que navega pela internet ainda pode ler a página dele. A escolha também vale para os marketplaces conectados que respondem a assistentes de IA.

## Ligar ao assistente

Os assistentes estão em ordem alfabética, sem recomendação. Basta ligar o que você usa.

A conexão vale **só para a sua conta** no assistente. Ligar a consulta não faz o seu site aparecer sozinho nas respostas dadas a outras pessoas: quem quiser consultá-lo pelo assistente precisa adicionar o endereço na própria conta.

Os nomes dos botões são os que aparecem numa conta em português. O nome em inglês vem entre parênteses quando ajuda a achar a opção. Eles podem mudar de lugar.

### ChatGPT

- **Conferência no sistema:** em 2026-12-28, na versão 0.17.0.
- **Custo:** plano pago. A [ajuda da OpenAI](https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-apps-in-chatgpt-beta), consultada em 28/12/2026, cita as conexões próprias nos planos para empresas (Business e Enterprise/Edu), mas a conferência foi feita com o plano pessoal Plus. O plano gratuito não foi conferido. Se a opção do passo 2 não aparecer na sua conta, o seu plano não permite. O valor é cobrado pelo serviço, não pelo projeto.
- **Onde:** no ChatGPT aberto no navegador do computador. A ajuda oficial diz que as conexões próprias são só para a versão web.

1. Abra [chatgpt.com/plugins](https://chatgpt.com/plugins) e entre na sua conta. Numa conta de empresa, só quem administra o espaço de trabalho pode conseguir criar a conexão.
2. Clique em **Adicionar** e em **Adicionar servidor MCP personalizado** (*Add custom MCP server*).
3. Em **Nome**, escreva um nome que você reconheça, como `Imóveis da Imobiliária Exemplo`.
4. Em **Conexão**, deixe marcado **URL do servidor** e cole o endereço copiado do painel.
5. Em **Autenticação**, troque **OAuth**, que vem marcado, por **Sem autenticação** (*No authentication*). O site não pede senha.
6. Leia o aviso de risco, marque **Entendo e quero continuar** e clique em **Criar como plugin**.
7. Na janela que abre, clique em **Conectar**, seguido do nome que você deu.
8. Abra uma conversa nova. Se o topo da tela mostrar **Codex**, troque para **ChatGPT**. Digite `@`, escolha o nome que você deu e faça a pergunta.

Para retirar, abra **Configurações** → **Plugins**, escolha o item e clique em **Desconectar**. Ele continua criado na sua conta; para apagá-lo de vez, use **Excluir aplicativo**, na mesma tela. Os passos seguem a documentação da OpenAI sobre [como adicionar um servidor MCP](https://developers.openai.com/api/docs/guides/developer-mode) e sobre [aplicativos conectados](https://help.openai.com/en/articles/11487775-connectors-in-chatgpt).

### Claude

- **Conferência no sistema:** em 2026-12-28, na versão 0.17.0.
- **Custo:** não exige plano pago. A [ajuda da Anthropic](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp), consultada em 28/12/2026, diz que o plano gratuito aceita uma conexão própria. O plano gratuito tem limites de uso, e os planos pagos são cobrados pelo serviço, não pelo projeto.
- **Onde:** crie a conexão no navegador do computador ou no aplicativo para computador. Depois, ela pode ser usada também no aplicativo do celular.

1. Abra [claude.ai/customize/connectors](https://claude.ai/customize/connectors) e entre na sua conta.
2. Clique em adicionar e em **Adicionar conector personalizado** (*Add custom connector*). Em algumas contas, o caminho é **Add** → **Custom** → **Web**.
3. Cole o endereço copiado do painel, inteiro, com o `/mcp` no final, no campo **URL do servidor** e clique em **Continuar**.
4. Em **Nome**, vem escrito o nome do sistema, **Imobiliária Aberta**. Troque por um que você reconheça, como `Imóveis da Imobiliária Exemplo`.
5. Em **Método de login**, confira que está **Sem login** (*No sign-in*), que o Claude detectou sozinho na conferência. Se vier outra opção, troque. O site não pede senha.
6. Clique em **Adicionar**. Se aparecer o botão **Conectar** (*Connect*), clique nele.
7. Abra uma conversa nova e faça a pergunta, dizendo o nome da conexão. Se ele não a usar, clique em **+**, passe por **Conectores** (*Connectors*) e ligue a conexão. Se o assistente pedir permissão para usar a consulta, autorize.

Nos planos para equipes (Team e Enterprise), quem adiciona a conexão é o responsável pela organização, em **Organization settings** → **Connectors**; depois, cada pessoa clica em **Connect** na própria conta.

Para retirar, abra [claude.ai/customize/connectors/yours](https://claude.ai/customize/connectors/yours), escolha a conexão, abra o menu de três pontos e clique em **Remove**.

## Faça a primeira pergunta

Diga o nome da conexão e inclua pelo menos a finalidade (venda, aluguel ou temporada), o tipo de imóvel ou o lugar. Por exemplo:

> Use os Imóveis da Imobiliária Exemplo: quais casas estão à venda? Mostre o preço e o link de cada uma.

A resposta deve trazer os seus imóveis, com links para o seu site. Depois, você pode continuar: "quais têm três quartos?", "e para alugar no Centro?", "quais são os contatos da imobiliária?".

Confira a resposta antes de repassá-la a um cliente. O assistente pode resumir ou interpretar errado; o que vale é o anúncio.

## O que é enviado ao assistente

Quando você faz uma pergunta, o assistente escolhe os filtros (finalidade, tipo, lugar, preço, quartos, hóspedes, financiamento e animais) e o site responde com:

- **Das ofertas marcadas:** título, descrição, tipo, finalidade, preço (ou "sob consulta"), condomínio, IPTU, quartos, banheiros, vagas, áreas, condições, características que o anúncio mostra, regras da temporada, fotos, link do anúncio e datas de publicação e atualização.
- **A localização**, só com a precisão que o anúncio mostra. Bairro, referência e ponto no mapa escondidos no anúncio não são enviados.
- **O contato:** o corretor que o anúncio mostra (nome, CRECI e WhatsApp) e os dados públicos da imobiliária (nome, CRECI, cidades, WhatsApp e e-mail).

**Nunca são enviados:** interessados e contatos recebidos, fichas de clientes, clientes procurando imóvel, visitas, proprietários, parcerias, usuários do painel, estatísticas, campos internos e o endereço oculto. Também não saem as ofertas desmarcadas, em rascunho, retiradas ou indisponíveis.

O que você escreve na descrição e nas fotos do anúncio vai junto. Não coloque ali dados que não podem ser públicos.

O que o assistente recebe passa a fazer parte da conversa, e a empresa dele trata esses dados, e o que você digita, pelos próprios termos e pela própria política de privacidade. O site recebe só os filtros da consulta e não os guarda no banco de dados.

A consulta não tem senha: enquanto está ligada, qualquer pessoa que saiba o endereço consulta as mesmas informações. São as que o site já mostra.

## Desligar

Na tela **Agentes de IA**, toque em **Desligar acesso**. O endereço para de responder na hora. Retire também a conexão no assistente, para ele não tentar usá-la. O que ele já recebeu continua no histórico das conversas.

Esse botão vale só para as consultas ao seu site. Um marketplace que responde a assistentes de IA segue a autorização dada em **Portais e marketplaces**.

## Problemas comuns

| O que acontece | O que fazer |
| --- | --- |
| O assistente não consegue conectar | Abra o endereço no navegador, como no [passo 1](#1-ligue-a-consulta-no-painel). Ele começa por `https://`, termina em `/mcp` e não tem número de porta |
| Aparece "página não encontrada" (ou erro 404) | A consulta está desligada: ligue-a no painel. Se já está ligada, copie o endereço de novo |
| O assistente pede login ou abre uma página do seu site | A conexão foi criada com autenticação. Retire-a e crie de novo com **Sem login** ou **Sem autenticação** |
| Uma oferta não aparece | Confira se ela está publicada, disponível e marcada em **Ofertas** |
| Aparecem só algumas ofertas | Cada busca mostra no máximo 50. Peça algo mais específico: finalidade, tipo, bairro ou preço |
| A resposta não usa os seus imóveis | Ligue a conexão na conversa e diga o nome dela na pergunta |
| A resposta traz um preço antigo | O assistente pode repetir o que já leu na conversa. Abra uma conversa nova |
| Muitas perguntas seguidas dão erro | O endereço limita os pedidos. Espere alguns minutos e tente de novo |

Se o navegador abre o endereço e mesmo assim o assistente não conecta, a hospedagem pode estar bloqueando o acesso de programas ao site. Peça ao suporte dela para liberar o endereço `/mcp`.

Para quem desenvolve: o contrato das consultas está em [Consultas de agentes de IA](../api/agents/README.md).
