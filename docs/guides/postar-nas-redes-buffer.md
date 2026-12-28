# Postar no Instagram pelo Buffer

Do cadastro à primeira postagem. Você aprova cada postagem no painel do site, e o Buffer publica no seu Instagram. Outros serviços estão na [lista de guias](postar-nas-redes.md).

**Conferência no sistema:** em 2026-12-27, na versão 0.17.0 (antes do lançamento).

## Antes de começar

### Quanto custa

O projeto não cobra nada. O Buffer **pode cobrar**, e **o valor é cobrado pelo serviço, não pelo projeto**. Há um plano gratuito, com limite de canais e de pedidos que o site pode fazer. Confira os [planos e preços](https://buffer.com/pricing) antes de criar a conta.

### O que você precisa ter

- Um Instagram **comercial** ou de **criador de conteúdo**. Numa conta pessoal, o Buffer só manda um lembrete no celular, e o site não consegue postar. A troca é gratuita, nas configurações do aplicativo do Instagram.
- Um e-mail, para criar a conta no Buffer.
- A senha do **dono** do site. Só o dono liga o serviço e aprova as postagens.
- Pelo menos um imóvel **publicado no site, com foto**.

A conta no Buffer é sua: valem os [termos](https://buffer.com/legal) e a [política de privacidade](https://buffer.com/legal#privacy-policy) dele. Os dados podem ser guardados fora do Brasil.

## Ligar

Os nomes entre aspas são os das telas do Buffer, que estão em inglês e podem mudar.

### 1. Crie a conta

Cadastre-se no [Buffer](https://publish.buffer.com) com o seu e-mail e confirme o endereço pela mensagem que chega.

### 2. Ligue o Instagram no Buffer

1. Na sua conta, ligue um canal novo e escolha o Instagram.
2. Entre com o perfil da imobiliária e autorize.

### 3. Crie a chave

A chave é uma senha que deixa o site falar com o Buffer. **Não a envie a ninguém.**

1. Abra “Settings”, depois “API”. Em “Personal Access”, toque em “+ New Key” ([abrir as chaves](https://publish.buffer.com/settings/api)).
2. Dê um nome, como “Site da imobiliária”.
3. Marque **só** estas quatro permissões e desmarque as outras: `account:read`, `posts:read`, `posts:write` e `assets:write`.
4. Na validade, escolha **1 ano**.
5. Copie a chave na hora: **ela aparece uma única vez.**

Se a conta não deixar criar mais uma chave, gere de novo a que existe. A anterior para de valer.

### 4. Cole a chave no painel

1. No painel do site, abra **Configurações → Redes sociais** e toque em **Buffer**.
2. No fim da página, em **Cole a chave**, cole no campo **Chave do Buffer**.
3. Toque em **Conferir e salvar**.

![Campo para colar a chave do Buffer no painel, ainda vazio](images/postar-nas-redes/buffer-chave.png)

O site guarda a chave cifrada e nunca mais a mostra.

### 5. Escolha o Instagram e teste

1. Na tela **Instagram do site**, escolha o perfil da imobiliária e toque em **Usar este Instagram**.
2. Em **Redes sociais**, a situação mostra **Ligado**. Toque em **Verificar agora**: deve aparecer **Situação conferida.**

Para ver a tela de aprovação **sem publicar nada**, prepare uma postagem como em [Postar](#postar) e toque em **Dispensar**.

A conferência da chave não testa o envio de fotos nem a criação de postagens. Se faltar uma dessas duas permissões, só a primeira postagem avisa.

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

Se o Buffer não responder, o site tenta de novo sozinho, sem duplicar, por até 20 horas. O painel mostra a situação e o motivo:

| Situação | O que quer dizer | O que fazer |
| --- | --- | --- |
| **Falhou** | É certo que nada foi postado | Resolva o motivo mostrado e toque em **Tentar de novo** |
| **Não confirmada** | O site não sabe se saiu | **Abra o Instagram e procure a postagem.** Se ela está lá, toque em **A postagem saiu**. Se não está, marque **Conferi o Instagram, e a postagem não saiu.** e toque em **Tentar de novo**, ou toque em **Não saiu, e não vou tentar** |
| **Aguardando aprovação**, de novo | O anúncio ou o Instagram mudou depois que você aprovou, e nada foi postado | Confira a prévia nova e aprove |

Motivos mais comuns:

- **A chave deixou de valer** (venceu ou foi revogada): crie outra, como no passo 3, e cole em **Redes sociais**.
- **A chave não tem uma das permissões:** crie outra com as quatro.
- **O limite do plano acabou:** espere o limite renovar ou mude de plano no Buffer.
- **O Buffer recusou a postagem** ou **o Instagram não a aceitou:** abra o Buffer e confira se o Instagram continua ligado e qual foi o motivo.
- **Uma das fotos não pôde ser enviada:** troque a foto do anúncio.

Se a tela mostrar **O site não consegue postar no Instagram**, siga o link do aviso: o perfil perdeu a autorização, foi desligado no Buffer, virou conta pessoal ou está bloqueado pelo limite de canais do plano.

Se a internet cair no meio de um envio, um rascunho pode sobrar no Buffer. Ele não é publicado, e você pode apagá-lo lá.

## Trocar ou desligar

**Trocar a chave ou o serviço:** em **Redes sociais**, na parte **Trocar**, escolha o serviço. A chave nova substitui a anterior.

**Desligar:** em **Redes sociais**, toque em **Desligar** e confirme. A chave é apagada do site na hora.

Nos dois casos, **apague a chave antiga também no Buffer**, na tela das chaves. Se a chave vazar, apague-a e avise o Buffer: os termos dele dão 24 horas.

**O que fica no histórico:**

- As postagens feitas continuam no painel, na aba **Resumo** do imóvel, com a situação, a data, o link, a legenda e o nome do serviço.
- Uma que esperava a sua aprovação continua à espera.
- Numa troca, uma aprovada que ainda não tinha sido enviada pede outra aprovação. Uma enviada sem confirmação fica **Não confirmada**.
- Nada é apagado do Instagram. Cancelar a assinatura pode não apagar o que já foi enviado ao Buffer: peça a exclusão a ele.

## O que é enviado ao Buffer

- **Ao ligar, ao abrir a tela e uma vez por dia:** a chave, para conferir se ela vale e ler os perfis do Instagram ligados.
- **Em cada postagem que você aprovar:** as fotos do anúncio e a legenda, com o link do anúncio e, se preenchidos, o nome e o CRECI.
- **Nunca:** dados de interessados, clientes ou proprietários, a referência interna nem as coordenadas do imóvel.

Veja também [O que a instalação busca e envia](privacy.md#integrador-de-redes-sociais).
