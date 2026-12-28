# ADR-028 — Postagem nas redes sociais por um integrador

- **Status:** Proposto · prova feita na issue #463 · ligação e guarda da chave implementadas na issue #464 · aprovação, envio e situação implementados na issue #465 · contrato público para outros serviços implementado na issue #466 · envio em duas etapas, troca de integrador e termos revistos na issue #468 · ligação do segundo integrador da lista implementada na issue #469 · envio em duas etapas implementado na issue #470
- **Data:** 2026-12-24 · revisto em 2026-12-26 e, na citação do nome, em 2026-12-28 ([ADR-029](adr-029-citacao-de-servicos-de-terceiros.md))
- **Deciders:** angelojrp (dono do produto): integrador escolhido pelo dono do site e aprovação no painel; detalhes marcados com *detalhe a confirmar* pelo agente autônomo, a confirmar na revisão do PR
- **Escopo:** backend
- **Relacionado:** [ADR-009](adr-009-wizard-de-instalacao.md) (adaptadores e nomes de provedores), [ADR-012](adr-012-exportacao-e-importacao-dos-dados.md), [ADR-016](adr-016-link-de-afiliado.md), [ADR-022](adr-022-avisos-no-celular.md), [ADR-025](adr-025-lista-publica-de-imobiliarias.md) (aceite preso à prévia), [ADR-029](adr-029-citacao-de-servicos-de-terceiros.md) (citação pelo nome), épico [#467](https://github.com/angelojrp/imobiliaria-aberta/issues/467), issue [#463](https://github.com/angelojrp/imobiliaria-aberta/issues/463), [blueprint-backend.yaml](../../architecture/blueprint/blueprint-backend.yaml)

---

## Contexto

A rede social só aceita postagens automáticas de um aplicativo que ela aprovou, com uma chave secreta. Um código aberto, instalado por cada corretor, não tem como levar essa chave.

Um **integrador** é um serviço que já tem o aplicativo aprovado. Ele liga a conta da rede social, guarda a autorização e publica o que recebe pela sua API.

### O que existe hoje (e por que não basta)

A tela Divulgar ([#172](https://github.com/angelojrp/imobiliaria-aberta/issues/172)) entrega a legenda e as imagens prontas. O corretor ainda baixa, copia e posta à mão.

### O que a prova mostrou

A prova da [#463](https://github.com/angelojrp/imobiliaria-aberta/issues/463) usou uma conta real num integrador e fotos fictícias. O registro completo está no PR. O que pesou na decisão:

- Uma chamada que pede a publicação imediata publicou três fotos com legenda em menos de um minuto, e a API devolveu o link.
- Repetir o pedido com o mesmo identificador não criou outra postagem. Essa proteção dura 24 horas.
- Aprovar dentro do integrador exige sair do painel e entrar em outro serviço. A API não informa o link de aprovação, então o aviso no celular não teria para onde levar o dono.
- A permissão que cria uma postagem também a publica. Não existe chave que só peça aprovação.

---

## Decisão

O site posta no Instagram por um **integrador contratado e escolhido pelo dono**. O dono aprova cada postagem **no painel do site**, e só então ela sai da instalação.

### 1. Uma interface, um adaptador por integrador

O painel fala com uma interface única, em `src/social/`. Cada integrador é um adaptador em `src/social/integrators/<id>/`, como no assistente de instalação ([ADR-009](adr-009-wizard-de-instalacao.md)). O adaptador sabe:

- conferir a chave e listar as contas ligadas;
- informar os limites da rede (quantidade, proporção e tamanho das fotos e tamanho da legenda);
- enviar as fotos e pedir a publicação sem duplicar;
- consultar a situação e o link da postagem.

O endereço da API fica fixo no adaptador, e as chamadas usam as proteções de rede de `src/net/safe-fetch.ts`. A exceção é o serviço compatível, que o dono informa pelo endereço ([item 8](#8-outro-serviço-compatível)).

### 2. Regras da lista

- **Requisitos iguais para todos:** aplicativo aprovado pela rede; API documentada em público; publicação de várias fotos com legenda; proteção contra duplicação, por um dos dois caminhos do [item 4](#4-envio-sem-duplicar); consulta da situação e do link; chave que o dono cria e revoga sozinho; preço, termos e política de privacidade públicos; termos que aceitem a chave do dono num programa de código aberto que ele instala.
- **Termos em dúvida:** o projeto pergunta ao integrador e pode desenvolver o adaptador enquanto espera. Nenhuma versão sai com ele antes de uma resposta que o permita. Se ela for negativa, o adaptador é retirado do código.
- **Ordem alfabética**, sem nenhum pré-selecionado nem marcado como recomendado.
- **Nenhum pagamento para aparecer**, e nenhum link de afiliado na aplicação instalada ([ADR-016](adr-016-link-de-afiliado.md)).
- A tela diz que a conta é do dono, com preço e termos do integrador.

**Onde o nome pode ser citado:** a regra é do [ADR-029](adr-029-citacao-de-servicos-de-terceiros.md), que substituiu a restrição deste item ao painel, ao adaptador e aos testes. O site do projeto e a documentação de uso podem citar o integrador conferido no sistema; ADRs, blueprints e handbooks continuam genéricos.

### 3. A aprovação acontece no painel

1. Na primeira publicação da oferta, ou pelo botão da tela Divulgar, o site prepara a postagem e a guarda **na própria instalação**, à espera do dono.
2. O aviso no celular ([ADR-022](adr-022-avisos-no-celular.md)) abre essa postagem no painel.
3. A tela mostra a conta, as fotos e a legenda como vão sair, com **Aprovar e postar** e **Dispensar**.
4. Depois do toque, o site envia tudo ao integrador, já para publicar na hora.

Só o dono aprova, com a permissão conferida no servidor.

**A aprovação vale para o que foi mostrado.** O formulário leva o resumo da prévia, como no aceite do [ADR-025](adr-025-lista-publica-de-imobiliarias.md). Se a oferta mudou nesse meio tempo, o site mostra a prévia nova e pede outra aprovação. *(detalhe a confirmar)*

**Nenhum outro caminho publica.** A função que chama o integrador exige uma aprovação gravada, e um teste garante isso.

**Quando a postagem é preparada.** A automática nasce só na primeira publicação da oferta, com o integrador já ligado. A oferta que já estava no ar, a que voltou ao ar e a importada usam o botão da tela Divulgar. O botão prepara outra postagem quando a última foi dispensada ou já saiu; nos outros casos, abre a que existe. *(detalhe a confirmar)*

**Quando o celular avisa.** Além da postagem à espera, o dono recebe um aviso quando ela não sai, fica não confirmada ou precisa de nova aprovação. A notificação leva só a situação e o título do imóvel. *(detalhe a confirmar)*

Não há calendário, agendamento, edição de postagem publicada nem revisão por várias pessoas.

### 4. Envio sem duplicar

- O site grava o identificador do pedido e o corpo exato **antes** de enviar. Toda nova tentativa repete os dois.
- O envio acontece depois da resposta ao dono, com novas tentativas depois de 1, 5, 15 e 60 minutos e, daí em diante, a cada 3 horas. *(detalhe a confirmar)*
- As tentativas automáticas param em 20 horas, antes de vencer a proteção do integrador, que dura 24. *(detalhe a confirmar)* Depois disso, a postagem fica como **não confirmada**: o painel pede ao dono que confira a rede social antes de tentar de novo.
- **Falhou** só quando é certo que nada saiu: a falha veio antes do pedido que publica, o integrador recusou a primeira tentativa ou informou que a rede social não publicou. Uma recusa numa tentativa repetida não diz o que houve com a anterior, então também vira **não confirmada**. *(detalhe a confirmar)*
- O anúncio é conferido de novo logo antes do pedido que publica. Se mudou desde a aprovação, nada é publicado, e a postagem volta a esperar o dono.
- **Tentar de novo** é outra aprovação, com a prévia atual e um identificador novo. Numa postagem não confirmada, o dono marca antes que conferiu a rede social. A conferência vale só para a tentativa que a tela mostrou: uma aba antiga não aprova, não dispensa nem dá como postada a tentativa seguinte. *(detalhe a confirmar)*
- **Dispensar** também encerra a que falhou e a não confirmada que o dono viu que não saiu. *(detalhe a confirmar)*
- Depois que o integrador informa que a postagem saiu, ela não volta a ficar em dúvida: se só o link faltar, o site o procura por alguns minutos e a dá como postada com ou sem ele.
- O site consulta a situação até a postagem sair ou falhar. O integrador não chama a instalação.
- O painel mostra quando a postagem saiu e o link, sem afirmar que ela continua no ar. Na prova, a API seguiu informando como publicada uma postagem que tinha acabado de ser apagada na rede social.
- Cada oferta tem uma postagem automática. Retirar e publicar de novo não cria outra.
- Se o anúncio sai do ar ou muda de preço depois de postado, o painel avisa, a cada vez, e leva à postagem na rede social. O site não altera nem apaga o que já foi postado.

**Dois caminhos contra a duplicação.** O integrador precisa oferecer um deles:

1. **Identificador do pedido:** repetir o pedido com o mesmo identificador devolve a mesma postagem. É o caminho descrito acima.
2. **Duas etapas** *(detalhes a confirmar)*: para o integrador que não aceita um identificador, mas recusa publicar duas vezes o mesmo rascunho.
   - Depois da aprovação, o site cria o rascunho, grava o id dele e só então pede a publicação desse id. Nenhum rascunho nasce antes da aprovação.
   - Se a resposta da criação se perder, o site cria outro rascunho. O primeiro pode sobrar na conta do dono, sem ficar público.
   - O pedido de publicação é registrado antes de sair, como sem resposta. Assim, uma queda do processo no meio também leva à consulta, e não a outro pedido.
   - Se a resposta da publicação se perder, o site consulta a situação antes de repetir, e só repete o pedido do mesmo id enquanto ele ainda for rascunho. O anúncio também é conferido de novo antes de cada pedido. Se ele mudou e nenhum pedido saiu, a postagem volta a esperar o dono. Se um pedido já saiu sem resposta, ela fica não confirmada, porque a situação pode demorar a mudar e outra aprovação criaria outra postagem.
   - Um pedido que o integrador aceitou nunca é repetido. Se a postagem continuar como rascunho depois de algumas consultas, ela fica não confirmada.
   - A recusa de uma repetição não prova que a postagem saiu. Quem diz isso é a consulta da situação.
   - Uma postagem que o integrador deu como não publicada não é reenviada pelo mesmo id. **Tentar de novo** cria outro rascunho, com outra aprovação.
   - O prazo de 20 horas e a situação **não confirmada** valem do mesmo jeito.

**Limite do plano.** Quando o integrador responde que o limite de pedidos ou de postagens acabou, a tela diz isso, e o site tenta de novo nos mesmos prazos. No fim deles, a postagem falha ou, se o pedido de publicação já tinha saído, fica não confirmada. As consultas da situação têm intervalos crescentes e param depois de dez, para caber num plano gratuito. *(detalhe a confirmar)*

### 5. Guarda da chave

- Cifrada com `encryptSecret`, como a senha do e-mail de envio ([ADR-003](adr-003-autenticacao-do-painel.md)), em campo só de escrita. Nunca volta à tela nem vai para o log.
- A tela pede só as permissões necessárias: ler os projetos, as contas e as postagens, enviar fotos e criar postagens.
- A chave é conferida no integrador antes de ser gravada, só com leituras. A permissão de criar postagens não tem leitura que a prove, então a falta dela só aparece na primeira postagem. *(detalhe a confirmar)*
- Quando o integrador diz que a conta é pessoal ou que a bloqueou, a escolha do Instagram a mostra sem deixar marcar, com o motivo. A conta escolhida que passa a um desses casos vira aviso, como a que perdeu a autorização. *(detalhe a confirmar)*
- A situação da chave e da conta é conferida quando o dono abre a tela e uma vez por dia, depois de um acesso ao painel. Se uma delas deixar de valer, a tela e o Início do dono avisam, com o link para resolver no integrador. Integrador fora do ar não muda a situação. *(detalhe a confirmar)*
- Se o integrador só cria chaves com vencimento, o roteiro indica o prazo mais longo e explica como trocar a chave. A chave vencida aparece como a que deixou de valer. *(detalhe a confirmar)*
- Desligar apaga a chave da instalação, e a tela lembra de revogá-la também no integrador.
- Não entra na exportação ([ADR-012](adr-012-exportacao-e-importacao-dos-dados.md)).

### 6. O que sai da instalação

Só depois da aprovação, e só para o integrador escolhido:

- as fotos do anúncio, enviadas como arquivo;
- a legenda da tela Divulgar, que parte só de `PublicListing` e respeita a localização pública do anúncio;
- o link curto do anúncio, com a origem `ig`.

**Nunca saem** dados de interessados, proprietários ou clientes, a referência interna nem as coordenadas.

As fotos são ajustadas aos limites da rede antes do envio: até 10, com até 1080 px de largura e todas na proporção da primeira, que é como a rede social mostra várias fotos. A proporção sai de uma lista fechada (perto de 4:5, 1:1, 4:3, 3:2, 16:9 e 1,9:1), a mais próxima da primeira foto dentro dos limites, e o recorte é central. A prévia mostra os mesmos arquivos que serão enviados. *(detalhe a confirmar)* O tamanho da legenda é contado como o integrador conta, porque quebras de linha e emojis podem valer mais de um caractere. No site de demonstração ([ADR-017](adr-017-site-de-demonstracao.md)), nada é enviado.

### 7. Restrições de termos e dados

Lidas na prova para o primeiro integrador e válidas como aviso para qualquer um. A tela de ligação resume estes pontos e leva aos documentos dele:

- A conta e o contrato são do dono. O integrador pode suspender a conta e mudar os termos.
- Os dados podem ser guardados fora do Brasil, por fornecedores do integrador.
- Cancelar a assinatura pode não apagar o que já foi enviado, que pode ficar guardado por anos. O dono pede a exclusão ao integrador.
- Se a chave vazar, o dono a revoga no integrador e o avisa. Os termos podem dar um prazo curto para o aviso.
- Desligar no painel não apaga postagens já publicadas.

Outras restrições valem para o projeto, ao escrever um adaptador:

- O código é próprio e tem só o necessário para as chamadas. Esquema, documentação, exemplos, SDK e respostas reais da API do integrador não entram no repositório sem uma licença que o permita.
- O nome do integrador aparece em texto, sem logotipo nem sugestão de parceria.
- O resultado de uma prova só é publicado se os termos deixarem.

### 8. Outro serviço compatível

Qualquer empresa pode oferecer um integrador sem esperar uma versão do projeto. Ela segue o [contrato público](../api/social-integrator/README.md), e o dono a liga por **Outro serviço compatível**, fora da lista. *(detalhes a confirmar)*

- **Contrato:** o serviço se apresenta em `/.well-known/imobiliaria-aberta-social-integrator`, na origem que o dono digita, e responde a quatro recursos: contas, fotos, postagens e situação. O adaptador `compatible` serve a todos.
- **Autorização pela chave**, como nos outros. Um fluxo OAuth custaria mais a quem implementa e não mudaria o que o serviço pode fazer.
- **Antes de ligar**, a tela mostra o endereço, o que será enviado, os termos e a política de privacidade, e diz que o projeto não avaliou o serviço. O formulário leva o resumo dessa apresentação: se ela mudou, o dono confere de novo.
- **A chave só vai para a origem mostrada.** A API precisa estar nela. Valem as proteções das outras conexões: só `https`, sem redirecionamento e sem endereço interno.
- **Cada origem é um integrador.** A aprovação dada para um serviço não vale para outro.
- **O histórico fica.** Cada postagem guarda o nome do integrador que a recebeu, e trocar ou desligar não apaga nenhuma. A que estava a caminho não sai pelo novo sem outra aprovação.
- **Verificador:** quem oferece o serviço roda um comando da imagem oficial, que faz os mesmos pedidos do site.
- Os requisitos do item 2 são da lista. No serviço compatível, quem os confere é o dono. O projeto não o recomenda e só o cita se ele for conferido e entrar pela regra do [ADR-029](adr-029-citacao-de-servicos-de-terceiros.md#4-como-um-serviço-entra).

### 9. Troca de integrador com postagens pendentes

Há um integrador ligado por vez. Trocar apaga a chave anterior, e nenhuma postagem passa para o novo sem o dono aprovar:

| Postagem | O que acontece |
| --- | --- |
| À espera do dono | Continua à espera, com a prévia do integrador novo |
| Aprovada, sem pedido de publicação enviado | Não sai. O dono aprova de novo |
| Com pedido de publicação enviado, sem confirmação | Fica **não confirmada**, porque o site perde a chave que a consultaria |
| Postada, dispensada ou falhou | Fica no histórico, com o nome do integrador que a recebeu |

Um rascunho criado no integrador anterior e ainda não publicado fica lá, sem ficar público. A tela de troca avisa. *(detalhe a confirmar)*

---

## Alternativas consideradas

### A — Aplicativo próprio na rede social, por instalação — *rejeitada porque* cada corretor teria de criar o aplicativo, passar pela revisão da rede e guardar a chave secreta.

### B — Gestão completa das postagens no painel — *rejeitada porque* calendário, agendamento e edição já existem nos integradores, e refazê-los custaria muito para pouco ganho. O painel só mostra, aprova ou dispensa.

### C — Aprovação dentro do integrador — *rejeitada porque* pede outra conta aberta e mais passos a cada imóvel. Funciona para agências, que aprovam em lote com clientes, e não para quem aprova o próprio anúncio. O link de aprovação também não vem pela API.

### D — Enviar ao integrador antes da aprovação e publicar depois do toque — *rejeitada porque* tira fotos e legenda da instalação sem aprovação, deixa rascunhos esquecidos no integrador e pede mais permissões na chave.

### E — Agendar com publicação condicionada à aprovação — *rejeitada porque* mantém os passos da alternativa C e ainda impõe uma antecedência mínima, de duas horas no integrador da prova.

### F — Postar sem aprovação — *rejeitada porque* um erro no anúncio iria a público na conta do dono sem ninguém conferir.

### G — Autorização por OAuth, em vez da chave do dono — *rejeitada porque* cada instalação tem o próprio domínio, e o aplicativo registrado no integrador aceita poucos endereços de retorno. Seria preciso um servidor central do projeto no meio da ligação.

---

## Consequências

### Positivas

- O dono aprova com um toque, no painel que já usa.
- Nada sai da instalação sem aprovação, e o projeto não guarda aplicativo nem chave de rede social.
- Trocar de integrador não muda a tela de aprovação.

### Negativas / trade-offs

- A garantia de que nada é postado sem aprovação depende do código da instalação, porque a chave permite publicar.
- O dono paga a assinatura do integrador e precisa de uma conta comercial ou de criador de conteúdo no Instagram. Conta pessoal não serve, e a tela de ligação avisa disso antes de começar.
- Quem quiser escolher o horário precisa aprovar na hora certa ou agendar direto no integrador.
- O envio em duas etapas pode deixar um rascunho esquecido na conta do dono, e pede um passo a mais na interface dos adaptadores.
- Uma chave com vencimento obriga o dono a trocá-la de tempos em tempos.
- Um integrador novo na lista pede um adaptador. Fora dela, o contrato público dispensa a mudança no código, mas o projeto precisa manter as versões dele.
- No serviço compatível, o projeto não confere quem recebe a chave. A tela avisa, e a escolha é do dono.

---

## Plano de execução

- [#464](https://github.com/angelojrp/imobiliaria-aberta/issues/464): interface, primeiro adaptador, tela de ligação e guarda da chave.
- [#465](https://github.com/angelojrp/imobiliaria-aberta/issues/465): postagem à espera de aprovação, tela de aprovação, aviso no celular, envio, situação e [guia de privacidade](../guides/privacy.md).
- [#466](https://github.com/angelojrp/imobiliaria-aberta/issues/466): [contrato público](../api/social-integrator/README.md) para outros serviços, com o verificador.
- [#468](https://github.com/angelojrp/imobiliaria-aberta/issues/468): esta revisão, para um segundo integrador na lista.
- [#469](https://github.com/angelojrp/imobiliaria-aberta/issues/469) (ligação) e [#470](https://github.com/angelojrp/imobiliaria-aberta/issues/470) (envio em duas etapas): **seguem, com uma condição.** O desenvolvimento segue no repositório, mas nenhuma versão é lançada com o adaptador antes de o integrador responder às dúvidas sobre os termos. Se a resposta não permitir, o adaptador é retirado, e as duas são encerradas.

O blueprint registra as regras em `social_posting`. Cada issue atualiza o status ao implementar.

---

## Riscos

- **O integrador muda a API ou sai do ar.** O painel e a publicação do anúncio não dependem dele. A falha aparece na postagem, com **Tentar de novo**, e a tela Divulgar continua funcionando.
- **Endereço falso de um serviço compatível.** O dono é enganado e cola a chave num endereço que não é o do serviço dele. Mitigação: a tela mostra o endereço antes do nome, avisa que o projeto não avaliou o serviço, e o endereço nunca vem de um link, só do que o dono digita.
- **Chave vazada.** Permite postar na conta do dono. Mitigação: chave cifrada, com as permissões mínimas, e revogação explicada na tela.
- **Postagem duplicada depois de uma falha longa.** Mitigação: estado não confirmado, sem reenvio automático (item 4).
- **Anúncio que mudou depois de postado.** O painel avisa o dono, que corrige ou apaga a postagem na rede social.
