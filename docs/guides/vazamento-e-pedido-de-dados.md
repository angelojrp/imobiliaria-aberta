# Vazamento de dados e pedidos sobre dados pessoais

Este guia é para o dono do site. Os dados de quem preenche os formulários são responsabilidade sua: na Lei Geral de Proteção de Dados (LGPD), você é o **controlador**. Comece pelo seu caso:

## Comece aqui

- **[Acho que invadiram meu site ou que dados vazaram](#acho-que-invadiram-meu-site-ou-que-dados-vazaram).** O prazo para avisar é curto: **3 dias úteis**, ou 6 para o agente de pequeno porte. Faça já:
  1. Anote o dia, a hora e o que você viu.
  2. Não apague nada.
  3. Chame quem cuida da hospedagem do site.
  4. Abra a [primeira hora](#a-primeira-hora).
- **[Uma pessoa pediu os dados dela](#uma-pessoa-pediu-os-dados-dela)** (quer ver, corrigir ou apagar). Anote a data do pedido, confirme que é ela antes de mostrar qualquer dado e responda em até 15 dias.

**Este guia não substitui um advogado.** Ele resume as normas conferidas em 02/01/2027 e mostra onde fazer cada coisa no painel. As normas mudam, e o seu caso pode ter detalhes que ele não prevê.

## Acho que invadiram meu site ou que dados vazaram

Sinais comuns: um acesso ou um aparelho que você não conhece; o WhatsApp ou o e-mail do site trocados; anúncios mudados sem ninguém da equipe ter mexido; clientes dizendo que um desconhecido escreveu citando o pedido que fizeram no site; aviso da empresa de hospedagem.

Perder o celular não é o mesmo que ser invadido. Se o seu caso é esse, siga [Perdi meu celular](perdi-meu-celular.md) e volte aqui se o aparelho estava sem bloqueio de tela ou se algo estranho apareceu no painel.

### A primeira hora

Siga na ordem. Os passos no painel são do **dono**.

#### 1. Anote e chame ajuda

- Comece um [registro](#o-que-anotar): dia e hora em que você soube, quem avisou, o que viu. Fotografe as telas.
- Chame a pessoa que instalou o site ou que cuida do servidor. Vários passos abaixo dependem dela.
- Se o ataque está acontecendo (páginas mudando, dados sumindo), peça para **parar a aplicação** na hospedagem. O site sai do ar, e você volta a este passo a passo depois de guardar a cópia.

#### 2. Guarde uma cópia de como está

Antes de trocar, atualizar ou restaurar, peça um **backup do banco e da pasta das fotos** e uma cópia dos **registros (logs)** da hospedagem ou do servidor. Muitos registros são apagados em poucos dias. Guarde tudo fora do servidor, em lugar protegido: a cópia tem os mesmos dados pessoais. No Docker, os comandos estão em [Backup](docker.md#backup).

A exportação do painel **não** serve para isso: ela não leva contatos, visitas, fichas nem proprietários.

#### 3. Proteja o seu e-mail e a hospedagem

O link de entrada no painel vai para o seu e-mail. Quem tem o seu e-mail entra no painel.

- Troque a senha do seu e-mail e ligue a verificação em duas etapas. Confira se há regra de encaminhamento que você não criou.
- Faça o mesmo na conta da hospedagem (e do registro do domínio). Apague chaves de acesso que você não conhece.
- Peça a cada pessoa da equipe que faça o mesmo no e-mail com que entra no painel.

#### 4. Tire o acesso de quem não deve ter

Em **Configurações → Equipe e usuários**, aba **Usuários**:

- Acesso que você não conhece: **Remover**. A pessoa sai na hora, e as sessões e os aparelhos dela são apagados.
- Pessoa da equipe com o aparelho ou o e-mail comprometido: **Remover** e depois **Dar acesso** de novo. Só **Encerrar sessões** não apaga um aparelho cadastrado por um invasor.
- Os outros: **Encerrar sessões**. Cada um entra de novo.

Depois, em **Minha conta** (o seu acesso):

1. Em **Entrar com a digital ou o rosto**, toque em **Remover** em cada aparelho que você não reconhece.
2. Confira se você consegue voltar: um aparelho seu cadastrado ou o e-mail de envio funcionando.
3. Em **Suas sessões**, toque em **Encerrar** em cada sessão que não é a deste aparelho.
4. Se há uma **conta vinculada** (como a do Google) que não é sua, toque em **Desvincular**.

Não consegue entrar? Quem cuida do servidor gera um [link de acesso do dono](docker.md#mudar-de-hospedagem) ou ajusta o [e-mail de envio](installation.md#variáveis-opcionais). Veja [Não tenho nenhum dos dois](perdi-meu-celular.md#não-tenho-nenhum-dos-dois). Se o seu acesso foi **removido**, essas duas saídas não funcionam: quem cuida do servidor precisa recuperá-lo. No Docker, dá para gerar o link para o dono que o invasor criou, entrar com ele, **Dar acesso** ao seu e-mail de novo e, já com o seu acesso, remover o do invasor. Na hospedagem compartilhada, é preciso corrigir no banco de dados.

#### 5. Confira o que pode ter sido mudado

Golpistas trocam o contato do site para receber os clientes no seu lugar.

- **Configurações → Identidade do site**, aba **Contatos**: WhatsApp, telefone, e-mail e redes.
- **Configurações → Equipe e usuários**, aba **Equipe**: o WhatsApp de cada pessoa.
- **Configurações → E-mails e avisos**: o e-mail que envia.
- **Portais e marketplaces**: uma conexão ou um portal que você não criou. Toque em **Desligar**.
- **Google e Agentes de IA** e **Configurações → Redes sociais**: algo ligado que você não ligou.
- **Configurações → Termos e privacidade**: uma versão de texto que você não publicou.

#### 6. Atualize o site

O painel mostra a **versão instalada** no rodapé. Se há versão nova, atualize pelo [roteiro de atualização](updating.md), ainda mais se o aviso disser **Atualização de segurança disponível**. Se a pessoa invadiu a hospedagem ou o servidor, atualizar não basta: peça a quem cuida dele para publicar o site numa instalação limpa e conferir contas, tarefas agendadas e arquivos que não deveriam estar lá.

#### 7. Troque as senhas e as chaves

Faça depois dos passos 4 a 6, senão o invasor pega as novas.

| O quê | Onde | Quando |
| --- | --- | --- |
| `AUTH_SECRET` | variáveis da hospedagem (ou `.env` no Docker); reinicie | sempre que a hospedagem, o servidor ou o banco puderam ser lidos. Veja [o que acontece](#o-que-acontece-ao-trocar-o-auth_secret) |
| Senha do banco | painel da hospedagem, e o `DATABASE_URL` com ela | mesmo caso. No Docker, [veja abaixo](#senha-do-banco-no-docker) |
| Senha do e-mail de envio | no serviço de e-mail; depois em **E-mails e avisos** (**Testar e salvar**) ou na variável `SMTP_PASSWORD` | sempre |
| Chaves do bucket das fotos (`S3_*`) | no serviço de armazenamento e nas variáveis | se você usa |
| `INSTALL_CODE` | variáveis da hospedagem | se as variáveis puderam ser lidas |
| Endereço da agenda no celular | cada pessoa: **Agenda → Ver as visitas no calendário do celular → Trocar endereço** | sempre |
| Links de seleção enviados a clientes | **Seleções**, abra cada uma: **Encerrar link** | sempre |
| Links do relatório ao proprietário | no imóvel, aba **Proprietário**: **Revogar link** | sempre |
| Endereço de cada portal | **Portais e marketplaces → Trocar o endereço**, e cole o novo no portal | sempre (a troca do `AUTH_SECRET` já muda o endereço) |
| Marketplaces | **Portais e marketplaces → Desligar** e conecte de novo | sempre |
| Chave do integrador de redes sociais | apague no site do integrador, crie outra e cole em **Configurações → Redes sociais** | se você usa |
| Chave das tarefas agendadas | **Configurações → Tarefas agendadas → Trocar a chave**, e atualize o agendador (e a variável `TASKS_KEY`, no Docker) | se você usa |

##### Senha do banco no Docker

Mudar `DB_PASSWORD` no `.env` não muda a senha do banco já criado, e o site deixa de subir. Quem cuida do servidor troca primeiro no banco:

```sh
docker compose exec db sh -c 'exec mysql -u"$MYSQL_USER" -p"$MYSQL_PASSWORD"'
```

```sql
ALTER USER USER() IDENTIFIED BY 'senha-nova-so-com-letras-e-numeros';
```

Depois, põe a mesma senha em `DB_PASSWORD` e roda `docker compose up -d`.

### O que acontece ao trocar o `AUTH_SECRET`

O `AUTH_SECRET` é o segredo com que o site protege sessões, assina links e cifra senhas guardadas. Para trocar, ponha um valor novo com pelo menos 32 caracteres aleatórios e reinicie. Nenhum dado é apagado, mas:

- **todos entram de novo** no painel. Os aparelhos cadastrados com digital ou rosto continuam valendo, por isso remova antes os que você não conhece. Sessões antigas podem continuar na lista, sem funcionar;
- **os links já enviados por e-mail deixam de valer**: cancelar alerta, confirmar alerta e **Apagar meus dados**. A pessoa usa o link do próximo e-mail ou pede a você;
- **segredos guardados deixam de abrir** e precisam ser informados de novo: a senha do e-mail de envio gravada pelo painel (o site para de enviar e-mail até lá), a chave do integrador de redes sociais e os avisos no celular, que cada pessoa ativa outra vez;
- **o endereço do feed de cada portal muda**: troque no portal;
- os marketplaces continuam lendo o feed, mas os avisos de mudança só voltam depois de **conectar de novo**;
- **continuam funcionando**, e por isso você precisa encerrá-los à mão: os links de seleção, os do relatório ao proprietário, o endereço da agenda no celular (o painel só não consegue mais mostrá-los) e a chave das tarefas agendadas.

Confirme antes que você consegue entrar de novo: por um aparelho cadastrado ou pelo link por e-mail. Se o seu único caminho é o e-mail configurado pelo painel, ele para com a troca: cadastre um aparelho antes, ou use as variáveis `SMTP_*`.

### Que dados podem ter saído

Quem lê o banco de dados consegue ler, porque não são cifrados:

- nome, telefone, e-mail e mensagem de quem pediu visita ou informação, e o histórico do atendimento;
- visitas, fichas de cliente, procuras e o e-mail de quem criou um alerta;
- proprietários, com a autorização e a comissão combinada;
- corretores parceiros anotados;
- os imóveis com o endereço exato;
- os acessos da equipe: nome, e-mail e as sessões, com o endereço IP.

O sistema não pede CPF, RG, dados bancários nem dados sensíveis. Confira se alguém escreveu isso nas notas, observações ou tarefas.

Fora do site também há dados: a caixa de e-mail que envia, as conversas no WhatsApp, planilhas e as cópias de segurança.

### É preciso avisar?

A comunicação é obrigatória quando o incidente **confirmado** envolve dados pessoais e **pode causar risco ou dano relevante** às pessoas ([LGPD, art. 48](https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm); [Resolução CD/ANPD 15/2024](https://www.in.gov.br/en/web/dou/-/resolucao-cd/anpd-n-15-de-24-de-abril-de-2024-556243024), art. 4º). Pelo art. 5º da resolução, isso ocorre quando ele pode afetar de forma significativa os interesses e direitos das pessoas **e** envolve pelo menos um destes:

- dados sensíveis (saúde, religião, política e outros);
- dados de crianças, adolescentes ou **idosos**;
- dados financeiros;
- dados de acesso a sistemas, como contas de login, chaves e senhas;
- dados protegidos por sigilo legal, judicial ou profissional;
- dados em larga escala.

Golpe, fraude financeira e uso indevido da identidade contam como dano. Na dúvida, fale com um advogado **antes de o prazo acabar**. Se decidir não avisar, anote o motivo: o [registro](#o-que-anotar) é obrigatório de qualquer forma.

### Quem avisar e em que prazo

Avise os dois: a **Autoridade Nacional de Proteção de Dados (ANPD)** e as **pessoas afetadas**.

- **Prazo:** **3 dias úteis**, contados de quando você soube que o incidente afetou dados pessoais (arts. 6º e 9º da [Resolução 15/2024](https://www.in.gov.br/en/web/dou/-/resolucao-cd/anpd-n-15-de-24-de-abril-de-2024-556243024)). Não espere terminar a investigação: envie o que sabe e complete em até **20 dias úteis**.
- **Agente de pequeno porte:** os dois prazos contam **em dobro** (6 e 40 dias úteis). Entram aqui, por exemplo, pessoas físicas, microempresários e microempresas, mas não quem faz tratamento de alto risco ou passa do limite de receita ([Resolução CD/ANPD 2/2022](https://www.in.gov.br/en/web/dou/-/resolucao-cd/anpd-n-2-de-27-de-janeiro-de-2022-376562019), arts. 2º a 4º). Se não tem certeza de que se enquadra, cumpra o prazo de 3 dias.

#### Na ANPD

Pelo formulário eletrônico, no sistema de processos da ANPD. As instruções atuais estão em [Comunicado de Incidente de Segurança](https://www.gov.br/anpd/pt-br/canais_atendimento/agente-de-tratamento/comunicado-de-incidente-de-seguranca-cis):

1. Entre no acesso de usuário externo indicado na página (há entrada com a conta gov.br). Faça o cadastro com antecedência, se puder.
2. Em **Peticionamento → Processo Novo**, escolha o tipo **ANPD – Comunicados de Incidentes**.
3. Preencha o formulário, marcando se é preliminar ou completo.
4. Anexe o documento que mostra que você pode falar pelo responsável (contrato social, procuração ou a indicação do encarregado).

O formulário pede o que está no [registro](#o-que-anotar). Quem tem agente de pequeno porte declara isso nele.

#### Às pessoas afetadas

Avise cada uma, direto, pelo meio que você já usa com ela (telefone, e-mail, mensagem ou carta), em linguagem simples. Se não der para saber quem foi afetado, ou para falar com cada um, publique o aviso no site e nas redes sociais, bem visível, por pelo menos **3 meses**. Em até 3 dias úteis depois do fim do prazo, junte ao processo na ANPD uma declaração de como avisou (art. 9º, §§ 3º e 4º).

Modelo, com o que a norma pede:

> **Aviso sobre os seus dados — Imobiliária Exemplo**
>
> Olá, [nome]. Em [data] soubemos de um acesso não autorizado ao nosso site.
>
> **Dados que podem ter sido vistos:** [nome, telefone, e-mail, mensagem enviada...].
> **Como protegíamos:** [acesso ao painel só com link ou aparelho cadastrado...] e, depois do ocorrido, [sessões encerradas, senhas e chaves trocadas, site atualizado].
> **Riscos para você:** [mensagens ou ligações de golpistas se passando por nós].
> **O que recomendamos:** não pague nada nem envie documentos ou códigos a quem procurar você em nosso nome. Confirme conosco pelo [contato oficial].
> [Se passou do prazo: avisamos só agora porque [motivo].]
>
> Dúvidas: [nome de quem responde, telefone e e-mail].

### O que anotar

A norma manda guardar o registro de **todo** incidente, avisado ou não, por **pelo menos 5 anos** (art. 10). Guarde fora do site:

- data em que ocorreu (se souber) e data em que você soube;
- o que aconteceu e a causa, se conhecida;
- quais tipos de dados foram afetados;
- quantas pessoas foram afetadas (e quantas são crianças, adolescentes ou idosos, se souber) e quantas há, ao todo, nas atividades afetadas;
- a avaliação do risco e os danos possíveis;
- como os dados eram protegidos e o que foi feito para corrigir e reduzir o dano;
- quando e como avisou a ANPD e as pessoas, com o texto, ou **por que não avisou**;
- os motivos da demora, se houve;
- quem é o responsável e, se houver, o encarregado e a empresa que trata dados para você (a hospedagem, por exemplo).

Um boletim de ocorrência ajuda a documentar o caso, principalmente se houve golpe.

## Uma pessoa pediu os dados dela

A LGPD dá à pessoa, entre outros, o direito de saber se você tem dados dela, ver, corrigir e apagar ([art. 18](https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm)). É **de graça** para ela.

### 1. Anote o pedido e o prazo

Anote quem pediu, quando, por onde e o quê.

- **Confirmar se tem dados ou dar acesso:** na hora, em formato simples, ou em até **15 dias** com a declaração completa (origem dos dados, critérios e finalidade) ([LGPD, art. 19](https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm)). O agente de pequeno porte tem até 15 dias para a resposta simples e o dobro, 30, para a completa ([Resolução 2/2022](https://www.in.gov.br/en/web/dou/-/resolucao-cd/anpd-n-2-de-27-de-janeiro-de-2022-376562019), arts. 14 e 15).
- **Corrigir ou apagar:** faça assim que puder. Se não der para fazer de imediato, responda dizendo o motivo (art. 18, § 4º).

Na dúvida, responda tudo em até 15 dias.

### 2. Confirme quem está pedindo

Entregar dados à pessoa errada é um vazamento.

- Responda **pelo contato que já está registrado**: o mesmo telefone ou e-mail. Se o pedido chegou por outro, mande a confirmação para o registrado e espere a resposta.
- Se não tiver contato registrado que funcione, pergunte detalhes que só ela saberia (o imóvel de interesse, quando pediu a visita). Não peça CPF nem documento se isso não ajuda a comparar com o que você tem.
- Quem pede em nome de outra pessoa precisa de autorização dela por escrito.
- Não diga a terceiros se há ou não dados de alguém.

### 3. Procure no painel

Entre como **dono**, que vê tudo. Procure pelo nome e pelo telefone, e anote o que achar em cada lugar.

| Onde | Como procurar |
| --- | --- |
| **Contatos** | **Buscar**, por nome ou telefone. A busca olha todos os funis e etapas. O pedido de um proprietário fica no funil **Captação**. Abra cada um: dados, mensagem, histórico, tarefas, autorização aceita e parceria. |
| **Clientes** | **Buscar**, por nome ou telefone. A ficha mostra contatos, visitas, procuras, histórico, tarefas e a concordância. |
| **Clientes procurando** | Veja as abas **Ativas** e **Encerradas**. O campo **Buscar** só aparece quando há 10 ou mais procuras. |
| **Agenda** | A visita ligada a um contato aparece nele. A marcada só com um nome não tem busca: percorra as semanas. |
| Proprietários | Não há lista nem busca. Em **Imóveis**, abra o imóvel dele e a aba **Proprietário**. Confira também os imóveis fora do ar. |
| Corretor parceiro | **Parceria**, no imóvel (aba **Proprietário**), no contato ou na ficha. |
| Equipe | **Configurações → Equipe e usuários**. |
| Alertas de imóvel novo | **Não aparecem no painel.** Veja abaixo. |

Procure também fora do site: e-mail, WhatsApp, agenda do telefone, planilhas e os portais em que você anuncia.

#### Alertas de imóvel novo

A própria pessoa cancela pelo link que vem em cada e-mail de alerta, e isso apaga o endereço. Se ela pede a você, quem cuida do banco de dados procura pelo e-mail:

```sql
SELECT email, purpose, property_type, locality, consent_at, confirmed_at
  FROM search_alerts WHERE email = 'pessoa@exemplo.com.br';
```

e, para apagar:

```sql
DELETE FROM search_alerts WHERE email = 'pessoa@exemplo.com.br';
```

No Docker, abra o banco com `docker compose exec db sh -c 'exec mysql -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" "$MYSQL_DATABASE"'`.

### 4. Corrigir

- **Ficha:** abra e use **Editar**, depois **Salvar ficha**.
- **Procura:** abra e use **Editar**.
- **Proprietário:** corrija na aba **Proprietário** e toque em **Salvar proprietário**.
- **Equipe:** **Editar**, na aba **Equipe**.
- **Contato recebido e visita:** o painel não edita o nome, o telefone nem o e-mail. Registre o contato certo em **Contatos → Novo contato** e apague o antigo com **Apagar agora**. O novo não leva a autorização marcada no site, e a página dele diz que foi você quem registrou. Anote antes o que quiser manter do antigo, como o texto e a data da autorização.

### 5. Apagar

Se há ficha, comece por ela: o **Apagar agora** da ficha tira a identificação também dos contatos, das visitas e das procuras ligados. Depois, busque de novo e apague o que sobrou.

| Registro | Botão | O que acontece |
| --- | --- | --- |
| Ficha | **Apagar agora** | somem os dados, o histórico e a parceria, em tudo o que está ligado |
| Contato | **Apagar agora** | somem nome, telefone, mensagem, histórico e tarefas; fica só a contagem |
| Procura sem ficha | **Apagar agora** | somem nome, contato e observações; a procura fica encerrada |
| Visita só com nome | **Apagar agora** | some o nome |
| Proprietário | **Apagar dados do proprietário** | somem os dados e a autorização; o imóvel continua no ar, e o Início pode avisar que ele está sem autorização |
| Parceria (corretor parceiro) | **Apagar agora** | somem os dados do corretor parceiro |
| Alerta | link do e-mail, ou o comando acima | some o endereço |

Não dá para desfazer. As cópias de segurança antigas continuam com os dados até serem descartadas: se restaurar uma, apague de novo. Por isso, guarde a lista de pedidos atendidos, só com o necessário para isso.

A lei permite manter alguns dados, por exemplo para cumprir uma obrigação legal ([art. 16](https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm)). Se for o caso, confirme com um advogado e diga o motivo à pessoa.

### 6. Responda

Modelo. Use só as partes que valem para o pedido:

> Olá, [nome]. Recebemos o seu pedido em [data] sobre os seus dados na Imobiliária Exemplo.
>
> **Confirmação e acesso:** temos [nome, telefone, e-mail, mensagem enviada em [data], visita marcada em [data]]. Vieram de [formulário do anúncio / contato que você fez conosco]. Usamos para [responder ao seu pedido e acompanhar o atendimento]. Ficam guardados até [prazo]. Passam por [empresas que guardam o site e enviam os e-mails].
>
> **Correção:** atualizamos [o que mudou].
>
> **Exclusão:** apagamos [o que foi apagado] em [data]. Cópias de segurança são descartadas em até [prazo]. [Mantivemos [o quê] porque [motivo].]
>
> **Ainda não foi possível:** [o quê], porque [motivo]. Faremos até [data].
>
> Qualquer dúvida, fale conosco em [contato]. Você também pode reclamar à Autoridade Nacional de Proteção de Dados (ANPD).

O prazo de cada tipo de dado está em **Configurações → Prazos de guarda** e na página `/privacidade`. Confira também se o canal de contato dessa página é lido por alguém: o agente de pequeno porte não é obrigado a indicar um encarregado, mas precisa de um canal para atender a esses pedidos ([Resolução 2/2022](https://www.in.gov.br/en/web/dou/-/resolucao-cd/anpd-n-2-de-27-de-janeiro-de-2022-376562019), art. 11).
