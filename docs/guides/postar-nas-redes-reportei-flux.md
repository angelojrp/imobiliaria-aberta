# Postar no Instagram pelo Reportei Flux

Do cadastro à primeira postagem. Você aprova cada postagem no painel do site, e o Reportei Flux publica no seu Instagram. Outros serviços estão na [lista de guias](postar-nas-redes.md).

**Conferência no sistema:** em 2026-12-27, na versão 0.16.0.

## Antes de começar

### Quanto custa

O projeto não cobra nada. O Reportei Flux **pode cobrar**, e **o valor é cobrado pelo serviço, não pelo projeto**. O período de teste já permite ligar o site. Depois dele, é preciso ter um plano ativo. Confira o [preço](https://reportei.com/flux/) antes de criar a conta.

### O que você precisa ter

- Um Instagram **comercial** ou de **criador de conteúdo**. Conta pessoal não serve. A troca é gratuita, nas configurações do aplicativo do Instagram.
- Um e-mail, para criar a conta. Quem já tem conta Reportei usa a mesma.
- A senha do **dono** do site. Só o dono liga o serviço e aprova as postagens.
- Pelo menos um imóvel **publicado no site, com foto**.

A conta no Reportei Flux é sua: valem os [termos](https://reportei.com/termos-de-servico/) e a [política de privacidade](https://reportei.com/politica-de-privacidade/) dele. Os dados podem ser guardados fora do Brasil.

## Ligar

Os nomes entre aspas são os das telas do Reportei Flux e podem mudar.

### 1. Crie a conta

Preencha o [cadastro](https://flux.reportei.com/signup). Quem já tem conta Reportei entra com o mesmo e-mail e senha.

### 2. Crie um projeto e ligue o Instagram

1. Em “Meus projetos”, toque em “Novo projeto”, dê um nome e toque em “Continuar”.
2. No cartão “Instagram Business”, toque em “Integrar” e escolha “Integrar via Instagram”. Essa opção dispensa a Página do Facebook.
3. Entre no Instagram, confira se o perfil é o da imobiliária e toque em “Permitir”.
4. Toque no perfil, confira se ele aparece como “Ativo” e toque em “Finalizar integrações”.
5. O serviço abre a criação de um post. Pode sair dessa tela.

### 3. Crie a chave

A chave é uma senha que deixa o site falar com o serviço. **Não a envie a ninguém.**

1. No menu da conta, abra “Configurações da empresa”, depois “API e MCP”, e toque em “Criar chave” ([abrir as chaves](https://flux.reportei.com/company/edit/api)).
2. As nove permissões já vêm marcadas. Desmarque “Ver as aprovações e os comentários”, “Alterar posts”, “Excluir posts” e “Criar aprovações”.
3. Ficam **só** estas cinco: “Ver os projetos da conta”, “Ver os posts e o calendário”, “Ver as contas conectadas”, “Criar posts” e “Enviar mídias”.
4. Confira se o botão diz “Autorizar 5 permissões” e toque nele.
5. Copie a chave na hora: **ela aparece uma única vez.** Ela começa com `flux_` e vale por um ano.

### 4. Cole a chave no painel

1. No painel do site, abra **Configurações → Redes sociais** e toque em **Reportei Flux**.
2. No fim da página, em **Cole a chave**, cole no campo **Chave do Reportei Flux**.
3. Toque em **Conferir e salvar**.

![Campo para colar a chave do Reportei Flux no painel, ainda vazio](images/postar-nas-redes/reportei-flux-chave.png)

O site guarda a chave cifrada e nunca mais a mostra.

### 5. Escolha o Instagram e teste

1. Na tela **Instagram do site**, escolha o perfil da imobiliária e toque em **Usar este Instagram**.
2. Em **Redes sociais**, a situação mostra **Ligado**. Toque em **Verificar agora**: deve aparecer **Situação conferida.**

Para ver a tela de aprovação **sem publicar nada**, prepare uma postagem como em [Postar](#postar) e toque em **Dispensar**.

A conferência da chave não testa a criação de postagens. Se faltar a permissão “Criar posts”, só a primeira postagem avisa.

## Postar

### Prepare a postagem

- Quando você toca em **Publicar no site** pela primeira vez numa oferta, com o serviço já ligado, o site prepara a postagem sozinho.
- Para um imóvel que já estava no ar, abra o imóvel, toque em **Divulgar** e, em **Postar no Instagram**, toque em **Preparar a postagem**.

Ela fica em **Início → Postagens no Instagram**, à sua espera. Nada saiu do site ainda.

### Confira e aprove

1. Toque em **Ver e aprovar**.
2. Em **Como vai sair**, confira o perfil, as fotos (até 10, recortadas como a primeira) e a legenda. Para mudar o texto ou as fotos, mude o anúncio.
3. Toque em **Aprovar e postar**. Para não postar, toque em **Dispensar**.

![Prévia da postagem, com as fotos, a legenda e o botão Aprovar e postar](images/postar-nas-redes/aprovar.jpg)

### Acompanhe

A postagem passa a **Enviando**. Pode fechar a página. Toque em **Atualizar a situação** até aparecer **Postada** e, então, em **Ver no Instagram**. O site não sabe se ela continua no ar depois: confira no Instagram.

Se o anúncio sair do ar ou mudar de preço, o painel avisa. O site não altera nem apaga o que já foi postado: faça isso no Instagram e toque em **Já corrigi ou apaguei**.

### Quando falha

Se o Reportei Flux não responder, o site tenta de novo sozinho, sem duplicar, por até 20 horas. O painel mostra a situação e o motivo:

| Situação | O que quer dizer | O que fazer |
| --- | --- | --- |
| **Falhou** | É certo que nada foi postado | Resolva o motivo mostrado e toque em **Tentar de novo** |
| **Não confirmada** | O site não sabe se saiu | **Abra o Instagram e procure a postagem.** Se ela está lá, toque em **A postagem saiu**. Se não está, marque **Conferi o Instagram, e a postagem não saiu.** e toque em **Tentar de novo**, ou toque em **Não saiu, e não vou tentar** |
| **Aguardando aprovação**, de novo | O anúncio ou o Instagram mudou depois que você aprovou, e nada foi postado | Confira a prévia nova e aprove |

Motivos mais comuns:

- **A chave deixou de valer** (venceu ou foi revogada): crie outra, como no passo 3, e cole em **Redes sociais**.
- **A chave não tem uma das permissões:** crie outra com as cinco.
- **A conta está sem plano ativo:** ative um plano no Reportei Flux.
- **O limite do plano acabou:** espere o limite renovar ou mude de plano.
- **O Reportei Flux recusou a postagem** ou **o Instagram não a aceitou:** abra o serviço e confira se o Instagram continua ligado e qual foi o motivo.
- **Uma das fotos não pôde ser enviada:** troque a foto do anúncio.

Se a tela mostrar **O site não consegue postar no Instagram**, siga o link do aviso: em geral, o perfil perdeu a autorização e precisa ser ligado de novo no serviço.

## Trocar ou desligar

**Trocar a chave ou o serviço:** em **Redes sociais**, na parte **Trocar**, escolha o serviço. A chave nova substitui a anterior.

**Desligar:** em **Redes sociais**, toque em **Desligar** e confirme. A chave é apagada do site na hora.

Nos dois casos, **revogue a chave antiga também no Reportei Flux**: em “API e MCP”, passe o mouse sobre a linha da chave, toque na lixeira e confirme em “Revogar token”. O ícone só aparece com o mouse em cima, então use um computador. Se a chave vazar, revogue-a e avise o serviço.

**O que fica no histórico:**

- As postagens feitas continuam no painel, na aba **Resumo** do imóvel, com a situação, a data, o link, a legenda e o nome do serviço.
- Uma que esperava a sua aprovação continua à espera.
- Numa troca, uma aprovada que ainda não tinha sido enviada pede outra aprovação. Uma enviada sem confirmação fica **Não confirmada**.
- Nada é apagado do Instagram. Cancelar a assinatura pode não apagar o que já foi enviado ao serviço: peça a exclusão a ele.

## O que é enviado ao Reportei Flux

- **Ao ligar, ao abrir a tela e uma vez por dia:** a chave, para conferir se ela vale e ler os projetos e os perfis do Instagram ligados.
- **Em cada postagem que você aprovar:** as fotos do anúncio e a legenda, com o link do anúncio e, se preenchidos, o nome e o CRECI.
- **Nunca:** dados de interessados, clientes ou proprietários, a referência interna nem as coordenadas do imóvel.

Veja também [O que a instalação busca e envia](privacy.md#integrador-de-redes-sociais).
