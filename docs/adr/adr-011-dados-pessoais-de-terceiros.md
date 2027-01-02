# ADR-011 — Dados pessoais de interessados, inscritos em alertas, proprietários e clientes

- **Status:** Aceito · emendado em 2026-12-07 pela issue #210 ([proprietário pelo site](#emenda--proprietário-pelo-site-210)), em 2026-12-10 pela issue #232 ([aviso de contato novo a quem atende](#emenda--aviso-de-contato-novo-a-quem-atende-232)), em 2026-12-26 pela issue #481 ([termos editáveis e prazos por variável de ambiente](#emenda--termos-editáveis-e-prazos-por-variável-de-ambiente-481), implementação no épico #485) e na mesma data pela issue #495 ([horário da visita escolhido no anúncio](#emenda--horário-da-visita-escolhido-no-anúncio-495)) e ainda na mesma data pela issue #486 ([ficha de cliente](#emenda--ficha-de-cliente-486), implementada na #487), em 2026-12-27 pela issue #488 ([contato registrado no painel](#emenda--contato-registrado-no-painel-488)) e na mesma data pela issue #498 ([histórico do atendimento](#emenda--histórico-do-atendimento-498)), pela issue #499 ([tarefas do atendimento](#emenda--tarefas-do-atendimento-499)) e pela issue #528 ([corretor parceiro](#emenda--corretor-parceiro-528)), em 2027-01-02 pela issue #574 ([procura sem ficha de cliente](#emenda--procura-sem-ficha-de-cliente-574)) e na mesma data pela issue #575 ([aviso de privacidade completo](#emenda--aviso-de-privacidade-completo-575)) e pela issue #577 ([anúncio sem autorização do proprietário](#emenda--anúncio-sem-autorização-do-proprietário-577)) · regras de produto validadas nos protótipos da rodada de 02/12/2026; detalhes técnicos pelo agente autônomo na issue #165, a confirmar na revisão do PR
- **Data:** 2026-12-02
- **Deciders:** mantenedor (angelojrp), na validação dos protótipos P06, P07, P13, P19, P20 e P23; redação e detalhes técnicos pelo agente autônomo na issue #165. Na emenda de 2026-12-26, o mantenedor decidiu as regras, e o agente autônomo escreveu os detalhes nas issues #481 e #486, a confirmar na revisão do PR
- **Escopo:** backend
- **Relacionado:** [ADR-003](adr-003-autenticacao-do-painel.md), [ADR-004](adr-004-conexao-com-o-marketplace.md), [ADR-006](adr-006-modelo-do-catalogo.md), [ADR-008](adr-008-identidade-visual.md), épico [#164](https://github.com/angelojrp/imobiliaria-aberta/issues/164), issue [#165](https://github.com/angelojrp/imobiliaria-aberta/issues/165), [blueprint-backend.yaml](../../architecture/blueprint/blueprint-backend.yaml)

---

## Contexto

Até aqui o site não guardava dados de terceiros: o visitante fala com o corretor pelo WhatsApp, e o painel só tem dados da equipe ([ADR-008](adr-008-identidade-visual.md): "o site não guarda nada de quem visita"). O épico #164 muda isso em três pontos:

| Caso | Proposta | Quem é o titular | Onde nasce |
| --- | --- | --- | --- |
| Pedido de visita ou de informação | P06, P23 (#166, #167) | o **interessado** que preenche o formulário do anúncio | site público |
| Alerta de imóvel novo | P07 (#175) | o **inscrito** que deixa o e-mail na busca vazia | site público |
| Proprietário e a autorização dele | P13 (#171) | o **proprietário** do imóvel captado | painel |

A agenda de visitas (P19, #169) e as etapas do contato (P20, #170) usam os dados do interessado, e a assinatura da agenda no celular expõe parte deles por um endereço com chave. Os protótipos validados já assumem algumas regras: o consentimento com prazo de 6 meses, a seção privada do proprietário, o "Apagar agora" no painel e o "Apagar meus dados" no e-mail.

Restrições que valem para todos os casos:

- **Cada instalação é de um corretor ou imobiliária** ([ADR-001](adr-001-instalacao-individual.md)). O dono da instalação é o **controlador** dos dados, no sentido da LGPD (Lei 13.709/2018). O projeto não recebe, não vê e não guarda nada desses dados (a [lista pública de imobiliárias](adr-025-lista-publica-de-imobiliarias.md), opcional, leva só dados do próprio dono); a hospedagem e o e-mail de envio contratados por ele são **operadores**.
- **Hospedagem compartilhada** ([ADR-002](adr-002-stack-da-aplicacao.md)): sem fila, sem cron garantido, e o endereço remoto de toda conexão é `127.0.0.1` sem `TRUST_PROXY`.
- **CSP só com `'self'`** ([ADR-008](adr-008-identidade-visual.md)): nada de script ou serviço de terceiros no site público, inclusive captcha.
- **Quem opera é o corretor**, não um técnico: a regra certa tem de ser o caminho padrão, sem configuração.

### O que existe hoje (e por que não basta)

O checklist de segurança do handbook cobre sessão, entrada e saída, upload e o feed, mas não diz o que guardar de um terceiro, por quanto tempo, quem vê, como apagar nem como proteger um formulário público sem login. As regras de [ADR-004](adr-004-conexao-com-o-marketplace.md) ("sem dados internos: proprietário, observações") e de [ADR-006](adr-006-modelo-do-catalogo.md) (consultas públicas só com campos públicos) protegem o catálogo, mas não existem ainda as tabelas que guardam esses dados. Sem uma regra comum, cada uma das seis issues dependentes (#166, #167, #169, #170, #171 e #175) decidiria prazo, acesso e exclusão por conta própria.

---

## Decisão

Dados pessoais de terceiros entram no sistema só pelos casos da tabela abaixo, cada um com os dados guardados, a finalidade e a forma de exclusão fixos no código, iguais em toda instalação. Os textos e o prazo de guarda são de quem instala, desde a [emenda de 2026-12-26](#emenda--termos-editáveis-e-prazos-por-variável-de-ambiente-481). Os dados nunca saem por uma resposta pública, e apagar remove a identificação na hora, mantendo só números agregados.

### 1. O que cada caso guarda, para quê e com qual base

A coluna da base legal descreve o que o texto inicial do projeto declara. Quem instala pode rever o texto e a base ([emenda, §1](#1-quem-responde-pelos-termos)). A última coluna diz a âncora da seção que descreve o caso no texto inicial da página; um teste acusa o caso sem seção ([#575](#emenda--aviso-de-privacidade-completo-575)).

| Caso | Dados guardados | Finalidade | Base legal (LGPD, art. 7º) | Seção em `/privacidade` |
| --- | --- | --- | --- | --- |
| Interessado | nome, telefone com DDD, e-mail (opcional, #167), tipo do pedido (visita ou informação), melhor período, horário pedido para a visita (opcional, #495), mensagem curta (opcional, até 500 caracteres), oferta, origem da visita (lista fechada da #154), corretor atribuído, etapa e motivo da perda, versão do texto do consentimento e o momento em que foi dado | retornar o contato sobre **aquele** imóvel e acompanhar o atendimento | **consentimento** (inciso I), dado na caixa do formulário | `#pedido` |
| Contato registrado no painel ([#488](#emenda--contato-registrado-no-painel-488)) | nome, telefone com DDD, e-mail (opcional), tipo do pedido (visita ou informação), oferta, como chegou (lista fechada) e, se veio de um portal, qual, quem registrou, corretor atribuído, etapa e motivo da perda | retornar o contato sobre **aquele** imóvel e acompanhar o atendimento | **procedimentos preliminares a contrato**, a pedido do titular (inciso V) | `#contato-registrado` |
| Inscrito no alerta | e-mail, critérios da busca (tipo, finalidade, localidade, preço máximo), versão do consentimento, momento da inscrição e da confirmação, ofertas já avisadas | avisar por e-mail quando surgir oferta compatível | **consentimento** (inciso I), com confirmação por e-mail (dupla adesão) | `#alerta` |
| Visita com nome avulso (#169) | nome da pessoa que pediu a visita por outro canal (WhatsApp, telefone), dia, hora, oferta e corretor | marcar e fazer a visita | **procedimentos preliminares a contrato**, a pedido do titular (inciso V) | `#visita-marcada` |
| Proprietário pelo site (#210) | nome, telefone com DDD, e-mail (opcional), o que quer fazer (vender, alugar ou avaliar), tipo do imóvel, município, bairro, área aproximada, quartos, mensagem curta (opcional, até 500 caracteres), origem da visita, corretor atribuído, etapa e motivo da perda, versão do texto do consentimento e o momento em que foi dado | retornar o contato sobre o imóvel que a pessoa quer vender, alugar ou avaliar | **consentimento** (inciso I), dado na caixa do formulário | `#proprietario` |
| Proprietário | nome, telefone, e-mail, observações; autorização para vender, alugar ou anunciar por temporada: tipo (exclusiva ou não), início, validade, comissão combinada e o aviso de vencimento | captar e anunciar o imóvel e cumprir a autorização | **execução de contrato** ou de procedimentos preliminares a pedido do titular (inciso V) | `#proprietario-cadastrado` |
| Cliente ([#486](#emenda--ficha-de-cliente-486)) | nome, telefone com DDD, e-mail (opcional), observações, corretor responsável, versão do termo, prazo em meses, dia em que a pessoa concordou e quem registrou; a última interação é calculada pelos registros ligados; as preferências de busca ficam nas demandas ligadas ([ADR-013](adr-013-demandas-de-compra-ou-aluguel.md)) | continuar o atendimento de quem procura um imóvel, além de um anúncio | **consentimento** (inciso I), dado ao corretor e registrado por ele | `#cliente` |
| Procura sem ficha de cliente ([#574](#emenda--procura-sem-ficha-de-cliente-574)) | nome, telefone ou e-mail e observações, todos opcionais, junto dos critérios do que a pessoa procura ([ADR-013](adr-013-demandas-de-compra-ou-aluguel.md)), quem cadastrou e o prazo em meses | avisar a pessoa de imóveis que combinam com o que pediu | **procedimentos preliminares a contrato**, a pedido do titular (inciso V) | `#procura` |
| Corretor parceiro ([#528](#emenda--corretor-parceiro-528)) | dado profissional: nome, CRECI, telefone, percentual combinado e observação curta (até 300 caracteres); só o nome é obrigatório | cumprir a parceria combinada num imóvel ou no atendimento de um cliente | **execução de contrato** de que o parceiro é parte (inciso V) | `#parceiro` |

O contato, dos três tipos, e a ficha de cliente guardam também as notas e os retornos de quem atende, como dados do atendimento, com a finalidade, a base e o prazo do registro a que pertencem ([#498](#emenda--histórico-do-atendimento-498)). As tarefas seguem a mesma regra ([#499](#emenda--tarefas-do-atendimento-499)).

Regras comuns:

- **Mínimo necessário.** Nada além da tabela. O sistema não pede nem guarda CPF, RG, dados bancários, data de nascimento, endereço do interessado nem dado sensível (art. 5º, II). Campo de texto livre (mensagem, observações) leva a orientação "Não anote documentos, dados bancários nem informações de saúde, religião ou política".
- **Nada de quem só visita.** IP, user-agent, cookie de identificação e qualquer identificador de dispositivo ficam fora das tabelas, como já dizia o [ADR-008](adr-008-identidade-visual.md). O único cookie do formulário público é o do CSRF, estritamente necessário.
- **Consentimento registrado.** O texto de cada consentimento é uma constante versionada no código (por exemplo, `contact-v1`, `alert-v1`, `owner-lead-v1`). A linha guarda a versão e o momento do aceite, porque o ônus da prova é do controlador (art. 8º, § 2º). Mudar o texto cria uma versão nova; as linhas antigas mantêm a delas. *Revisto em 2026-12-26: o texto deixa de ser constante do código e passa a ser guardado em versões no banco, editáveis pelo dono ([emenda, §3](#3-versões-e-prova-do-aceite)).*
- **Sem consentimento, nada é gravado.** O servidor confere a caixa; o formulário sem ela volta com a mensagem fixa e não grava nada.
- **Texto dos consentimentos.** Pedido do anúncio: "Autorizo o uso do meu nome e telefone só para o contato sobre este imóvel. Os dados são apagados 6 meses depois do atendimento." Com e-mail (#167), versão `contact-v2`: "…do meu nome, telefone e e-mail (se informado)…". O campo de e-mail é opcional, então o texto é um só; as linhas gravadas com a `contact-v1` mantêm a versão delas. O protótipo P06 dizia "apagados em 6 meses"; o texto passa a casar com o prazo do item 3, que conta do encerramento. Alerta: o texto do protótipo P07.
- **Aviso de privacidade.** O site público ganha a página `/privacidade`, montada pelo sistema a partir da identidade do site: quem é o controlador (nome comercial e contatos), o que cada formulário guarda, a finalidade, a base legal, o prazo, como apagar e o canal para os demais direitos do titular (art. 18). O link "Privacidade" do formulário aponta para ela. Ela nasce com a #166.

### 2. Quem vê

| Dado | Dono | Assistente | Corretor | Site, feed e exportações públicas |
| --- | --- | --- | --- | --- |
| Contatos e visitas | todos | todos | os de imóveis que ele mantém (`canManageProperty`) e os atribuídos a ele (rodízio, #168, ou troca pelo dono ou assistente, #490) | **nunca** |
| Proprietário pelo site (#210) | todos | todos | só os atribuídos a ele | **nunca** |
| Alertas | todos | todos | nenhum (o alerta não é de um imóvel) | **nunca** |
| Proprietário e autorização | todos | todos | os de imóveis que ele mantém (`canManageProperty`) | **nunca** |
| Fichas de cliente ([#486](#emenda--ficha-de-cliente-486)) | todas | todas | só as que têm ele como responsável | **nunca** |
| Procuras ([#574](#emenda--procura-sem-ficha-de-cliente-574)) | todas | todas | só as que ele cadastrou | **nunca** o nome, o contato e as observações; os critérios, só pela saída do [ADR-013 §4](adr-013-demandas-de-compra-ou-aluguel.md#4-uma-única-porta-de-saída) e na exportação do dono |
| Histórico do atendimento ([#498](#emenda--histórico-do-atendimento-498)) | todo | todo | o dos contatos e das fichas que ele vê | **nunca** |
| Tarefas do atendimento ([#499](#emenda--tarefas-do-atendimento-499)) | todas | todas | as dele e as dos registros que ele vê | **nunca** |
| Corretor parceiro ([#528](#emenda--corretor-parceiro-528)) | todos | todos | o dos imóveis que ele mantém (`canManageProperty`) e o dos contatos e das fichas que ele vê | **nunca** |

- A checagem é no servidor e falha fechado, como a do catálogo: para o corretor, o registro alheio, o inexistente e o id malformado respondem o mesmo 404.
- "Nunca" vale para toda resposta sem login: páginas do site, busca, `sitemap.xml`, dados estruturados e Open Graph (#152), feed do marketplace ([ADR-004](adr-004-conexao-com-o-marketplace.md)), feed dos portais (#174), ficha A4 e QR Code (#155), estatísticas (#154) e o relatório ao proprietário (#177). Esses canais só podem levar **contagens** (por exemplo, "4 visitas no mês"), nunca nome, telefone ou e-mail de interessado.
- Os dados de terceiros ficam em **tabelas próprias**, nunca em colunas de `properties` ou `offers`: `contacts`, `owner_leads` (1:1 com o contato, #210), `visits`, `search_alerts`, `property_owners` (1:1 com o imóvel), `customers` (#486), `service_history` (#498), `service_tasks` (#499) e `partnerships` (#528), além de `demands` ([ADR-013](adr-013-demandas-de-compra-ou-aluguel.md), #574). As consultas públicas de `src/catalog/catalog.ts` não as leem, e nenhuma consulta pública junta com elas. A única exceção são os horários livres do anúncio, na [emenda #495](#emenda--horário-da-visita-escolhido-no-anúncio-495).
- A exportação de portabilidade para o próprio dono (MVP, P1) é outra decisão: o [ADR-012](adr-012-exportacao-e-importacao-dos-dados.md#4-o-que-vai-e-o-que-fica) deixa esses dados de fora do pacote. A exceção é o corretor parceiro do imóvel ([#528](#emenda--corretor-parceiro-528)).

### 3. Prazo de guarda

| Dado | Prazo | O que acontece |
| --- | --- | --- |
| Contato do interessado | **6 meses depois do encerramento** (fechado, perdido ou "Encerrado" na #166) | identificação apagada (item 5) |
| Proprietário pelo site (#210) | o do contato do interessado, se o pedido não virar imóvel | identificação e imóvel descrito apagados; se virar imóvel, vale a linha "Proprietário" |
| Contato registrado no painel ([#488](#emenda--contato-registrado-no-painel-488)) | o do contato do interessado, com os meses em vigor no dia do registro | o mesmo |
| Contato aberto esquecido | 6 meses **sem nenhuma alteração** | encerrado como perdido, motivo "sem retorno", e identificação apagada |
| Visita com nome avulso (sem contato, #169) | 6 meses depois da data da visita | nome apagado; a visita fica para as contagens |
| Alerta não confirmado | 7 dias depois da inscrição | linha apagada |
| Alerta confirmado | até o descadastro | linha e ofertas avisadas apagadas |
| Proprietário | enquanto o imóvel existir no painel | apagado pelo botão "Apagar dados do proprietário" a qualquer momento |
| Ficha de cliente ([#486](#emenda--ficha-de-cliente-486)) | **24 meses depois da última interação** | ficha apagada; contatos e visitas ligados perdem a identificação (item 5) |
| Contato e visita ligados a uma ficha | o da ficha, enquanto a ligação existir | o mesmo da ficha |
| Nome, contato e observações da procura sem ficha ([#574](#emenda--procura-sem-ficha-de-cliente-574)) | o do contato do interessado, contado do encerramento ou, na procura ativa, da última alteração | os três saem, a procura é encerrada e os critérios ficam só para consulta |
| Procura ligada a uma ficha | o da ficha, enquanto a ligação existir | o mesmo, quando a ficha é apagada |
| Notas, retornos e demais linhas do histórico ([#498](#emenda--histórico-do-atendimento-498)) | o do contato ou da ficha a que pertencem | linhas apagadas |
| Tarefas ([#499](#emenda--tarefas-do-atendimento-499)) | o do contato ou da ficha a que pertencem; a de um imóvel, enquanto ele existir | linhas apagadas |
| Corretor parceiro ([#528](#emenda--corretor-parceiro-528)) | o do imóvel, do contato ou da ficha a que pertence | linha apagada, também por "Apagar parceria" a qualquer momento |

- *Revisto em 2026-12-26.* A regra original dizia: "O prazo é fixo no código, não é configurável: o texto do consentimento promete um prazo, e um prazo maior exigiria outra base legal." Os 6 meses da tabela passam a ser o padrão de uma variável de ambiente; os demais prazos continuam fixos ([emenda, §4](#4-prazos-de-guarda)).
- **Limpeza sem depender de cron.** Uma função idempotente aplica todos os prazos. Ela roda na inicialização e, depois, no máximo uma vez por hora, disparada por uma requisição qualquer, sem atrasar a resposta. Quando a tarefa agendada da #156 existir, ela só chama a mesma função. Além disso, **toda consulta** do painel já esconde o que passou do prazo, então um site sem visitas por dias não mostra dado vencido.
- Cópias de segurança da hospedagem guardam o dado apagado até a rotação delas. O aviso de privacidade diz isso.

### 4. Exclusão

Há três caminhos, e todos fazem o mesmo efeito do item 5:

1. **"Apagar agora"**, no painel, para quem vê o registro (item 2). Segue o padrão de ação destrutiva do painel: rota GET de confirmação (`ConfirmContent`) e POST. Atende também o titular que pede pelo WhatsApp ou pelo canal do aviso de privacidade.
2. **"Apagar meus dados"**, por link em todo e-mail enviado ao interessado (#167, convite da #169), sem login.
3. **"Cancelar alerta"**, por link em todo e-mail do alerta (#175), sem login. O mesmo vale para o link de confirmação da inscrição.

Regras dos links por e-mail:

- **Token sem estado.** O link leva o id do registro e um token `HMAC-SHA256(chave, finalidade + ":" + id)`, com a chave derivada do `AUTH_SECRET` por HKDF (como a de `encryptSecret`) e finalidades separadas (`contact-erase`, `alert-confirm`, `alert-cancel`). A conferência é em tempo constante. Não há tabela de tokens, e cada e-mail pode levar o link sem gravar nada novo.
- **Uso único pelo estado.** O link só age sobre um registro que ainda tem dados pessoais. Depois da exclusão, o mesmo link cai numa página neutra ("Não encontramos dados para este link. Eles podem já ter sido apagados."), igual à de um link inválido. A página nunca diz se o registro existiu.
- **GET mostra, POST age.** O link abre uma página de confirmação com um botão; só o POST apaga, confirma ou cancela, porque leitores automáticos de e-mail visitam links. A página não mostra nenhum dado pessoal, leva `noindex` e `Cache-Control: no-store`.
- O token vai na **querystring**, que o log de requisição já descarta.
- O e-mail do alerta leva também `List-Unsubscribe` e `List-Unsubscribe-Post` (RFC 8058). O POST de um clique dispensa CSRF porque o próprio token autentica o pedido; é a única exceção.
- As rotas têm limite de requisições.

### 5. O que sobra quando um contato é apagado

Apagar um contato **anonimiza a linha** numa transação:

- apaga nome, telefone, e-mail, mensagem e qualquer texto livre sobre o interessado (observações das etapas, registro de retorno da visita);
- apaga o histórico do atendimento, com as notas e os retornos (#498), as tarefas (#499) e a parceria (#528);
- apaga o nome nas visitas ligadas e o nome avulso de visitas sem contato;
- mantém, sem identificação: oferta, corretor atribuído, tipo do pedido, origem da visita, como chegou, portal e quem registrou (#488), etapa, motivo da perda, dia de chegada, dia do primeiro retorno (#498) e dia de encerramento; e, nas visitas, dia, hora, imóvel, corretor e situação.

Com isso, o resumo do mês das etapas (P20), a contagem do rodízio (P17), as estatísticas (P05) e o relatório ao proprietário (P16) continuam certos, e o painel mostra "Contato apagado" no lugar do nome. A linha anonimizada não volta a ser contato: não aparece nas listas de atendimento, só nas contagens.

Alerta e proprietário não têm agregados que dependam deles: apagar remove as linhas.

### 6. Endereços com chave: assinatura da agenda (P19)

O endereço "Assinar no celular (.ics)" (#169) é lido pelo aplicativo de calendário sem login. Regras:

- **Uma chave por usuário do painel**, aleatória (32 bytes, base64url), guardada como hash SHA-256 (para achar o usuário) e cifrada com `encryptSecret` (para o painel mostrar o endereço de novo só ao próprio usuário). A chave vai na querystring (`/agenda.ics?chave=…`), que o log descarta.
- **Mostra só as visitas do próprio usuário**, de 30 dias atrás a 180 dias à frente: dia, hora, situação, título e referência do imóvel, a localização pública (`publicLocation`, a mesma do anúncio) e o **primeiro nome** do interessado. Nunca sobrenome, telefone, e-mail, mensagem nem o endereço completo; o evento leva o link da visita no painel, que exige login.
- **Revogação:** "Trocar endereço" gera outra chave e o endereço antigo para na hora; remover o acesso do usuário apaga a chave. Chave desconhecida responde 404, com limite de requisições.
- Resposta `text/calendar`, `Cache-Control: private, no-store` e `X-Robots-Tag: noindex`.
- O convite `.ics` enviado por e-mail ao interessado (#169) leva dia, hora, imóvel, a localização permitida pela precisão do anúncio e o nome e o telefone públicos do corretor.

Todo endereço com chave criado depois segue as mesmas regras: chave aleatória guardada como hash, só o mínimo para o uso, revogação pelo painel e nada além do que o anúncio público já mostra sobre o imóvel.

**Relatório ao proprietário (#177, P16).** É o segundo endereço com chave e segue as mesmas regras:

- **Um link por imóvel**, gerado na aba Proprietário por quem mantém o imóvel (`canManageProperty`). A chave tem o mesmo formato e a mesma guarda da agenda (hash SHA-256 e `encryptSecret`) e vai na querystring (`/relatorio?chave=…`).
- **Vale 30 dias** a partir de quando foi gerado. "Gerar link novo" troca a chave e "Revogar link" apaga a linha; nos dois casos o link antigo para na hora. Apagar o imóvel apaga o link. Link vencido, revogado ou desconhecido responde a mesma página 404, que não diz se ele existiu.
- **Só contagens e datas**, dos últimos 30 dias: visualizações e cliques no WhatsApp (os contadores do [ADR-010](adr-010-estatisticas-sem-rastrear-visitantes.md)), pedidos de visita (conta o contato apagado, item 5), visitas feitas, a origem das visitas em quatro grupos e os dias em que a disponibilidade foi confirmada. Do imóvel, só o título, o código do anúncio e a data da publicação. Nada do interessado, da visita (nome, retorno) nem do proprietário.
- Página com `Cache-Control: private, no-store`, `X-Robots-Tag: noindex` e `Referrer-Policy: no-referrer`, com limite de requisições por IP só em memória. Abrir o relatório não conta como visualização do anúncio.
- O envio é feito pelo aparelho de quem está no painel (atalhos para o WhatsApp e o e-mail do proprietário); o servidor não manda nada.

### 7. Proteção contra spam sem captcha de terceiros

Os formulários públicos (pedido do anúncio, alerta e pedido do proprietário) usam, além do CSRF que já existe:

1. **Campo isca:** um campo escondido pelo CSS (`display: none`, fora da ordem do teclado), que pessoas não preenchem. Preenchido, a resposta é a mesma do sucesso e nada é gravado nem enviado.
2. **Tempo de preenchimento:** o formulário leva um carimbo de horário assinado com HMAC (chave derivada do `AUTH_SECRET`). Envio com menos de 3 segundos, com mais de 24 horas ou com assinatura inválida volta à página com os dados digitados, um carimbo novo e a mensagem fixa "Confira os dados e envie de novo".
3. **Limite por janela sem guardar IP:** o `@fastify/rate-limit` conta por IP (de `TRUST_PROXY`) **só na memória**, durante a janela (por exemplo, 5 envios em 15 minutos por formulário); o IP não vai para o banco. Um **teto global por hora** por formulário cobre a hospedagem sem `TRUST_PROXY`, em que todos os visitantes têm o mesmo IP. Atingido o teto, o formulário dá lugar ao link do WhatsApp.
4. **Repetição:** o mesmo telefone e o mesmo e-mail (ou os dois sem e-mail) na mesma oferta em 24 horas atualizam o pedido aberto em vez de criar outro. Só um pedido do site é atualizado, nunca o contato registrado no painel (#488). Com outro e-mail, é um pedido novo: quem só sabe o telefone de alguém não troca o e-mail do pedido dessa pessoa nem recebe o link "Apagar meus dados" dele. O e-mail de confirmação do alerta sai no máximo uma vez por endereço a cada 24 horas, para que o site não seja usado para encher a caixa de um terceiro. A confirmação do pedido do anúncio (#167) segue a mesma regra: no máximo uma por endereço a cada 24 horas.

Nenhum serviço de terceiros entra no site, e a tentativa recusada não é registrada com dados do formulário.

### 8. Log, e-mail e testes

- **Log:** nenhum log registra nome, telefone, e-mail, mensagem, critério do alerta, token ou chave. O log de requisição continua com o método, o caminho e o IP ([ADR-003](adr-003-autenticacao-do-painel.md)), sem querystring e sem corpo; nenhum log liga esse IP a um contato. Falha de envio de e-mail registra só o código do SMTP, nunca o destinatário.
- **E-mail:** só sai e-mail para o titular quando ele pediu (confirmação do pedido, convite da visita) ou confirmou o alerta. Todo e-mail diz por que a pessoa o recebeu e leva o link de exclusão ou de descadastro. Sem e-mail de envio configurado, o pedido é gravado e nada é enviado.
- **Testes:** um **teste-sentinela** grava contato, visita, alerta e proprietário com textos marcados e confere que nenhuma resposta pública (páginas, busca, sitemap, feeds, arquivos) contém esses textos. Cada issue que cria uma resposta pública ou um dado de terceiro acrescenta o seu caso. Os prazos e a anonimização têm teste com relógio controlado, e a matriz de acesso do item 2 tem teste por papel.

---

## Emenda — Proprietário pelo site (#210)

O proprietário que quer vender, alugar ou avaliar o imóvel passa a deixar o pedido na página pública **"Anuncie seu imóvel"** (`/anuncie-seu-imovel`). É um caso novo: o titular é o proprietário, como na #171, mas o dado nasce no **site público**, e a base é o **consentimento**. O pedido fica só na instalação: o controlador é o dono dela, e nenhum outro serviço recebe nada.

- **Texto do consentimento** (`owner-lead-v1`): "Autorizo o uso do meu nome, telefone e e-mail (se informado) só para o contato sobre este imóvel. Se ele não for cadastrado para anúncio, os dados são apagados 6 meses depois do atendimento."
- **Mínimo necessário.** O formulário não pede endereço completo, matrícula nem documentos. A mensagem leva a orientação do item 1.
- **É um contato de captação.** A linha fica em `contacts` (tipo `owner`, sem oferta), com as etapas, o rodízio, o prazo e a exclusão dos demais contatos. O imóvel descrito fica em `owner_leads`, apagada junto com a identificação. Sem imóvel no painel, o corretor vê só o pedido atribuído a ele.
- **"Converter em imóvel"** muda o caso do dado. Antes, a pessoa confere a finalidade, o preço e o bairro (#274), com o mesmo acesso do contato. Depois, numa transação, cria o imóvel em rascunho, leva nome, telefone, e-mail e mensagem para `property_owners` e anonimiza o contato. O titular não fica em dois lugares, e passam a valer a base (inciso V) e o prazo do caso "Proprietário". A linha anonimizada guarda só o id do imóvel criado, para um segundo clique não criar outro.
- **Exclusão:** "Apagar agora" no painel e "Apagar meus dados" no e-mail, enquanto é um contato. Depois da conversão, o link do e-mail cai na página neutra, e a exclusão é pelo botão "Apagar dados do proprietário", a pedido do titular. O e-mail, a página neutra e `/privacidade` dizem isso.
- **Proteção:** a do item 7, com teto por hora próprio. O mesmo telefone e o mesmo e-mail, com o mesmo imóvel descrito, em 24 horas, atualizam o pedido aberto; um imóvel diferente é outro pedido.
- **E-mail de confirmação:** segue o item 8 e não leva o bairro nem a mensagem, que são texto livre, para o site não servir para mandar texto a um terceiro.

**Trade-off:** quem guardou o e-mail de confirmação não apaga sozinho os dados depois da conversão. Nesse momento eles já servem à captação do imóvel, pedida pelo titular, e seguem a regra de todo proprietário do painel.

---

## Emenda — Aviso de contato novo a quem atende (#232)

O item 8 tratava só do e-mail ao **titular**. O pedido novo passa a gerar também um e-mail a **quem atende**, para o corretor não depender de entrar no painel ou do resumo semanal. A caixa de e-mail fica fora do controle de acesso do painel (item 2), então o aviso não leva dado do titular.

- **Quando:** logo depois de gravar um pedido **novo** (do anúncio ou do proprietário), fora da resposta ao visitante. O pedido repetido, que só atualiza um contato aberto (item 7), não gera outro aviso.
- **Na troca de responsável (#490):** quando o dono ou o assistente passa um contato aberto a outra pessoa, ela recebe este mesmo aviso, pelos mesmos canais e com o mesmo conteúdo.
- **Para quem:** a pessoa atribuída ao pedido (#168), se ela tem acesso ao painel. Sem pessoa atribuída, ou com pessoa sem acesso, os donos. O assistente não recebe. Quem desligou o aviso não recebe, e o aviso não passa para os donos no lugar do corretor que desligou.
- **O que leva:** o tipo do pedido, o título do imóvel, a finalidade e o código do anúncio, com o botão "Ver contato" para `/painel/contatos/:id`, que exige login e confere o acesso. No pedido do proprietário, a finalidade e o tipo do imóvel. **Nunca** vão nome, telefone, e-mail, mensagem, bairro digitado ou qualquer texto livre do titular, nem no assunto. Há teste-sentinela para isso.
- **Preferência:** "Avisos de contato novo" em Minha conta, por pessoa, com o e-mail ligado por padrão (tabela `contact_alert_preferences`; sem linha, ligado). O rodapé do aviso diz por que a pessoa o recebeu e onde desligá-lo.
- **Falha:** sem e-mail de envio configurado, nada sai. Falha de envio registra só o código do erro, nunca o destinatário, e não desfaz nem atrasa a gravação do pedido.

**Trade-off:** quem atende precisa entrar no painel para ver quem pediu. É o custo de não pôr dado do titular numa caixa de e-mail que o site não controla.

**Notificação no celular (#234).** O mesmo aviso sai também como notificação do navegador, nos aparelhos em que a pessoa a ativou ([ADR-022](adr-022-avisos-no-celular.md)), para as mesmas pessoas e no mesmo momento. Ela aparece na tela bloqueada e passa pelo serviço de notificação do navegador, então leva ainda menos: o tipo do pedido, o título do imóvel e o bairro que o anúncio mostra (no pedido do proprietário, o tipo do imóvel e a finalidade). Vale a mesma proibição, com teste-sentinela que decifra a mensagem enviada. A notificação não depende do e-mail de envio nem da preferência do e-mail: é ligada por aparelho.

---

## Emenda — Termos editáveis e prazos por variável de ambiente (#481)

Em 26/12/2026, o mantenedor decidiu que quem instala edita os termos no painel e responde por eles, e que os prazos de guarda são definidos por variável de ambiente. A decisão vale para todos os termos, inclusive os consentimentos dos formulários do site.

Duas regras deste ADR mudam:

| Regra original | Regra nova | Motivo |
| --- | --- | --- |
| Cada texto de consentimento é uma constante versionada no código (item 1) | O texto fica em versões no banco, e o dono edita e publica a dele | O dono é o controlador. O texto diz o que ele promete ao titular, e o projeto não conhece o negócio de cada um |
| O prazo é fixo no código, não é configurável (item 3) | O prazo vem de uma variável de ambiente, com 6 meses de padrão | O prazo também é decisão do controlador. O receio original, de o texto prometer um prazo e a limpeza aplicar outro, é resolvido pelo campo do prazo (§2) e pelo prazo gravado no registro (§3) |

O que não muda: os dados que cada formulário guarda, a finalidade, a caixa de aceite conferida no servidor, a matriz de acesso, as formas de exclusão e a anonimização. Uma instalação que atualiza e não mexe em nada continua com os textos e os prazos de hoje.

> **Situação:** a #482 está implementada: os textos ficam no banco, em versões, sem nenhuma mudança no que o site mostra. A #483 também: o prazo vem de `CONTACT_RETENTION_MONTHS`, com a carência e os avisos das §§4 e 5. A #484 completa a emenda: o dono edita os textos em Configurações → Termos e privacidade.

### 1. Quem responde pelos termos

- **O dono da instalação** é o controlador e responde pelos termos, pela base legal e pelo prazo que escolhe. Cabe ao corretor ou à imobiliária consultar um advogado.
- **O texto inicial do projeto é um ponto de partida, não orientação jurídica.** A tela de edição diz isso num aviso fixo.
- **O projeto não fixa a base legal.** A coluna da tabela do item 1 descreve o que o texto inicial declara. Qualquer que seja a base, a caixa continua obrigatória no formulário: sem ela, nada é gravado.
- **Só o dono edita.** Assistente e corretor recebem a resposta de página inexistente.

### 2. Textos cobertos

| Termo (`kind`) | Onde aparece | Texto inicial | Campo do prazo |
| --- | --- | --- | --- |
| Consentimento do pedido do anúncio (`contact`) | caixa do formulário do anúncio | `contact-v2`: "Autorizo o uso do meu nome, telefone e e-mail (se informado) só para o contato sobre este imóvel. Os dados são apagados {prazo} depois do atendimento." | obrigatório |
| Consentimento do alerta de imóvel novo (`alert`) | caixa do alerta, na busca sem resultado | `alert-v1`: "Quero receber por e-mail os imóveis novos com estes critérios. Posso cancelar a qualquer momento pelo link do próprio e-mail." | não se aplica: o alerta fica até o descadastro |
| Consentimento do proprietário pelo site (`owner-lead`) | caixa de "Anuncie seu imóvel" | `owner-lead-v1`: "Autorizo o uso do meu nome, telefone e e-mail (se informado) só para o contato sobre este imóvel. Se ele não for cadastrado para anúncio, os dados são apagados {prazo} depois do atendimento." | obrigatório |
| Ficha de cliente (`customer`, [#486](#emenda--ficha-de-cliente-486)) | tela "Criar ficha", no painel | `customer-v1`, na [emenda](#emenda--ficha-de-cliente-486) | obrigatório |
| Aviso de privacidade (`privacy`) | página `/privacidade` | `privacy-v1`: o conteúdo atual da página | obrigatório |

- **Campos.** O sistema preenche `{prazo}` com o prazo em vigor, número e unidade ("6 meses"). Nos consentimentos, é o único campo. A página `/privacidade` tem também o nome comercial, o CRECI, os contatos, o prazo do alerta não confirmado e o da ficha de cliente (`{prazo-ficha}`, #487). Com o padrão, o resultado é igual ao texto de hoje.
- **Texto e prazo andam juntos.** Um texto vazio, ou sem o campo do prazo onde ele é obrigatório, não é publicado.
- **Formato.** O consentimento é uma frase curta, com limite de tamanho, em texto puro. A página aceita títulos de seção, parágrafos, listas, negrito e links, sem HTML livre. O servidor escapa o texto e confere o destino dos links.
- **Fora da edição.** O aceite da lista pública de imobiliárias (`agency-directory-v1`) é dado pelo próprio dono a quem opera o serviço ([ADR-025](adr-025-lista-publica-de-imobiliarias.md)) e continua fixo. O cliente da demanda, que estava em aberto aqui, entrou na [emenda da #574](#emenda--procura-sem-ficha-de-cliente-574), sem termo de consentimento.

### 3. Versões e prova do aceite

- **Tabela própria**, com o tipo, o identificador da versão, o texto com os campos, a origem (projeto ou dono), a versão do projeto que serviu de base, a data e quem publicou. O par tipo e versão é único.
- **Versão publicada não muda nem é apagada.** Publicar cria outra. Os termos não são dados pessoais de terceiros e não têm prazo de guarda.
- **Identificadores.** Os do projeto continuam os atuais (`contact-v1`, `contact-v2`, `alert-v1`, `owner-lead-v1`), e a página começa em `privacy-v1`. Os do dono levam `-local-` e um número (`contact-local-1`), para nunca coincidir com uma versão futura do projeto. Cabem nos 20 caracteres de `consent_version`. A `contact-v1` entra só como histórico, porque há registros que a aceitaram.
- **Versão em vigor.** Há uma por tipo. Enquanto o dono não edita, é a mais nova do projeto. Depois que ele publica, é a dele, e uma atualização do sistema não a troca: o dono recebe uma pendência para comparar com o texto inicial novo. "Voltar ao texto inicial" volta a seguir o projeto.
- **O que o registro guarda.** A linha do contato, do pedido do proprietário e do alerta guarda a versão aceita e o momento, como hoje. A do contato guarda também o **prazo em meses** que o texto mostrava. O texto da versão com esse prazo é exatamente o que a pessoa leu, e o painel o mostra assim na tela do contato. Os alertas não têm tela própria: cada versão mostra o texto e quantos registros a aceitaram, sem o e-mail de ninguém. Por isso os consentimentos não têm outro campo: o nome comercial, por exemplo, pode mudar depois.
- **Aceite do que foi mostrado.** O formulário leva a versão e o prazo que mostrou. Se um dos dois mudou antes do envio, a página volta com os dados digitados, o texto novo e a caixa desmarcada, e nada é gravado.
- **Pedido repetido em 24 horas** (item 7): é um aceite novo, então a linha passa a ter a versão, o prazo e o momento dele.
- **Quem já está cadastrado** mantém a versão que aceitou. Avisar essas pessoas quando o termo muda fica a critério do dono, e a tela lembra disso. O sistema não envia aviso sozinho.
- **Exportação e mudança de hospedagem.** Os termos entram na exportação aberta ([ADR-012](adr-012-exportacao-e-importacao-dos-dados.md#4-o-que-vai-e-o-que-fica)) e, com o resto do banco, no pacote de mudança ([ADR-027](adr-027-pacote-de-mudanca-de-hospedagem.md)). Na importação aditiva, um termo do dono recebe um número novo se o identificador já existir com outro texto, e só entra em vigor se o dono marcar a opção de substituir a identidade do site.

### 4. Prazos de guarda

Uma variável só, `CONTACT_RETENTION_MONTHS`, vale para os casos que hoje usam o mesmo prazo:

| Dado | Prazo | Padrão | Limites |
| --- | --- | --- | --- |
| Contato do interessado, depois do encerramento | `CONTACT_RETENTION_MONTHS` | 6 meses | 6 a 60 meses |
| Contato aberto sem nenhuma alteração | `CONTACT_RETENTION_MONTHS` | 6 meses | 6 a 60 meses |
| Proprietário pelo site que não virou imóvel | `CONTACT_RETENTION_MONTHS` | 6 meses | 6 a 60 meses |
| Visita com nome avulso, depois da data | `CONTACT_RETENTION_MONTHS` | 6 meses | 6 a 60 meses |
| Ficha de cliente, depois da última interação ([#486](#emenda--ficha-de-cliente-486)) | `CUSTOMER_RETENTION_MONTHS` | 24 meses | 6 a 60 meses |
| Alerta não confirmado | fixo | 7 dias | — |
| Alerta confirmado | fixo | até o descadastro | — |
| Proprietário de imóvel do painel | fixo | enquanto o imóvel existir, ou até "Apagar dados do proprietário" | — |

Os demais prazos técnicos (links, chaves, janelas de repetição e limites) também continuam fixos.

- **Valor.** Número inteiro de meses, lido na inicialização. Ausente ou vazia, a variável vale 6.
- **Valor inválido ou fora dos limites** não impede o site de subir: vale o padrão, com registro no log e uma pendência para o dono. Se isso encurta o prazo que valia, segue a regra da redução (§5), então um erro de digitação não apaga nada na hora.
- **Só para leitura no painel.** Configurações mostra os prazos em vigor.
- **Um valor só em todo lugar.** A limpeza, as consultas do painel, os termos e as demais telas e e-mails que citam o prazo leem do mesmo lugar. A tela de um registro mostra o prazo dele (§5).

### 5. Quando o prazo muda

O site guarda no banco o prazo que a limpeza aplica, para perceber a mudança na inicialização. O contato e a visita guardam o prazo que valia quando o dado entrou. As linhas que já existem recebem 6 meses, o prazo que todas as versões até aqui prometeram.

**A limpeza e as consultas usam, em cada registro, o menor entre o prazo dele e o prazo aplicado.**

- **Aumento.** Vale para os registros novos. Quem aceitou "6 meses" continua sendo apagado em 6 meses, porque foi isso que o texto prometeu. A tela de Configurações explica a diferença.
- **Redução.** Vale para todos, depois de uma **carência de 30 dias**:
  - os termos mostram o prazo novo na hora, e os registros novos já o seguem;
  - para os registros antigos, o prazo aplicado continua o anterior durante a carência. O que venceria só por causa da mudança segue visível e não é apagado; o que vence pelo prazo anterior sai normalmente;
  - uma pendência do dono diz o prazo antigo, o novo, a data em que a limpeza passa a valer e quantos registros ela vai apagar;
  - terminada a carência, o prazo aplicado passa a ser o novo, e a limpeza seguinte apaga de uma vez o que venceu. Isso não tem volta.
- **Outra mudança durante a carência.** Se o valor volta ao prazo aplicado ou o supera, a redução é cancelada e nada é apagado por ela. Se continua menor, os 30 dias recomeçam.
- **Exclusão a pedido** (item 4) não espera a carência.

Assim, nenhum registro fica além do prazo que o texto aceito prometeu. Depois de uma redução, ele pode sair antes. Durante a carência, `/privacidade` já mostra o prazo novo, e um registro antigo pode passar dele por até 30 dias, sempre dentro do prazo que valia quando o dado entrou.

### 6. Um caso novo de guarda de dados

A issue que cria o caso começa por uma emenda a este ADR, com a linha dele nas tabelas do item 1, do item 3 e das §§2 e 4 desta emenda. Depois, acrescenta, sem mudar o mecanismo:

1. **O próprio termo:** um tipo novo com o texto inicial, gravado como a primeira versão. Ele aparece sozinho na tela de edição.
2. **O próprio prazo:** uma variável `<CASO>_RETENTION_MONTHS`, com padrão, limites, a mesma validação e a mesma carência, ou um prazo fixo, com o motivo. O caso não reaproveita `CONTACT_RETENTION_MONTHS`: cada termo promete o prazo do próprio caso. *Exceção de 2027-01-02: a procura sem ficha ([#574](#emenda--procura-sem-ficha-de-cliente-574)), que não tem termo.*
3. **A própria seção em `/privacidade`,** numa versão nova do texto inicial, com uma âncora própria no título (`{#caso}`), que é o que identifica a seção. A mesma âncora vai na tabela do item 1. Se o dono já editou a página, a seção nova aparece no fim dela até ele publicar uma versão a partir desse texto. O campo de edição já abre com ela, e marcar o texto como comparado não a tira do site. O formulário nunca coleta um dado que o aviso não descreve.
4. **O caso no teste-sentinela** (item 8) e os testes do prazo e da carência.

**Trade-offs:** o projeto deixa de garantir o conteúdo dos termos, e um dono pode publicar um texto ruim. O prazo pode chegar a 60 meses, com mais dado pessoal guardado por mais tempo. Os registros de uma mesma instalação podem ter prazos diferentes. A mudança de prazo exige acesso às variáveis da hospedagem e um reinício.

---

## Emenda — Horário da visita escolhido no anúncio (#495)

O formulário do anúncio passa a oferecer os horários livres de quem atende, para o corretor não ter de combinar a hora por mensagem. Isso cria uma leitura pública derivada de `visits`, que o item 2 proibia, e um dado novo do interessado: o horário pedido.

- **O que a página mostra:** só os instantes livres dos próximos 14 dias, numa lista. Não diz de quem são, por que um horário falta, nem cita outra visita, outro imóvel ou outra pessoa. `publicSlots` (`src/agenda/schedule.ts`) é a única função pública que lê `visits`, e só o começo e a duração. Há teste-sentinela.
- **De quem são os horários:** da pessoa responsável pelo imóvel, se ela tem acesso ao painel; sem ela, do dono, na mesma ordem do aviso de contato novo (#232). Sem horários configurados, com mais de um dono com horários, no rodízio de imóvel sem responsável (quem atende só é conhecido no envio) e na temporada, o formulário pede só o melhor período, como antes.
- **O que é guardado:** o horário, na linha de `visits` ligada ao contato, com a situação "A confirmar" e a marca de que veio do site. A finalidade, a base (consentimento) e o prazo são os do contato. O texto do consentimento não muda, porque o dado continua servindo só ao contato sobre aquele imóvel. A página `/privacidade` passa a citar o horário, na versão `privacy-v2` do texto inicial (migração 0056); quem editou a página recebe a pendência para comparar.
- **A visita não se confirma sozinha.** O horário pedido fica reservado até o corretor confirmar, propor outro ou cancelar. O interessado recebe a resposta pelos canais que já existiam: o convite por e-mail, se deixou o endereço, e o WhatsApp aberto por quem atende.
- **Dois pedidos para o mesmo horário:** os pedidos entram um por vez (`lockIntake`), e o horário é conferido de novo na gravação. O segundo volta ao formulário, e nada dele é gravado. A confirmação usa a mesma trava e recusa a segunda visita vinda do site no mesmo intervalo.
- **Limite por telefone:** até 3 visitas a confirmar por telefone, no site todo. No limite, o formulário volta com uma mensagem neutra e a opção de enviar sem horário. Valem também a isca, o carimbo, o limite por IP e o teto por hora do item 7.
- **Pedido repetido:** o que atualiza um contato aberto (item 7) troca o horário ainda sem acordo (a confirmar, ou com outro horário proposto pelo corretor) em vez de ocupar outro. Quem atende é avisado do primeiro horário pedido num contato já aberto e do que responde a uma proposta; a troca de um horário ainda a confirmar não gera aviso. O aviso continua sem dado do titular e não leva o horário.
- **Exclusão:** apagar o contato cancela a visita ainda a confirmar, porque ninguém poderia responder, e o horário volta a ficar livre.

**Trade-offs:** quem acompanha a lista por dias percebe que horários somem, o que é próprio de qualquer agenda pública. Quem conhece o telefone de alguém pode inferir, com vários pedidos, que já há visitas a confirmar com ele; cada tentativa cria um pedido visível ao corretor e gasta os limites do item 7.

---

## Emenda — Contato registrado no painel (#488)

Quem liga, chama no WhatsApp, vem de um portal ou para diante da placa não passa pelo formulário e ficava fora da lista, das etapas e do resumo do mês. O painel passa a ter **"Novo contato"**, em que quem atende registra essa pessoa num imóvel. É um caso novo: o dado não nasce no site, e o titular não está na tela.

- **O registro não finge um consentimento.** Ninguém marcou a caixa do site, então a versão do termo e o momento do aceite ficam vazios, e a página do contato diz quem registrou e quando, no lugar da autorização aceita. A base é a da visita com nome avulso: procedimentos preliminares, a pedido do titular (art. 7º, V). Só se registra quem pediu o contato, e a tela diz isso.
- **O que é guardado:** os dados da linha do item 1. Sem mensagem nem outro texto livre.
- **"Como chegou"** é uma lista fechada: telefone, WhatsApp, portal, placa, indicação ou presencial. É outra coisa que a origem da visita ao site ([ADR-010](adr-010-estatisticas-sem-rastrear-visitantes.md)), que fica vazia. Registrar um contato não muda nenhuma estatística do anúncio. Os pedidos dos formulários têm o valor "Site".
- **Qual portal:** um dos destinos ligados em Divulgação ([ADR-024](adr-024-destinos-de-divulgacao.md)) ou "Outro portal". Todos os papéis veem só o nome do destino; a chave, o endereço e a seleção continuam só do dono.
- **Quem registra:** dono e assistente, em qualquer imóvel; o corretor, só nos que mantém (`canManageProperty`), conferido no servidor.
- **Quem atende:** o corretor que registrou. No registro do dono ou do assistente, o responsável pelo imóvel ou, sem ele, ninguém. A vez do rodízio não é gasta: ela é dos pedidos do site. Quem atende recebe o [aviso de contato novo](#emenda--aviso-de-contato-novo-a-quem-atende-232), com o mesmo conteúdo, menos quando foi ele quem registrou.
- **O resto é igual ao dos demais contatos:** etapas, agenda, matriz de acesso, prazo (`CONTACT_RETENTION_MONTHS` em vigor no registro), "Apagar agora" e anonimização.
- **Telefone repetido:** com outro contato aberto do mesmo telefone, nada é gravado, e a tela mostra os que já existem e a opção "Registrar mesmo assim". Só entram os contatos que a pessoa vê. Os que ela não vê não são citados nem contados.
- **E-mail:** a confirmação do pedido só sai se quem registra marcar que a pessoa informou o endereço para recebê-la. A marcação vem desligada. O texto diz que o pedido foi registrado pela equipe e leva o link "Apagar meus dados". Vale o limite de uma confirmação por endereço a cada 24 horas. O convite da visita segue a regra da #169.
- **Textos:** a página `/privacidade` ganha a seção `{#contato-registrado}`, na versão `privacy-v3` do texto inicial (migração 0057). Nenhum termo de consentimento novo é criado, porque não há aceite a registrar.
- **Quem ainda não escolheu um imóvel** continua em Demandas ([ADR-013](adr-013-demandas-de-compra-ou-aluguel.md)). A tela tem o atalho.

**Trade-offs:** o titular pode não saber que foi registrado, porque nada é enviado a ele por padrão. A página `/privacidade` explica o caso, e ele pode pedir a exclusão pelos canais dela. O aviso de telefone repetido não conta ao corretor que outra pessoa da equipe já atende o mesmo telefone, porque isso revelaria um contato que ele não pode ver.

---

## Emenda — Ficha de cliente (#486)

Hoje o contato é um pedido ligado a um imóvel e perde a identificação no fim do prazo. A mesma pessoa que pede dois imóveis, faz uma visita e tem uma demanda aparece em registros soltos. O site passa a ter uma **ficha de cliente**, que une esses registros e dura mais que o pedido.

O mantenedor decidiu em 26/12/2026:

- O site pode guardar dados de clientes por mais de 6 meses.
- A ficha nasce só por ação do corretor, depois de falar com a pessoa. O pedido do site não vira ficha sozinho.
- O prazo é de 24 meses sem interação, por variável de ambiente, com 24 como padrão.
- A ficha tem um termo próprio, que o dono edita como os demais.

> **Situação:** implementada na #487, com o termo `customer-v1`, a variável `CUSTOMER_RETENTION_MONTHS` e a seção "Ficha de cliente" em `/privacidade` (`privacy-v4`). As notas e os retornos vieram na [#498](#emenda--histórico-do-atendimento-498), e as tarefas, na [#499](#emenda--tarefas-do-atendimento-499).

### O que a ficha guarda

- **Dados:** os da linha "Cliente" do item 1. Sem CPF, endereço ou renda. As observações levam a orientação de texto livre do item 1.
- **Preferências de busca:** ficam nas demandas ligadas, e não repetidas na ficha.
- **Tabela própria:** `customers`, com o contato, a visita e a demanda apontando para ela.
- **O pedido do proprietário não vira ficha.** A finalidade é outra, e ele já tem o caminho dele: "Converter em imóvel" ([#210](#emenda--proprietário-pelo-site-210)). Quem também procura um imóvel ganha uma ficha criada à parte.

### Como nasce e como a concordância é registrada

- **Só por ação de quem usa o painel**, a partir de um contato, de uma demanda ou em branco. Nenhuma rotina cria uma ficha nem liga um registro a ela. O sistema pode sugerir a ficha com o mesmo telefone, só entre as que a pessoa vê.
- **Marcação obrigatória.** Não há caixa de aceite do titular, porque ele não está na tela. A tela mostra o termo em vigor, e quem cria a ficha marca "A pessoa foi informada deste texto e concordou", com a data em que isso aconteceu (hoje, por padrão; nunca no futuro). O servidor confere a marcação: sem ela, nada é gravado.
- **A ficha guarda** a versão do termo, o prazo em meses que ele mostrava, a data da concordância e quem a registrou. Vale a regra do [aceite do que foi mostrado](#3-versões-e-prova-do-aceite): se o texto ou o prazo mudou com a tela aberta, ela volta com o texto novo e a marcação vazia.
- **Texto inicial** (`customer-v1`): "Guardamos seu nome, telefone, e-mail (se informado), o que você procura e as anotações do atendimento para continuar ajudando você a encontrar um imóvel. Os dados são apagados {prazo} depois do último atendimento, ou antes, se você pedir."

### Prazo e interação

O prazo vem de `CUSTOMER_RETENTION_MONTHS`: número inteiro de 6 a 60, com 24 de padrão. Valem as regras da emenda da #481 para [valor inválido](#4-prazos-de-guarda), [aumento, redução e carência](#5-quando-o-prazo-muda). A ficha guarda o prazo em meses que valia quando foi criada.

A conta começa na **última interação**, que é a data mais recente entre:

| Conta como interação | Data usada |
| --- | --- |
| Criação da ficha | a da criação |
| Contato novo ligado à ficha, do site ou registrado no painel | a da chegada do contato |
| Visita ligada, que não foi cancelada | o dia da visita, mesmo no futuro |
| Demanda ligada, criada ou reaberta | a da criação ou da reabertura |
| Nota ou retorno registrado por quem atende, na ficha ou num contato ligado (#498) | a do registro |
| Tarefa criada ou concluída, na ficha ou num contato ligado (#499) | a da criação ou da conclusão, nunca o dia marcado |
| Mudança de etapa feita por uma pessoa | a da mudança |

- **Não conta:** abrir a ficha, corrigir um dado, trocar o responsável, publicar um termo, nem o que o sistema faz sozinho (avisos, encerramento por prazo).
- **Vale a data do fato, não a da ligação.** Ligar hoje um contato de um ano atrás não estende o prazo.
- **A data é calculada, não guardada** (#487). A consulta e a limpeza leem os fatos nos registros ligados, então desligar ou cancelar um deles corrige o prazo sozinho. A ficha guarda só o que não dá para recalcular: o momento da criação e, quando um registro ligado é apagado, o dia da última interação dele, sem hora.
- **Aviso 30 dias antes** nas pendências de quem vê a ficha.
- **Ficha vencida some das consultas na hora**, mesmo que a limpeza ainda não tenha rodado. Agir num registro ligado a ela, nesse intervalo, não a traz de volta.

### Relação com o pedido do site

- **O pedido que não virou ficha** segue o prazo do formulário, `CONTACT_RETENTION_MONTHS`.
- **O contato e a visita ligados a uma ficha** seguem o prazo dela, no lugar do próprio, mesmo que seja menor. É a única exceção à regra do menor prazo da [emenda da #481](#5-quando-o-prazo-muda), e só existe porque a pessoa concordou com outro termo. O contato mantém a versão e o prazo que aceitou no formulário, como prova.
- **Desligar um contato da ficha** devolve o prazo do formulário. Se ele já venceu, a identificação sai na limpeza seguinte, e a tela avisa antes.

### Quem vê

- Dono e assistente veem todas. O corretor vê as que têm ele como responsável. Para ele, a ficha alheia, a inexistente e o id malformado respondem o mesmo 404.
- Quem cria a ficha é o responsável, se for corretor. O corretor sem pessoa na Equipe não cria ficha, porque não a veria (#487). Só o dono e o assistente trocam o responsável. Sem responsável com acesso ao painel, só eles a veem.
- **Ver a ficha não abre os registros ligados.** Cada contato, visita ou demanda aparece nela só para quem já podia vê-lo.
- **Ver o registro não abre a ficha.** Quem vê uma demanda ligada a uma ficha alheia lê "Cliente com ficha", sem o nome nem o contato (#487).
- A ficha não sai em nenhuma resposta sem login, nos avisos por e-mail ou no celular, nem na exportação aberta ([ADR-012](adr-012-exportacao-e-importacao-dos-dados.md#4-o-que-vai-e-o-que-fica)). A demanda ligada vai na exportação só com os critérios. O pacote de mudança de hospedagem ([ADR-027](adr-027-pacote-de-mudanca-de-hospedagem.md)) leva a ficha com o resto do banco.

### Exclusão

A ficha é **apagada**, e não anonimizada, porque nenhuma contagem depende dela. O efeito é o mesmo no fim do prazo e a pedido, numa transação:

- a linha da ficha é removida, com as notas (#498), o texto das tarefas (#499) e a parceria dela (#528);
- os contatos e as visitas ligados perdem a identificação pela regra do item 5 e continuam nas contagens. O contato ainda aberto é encerrado como perdido, motivo "sem retorno";
- as demandas ligadas perdem nome, contato e observações e são encerradas. Os critérios, sem identificação, ficam só para consulta: a demanda não é mais editada, reaberta nem ligada a outra ficha, e um formulário aberto antes não traz os dados de volta (#487).

Os caminhos são:

1. **"Apagar agora"** na ficha, para quem a vê, no padrão do item 4. A confirmação avisa que a exclusão vale para todos os registros ligados, inclusive os que a pessoa não vê, sem dizer quais são.
2. **Pedido do titular** pelo canal de `/privacidade`, que o dono atende com o "Apagar agora".
3. **"Apagar meus dados"**, no e-mail de um contato ligado, apaga também a ficha. O link promete apagar os dados da pessoa, e ela não sabe que há dois registros.

"Apagar agora" num contato ligado apaga só aquele contato. A ficha continua.

**Trade-offs:** a prova da concordância é a declaração de quem atende, mais fraca que uma caixa marcada pelo titular. O nome e o telefone de quem virou cliente ficam por mais tempo no site. Quem apaga pelo link do e-mail leva junto o histórico que o corretor montou.

---

## Emenda — Histórico do atendimento (#498)

O contato e a ficha guardavam só a situação de hoje. Quem recebia um contato de outra pessoa não sabia o que já tinha sido dito, e o site não sabia quando alguém retornou. As duas telas ganham o **"Histórico"**: uma linha do tempo, do mais recente ao mais antigo, com o que o site registra sozinho e o que a pessoa anota.

- **O que é guardado:** na tabela `service_history`, cada linha pertence a um contato **ou** a uma ficha e tem o tipo, a hora e quem registrou. Os tipos são a nota (texto livre, até 1.000 caracteres), o retorno ("Liguei", "Mandei mensagem" ou "Não atendeu"), a mudança de etapa, com o motivo da perda, e a troca de responsável.
- **O que não é repetido:** o pedido, a visita, a demanda e a criação da ficha são lidos dos próprios registros quando a tela abre. Assim, uma visita apagada ou alheia não deixa cópia no histórico. O contato antigo, sem nenhuma linha, mostra a chegada, as visitas e a última mudança de etapa que o site conhece.
- **As notas são dados do atendimento.** Têm a finalidade, a base e o prazo do registro a que pertencem, e a tela mostra a orientação de texto livre do item 1. Nenhum termo de consentimento muda. A página `/privacidade` passa a citar as anotações e as datas de retorno nos três tipos de pedido (`privacy-v5`, migração 0059); a seção da ficha já citava as anotações.
- **Exclusão:** as linhas somem com o registro. A ficha as leva em cascata, e a anonimização do contato as apaga na mesma transação, em qualquer caminho: "Apagar agora", "Apagar meus dados", "Converter em imóvel" e a limpeza por prazo.
- **Quem vê:** quem vê o contato vê o histórico dele, e quem vê a ficha vê o dela. Na ficha, as linhas de um contato, de uma visita ou de uma demanda ligados só aparecem para quem já podia ver esse registro. A nota da ficha não aparece no contato.
- **Corrigir:** quem registrou, o dono e o assistente apagam uma nota ou um retorno, com confirmação. Não há edição. As linhas do sistema não se apagam uma a uma.
- **Primeiro retorno:** o contato guarda a hora do primeiro retorno registrado (`first_return_at`), para medir o tempo de resposta. "Não atendeu" conta, porque é uma tentativa. Quando o contato é apagado, sobra só o dia.
- **Etapa:** "Liguei" e "Mandei mensagem" tiram o contato de Novo, como o botão "Responder no WhatsApp", que passa a registrar "Mandei mensagem". "Desfazer" retira esse registro, só para quem pode apagá-lo. "Não atendeu" não muda a etapa.
- **Contato parado (#490):** os dias contam do último retorno registrado no contato. Sem nenhum, contam da última alteração, como antes. Nota e mudança de etapa não são retorno. O retorno registrado na ficha não muda a marca dos contatos ligados, porque não diz de qual deles se tratou.
- **Prazo:** nota e retorno contam como [interação](#prazo-e-interação) da ficha, na data em que foram registrados. No contato sem ficha, contam como alteração: o contato aberto não vence como esquecido, e o encerrado mantém o prazo contado do encerramento. Apagar o contato guarda na ficha só o dia da última nota ou retorno.

**Trade-offs:** o texto livre pode receber um dado que não devia estar ali, e só a orientação da tela evita isso. Quem perde o acesso ao contato perde também as notas que escreveu nele. Converter um pedido de proprietário em imóvel apaga o histórico, porque o cadastro do proprietário tem outra finalidade; a tela avisa antes.

---

## Emenda — Tarefas do atendimento (#499)

O site mostrava o que já tinha sido feito num atendimento, mas não o que falta fazer. O contato, a ficha de cliente e o imóvel ganham **tarefas**: o que fazer, o dia e a hora, e quem faz.

- **O que é guardado:** na tabela `service_tasks` (migração 0060), cada tarefa pertence a um contato, a uma ficha **ou** a um imóvel, e a só um deles. Ela tem um texto livre de até 200 caracteres, o horário marcado, quem faz, quem criou, quando foi criada, quem a concluiu e quando, e a hora em que o lembrete saiu.
- **As tarefas são dados do atendimento.** A de um contato ou de uma ficha tem a finalidade, a base e o prazo do registro a que pertence, e a tela mostra a orientação de texto livre do item 1. Nenhum termo de consentimento muda, e a página `/privacidade` continua valendo: ela já cita as anotações de quem atende.
- **A tarefa de um imóvel não tem prazo de guarda,** porque o imóvel não é dado de cliente. A tela pede para não anotar dados de cliente nela e para criar a tarefa no contato ou na ficha da pessoa.
- **Exclusão:** as tarefas somem com o registro, com o texto. A ficha e o imóvel as levam em cascata, e a anonimização do contato as apaga na mesma transação, em qualquer caminho: "Apagar agora", "Apagar meus dados", "Converter em imóvel" e a limpeza por prazo. A tarefa de um registro vencido some das telas e não gera lembrete, mesmo antes da limpeza.
- **Quem vê:** quem vê o registro vê as tarefas dele, e cada pessoa vê também as que estão com ela. Quem está com a tarefa e não vê o registro, ou deixou de ver, lê o texto e o tipo do registro, sem o nome nem o link. A tarefa alheia e a inexistente respondem o mesmo 404.
- **Quem faz:** o corretor cria tarefas só para ele. O dono e o assistente escolhem entre as pessoas com acesso ao painel que veem aquele registro. Se o acesso da pessoa for removido, a tarefa fica sem responsável e aparece para quem vê o registro.
- **Corrigir:** quem vê a tarefa a edita, conclui e reabre. Apagam quem a criou, o dono e o assistente, como nas notas.
- **Histórico:** a linha do tempo do contato e a da ficha mostram a tarefa criada e a concluída, lidas da própria tarefa, sem cópia em `service_history`. Reabrir tira a conclusão da linha do tempo, e apagar tira as duas. O imóvel não tem linha do tempo: a seção "Tarefas" do Resumo mostra as abertas e as concluídas.
- **Lembrete:** sai uma vez, para quem está com a tarefa, no primeiro acesso ao site depois da hora marcada, pelos canais que já existem: a notificação nos aparelhos ativados ([ADR-022](adr-022-avisos-no-celular.md)) e o e-mail, que cada pessoa desliga em Minha conta. Os dois dizem o horário, o tipo do registro ("Contato", "Pedido de proprietário", "Ficha de cliente" ou "Imóvel") e o título do imóvel, quando há. **Nunca** levam nome, telefone, e-mail, mensagem nem o texto da tarefa, que é livre e pode ter esses dados. Um teste-sentinela confere.
- **O lembrete pode atrasar.** Sem o [disparo externo](adr-002-stack-da-aplicacao.md#5-tarefas-periódicas-revisão-de-2026-12-26), que é opcional, um site sem visitas não o envia na hora, e a tela avisa. A tarefa vencida está nas pendências do Início de qualquer jeito. O resumo semanal leva só a contagem.
- **Uma tentativa só.** O lembrete é reivindicado no banco antes do envio, então dois acessos ao mesmo tempo não o duplicam. Se o envio falhar, ele não é repetido. Mudar o horário da tarefa ou quem a faz marca outro lembrete.
- **Prazo:** criar e concluir uma tarefa contam como [interação](#prazo-e-interação) da ficha, na data em que aconteceram. O dia marcado não conta: uma tarefa para daqui a um ano não estica a guarda dos dados. No contato sem ficha, criar e concluir contam como alteração, como a nota.

**Trade-offs:** quem recebe o lembrete precisa abrir o painel para saber o que fazer. O texto livre pode receber um dado que não devia estar ali, e na tarefa de imóvel ele não sai por prazo; só a orientação da tela evita isso. Quem perde o acesso a um contato continua lendo o texto das tarefas que estão com ele, até que o dono ou o assistente as passe a outra pessoa.

---

## Emenda — Corretor parceiro (#528)

Corretores dividem negócios: um tem o imóvel, o outro traz o cliente. Isso era combinado por mensagem, e o painel não tinha onde anotar. O imóvel, o contato e a ficha de cliente ganham o bloco **"Parceria"**.

- **O que é guardado:** na tabela `partnerships` (migração 0061), cada linha pertence a um imóvel, a um contato **ou** a uma ficha, e a só um deles, com no máximo uma por registro. Ela tem o nome do corretor parceiro, o CRECI, o telefone, a parte da comissão que fica com ele e uma observação de até 300 caracteres, com a orientação de texto livre do item 1.
- **É dado profissional de terceiro.** O parceiro é parte do que foi combinado, então a base é a execução de contrato (art. 7º, V), e não há termo de consentimento. A página `/privacidade` ganha a seção "Corretor parceiro" (`privacy-v6`).
- **Prazo:** o do registro a que pertence, sem variável própria. Anotar ou corrigir a parceria não conta como atendimento: não adia o prazo do contato nem o da ficha.
- **Exclusão:** a parceria some com o registro. O imóvel e a ficha a levam em cascata, e a anonimização do contato a apaga na mesma transação, em qualquer caminho: "Apagar agora", "Apagar meus dados" e a limpeza por prazo. "Apagar parceria" atende o parceiro que pede, sem mexer no resto. "Apagar dados do proprietário" não a apaga, porque o parceiro é outra pessoa; a confirmação avisa.
- **Quem vê:** no imóvel, quem vê os dados do proprietário; no contato e na ficha, quem vê aquele registro. A parceria de um contato ligado não aparece na ficha, nem a da ficha no contato. O registro alheio responde o mesmo 404.
- **O pedido do proprietário não tem o bloco.** Nele não há cliente trazido por um parceiro. Depois de "Converter em imóvel", a parceria é anotada no imóvel.
- **Exportação:** a parceria do imóvel vai no pacote do dono desde a versão 1.10 do formato, porque faz parte do cadastro dele. A do contato e a da ficha ficam, como os próprios contatos e fichas ([ADR-012](adr-012-exportacao-e-importacao-dos-dados.md#4-o-que-vai-e-o-que-fica)). O pacote de mudança de hospedagem leva todas.
- **Nunca sai sem login:** site, feeds, agentes, seleção por link, relatório ao proprietário e ficha impressa não leem a tabela. O teste-sentinela confere.

O site não calcula valores, não registra pagamento e não troca a parceria com outros sites.

**Trade-offs:** a parceria anotada num contato ou numa ficha não vai para outra instalação pela exportação. Quem anota a mesma parceria no imóvel e no contato a escreve duas vezes.

---

## Emenda — Procura sem ficha de cliente (#574)

"Clientes procurando" ([ADR-013](adr-013-demandas-de-compra-ou-aluguel.md)) guarda o nome, o contato e as observações de quem pediu para ser avisado. A procura ligada a uma ficha já seguia a ficha. A sem ficha não tinha prazo, não podia ser apagada e levava esses dados na exportação. Ela passa a ser um caso próprio.

- **Finalidade e base:** avisar a pessoa de imóveis que combinam com o que ela pediu. A base inicial é a do contato registrado no painel: procedimentos preliminares, a pedido do titular (art. 7º, V). Não há aceite a registrar, então não há termo novo.
- **Prazo:** o de `CONTACT_RETENTION_MONTHS`, contado do encerramento ou, na procura ativa, da última alteração. Abrir a procura não conta. Cada procura grava os meses que valiam no cadastro (`demands.retention_months`), e vale o menor entre eles e o prazo aplicado, com a mesma carência da redução (emenda da #481, §5).
- **Por que não há uma variável própria:** o §6 da emenda da #481 pede um prazo próprio porque cada termo promete o seu. Aqui não há termo, e o pedido é o mesmo atendimento do contato registrado no painel, só que sem um imóvel escolhido. Outro valor confundiria quem instala (alternativa J).
- **Sem dado, sem prazo:** a procura que só tem os critérios não identifica ninguém e não vence. Se ela foi encerrada há mais tempo que o prazo, não aceita dados do cliente até ser reaberta, porque eles venceriam ao ser gravados.
- **O que acontece no fim:** nome, contato e observações saem, a procura é encerrada, e os critérios ficam só para consulta: ela não é mais editada, reaberta, renovada nem ligada a uma ficha. A procura vencida já aparece assim em toda leitura, mesmo antes da limpeza.
- **Aviso antes:** a procura ativa aparece nas pendências de quem a vê 30 dias antes, com a data e o botão **"Ainda procura"**, que recomeça o prazo. Editar também o recomeça. O resumo semanal leva só a contagem.
- **"Apagar agora":** na procura, com confirmação, para quem a vê, com o mesmo efeito do prazo. A alheia, a já apagada e a inexistente respondem o mesmo 404. Na procura ligada, apaga só ela; a ficha continua e guarda o dia da interação, como no contato.
- **Desligada da ficha,** a procura volta ao próprio prazo. A tela avisa quando ele já passou.
- **Procuras que já existiam:** nenhuma perde dados na atualização. A migração 0064 dá a elas o prazo aplicado no site e 30 dias de carência (`demands.grace_until`). Nesse tempo, o dono vê, no Início, em Prazos de guarda e no resumo semanal, a data e quantas vão sair.
- **Exportação:** desde a versão 1.14, a procura vai só com os critérios ([ADR-012](adr-012-exportacao-e-importacao-dos-dados.md#4-o-que-vai-e-o-que-fica)). Um pacote antigo ainda entra com os dados do cliente, com o prazo do site de destino contado das datas do pacote e os mesmos 30 dias de carência.
- **Textos:** a página `/privacidade` ganha a seção `{#procura}`, na versão `privacy-v7` do texto inicial. O formulário diz o prazo e leva a orientação de texto livre do item 1.

**Trade-offs:** quem muda de site pela exportação perde o nome e o contato de quem procura; o [pacote de mudança de hospedagem](adr-027-pacote-de-mudanca-de-hospedagem.md) leva tudo. Uma procura ativa esquecida é encerrada sozinha, e o aviso de 30 dias é a chance de mantê-la. Um cliente que renova sempre pode ficar sem limite total de tempo, porque cada "Ainda procura" afirma que o pedido continua de pé.

---

## Emenda — Aviso de privacidade completo (#575)

A página `/privacidade` descrevia o proprietário que chega pelo formulário, mas não o cadastrado pela equipe no painel, e não falava de dados fora do Brasil nem da reclamação à ANPD. O texto inicial ganha a versão `privacy-v8` (migração 0065). Os dados guardados, os prazos e os textos de autorização não mudam.

- **Proprietário cadastrado pela equipe** (`{#proprietario-cadastrado}`): o que é guardado, para quê, a base (inciso V), até quando, quem vê e como pedir a exclusão.
- **Dados fora do Brasil** (`{#fora-do-brasil}`): a frase diz que a hospedagem e o e-mail contratados **podem** guardar ou transmitir os dados fora do país. O projeto não sabe onde cada instalação os guarda, então nenhum texto afirma o lugar. O dono ajusta a frase ao que contratou.
- **Direitos** (`{#direitos}`): saber se há dados, ver, corrigir, apagar, retirar a autorização e reclamar à ANPD (art. 18, §1º).
- **Página editada pelo dono:** as duas seções novas entram no fim dela, pelas âncoras, com a pendência para comparar (§6 da emenda da #481). A mudança na seção de direitos, que já existia, não entra sozinha: o dono a vê ao comparar.
- **Cobertura:** a tabela do item 1 passa a dizer a seção de cada caso, e um teste confere que o texto inicial em vigor tem todas.

---

## Emenda — Anúncio sem autorização do proprietário (#577)

O corretor só pode anunciar com contrato ou autorização escrita do proprietário (Decreto 81.871/1978). O painel passa a avisar quando há oferta no ar e nenhuma autorização anotada, ou quando ela venceu. O aviso nunca impede publicar.

- **Quem vê:** quem mantém o imóvel, como na tabela do item 5. O aviso traz só o título do imóvel e a situação da autorização. No resumo semanal, vai só a contagem.
- **Marca por imóvel:** "Tenho a autorização fora do sistema" ou "Imóvel próprio" tira o aviso e pode ser desfeita. Ela fica em `properties.authorization_waiver`, e não em `property_owners`, porque não é dado do proprietário: vale sem nenhum proprietário cadastrado, continua depois de "Apagar dados do proprietário" e vai na exportação. Registrar uma autorização, ou mudar o tipo ou as datas dela, desfaz a marca: sem isso, a autorização anotada venceria sem aviso.
- **Sem login:** nenhuma resposta mostra a marca nem diz se há autorização.

---

## Alternativas consideradas

### A — Captcha de terceiros — *rejeitada porque* exige liberar a CSP, envia dados do visitante a outro provedor e piora a acessibilidade. Isca, tempo mínimo e limites resolvem o volume esperado de um site de corretor.

### B — Apagar a linha inteira do contato — *rejeitada porque* zera as contagens do mês, do rodízio, das estatísticas e do relatório ao proprietário. A linha sem nome, telefone, e-mail e texto livre deixa de ser dado pessoal e mantém os números.

### C — Token aleatório guardado como hash para cada link — *rejeitada porque* cada e-mail ao titular precisa do link, o que exigiria uma tabela de tokens e uma escrita por envio. O HMAC sem estado dá o mesmo efeito, e o uso único vem do próprio registro.

### D — Prazo de guarda configurável pelo dono — *rejeitada porque* o texto do consentimento promete um prazo, e um prazo longo sem base legal transfere ao corretor uma decisão jurídica. Seis meses cobrem o atendimento e o retorno. *Revista em 2026-12-26 pela [emenda da #481](#emenda--termos-editáveis-e-prazos-por-variável-de-ambiente-481): o prazo passa a ser definido por variável de ambiente, e o texto mostra sempre o prazo em vigor. O prazo editável no painel continua rejeitado (alternativa H).*

### E — Cifrar no banco nome, telefone e e-mail — *rejeitada por ora porque* a chave fica no mesmo servidor (o `AUTH_SECRET`), então não protege de quem invade a aplicação, e impede busca e ordenação no banco. O acesso ao banco é a fronteira; a chave da agenda, que é um segredo, é cifrada.

### F — Guardar o IP para bloquear spam — *rejeitada porque* o IP é dado pessoal, guardá-lo contraria o [ADR-008](adr-008-identidade-visual.md), e a contagem em memória basta para a janela do limite.

### G — Exclusão só a pedido, feita pelo dono — *rejeitada porque* deixa o titular dependente da resposta do corretor. O link do e-mail resolve sem login; o "Apagar agora" do painel cobre quem pede por outro canal.

As alternativas H a L são da emenda de 2026-12-26 (#481).

### H — Prazo de guarda editável no painel — *rejeitada porque* reduzir o prazo apaga dados de uma vez e sem volta, e um campo de tela torna isso fácil demais. A variável de ambiente separa essa escolha do uso diário do painel, que mostra o prazo só para leitura.

### I — Termos fixos, com a base legal escolhida pelo projeto — *rejeitada porque* o controlador é o dono da instalação. O projeto não conhece o negócio dele, não presta orientação jurídica e não responde pelo que cada um promete ao titular.

### J — Uma variável de prazo para cada formulário — *rejeitada porque* o contato, o pedido do proprietário e a visita são o mesmo atendimento e hoje usam o mesmo prazo. Três valores confundiriam quem instala e o texto de `/privacidade`.

### K — Aplicar o prazo aumentado aos registros antigos — *rejeitada porque* guardaria o dado além do que a pessoa aceitou. Gravar o prazo no registro custa uma coluna e mantém a prova completa.

### L — Apagar na hora o que vence com a redução — *rejeitada porque* um valor digitado errado, ou esquecido numa mudança de hospedagem, apagaria atendimentos sem chance de correção.

As alternativas M a P são da [emenda da #486](#emenda--ficha-de-cliente-486), e a Q, da [emenda da #498](#emenda--histórico-do-atendimento-498).

### M — Criar a ficha sozinha a partir do pedido do site — *rejeitada porque* o formulário pede autorização só para o contato sobre aquele imóvel, com o prazo dele. Guardar por mais tempo e para outro fim pede uma concordância nova, depois de uma conversa.

### N — Anonimizar a ficha vencida, como o contato — *rejeitada porque* nenhuma contagem depende dela. Uma ficha sem nome nem telefone não serve para nada.

### O — Usar `CONTACT_RETENTION_MONTHS` também na ficha — *rejeitada porque* o texto do formulário promete esse prazo a quem só pediu uma informação. Aumentá-lo por causa das fichas guardaria todos os pedidos por mais tempo.

### P — Pedir a confirmação da pessoa por um link — *rejeitada por ora porque* o e-mail é opcional, muitos clientes só têm WhatsApp, e a ficha ficaria parada à espera do clique. Pode voltar se o piloto mostrar que a declaração do corretor não basta.

### Q — Gravar todos os fatos no histórico, inclusive o pedido e a visita — *rejeitada porque* a cópia ficaria para trás quando a visita fosse remarcada, cancelada ou apagada, e mostraria uma visita a quem não pode vê-la. Os contatos antigos também precisariam de uma carga inicial.

### R — Excluir a procura inteira no fim do prazo (#574) — *rejeitada porque* os critérios, sem o nome, não identificam ninguém e mostram o que já foi procurado. É o mesmo resultado da procura ligada a uma ficha apagada.

---

## Consequências

### Positivas

- As seis issues dependentes partem das mesmas regras de dado, acesso, prazo e exclusão, e o checklist de segurança passa a cobri-las.
- O titular apaga os próprios dados sem conta e sem depender do corretor; o corretor cumpre o prazo sem lembrar dele.
- As contagens do painel e dos relatórios sobrevivem à exclusão.
- O site público continua sem serviço de terceiros e sem guardar dado de quem só visita.

### Negativas / trade-offs

- Trocar o `AUTH_SECRET` invalida os links de exclusão e de descadastro já enviados. O titular ainda pode pedir ao dono, e os e-mails seguintes levam links novos.
- O teto global por hora pode ser usado para travar o formulário por até uma hora. O WhatsApp continua disponível.
- O log de requisição da hospedagem segue com o IP de quem envia o formulário, pelo prazo de rotação dela. Ele não guarda o conteúdo do formulário.
- Os dados do proprietário ficam enquanto o imóvel existir, e o imóvel não é excluído no MVP: apagá-los depende do botão.
- O texto do consentimento do protótipo P06 muda para casar com o prazo.

---

## Plano de execução

| Issue | O que segue deste ADR |
| --- | --- |
| #166 | tabela `contacts`, consentimento, isca, tempo mínimo, limites, matriz de acesso, "Apagar agora", prazos, limpeza, página `/privacidade` e teste-sentinela |
| #167 | e-mail opcional e o link "Apagar meus dados" |
| #168 | atribuição do contato ao corretor do rodízio (entra na matriz de acesso) |
| #169 | tabela `visits`, nome avulso, endereço `.ics` com chave e convite ao interessado |
| #170 | etapas, motivo da perda e anonimização das observações |
| #171 | tabela `property_owners`, aba privada e "Apagar dados do proprietário" |
| #175 | tabela `search_alerts`, dupla adesão, descadastro e limite de confirmações |
| #210 | página "Anuncie seu imóvel", tabela `owner_leads`, consentimento `owner-lead-v1` e "Converter em imóvel" ([emenda](#emenda--proprietário-pelo-site-210)) |
| #232 | aviso de contato novo por e-mail a quem atende, sem dado do titular, e a preferência `contact_alert_preferences` ([emenda](#emenda--aviso-de-contato-novo-a-quem-atende-232)) |
| #234 | o mesmo aviso como notificação no celular, sem dado do titular ([ADR-022](adr-022-avisos-no-celular.md)) |
| #495 | horários livres no anúncio, pedido com horário a confirmar e limite por telefone ([emenda](#emenda--horário-da-visita-escolhido-no-anúncio-495)) |
| #152, #154, #155, #174, #177 | só contagens; acrescentam o próprio caso ao teste-sentinela |
| #482 | tabela dos termos em versões, com os textos de hoje como versões iniciais, e o aceite do que foi mostrado ([emenda, §3](#3-versões-e-prova-do-aceite)) |
| #483 | `CONTACT_RETENTION_MONTHS`, prazo gravado no registro, carência e pendências ([emenda, §4](#4-prazos-de-guarda) e [§5](#5-quando-o-prazo-muda)) |
| #484 | tela "Termos e privacidade", só para o dono ([emenda, §2](#2-textos-cobertos)) |
| #487 | tabela `customers`, termo `customer`, `CUSTOMER_RETENTION_MONTHS`, ligação com contatos, visitas e demandas, seção `{#cliente}` em `/privacidade` e teste-sentinela ([emenda](#emenda--ficha-de-cliente-486)) |
| #488 | "Novo contato" no painel, colunas `channel`, `destination_id` e `registered_by_user_id` em `contacts`, seção `{#contato-registrado}` em `/privacidade` e teste-sentinela ([emenda](#emenda--contato-registrado-no-painel-488)) |
| #498 | tabela `service_history`, coluna `contacts.first_return_at`, linha do tempo no contato e na ficha, `privacy-v5` e teste-sentinela ([emenda](#emenda--histórico-do-atendimento-498)) |
| #499 | tabela `service_tasks`, tarefas no contato, na ficha e no imóvel, lembrete por e-mail e no celular, apagadas com o registro, e teste-sentinela ([emenda](#emenda--tarefas-do-atendimento-499)) |
| #528 | tabela `partnerships`, bloco "Parceria" no imóvel, no contato e na ficha, seção `{#parceiro}` em `/privacidade` (`privacy-v6`), exportação 1.10 e teste-sentinela ([emenda](#emenda--corretor-parceiro-528)) |
| #574 | `demands.retention_months` e `demands.grace_until` (migração 0064), limpeza, "Ainda procura", "Apagar agora", pendências, seção `{#procura}` em `/privacidade` (`privacy-v7`), exportação 1.14 e teste-sentinela ([emenda](#emenda--procura-sem-ficha-de-cliente-574)) |
| #575 | `privacy-v8` (migração 0065), seções `{#proprietario-cadastrado}` e `{#fora-do-brasil}`, direitos completos e teste de cobertura das seções ([emenda](#emenda--aviso-de-privacidade-completo-575)) |
| #577 | pendência "Publicados sem autorização registrada", `properties.authorization_waiver` (migração 0066) e exportação 1.15 ([emenda](#emenda--anúncio-sem-autorização-do-proprietário-577)) |

A #482 e a #483 são independentes. A que entrar primeiro preenche `{prazo}` com o valor que existir (a constante ou a variável), e a segunda liga as duas partes. A #484 vem depois delas.

As regras normativas estão no [blueprint backend](../../architecture/blueprint/blueprint-backend.yaml) (`personal_data`) e no [handbook backend](../../architecture/handbook/handbook-backend.md#11-dados-pessoais-de-terceiros-adr-011), com o checklist em [§7](../../architecture/handbook/handbook-backend.md#7-checklist-de-segurança).

---

## Riscos

- **Texto livre mal usado:** o corretor pode anotar CPF ou dado sensível nas observações. A orientação junto do campo e a exclusão no prazo limitam o dano; o piloto (#23) mostra se é preciso mais.
- **Conversa fora do sistema:** o que o interessado manda pelo WhatsApp fica no celular do corretor, fora deste ADR. O aviso de privacidade diz que o site só responde pelo que guarda.
- **Obrigações do corretor:** registros exigidos do corretor por conselho de classe ou por normas de prevenção à lavagem de dinheiro não são papel do painel. O corretor os guarda por conta própria.
- **Reidentificação de linhas anonimizadas:** num site com poucos contatos, dia, imóvel e origem podem sugerir quem pediu. A linha não guarda hora, e as telas só a mostram em contagens.
- **Prazo escrito à mão (#481):** o dono pode publicar um texto com o campo do prazo e, ao lado, outro número. O campo obrigatório reduz o risco, mas não o elimina; a revisão do texto cabe a ele.
- **Página editada que envelhece (#481):** a versão do dono não acompanha uma mudança no que o sistema guarda. A pendência para comparar com o texto inicial novo e a seção acrescentada no fim ([emenda, §6](#6-um-caso-novo-de-guarda-de-dados)) limitam isso.
- **Concordância marcada sem conversa (#486):** quem atende pode marcar que a pessoa concordou sem ter falado com ela. O registro guarda quem marcou e quando, e o termo fica à vista na tela; o resto depende da orientação do dono à equipe.
- **Registro sem pedido (#488):** quem atende pode registrar alguém que não pediu contato. A linha guarda quem registrou e quando, e a tela lembra a regra; o resto depende da orientação do dono à equipe.
- **Este ADR não é parecer jurídico.** Ele traduz a LGPD em regras de produto para o caso comum; o controlador continua responsável pelo uso que faz dos dados.
