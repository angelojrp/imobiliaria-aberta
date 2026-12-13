# ADR-009 — Wizard de instalação com adaptadores por provedor

- **Status:** Aceito
- **Data:** 2026-11-30
- **Deciders:** angelojrp (dono do produto)
- **Escopo:** transversal
- **Relacionado:** [ADR-001](adr-001-instalacao-individual.md), [ADR-002](adr-002-stack-da-aplicacao.md), [ADR-003](adr-003-autenticacao-do-painel.md), [roteiro de instalação](../guides/installation.md), épico [#110](https://github.com/angelojrp/imobiliaria-aberta/issues/110), issues [#104](https://github.com/angelojrp/imobiliaria-aberta/issues/104), [#105](https://github.com/angelojrp/imobiliaria-aberta/issues/105), [#108](https://github.com/angelojrp/imobiliaria-aberta/issues/108) e [#109](https://github.com/angelojrp/imobiliaria-aberta/issues/109), [blueprint-infra.yaml](../../architecture/blueprint/blueprint-infra.yaml)

---

## Contexto

O público do projeto é o corretor que instala o próprio site, sem ajuda técnica ([ADR-001](adr-001-instalacao-individual.md)). Hoje ele segue o [roteiro de instalação](../guides/installation.md): cria no painel da hospedagem o banco, a pasta de arquivos, a aplicação Node.js, as variáveis de ambiente e a caixa de e-mail, e só depois abre o `/instalar`.

### O que existe hoje (e por que não basta)

Na tentativa de instalação de 30/11/2026, feita por quem não é técnico, o roteiro travou em dois pontos: o SMTP obrigatório e a conexão do GitHub com o painel da hospedagem. O roteiro é genérico de propósito (nenhum provedor é citado), então não mostra as telas do painel que o corretor tem à frente. Montar `DATABASE_URL`, gerar `AUTH_SECRET` e `INSTALL_CODE` e escolher a origem do deploy são tarefas técnicas.

A mesma tentativa mostrou um risco que o roteiro não cobre: apagar o site principal de uma conta com um único site removeu a conta de hospedagem inteira.

O SMTP opcional e o acesso do dono com passkey no `/instalar` são tratados nas issues [#106](https://github.com/angelojrp/imobiliaria-aberta/issues/106) e [#107](https://github.com/angelojrp/imobiliaria-aberta/issues/107). Este ADR decide o wizard que leva o corretor até o `/instalar`.

---

## Decisão

O projeto oferece um **wizard de instalação**: uma página que pergunta qual é a hospedagem do corretor e o conduz, etapa por etapa, até o site no ar. Todo caminho termina no `/instalar` do site, que continua sendo o único lugar onde o primeiro dono é criado.

### 1. Onde o wizard roda

O wizard é uma **página estática do projeto**, publicada a partir deste repositório, que roda **só no navegador do corretor**. Não há servidor do projeto no meio: o navegador fala direto com a API do provedor (caminho automático) ou só com o próprio corretor (caminho guiado). O projeto não recebe, não registra e não guarda nada do que o corretor digita.

O endereço de publicação e o código da página ficam para a issue [#108](https://github.com/angelojrp/imobiliaria-aberta/issues/108). O código fica na pasta `wizard/` do repositório, separado da aplicação (`src/`), e fica fora do ZIP da release (`export-ignore` no `.gitattributes`, porque o ZIP é o `git archive` da tag).

**Alternativa registrada, condicionada à prova técnica:** se a prova técnica ([#105](https://github.com/angelojrp/imobiliaria-aberta/issues/105)) mostrar que a API do provedor recusa chamadas feitas pelo navegador (CORS), o caminho automático daquele provedor passa a rodar num **executável local** que o corretor baixa da release e roda no próprio computador. Ele reutiliza o mesmo adaptador e as mesmas regras de segurança deste ADR, abre o wizard em `localhost` e também não passa por servidor do projeto. O caminho guiado continua na página estática. Um proxy do projeto entre o navegador e o provedor **não** é uma opção (ver Alternativas).

**Resultado da prova técnica (#105), aplicado na [#109](https://github.com/angelojrp/imobiliaria-aberta/issues/109):** a API do provedor do plano de referência responde ao navegador (CORS liberado para qualquer origem), e o caminho automático dele roda na página. Só o envio de arquivos é bloqueado no navegador, o que a seção 5 resolve sem upload. O executável local fica como plano B.

### 2. Adaptadores por provedor

Cada provedor é um **adaptador**, em `wizard/providers/<id>/`. Há dois tipos:

- **Automático:** o provedor tem API. O corretor cola um token de acesso, e o wizard cria o que falta pela API, mostrando cada etapa antes de executá-la.
- **Guiado:** o corretor faz cada etapa no painel do provedor, com instruções e imagens das telas daquele painel, e preenche no wizard os dados que o painel mostra (nome do banco, usuário, caminho da pasta).

A opção **"Outro provedor"** é o guiado genérico: as mesmas etapas, com o texto do [roteiro de instalação](../guides/installation.md) e sem imagens. Um provedor automático também oferece o caminho guiado, para quem não quer criar um token.

Todo adaptador declara:

| Item | O que é |
| --- | --- |
| `id` | Identificador estável, igual ao nome da pasta, em minúsculas e com hífen. |
| `name` | Nome do provedor exibido na tela inicial. |
| `mode` | `automatic` ou `guided`. |
| `requirements` | Plano ou recurso exigido (Node.js gerenciado, MySQL ou MariaDB, HTTPS), conferido contra os [requisitos de hospedagem](../../README.md#requisitos-de-hospedagem). |
| `steps` | A lista de etapas, cada uma com título, instruções e os dados que ela produz. As etapas seguem a ordem do roteiro: banco, pasta de arquivos, aplicação Node.js, variáveis, deploy e `/instalar`. |
| `updateSteps` | O que fazer no painel em cada etapa do roteiro guiado de atualização: backup, variáveis e envio do ZIP (acrescentado na [#136](https://github.com/angelojrp/imobiliaria-aberta/issues/136)). |
| `checkedAt` | Data em que o adaptador foi conferido no painel ou na API do provedor. |

Um adaptador **automático** implementa ainda, para cada etapa: a leitura do estado atual (o que já existe na conta), o plano do que vai criar, a execução e o "desfazer" do que criou. Toda chamada que altera a conta é precedida pela leitura, e as operações assíncronas do provedor são acompanhadas até terminar, sem reenviar a escrita. O contrato está em `wizard/providers/contract.js` (`AutomaticAdapter` e `AutomaticStep`): cada etapa roda de novo sem duplicar nada, o que permite retomar a instalação e tentar de novo a partir do passo que falhou. O progresso salvo marca o que o wizard pediu para criar, e o "desfazer" age só sobre o que tem essa marca.

O **e-mail de envio** é uma etapa opcional do caminho automático ([#120](https://github.com/angelojrp/imobiliaria-aberta/issues/120)): com domínio ou subdomínio próprio e e-mail ativo na hospedagem (o do próprio domínio ou, num subdomínio, o do domínio pai), o wizard cria uma caixa só para o site, com nome livre (`painel@`, ou outro se esse já existir), e grava o SMTP na mesma troca das outras variáveis. Servidor e porta de envio ficam fixos no adaptador quando a API não os informa. Sem e-mail ativo, no endereço temporário ou se a API recusar a criação, a etapa é pulada, a instalação conclui sem SMTP e a tela final explica como ativar o e-mail e configurá-lo depois no painel do site. A senha da caixa segue a regra das outras senhas (seção 3): ao retomar numa página nova, o wizard troca a senha da caixa em vez de reaproveitá-la.

**Como se propõe um novo adaptador:** por issue, com o plano usado no teste e a data (desde a [#441](https://github.com/angelojrp/imobiliaria-aberta/issues/441), pelo formulário da [seção 8](#8-entrada-e-permanência-na-lista)), seguida de PR com a pasta do adaptador, as imagens das telas (guiado) ou os testes contra respostas gravadas da API, sem dados reais (automático), e a evidência de uma instalação completa até o `/instalar`. Um adaptador cujo `checkedAt` tenha mais de 12 meses aparece no wizard com o aviso de que as telas podem ter mudado.

### 3. Segurança dos dados do corretor

- O **token do provedor** e as **senhas** (banco, caixa de e-mail) ficam só na memória da página. Não vão para `localStorage`, `sessionStorage`, IndexedDB, cookie nem endereço da página, e somem ao fechar a aba.
- O **progresso salvo no navegador** (para retomar depois) guarda só dados não secretos: provedor escolhido, etapa atual, domínio, nomes de banco, usuário e pasta. Ao retomar, o wizard pede de novo o token e as senhas.
- `AUTH_SECRET`, `INSTALL_CODE` e as senhas do banco e da caixa de e-mail (caminho automático) são **gerados no navegador**, com `crypto.getRandomValues`. O wizard mostra o `INSTALL_CODE` para o corretor guardar, porque ele é pedido no `/instalar`.
- Segredos saem do navegador **só para a própria hospedagem** (a API do provedor ou as variáveis da aplicação). Nada vai para o projeto nem para terceiros.
- A página tem **CSP estrita** (`default-src 'self'`, `script-src 'self'`, `connect-src` limitado às APIs dos adaptadores automáticos, `frame-ancestors 'none'`), não carrega script, fonte nem estilo de terceiros e não tem analytics. As dependências do wizard são empacotadas no próprio repositório e seguem a lista de licenças do [ADR-005](adr-005-licenca-do-projeto.md).
- O wizard orienta o corretor a criar um token com o menor escopo e a menor validade que o provedor permitir, e a revogá-lo ao terminar.

### 4. Regras de segurança da hospedagem

- O wizard **nunca substitui nem apaga um site ou uma caixa de e-mail existente**. Se o domínio escolhido já tem um site, ou se a pasta, o banco ou a aplicação com o nome proposto já existem, o wizard para e pede outro nome ou domínio. Ele não oferece "sobrescrever".
- **"Desfazer"** remove só o que o próprio wizard criou nesta sessão (banco, usuário do banco, caixa de e-mail, aplicação, variáveis), na ordem inversa, e **nunca o site principal da conta**. O site principal não é apagado nem quando foi o wizard que o criou: o desfazer mostra o que ficou e explica como removê-lo pelo painel. Em 30/11/2026, apagar o site principal de uma conta com um único site removeu a conta de hospedagem inteira.
- Antes de qualquer alteração na conta, o caminho automático mostra a lista do que vai criar e pede confirmação.

### 5. Origem da versão

O deploy usa o **ZIP da release oficial** (`open-real-estate-vX.Y.Z.zip`, `imobiliaria-aberta-vX.Y.Z.zip` desde a [#327](adr-015-identidade-do-projeto.md#troca-dos-identificadores-antigos-327), montado pelo `release.yml`, ver [guia de publicação](../guides/releasing.md)), da versão mais recente publicada. Não depende de conectar o GitHub ao painel da hospedagem. No guiado, o corretor baixa o ZIP e o envia pelo painel. O deploy pelo Git continua documentado no roteiro para quem preferir.

No caminho automático, o navegador não envia o ZIP: a prova técnica (#105) mostrou que o servidor de arquivos do provedor e o download do GitHub não têm CORS. A hospedagem é que busca o arquivo. A cada release, o `release.yml` grava o mesmo ZIP na branch pública `dist` do repositório, num commit único que substitui o anterior e mantém só o ZIP da versão anterior ao lado (para um wizard aberto antes da release). O `release.json` publicado com o wizard diz qual é a versão e a branch. O adaptador pede à hospedagem que clone essa branch por HTTPS numa pasta do site, sem conta no GitHub nem conexão com o painel, e faz o build a partir do ZIP clonado. Sem a branch com o ZIP da versão, o wizard oferece só o caminho guiado. Uma instalação retomada antes do deploy passa para a versão publicada no momento. (Atualizado na #109.)

Na validação numa conta real (#118), três ajustes: o ZIP leva um `.npmrc` com `include=dev`, porque a hospedagem roda o `npm install` do build com as variáveis do site, inclusive `NODE_ENV=production`, que faria o npm pular o `tsc`; cada clone vai para uma pasta nova, porque numa pasta já clonada a hospedagem faz `git pull`, que falha depois que a branch é regravada; e a conferência do log trata como aviso o alerta de inicialização lenta da hospedagem. Uma retomada com build começado acompanha esse build com a versão dele.

### 6. Nomes de provedores

O wizard só é útil se citar o provedor pelo nome: a tela inicial lista provedores, e cada adaptador descreve o painel de um deles. Isso contraria a regra do [AGENTS.md](../../AGENTS.md) de não citar provedores. Fica registrada uma **segunda exceção**, como a do [plano de referência](adr-002-stack-da-aplicacao.md#plano-de-referência) do ADR-002:

- **Podem citar provedores:** a interface do wizard e a pasta dos adaptadores (`wizard/providers/`).
- **Continuam genéricos:** README, roteiro de instalação, guias, ADRs, blueprints e handbooks. Um documento do repositório que precise se referir ao provedor de um adaptador aponta para o plano de referência ou para a pasta do adaptador, sem repetir o nome.

Citar um provedor no wizard não é recomendação: a tela inicial lista os adaptadores em ordem alfabética e sempre oferece "Outro provedor".

O [ADR-016](adr-016-link-de-afiliado.md) (#158) registra uma terceira exceção, para o link de afiliado na landing page. Ele não muda o wizard, que continua sem o link.

### 7. Atualização pelo wizard

(Acrescentado na [#133](https://github.com/angelojrp/imobiliaria-aberta/issues/133), épico [#137](https://github.com/angelojrp/imobiliaria-aberta/issues/137).) O wizard também atualiza um site que ele instalou, pelo mesmo adaptador automático e com as mesmas regras de token: uma chave nova, de validade curta, a cada atualização, nunca guardada. O modo automático só aplica versões de **baixo impacto**, as que não mudam o banco nem a configuração, conferidas pelas marcas que a publicação grava no `release.json` para cada versão do intervalo. Voltar atrás nesses casos é simples, porque o banco continua compatível. Com migração ou variável nova no intervalo, ou sem como conferir, o wizard não atualiza e aponta o [roteiro de atualização](../guides/updating.md), com backup.

A atualização não cria nem apaga nada na conta além do clone da versão numa pasta nova e do build: a hospedagem só troca a versão no ar depois de um build concluído, e a pasta da versão anterior fica no site. A versão no ar é lida do último build concluído; como a página não pode chamar o site do corretor (CSP), a confirmação final vem do build e do log da aplicação, e o corretor confere a versão no rodapé do painel.

(Acrescentado na [#136](https://github.com/angelojrp/imobiliaria-aberta/issues/136).) Com migração ou variável nova no intervalo, ou sem como conferir, o wizard **guia** a atualização em vez de recusá-la: mostra o texto das seções Migrações e Configuração das notas (gravado no `release.json`), exige a confirmação do backup do banco e da pasta das fotos e, se houver variável nova ou alterada, a confirmação de que ela foi criada no painel, com a linha `NOME=valor` montada pelo wizard. Só então o build sai, pela API, com as mesmas regras da atualização automática. O backup não é automático porque a API pública do provedor de referência não gera backup de hospedagem web. As variáveis também não são gravadas pela API, porque a troca substitui o conjunto inteiro e a leitura devolve os valores mascarados. O mesmo roteiro serve, sem token, aos provedores sem API: o corretor informa a versão no ar e envia o ZIP pelo painel. No fim, o wizard mostra como conferir (o `/instalar` de um site instalado em manutenção mostra o diagnóstico do banco) e como voltar: a versão anterior e, com migração, a restauração do backup.

(Acrescentado na [#435](https://github.com/angelojrp/imobiliaria-aberta/issues/435).) O wizard **explica** cada variável nova ou alterada: para que serve, se é obrigatória, os valores aceitos, o padrão, um exemplo e o que acontece sem ela. As explicações vêm de uma fonte única do repositório, [`config/variables.json`](../../config/variables.json), que também gera as notas da versão e as tabelas do roteiro de instalação, e vão para o `release.json` na publicação. O CI recusa uma variável sem explicação completa. Só as **obrigatórias** exigem a confirmação do corretor; as opcionais aparecem como "não precisa criar". Sem a explicação, como nas versões anteriores, a variável é tratada como obrigatória.

(Acrescentado na [#135](https://github.com/angelojrp/imobiliaria-aberta/issues/135).) O wizard também **volta à versão anterior** de um site que ele atualizou, quando a versão que sai do ar não mudou o banco. A volta é oferecida se a versão no ar foi montada pelo assistente (ZIP em pasta `imobiliaria-aberta-vX.Y.Z-…` ou, antes da [#327](adr-015-identidade-do-projeto.md#troca-dos-identificadores-antigos-327), `ore-release-…`) e se nenhuma versão do intervalo, da anterior até a no ar, tem a marca `migrations` do `release.json`; a configuração nova não impede a volta, porque a versão anterior ignora a variável a mais. Sem como conferir o intervalo, ou com migração, a opção não aparece e a tela aponta o roteiro, que pede a restauração do backup do banco. O build vem do ZIP da versão anterior na pasta que a atualização deixou no site; como a API usada não lista arquivos, se a hospedagem recusar o pedido ou o build desse ZIP falhar, o wizard usa o ZIP da branch `dist`. A volta segue as regras da atualização: token novo e nunca guardado, sem criar nem apagar nada além do build (e do clone, no recurso pela `dist`), e a versão atual continua no ar se o build falhar.

### 8. Entrada e permanência na lista

(Acrescentado na [#441](https://github.com/angelojrp/imobiliaria-aberta/issues/441), épico [#442](https://github.com/angelojrp/imobiliaria-aberta/issues/442).) Os requisitos, a evidência e as etapas são iguais para todas as hospedagens e ficam públicos em [Entrar na lista de hospedagens do assistente](../guides/hosting-providers.md). A candidatura é feita pelo formulário de issue "Incluir minha hospedagem".

- **A lista não é paga nem é recomendação.** O link de afiliado do [ADR-016](adr-016-link-de-afiliado.md) não conta para entrar nem para ficar.
- **Entrada:** além da evidência da hospedagem, o projeto repete a instalação numa conta de teste, e a hospedagem indica um contato técnico.
- **Nova conferência:** a cada 12 meses (o prazo do aviso de `checkedAt`), quando a hospedagem anuncia uma mudança, quando uma falha relatada se repete e quando os requisitos mudam.
- **Saída:** 30 dias depois do aviso, sem correção nem prazo combinado, quando a hospedagem deixa de atender aos requisitos, a instalação não funciona, a conferência vencida não pode ser refeita ou não há contato que responda. Se só a API falhar, sai o modo automático e fica o guiado. A saída é imediata quando há risco para a conta, as chaves ou os dados do corretor, ou a pedido da hospedagem.

---

## Alternativas consideradas

### A — Melhorar só o roteiro de instalação — *rejeitada porque* o roteiro genérico não mostra as telas do painel do corretor, e a tentativa de 30/11/2026 travou justamente na tradução das etapas para o painel.

### B — Serviço do projeto que instala em nome do corretor — *rejeitada porque* o token e as senhas do corretor passariam por um servidor do projeto, o que cria um alvo de ataque e uma responsabilidade de operação que o projeto aberto não deve ter ([ADR-001](adr-001-instalacao-individual.md)).

### C — Proxy do projeto só para contornar CORS — *rejeitada porque* tem o mesmo problema da alternativa B: o token passaria pelo projeto. Se o CORS impedir o navegador, a saída é o executável local (Decisão 1).

### D — Executável local como caminho principal — *rejeitada como padrão porque* baixar e rodar um programa é mais difícil e menos confiável para o corretor do que abrir uma página. Fica como alternativa condicionada à prova técnica.

### E — Um único fluxo genérico, sem adaptadores — *rejeitada porque* não aproveita a API dos provedores que a têm e não mostra as telas dos que não a têm, que são os dois ganhos do wizard.

### F — Deploy pelo Git conectado ao painel — *rejeitada como origem padrão porque* exige conta no GitHub e a conexão com o painel, um dos pontos em que a instalação de 30/11/2026 travou.

---

## Consequências

### Positivas

- O corretor instala seguindo telas que correspondem ao painel dele, ou sem passar pelo painel no caminho automático.
- Os segredos são gerados com qualidade e nunca passam pelo projeto.
- O projeto não opera servidor para a instalação.
- Novos provedores entram por contribuição, com um contrato definido.

### Negativas / trade-offs

- Cada adaptador precisa ser mantido: painéis e APIs mudam. O `checkedAt` e o aviso de adaptador antigo tornam isso visível.
- A exceção aos nomes de provedores aumenta a superfície em que o projeto parece recomendar um provedor.
- A página estática passa a ser um componente com dependências, testes e CSP próprios.
- Se o CORS bloquear o navegador, o caminho automático daquele provedor exige baixar um executável.

---

## Plano de execução

Épico [#110](https://github.com/angelojrp/imobiliaria-aberta/issues/110):

1. [#104](https://github.com/angelojrp/imobiliaria-aberta/issues/104): este ADR.
2. [#105](https://github.com/angelojrp/imobiliaria-aberta/issues/105): prova técnica da API do provedor do plano de referência (CORS, escopo do token, criação de site, banco, variáveis e deploy por ZIP). O resultado decide entre a página e o executável local para esse provedor.
3. [#106](https://github.com/angelojrp/imobiliaria-aberta/issues/106) e [#107](https://github.com/angelojrp/imobiliaria-aberta/issues/107): `/instalar` com passkey e sem SMTP obrigatório, e e-mail de envio configurado depois.
4. [#108](https://github.com/angelojrp/imobiliaria-aberta/issues/108): wizard com a escolha do provedor e o caminho guiado.
5. [#109](https://github.com/angelojrp/imobiliaria-aberta/issues/109): adaptador automático do provedor do plano de referência.

As regras deste ADR estão no [blueprint de infra](../../architecture/blueprint/blueprint-infra.yaml) (`installation_wizard`) e no [handbook de infra](../../architecture/handbook/handbook-infra.md#5-wizard-de-instalação).

---

## Riscos

- **A API do provedor muda ou deixa de aceitar o navegador.** Mitigação: testes do adaptador com respostas gravadas, `checkedAt` e o caminho guiado sempre disponível.
- **Uma operação da API apaga ou sobrescreve algo do corretor.** Mitigação: leitura antes de alterar, nenhuma opção de sobrescrever e desfazer restrito ao que o wizard criou, sem nunca tocar no site principal.
- **A página do wizard é adulterada** e passa a enviar segredos a terceiros. Mitigação: CSP estrita com `connect-src` fechado, nenhum script de terceiros e publicação só a partir da `main`, por PR revisado.
- **O corretor perde o `INSTALL_CODE`** antes do `/instalar`. Mitigação: o wizard só avança depois que o corretor confirma que o guardou, e explica como trocá-lo pelas variáveis da aplicação.
