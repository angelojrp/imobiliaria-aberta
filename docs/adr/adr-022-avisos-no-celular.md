# ADR-022 — Avisos no celular pela notificação do navegador

- **Status:** Proposto · implementado na issue [#234](https://github.com/angelojrp/imobiliaria-aberta/issues/234) · conferência em Android e iPhone reais pendente · lembrete de tarefa e tela para o assistente na issue #499
- **Data:** 2026-12-10
- **Deciders:** angelojrp (dono do produto)
- **Escopo:** backend
- **Relacionado:** [ADR-021](adr-021-painel-instalavel.md), [ADR-011](adr-011-dados-pessoais-de-terceiros.md#emenda--aviso-de-contato-novo-a-quem-atende-232), [ADR-005](adr-005-licenca-do-projeto.md), [ADR-012](adr-012-exportacao-e-importacao-dos-dados.md), [ADR-003](adr-003-autenticacao-do-painel.md), issue [#234](https://github.com/angelojrp/imobiliaria-aberta/issues/234), [blueprint-backend.yaml](../../architecture/blueprint/blueprint-backend.yaml), [guia do painel no celular](../guides/painel-no-celular.md#avisos-no-celular)

---

## Contexto

Quem atende recebe um e-mail quando chega um pedido pelo site ([#232](adr-011-dados-pessoais-de-terceiros.md#emenda--aviso-de-contato-novo-a-quem-atende-232)), mas muitos corretores não acompanham o e-mail durante o dia. O navegador sabe mostrar uma notificação na tela do celular mesmo com o site fechado (Web Push), sem aplicativo de loja, e o painel já é instalável ([ADR-021](adr-021-painel-instalavel.md)), que é a condição para isso no iPhone.

O Web Push tem três partes que não existiam no projeto:

- **Um terceiro no caminho.** A mensagem não vai direto ao aparelho: o servidor a entrega ao serviço de notificação do fabricante do navegador, que a repassa.
- **Um endereço informado pelo navegador.** Cada aparelho tem um endereço nesse serviço, e é o navegador de quem está no painel que o informa ao servidor. O servidor faz uma requisição a esse endereço a cada aviso.
- **Criptografia de protocolo.** O servidor se identifica com um par de chaves próprio (VAPID, [RFC 8292](https://www.rfc-editor.org/rfc/rfc8292)) e cifra cada mensagem para o aparelho ([RFC 8291](https://www.rfc-editor.org/rfc/rfc8291)).

### O que existe hoje (e por que não basta)

O aviso por e-mail depende do e-mail de envio configurado e de a pessoa abrir a caixa de entrada. O service worker do painel só mostra o aviso de sem conexão.

---

## Decisão

### 1. Mesmo aviso, outro canal

A notificação sai para as mesmas pessoas e no mesmo momento do e-mail da #232: pedido novo (o repetido não avisa), depois da resposta ao visitante, para a pessoa atribuída com acesso ao painel ou, sem ela, para os donos. O assistente não recebe este aviso.

Os dois canais são independentes. A notificação sai mesmo sem e-mail de envio configurado e mesmo para quem desligou o e-mail; a falha de um não impede o outro, e nenhuma falha impede a gravação do pedido.

Não há preferência por pessoa para a notificação: ela é ligada **por aparelho**, pelo botão "Receber avisos neste celular", e desligada removendo o aparelho.

**Outros avisos no mesmo canal.** Depois da #234, os mesmos aparelhos passaram a receber também o aviso da postagem nas redes ([ADR-028](adr-028-postagem-nas-redes-por-integrador.md), só o dono) e o de imóvel compatível com as demandas ([ADR-013 §6](adr-013-demandas-de-compra-ou-aluguel.md#6-imóvel-compatível-492), #492): a contagem e o título do anúncio, sem dado de cliente, a quem cadastrou a demanda. Também sem preferência própria.

**Lembrete de tarefa (#499).** Os mesmos aparelhos recebem o lembrete das tarefas de cada pessoa, com o horário, o tipo do registro e o título do imóvel, nunca o texto da tarefa nem dado do cliente ([ADR-011](adr-011-dados-pessoais-de-terceiros.md#emenda--tarefas-do-atendimento-499)). Ele não sai com um pedido, e sim no primeiro acesso ao site depois da hora marcada. Como o assistente também tem tarefas, a tela "Avisos no celular" passou a valer para todos os papéis; até a #499, ela não existia para ele. O assistente recebe só os lembretes das tarefas dele e os avisos das demandas que cadastrou.

### 2. Serviços de notificação aceitos

O endereço do aparelho só é aceito, e só recebe requisição, se for `https`, na porta padrão, sem usuário e senha, e de um destes serviços:

| Serviço | Endereço | Navegadores |
| --- | --- | --- |
| Firebase Cloud Messaging | `fcm.googleapis.com` | Chrome, Edge no Android, Samsung Internet, Opera, Brave |
| Mozilla Push Service | `*.push.services.mozilla.com` | Firefox |
| Apple Push Notification service | `*.push.apple.com` | Safari e o painel instalado no iPhone |
| Windows Push Notification Services | `*.notify.windows.com` | Edge no Windows |

A lista fica em `src/push/endpoints.ts` e compara o nome inteiro ou um subdomínio, nunca um trecho. Sem ela, qualquer pessoa com acesso ao painel levaria o servidor a chamar o endereço que quisesse, inclusive da rede interna da hospedagem. O envio ainda passa pelas proteções de rede da [#337](../../src/net/safe-fetch.ts): IP conferido na própria conexão, sem redirecionamento, com tempo-limite.

Navegador com outro serviço não ativa os avisos; a tela diz o motivo. Acrescentar um serviço é uma linha nessa lista, com teste.

### 3. O que sai do servidor

Para cada aviso, o serviço de notificação recebe:

- **A mensagem cifrada para o aparelho.** O serviço a entrega sem conseguir ler. Dentro dela vão só o título ("Novo pedido de visita"), uma linha com o título do imóvel e o bairro que o anúncio mostra, e o caminho da página do contato no painel.
- **O endereço do site**, como identificação de quem envia (campo `sub` do VAPID). Nenhum e-mail de pessoa é enviado.
- **O tempo de guarda** (24 horas, para o aparelho sem rede) e a urgência.

A mensagem aparece na tela bloqueada, fora do controle de acesso do painel. Por isso segue a regra do aviso por e-mail ([ADR-011](adr-011-dados-pessoais-de-terceiros.md#emenda--aviso-de-contato-novo-a-quem-atende-232)) e leva ainda menos: nunca nome, telefone, e-mail, mensagem, bairro digitado ou outro texto de quem pediu. O bairro só entra quando a precisão pública do anúncio o mostra. No pedido do proprietário, vão o tipo do imóvel e a finalidade, de listas fechadas. O toque abre o contato no painel, que pede login. Um teste-sentinela decifra a mensagem enviada e confere a ausência dos dados do interessado.

### 4. Chaves

- **Chaves de envio do site.** Cada instalação gera o próprio par P-256 na primeira vez que alguém abre a tela "Avisos no celular", o que cobre também os sites instalados antes desta versão. Fica numa linha de `app_settings`: a pública vai para o navegador; a privada é cifrada com `encryptSecret` (AES-256-GCM, chave derivada do `AUTH_SECRET`). Não há variável nova de configuração.
- **Chaves do aparelho.** O navegador entrega uma chave pública e um segredo de autenticação. O segredo fica cifrado do mesmo jeito.
- **Fora da exportação.** As chaves de envio e os aparelhos não entram no pacote do [ADR-012](adr-012-exportacao-e-importacao-dos-dados.md): valem só para esta instalação e este endereço.
- **Troca do endereço ou do `AUTH_SECRET`.** A inscrição de um aparelho vale para o par de chaves e para o endereço do site em que foi feita. Se o endereço mudar, ou se a chave privada deixar de abrir, o site gera outro par e apaga os aparelhos: cada pessoa ativa os avisos de novo. A tela avisa sobre a troca de endereço.

### 5. Aparelho preso à sessão

Um aparelho é a inscrição do navegador ligada à sessão do painel em que a pessoa a ativou (tabela `push_subscriptions`, com chave estrangeira em cascata para `sessions` e `users`). Uma sessão tem no máximo um aparelho, e um endereço de aparelho tem uma linha só.

- **Sair da conta** naquele aparelho, **encerrar a sessão** dele (a própria pessoa, em Minha conta, ou o dono, em Usuários) e **remover o acesso** apagam o aparelho no banco, sem depender do navegador.
- **A sessão que só venceu por falta de uso não encerra os avisos.** A sessão do painel dura 7 dias sem uso; se o aviso parasse junto, o corretor que passasse uma semana sem abrir o painel deixaria de ser avisado sem perceber. A notificação não leva dado pessoal e o toque pede login.
- **Entrar de novo** no mesmo aparelho: o painel confere com o servidor a inscrição que o navegador já tem e a liga à sessão nova. Essa conferência nunca ativa um aparelho: só religa o que já era da mesma pessoa. Se o aparelho era de outra pessoa, a linha sai.
- Cada pessoa vê seus aparelhos, envia um aviso de teste e remove qualquer um deles, de qualquer aparelho. Até 10 aparelhos por pessoa.
- O aparelho que o serviço de notificação informa como inativo (respostas 404 e 410) é apagado.

### 6. Criptografia com o módulo do Node, sem biblioteca

A biblioteca usual para Web Push é distribuída sob a MPL-2.0, que o [ADR-005](adr-005-licenca-do-projeto.md) só aceita em ferramenta de desenvolvimento. O VAPID e a cifra `aes128gcm` são implementados em `src/push/webpush.ts` com o módulo `crypto` do Node (ECDH e ECDSA em P-256, HKDF, AES-128-GCM), sem dependência nova.

Os testes reproduzem byte a byte o exemplo do Apêndice A da RFC 8291 e conferem o JWT com o exemplo da RFC 8292 (§2.4). Um aparelho de teste decifra cada mensagem enviada, como o navegador faria.

### 7. Service worker

O service worker do painel ([ADR-021 §3](adr-021-painel-instalavel.md#3-service-worker-sem-dados)) ganha dois tratadores: ao receber a mensagem, mostra a notificação; no toque, abre a página indicada. Ele continua sem guardar nada e sem buscar nada na rede por conta do aviso. O caminho aberto pelo toque só pode ser uma página de `/painel` deste site.

### 8. Sem fila

Cada aviso é uma tentativa por aparelho, depois da resposta, como os e-mails. O serviço de notificação guarda a mensagem enquanto o aparelho está sem rede. Uma falha registra só o status ou o código, nunca o endereço do aparelho.

---

## Alternativas consideradas

### A — Biblioteca de Web Push (MPL-2.0) — *rejeitada porque* exigiria uma exceção ao ADR-005 numa dependência de produção, para um protocolo estável que cabe em poucas funções do módulo `crypto`.

### B — Serviço de envio de terceiros (SDK de notificações) — *rejeitada porque* põe uma conta e um intermediário a mais entre o site e o corretor, contra a instalação individual ([ADR-001](adr-001-instalacao-individual.md)).

### C — Aceitar qualquer endereço `https` de aparelho — *rejeitada porque* o endereço vem do navegador de quem está no painel: o servidor viraria um meio de fazer requisições a qualquer lugar.

### D — Aviso preso ao usuário, e não à sessão — *rejeitada porque* sair da conta num aparelho compartilhado não encerraria os avisos nele.

### E — Avisos encerrados quando a sessão vence — *rejeitada porque* o canal pararia em silêncio depois de uma semana sem uso do painel.

### F — Chaves de envio em variável de ambiente — *rejeitada porque* uma variável nova tira os sites da atualização automática e pede um passo manual a quem instala.

---

## Consequências

### Positivas

- O corretor vê o pedido na tela do celular, sem loja de aplicativos e sem depender do e-mail de envio.
- Nenhum dado do interessado sai do painel.
- Nenhuma dependência nova e nenhuma configuração para quem instala.

### Negativas / trade-offs

- O serviço de notificação do fabricante do navegador fica no caminho: ele sabe que o site enviou um aviso àquele aparelho e quando, sem ler o conteúdo.
- O projeto passa a manter a criptografia do protocolo.
- No iPhone, o aviso exige o painel instalado e o iOS 16.4 ou mais novo.
- Trocar o endereço do site ou o `AUTH_SECRET` desliga os avisos de todos até cada pessoa reativar.
- Um aparelho esquecido continua recebendo avisos (sem dado pessoal) até alguém sair nele, encerrar a sessão dele ou removê-lo da lista.
- Um aviso que falha por rede não é reenviado.

---

## Plano de execução

Issue [#234](https://github.com/angelojrp/imobiliaria-aberta/issues/234). A conferência do recebimento com o navegador fechado, num Android e num iPhone reais e com o site em HTTPS no endereço definitivo, fica com o mantenedor; o resultado atualiza o guia e o status deste registro.

---

## Riscos

- **Um serviço de notificação muda de endereço ou de regra.** O aviso deixaria de sair para aquele navegador. Mitigação: o aviso de teste da tela mostra a falha na hora; a lista de serviços é um arquivo só.
- **Navegador com serviço fora da lista.** A pessoa não consegue ativar. Mitigação: a tela diz o motivo, e o e-mail continua valendo.
- **Erro na criptografia própria.** Mitigação: vetores das RFCs nos testes e um aparelho de teste que decifra cada mensagem.
- **Comportamento do iPhone muda entre versões.** Mitigação: a tela detecta a falta de suporte e leva ao passo a passo da instalação.
