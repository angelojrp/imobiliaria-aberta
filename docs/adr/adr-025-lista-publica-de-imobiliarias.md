# ADR-025 — Lista pública de imobiliárias

- **Status:** Proposto · implementado nas issues #416 (regras e contrato), #417 (endereço público) e #418 (opção, aviso e situação); ligado ao serviço do projeto por padrão na #434
- **Data:** 2026-12-12
- **Deciders:** angelojrp (dono do produto), nas regras listadas em [Decisão](#decisão) (épico #419 e issue #416) e na escolha de manter a lista no mesmo serviço das estatísticas, em tabelas separadas e com aprovação de cada site. Os detalhes técnicos (o município pelo código do IBGE no §3, o aviso sem direção e a consulta da situação no §4, o intervalo de uma hora no §5, o vínculo do aceite com os endereços no §2, os prazos do §6 e a avaliação da #294 no §8) são do agente autônomo na #416, e os marcados com "(#418)" no §2, no §4 e no §5, do agente autônomo na #418. Todos ficam para confirmar na revisão do PR.
- **Escopo:** backend
- **Relacionado:** [ADR-011](adr-011-dados-pessoais-de-terceiros.md), [ADR-012](adr-012-exportacao-e-importacao-dos-dados.md), [ADR-014](adr-014-novidades-e-estatisticas-da-instalacao.md), [ADR-017](adr-017-site-de-demonstracao.md), [ADR-019](adr-019-conexao-a-marketplaces-por-oauth.md), [contrato da lista](../api/agency-directory/README.md), épico [#419](https://github.com/angelojrp/imobiliaria-aberta/issues/419), issue [#416](https://github.com/angelojrp/imobiliaria-aberta/issues/416), [blueprint-backend.yaml](../../architecture/blueprint/blueprint-backend.yaml) (`agency_directory`)

---

## Contexto

O projeto vai manter uma **lista pública de imobiliárias e corretores** que usam a Imobiliária Aberta, com link para o site de cada um. Para quem participa, é mais um caminho até o próprio site. Para o projeto, mostra quem usa o sistema, com a concordância de cada um.

O serviço que mantém a lista fica em outro repositório. Este ADR decide o que a instalação faz e o que ela exige do serviço. O [contrato](../api/agency-directory/README.md) traz os formatos e basta para implementar os dois lados.

Três forças puxam em direções diferentes:

- **A lista identifica; as estatísticas, não.** O [ADR-014](adr-014-novidades-e-estatisticas-da-instalacao.md) promete que as estatísticas nunca levam o domínio nem são cruzadas com outra base. A lista precisa justamente do domínio.
- **Os dados são públicos, mas muitos são pessoais.** Nome e CRECI já aparecem no site. Muitos corretores são pessoas físicas, e juntar os dados numa página nova é outro uso, que precisa de finalidade e de saída próprias.
- **A instalação não tem tarefa agendada garantida** ([ADR-002](adr-002-stack-da-aplicacao.md)). A saída da lista não pode depender de um aviso que talvez não chegue.

### O que existe hoje (e por que não basta)

- As estatísticas anônimas contam instalações, sem dizer de quem são. Servir à lista por elas quebraria a promessa do ADR-014.
- A [conexão a marketplaces](adr-019-conexao-a-marketplaces-por-oauth.md) identifica o site, mas autoriza a leitura das ofertas. Quem só quer aparecer na lista não precisa autorizar isso.

---

## Decisão

As regras do produto, já decididas pelo dono:

1. Só o dono decide. A opção vem **desligada** e é separada da pergunta das estatísticas.
2. Só o **endereço do site** sai da instalação, depois do aceite. O serviço lê o resto num endereço público do próprio site.
3. A lista publica **nome, cidades e UF de atuação, CRECI e link para o site**. Nunca WhatsApp, telefone ou e-mail.
4. Ao desligar, o site deixa a lista em até **24 horas**, e os dados dele são apagados.
5. A lista e as estatísticas ficam **separadas**: nada em comum que ligue uma à outra, avisos em momentos diferentes e nenhuma consulta que junte as duas.
6. Aparecer na lista **não autoriza** a leitura dos imóveis nem conecta o site a um marketplace.

### 1. Um terceiro fluxo, separado dos outros dois

| | Novidades | Estatísticas anônimas | Lista de imobiliárias |
| --- | --- | --- | --- |
| Sentido | a instalação busca | a instalação envia | a instalação avisa, e o serviço lê o site |
| Ligado por padrão | sim | **não** | **não** |
| Identifica o site | não | **nunca** | sim: é a finalidade |
| Variável | `NEWS_FEED_URL` | `STATS_URL` | `AGENCY_DIRECTORY_URL` |
| Regra | [ADR-014](adr-014-novidades-e-estatisticas-da-instalacao.md) | [ADR-014](adr-014-novidades-e-estatisticas-da-instalacao.md) | este ADR |

`AGENCY_DIRECTORY_URL` começou **vazia**, até o serviço estar no ar. Desde a [#434](https://github.com/angelojrp/imobiliaria-aberta/issues/434), o padrão é `https://rede.imobiliariaaberta.com.br/v1/agency-directory`, com a mudança na seção Configuração das notas da versão. O padrão fica na aplicação e vale só em produção: em desenvolvimento e nos testes, sem a variável, ela fica vazia. Isso só faz a opção **aparecer**; ela continua desligada até o aceite. Vazia, a opção não aparece, nada é enviado e o endereço público do site responde `404`, qualquer que seja a escolha gravada. Um fork aponta para o próprio serviço ou a deixa vazia.

### 2. Adesão: só o dono, desligada, com a prévia

- A opção **Aparecer na lista de imobiliárias** fica nas Configurações, só para o dono (`requireOwner`, CSRF). Ela não aparece no `/instalar` nem no aviso das estatísticas, e uma escolha não muda a outra.
- **Sem o aceite, nada sai e nada é publicado**, inclusive nas instalações que já existem. Sem resposta é o mesmo que desligado.
- Antes do aceite, a tela mostra **exatamente** o que será publicado, montado pela mesma função que responde ao serviço. Mostra também onde aparece, quem responde pela lista, que a página é aberta a todos e aos buscadores, e como sair.
- Nome, CRECI e ao menos um município são obrigatórios. Faltando um deles, a tela diz o que completar e não oferece o aceite.
- O **texto do aceite é uma constante versionada** no código, como no [ADR-011](adr-011-dados-pessoais-de-terceiros.md) (`agency-directory-v1`): "Autorizo a publicação do nome, do CRECI, das cidades de atuação e do endereço deste site na lista pública de imobiliárias. Posso sair quando quiser, e os dados são apagados da lista em até 24 horas."
- O aceite guarda a versão do texto, o momento, quem aceitou e os **dois endereços** para os quais vale: o do site e o do serviço. Se um deles mudar, o aceite deixa de valer, o endereço público responde `404` e a tela pergunta de novo. Assim, um banco copiado para outro domínio não entra na lista sozinho, e uma troca de serviço não leva junto a autorização.
- O aceite vale para **o que a tela mostrou** (#418): o formulário leva um resumo da prévia e da versão do texto, e o servidor o confere com o documento montado na hora. Se os dados mudaram no meio, nada é gravado, e a tela mostra a prévia nova.
- O aceite e o estado da lista não entram na [exportação](adr-012-exportacao-e-importacao-dos-dados.md), e a importação não os altera.
- O **site de demonstração** ([ADR-017](adr-017-site-de-demonstracao.md)) nunca participa: com `DEMO_MODE`, a opção não funciona e o endereço responde `404`.

### 3. O que o site publica: lista fechada

Com o aceite, o site responde em `/.well-known/imobiliaria-aberta-directory` com um JSON que leva **só** estes campos, tirados da identidade já cadastrada no momento da consulta:

| Campo | Valor |
| --- | --- |
| `version` | versão do contrato, `"1"` |
| `site` | o endereço do site |
| `name` | nome comercial |
| `creci` | CRECI mostrado no site |
| `cities` | até 10 municípios de atuação, cada um com código do IBGE, nome e UF |

- **O serviço ler no site** confirma que o site existe, usa HTTPS e aceitou participar, sem senha nem cadastro. Um aviso falso não coloca ninguém na lista.
- **Município do IBGE, não texto livre.** A identidade guarda as cidades como texto. A instalação as casa com a lista do IBGE, com a mesma regra dos imóveis antigos (`matchLegacyCity`), e publica só as que casarem. A prévia mostra as que ficaram de fora. Sem isso, a lista não poderia ser filtrada por cidade e UF, e o campo aceitaria qualquer texto.
- **Ficam de fora:** WhatsApp, telefone, e-mail, endereço do escritório, redes sociais, logotipo, foto, nomes e CRECI da equipe, versão do sistema, quantidade de ofertas, qualquer dado de imóvel e qualquer código das estatísticas.
- Sem o aceite, ou depois de desligar, a resposta é `404`, igual à de um endereço que não existe. O mesmo vale se um dado obrigatório for apagado depois do aceite: o site sai da lista, e a tela diz o que completar.
- A lista é **fechada**: um campo novo exige emendar este ADR, abrir a versão 2 do contrato e **pedir o aceite de novo**. O dono concordou com estes campos, não com os próximos.

### 4. O aviso e a situação

- **Aviso.** Um `POST` em `AGENCY_DIRECTORY_URL` com a versão do contrato e o endereço do site, ao ligar e ao desligar. O corpo é **igual nos dois casos**: é uma pista para o serviço ler o site, e o que vale é a resposta do site. Por isso, um aviso forjado não coloca nem tira ninguém.
- Sem cookie, `Authorization`, `Referer` nem versão do sistema no `User-Agent`; `redirect: "error"` e tempo-limite de 5 segundos. Roda depois da resposta do painel e não o trava. A instalação ignora o corpo da resposta.
- Uma falha é tentada de novo uma hora depois, no acesso seguinte ao site. Depois de desligar, as tentativas param em 24 horas: o serviço já terá lido o `404` na conferência diária.
- **Situação.** Com a opção ligada, a tela do dono consulta o serviço com o endereço do site, no máximo uma vez por hora, e mostra **em análise**, **na lista**, **recusado** ou **fora da lista**. Falhando a consulta, mostra a última situação lida, com a data. Depois de desligar, a situação é local, e nenhuma consulta sai.
- A primeira consulta sai **uma hora depois do aviso entregue** (#418). Antes disso, o serviço pode ainda não ter lido o site e responderia "fora da lista" a quem acabou de entrar. Até lá, a tela diz que ainda não há resposta.
- A tela espera a consulta por até 2 segundos (#418). Passado esse tempo, mostra a última situação lida, e a consulta termina em segundo plano.
- Faltando um dado obrigatório depois do aceite, a situação também é local (#418): "fora da lista", com o que completar.
- Se o serviço responder "fora da lista" com a opção ligada (por exemplo, depois de o site ficar dias fora do ar), a instalação avisa de novo, no máximo uma vez por dia.

A consulta da situação não tem senha: quem souber o endereço de um site pode perguntar por ele. A resposta traz só a situação, sem motivo nem data, e o próprio endereço público do site já mostra que ele aceitou participar. A [alternativa D](#alternativas-consideradas) explica por que não há uma chave.

### 5. Separação das estatísticas

O mesmo serviço e o mesmo banco podem receber a lista e as estatísticas, e é assim no serviço do projeto. O dono é avisado disso. As regras que mantêm as estatísticas anônimas:

**Na instalação**

- Módulos separados: `src/agency-directory/` e `src/install-stats/` não se importam nem leem o estado um do outro. Um teste confere.
- **Nenhum código de identificação em comum.** O id das estatísticas não aparece no documento, no aviso nem na consulta, e a lista não cria id nenhum.
- **Momentos diferentes.** Entre uma requisição da lista (aviso ou consulta da situação) e um envio das estatísticas passa ao menos **uma hora**, nos dois sentidos. Quem chega depois espera o próximo acesso. A conferência fica numa peça neutra, que guarda só a hora da última saída, sem dizer qual foi. Sem isso, dois pedidos do mesmo servidor com segundos de diferença ligariam o id ao domínio.
- Duas requisições **da própria lista** não esperam uma pela outra (#418): as duas já identificam o site, e o aviso de saída não pode atrasar uma hora porque o dono abriu a tela. A lista guarda a hora da própria última saída; se ela ainda for a última da peça neutra, nada de outro saiu no meio. As estatísticas não têm essa exceção.
- O endereço público da lista não mostra a versão do sistema nem a quantidade de ofertas, que são campos das estatísticas.

**No serviço**

- Endereços de recebimento, tabelas e código separados; nenhuma chave em comum e nenhuma consulta que junte as duas.
- Não guarda o IP, os cabeçalhos nem a hora exata das requisições das estatísticas, e não guarda o IP dos avisos e das consultas da lista.

### 6. Saída em até 24 horas

1. Ao desligar, o endereço público responde `404` **na hora**, mesmo que o aviso falhe.
2. O serviço lê cada site **pelo menos uma vez por dia** e também quando recebe um aviso. O `404` é a saída: o site deixa a lista, e os dados dele são **apagados**, não escondidos, em até 24 horas depois de desligar.
3. Erro que não é `404` (site fora do ar, tempo-limite, redirecionamento, documento inválido) não é saída. O site fica na lista por **até 7 dias** desde a última leitura válida; depois, sai e os dados são apagados.
4. Quem perdeu o acesso ao site, ou encontrou os próprios dados na lista sem ter aceitado, pede a retirada pelo canal publicado na página da lista. O prazo é o mesmo.

Cópias de segurança do serviço guardam o dado apagado até a rotação delas. O serviço documenta esse prazo e não devolve à lista quem saiu ao restaurar uma cópia. Buscadores e terceiros podem ter copiado a página, e isso o serviço não desfaz: a tela do aceite diz.

### 7. Dados pessoais

Todos os dados da lista são tratados como pessoais, sem separar pessoa física de jurídica.

| | |
| --- | --- |
| **Titular** | o dono do site e, se for outra pessoa, o responsável pelo CRECI mostrado |
| **Finalidade** | publicar a lista de imobiliárias e corretores que usam o sistema, com link para o site de cada um. Nenhuma outra: nem propaganda, nem venda, nem convite de terceiros |
| **Base legal** (LGPD, art. 7º) | **consentimento** (inciso I), que pode ser retirado a qualquer momento (art. 8º, § 5º) |
| **Retirada** | desligar a opção, ou pedir pelo canal da página da lista |
| **Prazo** | enquanto a opção estiver ligada; até 24 horas depois de desligar |
| **Quem responde pela lista** | quem opera o serviço, como **controlador** dela. No serviço do projeto, o mantenedor; num fork, quem o mantém. A página da lista diz quem é e traz o canal |
| **Quem responde pelo site** | o dono da instalação, como antes |

Isso não muda o [ADR-011](adr-011-dados-pessoais-de-terceiros.md): os dados de interessados, inscritos e proprietários continuam só na instalação, e a lista não leva nenhum deles.

### 8. Relação com o cadastro da #294

A [#294](https://github.com/angelojrp/imobiliaria-aberta/issues/294) previa um cadastro de instalações autorizadas no hub, com endereço, nome, município, UF e uma credencial para ler as ofertas. Ela foi encerrada neste repositório: esse cadastro é de cada marketplace e já vem da [conexão por OAuth](adr-019-conexao-a-marketplaces-por-oauth.md).

Avaliado o cadastro único, a decisão é **não unificar**:

- **As autorizações são diferentes.** Uma publica quatro dados já públicos; a outra entrega uma chave que lê as ofertas. Num cadastro só, o dono teria dificuldade de saber o que aceitou e de retirar uma sem a outra.
- **Os responsáveis podem ser diferentes.** A lista tem um operador; os marketplaces são vários, de donos diferentes.
- **Não há duplicação a evitar.** O dono não digita nada de novo: os dois leem a identidade do site.

Estar na lista não cria conexão, não entrega chave e não autoriza ler o feed, o site ou os imóveis. O serviço não usa a lista para isso nem a repassa a marketplaces com essa finalidade. Uma conexão continua começando pelo dono, com consentimento próprio.

### 9. O que a instalação exige do serviço

Os requisitos estão no [contrato](../api/agency-directory/README.md#o-que-o-serviço-precisa-cumprir). Os principais:

- **cada site novo fica em análise** até o operador aprovar; em análise ou recusado, não aparece para o público;
- mudança de **nome ou CRECI** volta para análise antes de ser publicada;
- guarda só os campos do documento, a situação e as datas de que precisa para os prazos;
- lê o site com proteção de rede: só `https`, sem redirecionamento, sem endereço interno, com limite de tempo e de tamanho;
- mostra os textos escapados, e o link só com `https`;
- tem um canal para denúncia e retirada.

### 10. Contrato versionado

Os três documentos (dados do site, aviso e situação) são schemas TypeBox em `src/agency-directory/contract.ts`, com JSON Schema e exemplos fictícios publicados em [`docs/api/agency-directory/`](../api/agency-directory/README.md). Um teste falha se divergirem.

A versão é um número inteiro, sem MINOR: com a lista fechada, não existe campo opcional novo. O número inteiro também não deixa adivinhar a versão do sistema a cada atualização.

---

## Alternativas consideradas

### A — Publicar a lista a partir das estatísticas, com o domínio num campo opcional — *rejeitada porque* ligaria versão, banco e faixa de ofertas ao domínio, e quem aceitou estatísticas anônimas deixaria de ser anônimo. O [ADR-014](adr-014-novidades-e-estatisticas-da-instalacao.md#alternativas-consideradas) já rejeitou o domínio nas estatísticas.

### B — Enviar nome, cidades e CRECI no aviso — *rejeitada porque* qualquer um poderia cadastrar um site alheio com dados falsos, e o serviço precisaria de senha ou de confirmação por e-mail. Lendo no site, a origem dos dados é a prova. A saída também não dependeria de um aviso entregue.

### C — Ligada por padrão, ou perguntada no `/instalar` junto com as estatísticas — *rejeitada porque* publicar dados pessoais exige uma escolha própria e informada. Lado a lado, as duas perguntas se confundem: uma é anônima, e a outra é o contrário disso.

### D — Uma chave para consultar a situação — *rejeitada porque* a chave precisaria sair da instalação junto com o endereço, e a regra é que só o endereço sai. Sem cadastro prévio, o serviço também não saberia se quem recebeu a chave é o dono do site. O custo é pequeno: a consulta revela só a situação de um site que já publica o próprio aceite.

### E — O aviso dizer se é entrada ou saída — *rejeitada porque* o serviço teria de conferir no site de qualquer jeito. Um aviso sem direção não pode ser usado para tirar o site de outra pessoa.

### F — A mesma base da conexão a marketplaces (#294) — *rejeitada porque* mistura duas autorizações diferentes ([§8](#8-relação-com-o-cadastro-da-294)).

### G — Serviço e banco só para a lista — *rejeitada pelo dono do produto*, para não manter outro repositório, banco e endereço. A separação fica nas regras do [§5](#5-separação-das-estatísticas). O custo está nos [riscos](#riscos).

### H — Publicar sem aprovação — *rejeitada porque* a página leva o nome do projeto, e qualquer site que responda o documento entraria, inclusive um que se passe por uma imobiliária real.

---

## Consequências

### Positivas

- O dono ganha um link público para o site sem entregar contato, imóvel nem senha.
- A saída não depende de o aviso chegar: desligar já fecha o endereço que o serviço confere todo dia.
- Um aviso falso não coloca nem tira ninguém da lista.
- As estatísticas continuam com a mesma lista de campos e sem nada que aponte para o site.

### Negativas / trade-offs

- Cada site que participa ganha um endereço público que confirma o uso da Imobiliária Aberta. A versão não aparece.
- Uma mudança de cidade pode levar um dia para aparecer, e a de nome ou CRECI espera a análise.
- Um site fora do ar por mais de 7 dias sai da lista e só volta quando o dono abre a tela ou liga a opção de novo.
- Um site que desliga a opção e sai do ar antes da leitura seguinte pode ficar na lista por até 7 dias, se o aviso também falhar. O canal de retirada cobre o caso.
- O aviso ou o envio das estatísticas pode atrasar uma hora por causa do intervalo entre os dois. Como a entrada depende de aprovação, o atraso não muda o resultado.
- Cidade que não existe na lista do IBGE (um distrito, por exemplo) não aparece.
- Quem souber o endereço de um site pode consultar se ele foi recusado.

---

## Plano de execução

- [#417](https://github.com/angelojrp/imobiliaria-aberta/issues/417): o endereço público. Documento montado da identidade, `404` sem o aceite, teste da lista fechada e a demonstração fora. Como o `404` depende deles, entram juntos a gravação do aceite (`src/agency-directory/consent.ts`) e `AGENCY_DIRECTORY_URL` em `src/config.ts`, no `.env.example` e na lista de variáveis do blueprint e do handbook de infra.
- [#418](https://github.com/angelojrp/imobiliaria-aberta/issues/418): a opção nas Configurações, a prévia, o aceite, o aviso, a situação e o intervalo entre a lista e as estatísticas.
- O serviço fica em outro repositório e começa pelo contrato desta issue. Com ele no ar, a [#434](https://github.com/angelojrp/imobiliaria-aberta/issues/434) mudou o padrão de `AGENCY_DIRECTORY_URL`.
- Regras normativas no [blueprint backend](../../architecture/blueprint/blueprint-backend.yaml) (`agency_directory`), passos no [handbook backend](../../architecture/handbook/handbook-backend.md#813-lista-pública-de-imobiliárias-adr-025) e no [checklist de segurança](../../architecture/handbook/handbook-backend.md#7-checklist-de-segurança). Para o dono, o guia [O que a instalação busca e envia](../guides/privacy.md#lista-pública-de-imobiliárias).

---

## Riscos

- **Ligar a lista às estatísticas apesar das regras.** Mesmo operador e mesmo banco: a separação é uma promessa, não uma impossibilidade técnica. O serviço não guarda IP nem hora exata das estatísticas, e um teste lá impede a consulta que junte as tabelas. A instalação não consegue conferir isso, e o guia de privacidade diz que o serviço é o mesmo.
- **Dedução por grupo pequeno.** Numa UF com um só site na lista e uma só instalação nas estatísticas, as duas podem ser a mesma. A UF das estatísticas é opcional e vem desmarcada, e os totais só aparecem agregados. Recomenda-se ao serviço não mostrar total por UF com menos de 5 instalações.
- **Site que se passa por uma imobiliária real.** A aprovação de cada site, a nova análise ao mudar nome ou CRECI e o canal de denúncia reduzem o risco. A página diz que cada imobiliária responde pelo próprio site.
- **Domínio que muda de dono.** O novo site não publica o documento: com `404`, sai em até 24 horas; com outra resposta, em até 7 dias.
- **Coleta da lista por terceiros.** A página é pública. Sem WhatsApp, telefone e e-mail, ela serve pouco para mensagem em massa, mas leva ao site, que tem esses contatos. A tela do aceite avisa que a página é aberta a todos.
- **Este ADR não é parecer jurídico.** Ele traduz a LGPD em regras de produto. Quem opera a lista responde por ela.
