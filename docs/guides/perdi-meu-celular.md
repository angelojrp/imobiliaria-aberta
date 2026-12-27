# Perdi meu celular

Os imóveis, os contatos e as fotos não ficam no celular: ficam no seu site. O que o aparelho guarda é a **entrada no painel**, pela passkey (a digital, o rosto ou o PIN) e pela sessão que ficou aberta. Este guia mostra como voltar a entrar e como fechar o acesso do aparelho perdido.

Siga o primeiro caso que serve para você:

1. [Tenho outro aparelho que entra no painel](#tenho-outro-aparelho-que-entra-no-painel)
2. [Recebo o link de acesso por e-mail](#recebo-o-link-de-acesso-por-e-mail)
3. [Não tenho nenhum dos dois](#não-tenho-nenhum-dos-dois)

## Tenho outro aparelho que entra no painel

Vale para um computador ou outro celular em que o painel já está aberto, ou que já tem a passkey cadastrada.

1. Abra o painel nele. Se pedir a entrada, use **Entrar com passkey**.
2. Se o painel já estava aberto nele, **não saia**. Antes, abra **Minha conta** e, se este aparelho ainda não tem passkey, toque em **Cadastrar passkey neste aparelho**.
3. [Feche o acesso do celular perdido](#depois-de-entrar-feche-o-acesso-do-celular-perdido).

**Se o cadastro pedir para sair e entrar de novo.** Isso acontece quando a entrada tem mais de 1 dia. Só saia depois de garantir a volta: o dono do site [configura o e-mail de envio](installation.md#e-mail-de-envio-opcional), em **Painel › Configurações › E-mails e avisos** (quem não é o dono pede a ele). Com o e-mail funcionando, saia, [entre pelo link](#recebo-o-link-de-acesso-por-e-mail) e cadastre a passkey.

**Celular novo com a mesma conta.** Muitas passkeys são guardadas na conta do próprio aparelho (a conta Apple ou Google, ou um gerenciador de senhas). Em **Minha conta**, elas aparecem como **sincronizadas**. Se a sua é assim, entre com essa mesma conta no celular novo, abra o painel e toque em **Entrar com passkey**.

**Conta Google vinculada.** Se você vinculou a sua conta Google (ou outra conta oferecida pelo site) em **Minha conta**, toque em **Entrar com Google** na tela de entrada, em qualquer aparelho.

## Recebo o link de acesso por e-mail

Vale quando o e-mail de envio do site está configurado.

1. Em qualquer aparelho, abra o endereço do site seguido de `/entrar`.
2. Em **Receber link por e-mail**, digite o e-mail com que você usa o painel e toque em **Enviar link**.
3. Abra o e-mail e toque no link, ou digite na tela o código de 8 números. Eles valem por 15 minutos e uma vez só. Se não chegar, procure na caixa de spam.
4. Depois de entrar, cadastre a passkey do aparelho novo em **Minha conta › Cadastrar passkey neste aparelho**.
5. [Feche o acesso do celular perdido](#depois-de-entrar-feche-o-acesso-do-celular-perdido).

A tela mostra a mesma resposta para qualquer e-mail: ela não diz quem tem acesso ao painel.

## Não tenho nenhum dos dois

Sem outro aparelho e sem o link por e-mail, a tela de entrada não resolve. O caminho depende de quem você é.

### Sou assistente ou corretor

Fale com o dono do site. Ele entra no painel e [configura o e-mail de envio](installation.md#e-mail-de-envio-opcional), em **Painel › Configurações › E-mails e avisos**. Depois, siga [Recebo o link de acesso por e-mail](#recebo-o-link-de-acesso-por-e-mail).

### Sou o dono do site

Chame quem tem acesso à hospedagem do site: a pessoa que instalou ou que cuida do servidor. Mostre a ela o procedimento que corresponde à instalação:

- **Servidor próprio (Docker):** gerar um [link de acesso do dono no servidor](docker.md#mudar-de-hospedagem), com o comando `owner-link.js`. O link vale por 15 minutos e uma vez só.
- **Hospedagem compartilhada:** configurar o e-mail de envio pelas [variáveis `SMTP_*`](installation.md#variáveis-opcionais) na hospedagem e reiniciar a aplicação. Depois, peça o link na tela de entrada.

Não envie o link de acesso, senhas nem o conteúdo dessas variáveis por mensagem a ninguém.

## Depois de entrar, feche o acesso do celular perdido

Em **Minha conta**:

1. Em **Suas sessões**, toque em **Encerrar** na sessão do celular perdido. Isso também encerra os avisos nele, e você continua no painel. **Sair de todas as sessões** encerra também a sessão deste aparelho: use só se você já consegue entrar de novo, com a passkey dele ou pelo link por e-mail.
2. Em **Suas passkeys**, toque em **Remover** na passkey dele, depois de conferir que você tem outra forma de entrar. Se ela for **sincronizada** e você vai usá-la no celular novo, mantenha, e proteja a conta em que ela fica guardada (troque a senha e apague o aparelho perdido por ela).

## Cadastrar outro aparelho

Faça isto **antes** de precisar: com duas formas de entrar, perder um aparelho não tira o seu acesso. O outro aparelho pode ser um computador ou o celular de reserva.

1. No outro aparelho, abra o endereço do site seguido de `/entrar`.
2. Entre no painel. Com o e-mail de envio configurado, peça o link por e-mail. Sem ele, toque em **Entrar com passkey**, escolha a opção de **usar um celular ou outro dispositivo** e leia o código QR com o celular que já tem a passkey. O nome da opção muda conforme o navegador, e os dois aparelhos precisam estar próximos, com o Bluetooth ligado.
3. No outro aparelho, abra **Minha conta**, dê um nome a ele (por exemplo, "Computador") e toque em **Cadastrar passkey neste aparelho**.

O dono do site também pode [configurar o e-mail de envio](installation.md#e-mail-de-envio-opcional): com ele, dá para pedir o link de acesso em qualquer aparelho.

## Se o site só entra com a conta de outro serviço

Em alguns sites, a tela de entrada mostra só um botão, como **Entrar com Google**. Nesse caso, entre com a mesma conta em outro aparelho e encerre a sessão do celular perdido em **Minha conta**. Se perdeu também o acesso à conta, recupere-a no próprio serviço ou fale com o dono do site.
