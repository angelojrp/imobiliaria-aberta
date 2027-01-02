# Roteiro de instalação

Este roteiro é para o corretor que vai instalar o próprio site numa hospedagem compartilhada, sem ajuda técnica. Ele segue a ordem do painel de uma hospedagem com Node.js gerenciado. Os nomes dos menus mudam de uma hospedagem para outra, mas as etapas são as mesmas.

Os exemplos usam dados fictícios. Troque-os pelos seus.

## O caminho mais fácil: o assistente de instalação

Use o **[assistente de instalação](https://angelojrp.github.io/imobiliaria-aberta/wizard/)**. Ele pergunta qual é a sua hospedagem e mostra, etapa por etapa, o que fazer no painel e o que preencher. No fim, ele gera as variáveis de ambiente prontas para copiar (inclusive o `DATABASE_URL`, o `AUTH_SECRET` e o `INSTALL_CODE`), dá o link do ZIP da versão mais recente e leva você ao `/instalar` do seu site.

Nas hospedagens com instalação automática, marcadas como **Automático** na tela inicial, você cola uma chave de acesso temporária da API da hospedagem e o assistente faz o resto: cria o site, o banco de dados, as variáveis e o https, instala a versão mais recente e mostra o código do `/instalar`. Se o domínio tiver e-mail ativo na hospedagem, ele também cria uma caixa para o e-mail de envio (como `painel@imobiliaria-exemplo.com.br`) e já a configura no site; sem e-mail ativo, ou no endereço temporário, o site fica sem e-mail de envio, e a tela final explica como ativá-lo e configurá-lo depois. Ele nunca substitui nem apaga um site ou uma caixa de e-mail que já existe. Se algo falhar, dá para tentar de novo a partir do passo que falhou ou desfazer só o que o assistente criou.

O assistente roda só no seu navegador. Senhas, chaves e o token não são enviados a ninguém além da própria hospedagem e não ficam salvos: o progresso salvo para continuar depois guarda só os dados não secretos, e o assistente pede as senhas e o token de novo ao retomar.

Este roteiro descreve as mesmas etapas, para quem prefere fazer tudo à mão ou publicar pelo Git.

## Servidor próprio (VPS) com Docker

Se você administra um servidor próprio com Docker, há uma instalação por Docker Compose, com HTTPS automático: veja o [guia do VPS](docker.md). É uma opção para quem tem conhecimento técnico; o restante deste roteiro trata da hospedagem compartilhada.

## Antes de começar

Confira se a hospedagem atende aos [requisitos](../../README.md#requisitos-de-hospedagem): Node.js gerenciado 22.12 ou superior, MySQL 8.4 ou MariaDB 11.4 ou superior e HTTPS. O SMTP (e-mail de envio) é recomendado, mas não obrigatório.

Tenha em mãos:

- O **endereço do site**, com `https://` (por exemplo, `https://imobiliaria-exemplo.com.br`). Ative o HTTPS no painel da hospedagem antes de instalar.
- Um **celular ou computador com passkey**: navegador atualizado (Chrome, Edge, Safari ou Firefox) e bloqueio de tela (PIN, digital ou rosto). É com ele que você conclui a instalação e entra no painel.
- Opcional, mas recomendado: uma **caixa de e-mail** para o site enviar o link de acesso (por exemplo, `painel@imobiliaria-exemplo.com.br`), com o servidor SMTP, a porta (465 ou 587), o usuário e a senha. A hospedagem costuma mostrar esses dados na área de e-mail. Sem ela, o site funciona, mas não há link de acesso nem recuperação por e-mail: você entra só com passkey.
- Um **gerador de senhas**, como o do seu gerenciador de senhas ou do navegador. Você vai criar três valores aleatórios: a senha do banco, o `AUTH_SECRET` e o `INSTALL_CODE`.

## 1. Crie o banco de dados

No painel da hospedagem, crie um banco MySQL ou MariaDB, com um usuário e uma senha. Gere a senha com **só letras e números**: outros caracteres precisam ser codificados no endereço do banco.

Monte o endereço do banco (`DATABASE_URL`) com esses dados:

```text
mysql://usuario_exemplo:SenhaExemplo123@127.0.0.1:3306/banco_exemplo
```

Use `127.0.0.1`, e não `localhost` nem o endereço externo do banco: a aplicação roda no mesmo servidor.

## 2. Crie a pasta de arquivos

No gerenciador de arquivos da hospedagem, crie uma pasta para as fotos **fora da pasta pública do site e fora da pasta da aplicação**, por exemplo dentro da pasta inicial da sua conta. A cada nova publicação, a hospedagem recria a pasta da aplicação e a pasta pública, e o que estiver dentro delas se perde.

Anote o caminho completo da pasta, começando por `/`. Ele vai na variável `MEDIA_DIR`, por exemplo:

```text
/home/usuario_exemplo/arquivos-do-site
```

Ao lado dela, crie uma segunda pasta, para os temas de fora do projeto ([ADR-030](../adr/adr-030-temas-do-site.md)), também fora da pasta pública e da pasta da aplicação. Cada tema é uma subpasta, escolhida depois em **Painel → Configurações → Identidade do site**, e sem nenhum o site usa os temas do projeto. O caminho completo dela vai na variável `THEMES_DIR`, por exemplo:

```text
/home/usuario_exemplo/temas-do-site
```

As duas ficam separadas: a pasta dos temas não pode ficar dentro da pasta das fotos, nem em volta dela.

## 3. Crie a aplicação Node.js

No painel da hospedagem, crie uma aplicação Node.js para o domínio do site:

| Opção | Valor |
| --- | --- |
| Origem | O repositório Git do projeto (ou o seu fork), branch `main`, ou o arquivo `imobiliaria-aberta-vX.Y.Z.zip` da versão mais recente (`open-real-estate-vX.Y.Z.zip` nas versões publicadas antes da troca do nome), na lista de arquivos (*Assets*) da página de versões do projeto |
| Versão do Node.js | 22 ou 24 |
| Instalação de dependências | `npm install` ou `npm ci`, **com** as dependências de desenvolvimento |
| Script de build | `build` |
| Arquivo de entrada | `dist/server.js` |

## 4. Defina as variáveis de ambiente

Na área de variáveis de ambiente da aplicação, crie:

<!-- variaveis:obrigatorias:inicio -->

| Variável | Para que serve | Valores aceitos | Exemplo fictício | Sem ela |
| --- | --- | --- | --- | --- |
| `DATABASE_URL` | Endereço do banco de dados do site, com usuário, senha e nome do banco. | endereço que começa com `mysql://`; na hospedagem, use `127.0.0.1`, e não `localhost` | `mysql://usuario_exemplo:SenhaExemplo123@127.0.0.1:3306/banco_exemplo` | O site não inicia. |
| `BASE_URL` | Endereço público do site. Os links dos e-mails e as passkeys ficam vinculados a ele. | endereço com `https://`, sem barra no fim | `https://imobiliaria-exemplo.com.br` | O site não inicia. |
| `AUTH_SECRET` | Segredo que protege as sessões do painel, os formulários e as senhas guardadas pelo site. | pelo menos 32 caracteres aleatórios, só para este site | `exemplo-ficticio-gere-o-seu-0123456789` | O site não inicia. |
| `INSTALL_CODE` | Código que o instalador pede para criar o acesso de dono. Pode ser apagado depois da instalação. | pelo menos 12 caracteres aleatórios | `codigo-exemplo-1234` | O site inicia, mas o instalador fica fechado. Num site já instalado, não faz falta. |
| `MEDIA_DIR` | Pasta onde o site guarda as fotos, com as mídias no disco (o padrão). | caminho completo de uma pasta que aceite gravação, fora da pasta da aplicação e da pasta pública | `/home/usuario_exemplo/arquivos-do-site` | O site não inicia em produção, a menos que as mídias fiquem no S3 (`MEDIA_STORAGE=s3`): o padrão só serve ao ambiente local, porque cada publicação apaga a pasta da aplicação. |

<!-- variaveis:obrigatorias:fim -->

O `DATABASE_URL` é o endereço montado na etapa 1, e o `MEDIA_DIR`, o caminho da pasta das fotos da etapa 2. Crie também `THEMES_DIR`, com o caminho da pasta dos temas. Para o `AUTH_SECRET` e o `INSTALL_CODE`, use valores diferentes do gerador de senhas: por exemplo, 40 e 20 letras e números. Crie também `INSTALL_METHOD` com o valor `manual`, para dizer que o site foi instalado por este roteiro.

O e-mail de envio não precisa de variáveis: você o configura na última etapa do instalador ou depois, em **Painel → Configurações → E-mails e avisos** (veja a etapa 7). Se preferir definir pela hospedagem, crie as variáveis `SMTP_*` da [tabela abaixo](#variáveis-opcionais). Elas têm precedência sobre o painel, que passa a mostrar os dados só para leitura; para mudar, altere as variáveis e reinicie a aplicação.

Cuidados:

- Guarde o `AUTH_SECRET` no gerenciador de senhas e não o compartilhe. Se ele mudar, todas as sessões do painel são encerradas.
- Não use o `INSTALL_CODE` em outro lugar. Quem souber o código antes de você concluir a instalação consegue criar o acesso de dono.
- Deixe `TRUST_PROXY` vazio, a menos que a hospedagem informe o endereço do proxy que repassa o IP dos visitantes.
- Instalações antigas que ligaram o "Entrar com Google" pelo `MARKETPLACE_URL` continuam funcionando, com um aviso no log: troque o nome da variável para `IDENTITY_PROVIDER_URL` quando puder.

### Variáveis opcionais

**Não precisa criar nenhuma destas.** Sem elas, o site usa o padrão. O guia [O que a instalação busca e envia](privacy.md) explica as comunicações do site com serviços de fora, como a [lista pública de imobiliárias](privacy.md#lista-pública-de-imobiliárias), e como desligar cada uma. As [estatísticas anônimas](privacy.md#estatísticas-anônimas-da-instalação) e a lista já apontam para o serviço do projeto: o painel oferece as duas opções, e nada sai sem a sua escolha. Para tirar uma delas do site, crie a variável vazia. Antes de usar `CONTACT_RETENTION_MONTHS`, leia [o que acontece quando o prazo de guarda muda](privacy.md#mudar-o-prazo-de-guarda).

<!-- variaveis:opcionais:inicio -->

| Variável | Para que serve | Valores aceitos | Padrão | Exemplo fictício | Sem ela |
| --- | --- | --- | --- | --- | --- |
| `SMTP_HOST` | Servidor que envia os e-mails do site, para quem prefere configurar o envio pela hospedagem, e não pelo painel. | nome do servidor, sem `https://` | nenhum | `smtp.imobiliaria-exemplo.com.br` | Vale o e-mail de envio configurado no painel do site. |
| `SMTP_PORT` | Porta do servidor de e-mail. | `465` (TLS) ou `587` (STARTTLS) | `587` | `465` | O site usa a porta 587. |
| `SMTP_USER` | Usuário da caixa de e-mail que envia as mensagens do site. | em geral, o próprio endereço de e-mail | nenhum | `painel@imobiliaria-exemplo.com.br` | Vale o e-mail de envio configurado no painel do site. |
| `SMTP_PASSWORD` | Senha da caixa de e-mail que envia as mensagens do site. | a senha da caixa ou uma senha de aplicativo | nenhum | `senha-ficticia` | Vale o e-mail de envio configurado no painel do site. |
| `SMTP_FROM` | Remetente que aparece nos e-mails do site. | um endereço de e-mail, com ou sem o nome antes | nenhum | `Imobiliária Exemplo <painel@imobiliaria-exemplo.com.br>` | Vale o e-mail de envio configurado no painel do site. |
| `INSTALL_METHOD` | Diz como o site foi instalado. Só vai nas estatísticas anônimas, se o dono escolher informá-las. | `manual`, `automatic`, `guided` ou `docker` | nenhum | `manual` | As estatísticas anônimas informam que a forma de instalação é desconhecida. |
| `SITE_NAME` | Nome do site antes da instalação e em mensagens do acesso ao painel. Nas páginas, vale depois o nome comercial do painel. | texto de 1 a 120 caracteres | `Imobiliária Aberta` | `Imobiliária Exemplo` | O site usa o nome do projeto nesses lugares. |
| `TRUST_PROXY` | Diz em quais proxies confiar para saber o IP do visitante, usado no limite de tentativas. | vazio (nenhum), `true` (qualquer um) ou uma lista de IPs ou faixas separados por vírgula | vazio | `10.0.0.1` | O site usa o IP de quem se conecta a ele. Só mude se a hospedagem informar o endereço do proxy. |
| `IDENTITY_PROVIDER_URL` | Liga a opção Entrar com Google no painel, pelo provedor de identidade informado. | endereço com `https://`, ou vazio para desligar | vazio | `https://login.exemplo.test` | A entrada no painel é só por passkey e por link no e-mail. |
| `MARKETPLACE_URL` | Nome antigo de `IDENTITY_PROVIDER_URL`, aceito em instalações antigas. Não conecta marketplaces: isso se faz no painel. | endereço com `https://`, ou vazio | vazio | `https://login.exemplo.test` | Nada muda: use `IDENTITY_PROVIDER_URL`. |
| `IDENTITY_PROVIDER_NAME` | Nome do provedor de identidade no botão e nos textos da entrada do painel. | texto de até 60 caracteres | `Google` | `Rede Exemplo` | As telas dizem Entrar com Google. |
| `IDENTITY_PROVIDER_ONLY` | Faz o painel aceitar só a entrada pelo provedor de identidade. A passkey, o link por e-mail e o `/instalar` ficam fechados. | `true` ou `false` | `false` | `true` | O provedor é uma opção a mais, e a passkey e o link por e-mail continuam valendo. |
| `IDENTITY_PROVIDER_OWNER_EMAIL` | E-mail do dono de um site novo com `IDENTITY_PROVIDER_ONLY`. Não muda nada num site já instalado. | um endereço de e-mail | vazio | `dona@imobiliaria-exemplo.com.br` | Com `IDENTITY_PROVIDER_ONLY`, o site novo fica sem dono, e ninguém entra no painel. |
| `IDENTITY_PROVIDER_OWNER_SUB` | Identificador (`sub`) da conta do dono no provedor de identidade, para um site novo com `IDENTITY_PROVIDER_ONLY`. | o `sub` exatamente como o provedor o informa, com maiúsculas e minúsculas | vazio | `conta-ficticia-123` | Com `IDENTITY_PROVIDER_ONLY`, o site novo fica sem dono, e ninguém entra no painel. |
| `IDENTITY_PROVIDER_OWNER_NAME` | Nome do dono de um site novo com `IDENTITY_PROVIDER_ONLY`, mostrado no painel e nos convites. | texto de até 120 caracteres | `Dono` | `Dona Exemplo` | O dono aparece como Dono. |
| `UPDATE_CHECK_URL` | Lista de versões que o painel consulta, no máximo uma vez por dia, para avisar sobre versão nova. | endereço com `https://`, ou vazio para desligar o aviso | `https://api.github.com/repos/angelojrp/imobiliaria-aberta/releases?per_page=20` | `https://versoes.exemplo.test/releases` | O painel consulta a lista de versões do projeto. |
| `UPDATE_WIZARD_URL` | Página do assistente aberta pelo aviso de versão nova do painel. | endereço com `https://`, ou vazio para tirar o link | `https://angelojrp.github.io/imobiliaria-aberta/wizard/` | `https://assistente.exemplo.test/wizard/` | O aviso abre o assistente do projeto. |
| `NEWS_FEED_URL` | Endereço das Novidades do projeto mostradas no painel: avisos de segurança, versões e dicas. | endereço com `https://`, ou vazio para desligar | vazio | `https://novidades.exemplo.test/feed.json` | O painel não mostra as Novidades. |
| `STATS_URL` | Serviço que recebe as estatísticas anônimas do site. Nada é enviado sem a escolha do dono no painel. | endereço com `https://`, ou vazio para desligar | `https://rede.imobiliariaaberta.com.br/v1/install-stats` | `https://estatisticas.exemplo.test/v1/install-stats` | O painel pergunta se o dono quer informar as estatísticas ao serviço do projeto. Sem a escolha dele, nada é enviado. |
| `AGENCY_DIRECTORY_URL` | Serviço da lista pública de imobiliárias. O site só aparece nela com o aceite do dono no painel. | endereço com `https://`, ou vazio para desligar | `https://rede.imobiliariaaberta.com.br/v1/agency-directory` | `https://lista.exemplo.test/v1/agency-directory` | O painel oferece a opção de aparecer na lista do projeto. Sem o aceite do dono, nada é publicado. |
| `WEBMCP_EXPERIMENTAL` | Liga um experimento: assistentes de IA do navegador do visitante podem usar a busca do site. Só vale com o acesso ligado em Agentes de IA, no painel. | `true` ou `false` | `false` | `true` | O experimento fica desligado. O resto do site funciona igual. |
| `THEMES_DIR` | Pasta dos temas de fora do projeto, com uma subpasta por tema. | caminho completo de uma pasta só de temas, fora da pasta da aplicação e da pasta das fotos | vazio | `/home/usuario_exemplo/temas-do-site` | O site usa só os temas do projeto. Com um caminho não aceito, também. |
| `THEMES_INSTALL` | Permite ao dono instalar, atualizar e remover temas pelo painel. Quem hospeda e mantém a própria biblioteca de temas usa `false`: o dono escolhe só entre os temas do projeto e os que estão na pasta de `THEMES_DIR`. | `true` ou `false` | `true` | `false` | Com `THEMES_DIR` definida, o dono instala temas pelo painel, em ZIP. |
| `MEDIA_STORAGE` | Onde o site guarda as mídias (fotos dos imóveis, imagens do site e fotos da equipe): na pasta de `MEDIA_DIR` ou num serviço compatível com S3, configurado pelas variáveis `S3_*`. | `disk` (pasta) ou `s3` (serviço compatível com S3); vazio vale `disk` | `disk` | `s3` | As mídias ficam na pasta de `MEDIA_DIR`, como antes. |
| `S3_ENDPOINT` | Endereço do serviço compatível com S3 que guarda as mídias, com `MEDIA_STORAGE=s3`. | endereço com `https://`, sem o nome do bucket; `http://` só numa rede interna | vazio | `https://s3.exemplo.test` | Com `MEDIA_STORAGE=s3`, o site não inicia e diz o que falta. Com as mídias no disco, não faz falta. |
| `S3_REGION` | Região do bucket das mídias, com `MEDIA_STORAGE=s3`. | o código da região informado pelo serviço; se ele não usa região, `us-east-1` ou `auto` | vazio | `us-east-1` | Com `MEDIA_STORAGE=s3`, o site não inicia e diz o que falta. Com as mídias no disco, não faz falta. |
| `S3_BUCKET` | Nome do bucket das mídias, com `MEDIA_STORAGE=s3`. O bucket fica privado: as fotos saem pelo site, que esconde as de rascunhos e ofertas retiradas. | nome do bucket, com letras minúsculas, números, ponto e hífen | vazio | `fotos-imobiliaria-exemplo` | Com `MEDIA_STORAGE=s3`, o site não inicia e diz o que falta. Com as mídias no disco, não faz falta. |
| `S3_ACCESS_KEY_ID` | Identificador da chave de acesso ao bucket, com `MEDIA_STORAGE=s3`. Use uma chave só deste bucket, com permissão de gravar, ler, apagar e listar. | o identificador informado pelo serviço | vazio | `CHAVEFICTICIA0123` | Com `MEDIA_STORAGE=s3`, o site não inicia e diz o que falta. Com as mídias no disco, não faz falta. |
| `S3_SECRET_ACCESS_KEY` | Segredo da chave de acesso ao bucket, com `MEDIA_STORAGE=s3`. | o segredo informado pelo serviço; guarde-o no gerenciador de senhas | vazio | `segredo-ficticio-0123456789abcdef` | Com `MEDIA_STORAGE=s3`, o site não inicia e diz o que falta. Com as mídias no disco, não faz falta. |
| `S3_PREFIX` | Pasta das mídias dentro do bucket, para mais de um site usar o mesmo bucket sem misturar arquivos. | letras, números, ponto, hífen e sublinhado, com `/` entre as partes e sem `/` nas pontas; ou vazio | vazio | `sites/imobiliaria-exemplo` | As mídias ficam na raiz do bucket. |
| `CONTACT_RETENTION_MONTHS` | Meses até o site apagar os dados dos contatos, dos pedidos de proprietários, das visitas e das procuras sem ficha de cliente. | número inteiro de 6 a 60 | `6` | `12` | Os dados são apagados depois de 6 meses. |
| `CUSTOMER_RETENTION_MONTHS` | Meses, depois do último atendimento, até o site apagar a ficha de cliente e os dados dos contatos e das visitas ligados a ela. | número inteiro de 6 a 60 | `24` | `36` | As fichas são apagadas 24 meses depois do último atendimento. |
| `NODE_ENV` | Modo em que o site roda. O modo de produção liga as conferências de segurança. | `production`, `development` ou `test`; na hospedagem, sempre `production` | `production` | `production` | O site roda em modo de produção. |
| `PORT` | Porta em que a aplicação atende. A hospedagem costuma defini-la sozinha. | número de 1 a 65535 | `3000` | `3000` | A aplicação usa a porta 3000. |
| `LOG_LEVEL` | Quantidade de detalhes no log da aplicação. | `trace`, `debug`, `info`, `warn`, `error`, `fatal` ou `silent` | `info` | `warn` | O log usa o nível normal. |
| `MIGRATE_ON_START` | Cria e atualiza as tabelas do banco quando o site inicia. | `true` ou `false` | `true` | `true` | O site atualiza o banco sozinho, como deve ser na hospedagem. |

<!-- variaveis:opcionais:fim -->

### Entrada só pelo provedor de identidade

Esta opção é para quem já tem um login próprio e mantém vários sites, como uma rede de imobiliárias com login corporativo ou quem hospeda os sites dos clientes. O painel passa a abrir **só** com a conta do provedor de identidade, sem passkey, sem link por e-mail e sem o `/instalar`. Se não é o seu caso, pule: sem ela, nada muda. O provedor precisa atender aos [requisitos do ADR-003](../adr/adr-003-autenticacao-do-painel.md#o-que-o-provedor-de-identidade-precisa-oferecer).

**Num site novo**, crie também:

```text
IDENTITY_PROVIDER_URL=https://login.exemplo.test
IDENTITY_PROVIDER_ONLY=true
IDENTITY_PROVIDER_NAME=Rede Exemplo
IDENTITY_PROVIDER_OWNER_EMAIL=dona@imobiliaria-exemplo.com.br
IDENTITY_PROVIDER_OWNER_SUB=conta-ficticia-123
IDENTITY_PROVIDER_OWNER_NAME=Dona Exemplo
SITE_NAME=Imobiliária Exemplo
```

O `sub` é o identificador da conta do dono no provedor. Copie-o exatamente como aparece lá, com maiúsculas e minúsculas: quem tiver a conta com esse `sub` é o dono do site. Na primeira inicialização, o dono nasce já vinculado e entra por `/entrar`. O `INSTALL_CODE` não é usado, e as etapas 6 e 7 não existem: o dono define o nome, as cidades e a cor em **Painel → Configurações**.

**Num site já instalado**, as variáveis `IDENTITY_PROVIDER_OWNER_*` não mudam nada. Defina primeiro só `IDENTITY_PROVIDER_URL` e `IDENTITY_PROVIDER_NAME`, entre no painel e vincule a sua conta em **Minha conta**. Só depois ligue `IDENTITY_PROVIDER_ONLY`. As sessões que já estavam abertas continuam até vencer; para encerrá-las, use **Encerrar sessões** em **Equipe e usuários**.

**Equipe.** Configure o e-mail de envio e dê acesso em **Painel → Configurações → Equipe e usuários**. A pessoa recebe um convite pessoal, que vale 7 dias e uma vez só, e o aceita entrando com a própria conta do provedor. Quem já usava o painel por passkey ou link aparece como "sem conta vinculada": use **Reenviar convite**.

**Se a tela de entrada mostrar que a configuração está incompleta**, confira as variáveis acima e reinicie a aplicação. O log diz qual falta. O site público continua no ar.

**Para voltar ao modo comum:**

1. Confira se o e-mail de envio está configurado (no painel ou pelas variáveis `SMTP_*`). Sem ele, o link de acesso não sai.
2. Apague `IDENTITY_PROVIDER_ONLY` (ou use `false`) e reinicie a aplicação.
3. Abra `/entrar`, peça o link para o e-mail do dono e entre.
4. Cadastre a passkey em **Painel → Minha conta**. A equipe faz o mesmo.

As passkeys cadastradas antes de ligar a opção voltam a valer. Enquanto `IDENTITY_PROVIDER_URL` estiver definida, a entrada pelo provedor continua como opção a mais. Antes de ligar a opção de novo, confira em **Minha conta** se a sua conta continua vinculada: a primeira entrada pelo link confirma o e-mail e, por segurança, pode desfazer um vínculo feito antes dela. Este também é o caminho se a conta do dono no provedor mudar: volte ao modo comum, desvincule a conta antiga, vincule a nova e ligue a opção de novo.

### Mídias num serviço compatível com S3

Por padrão, as fotos ficam na pasta de `MEDIA_DIR`, e é o caminho recomendado na hospedagem compartilhada. Quem roda o site em contêiner sem um disco que sobreviva às atualizações pode guardar as mídias num serviço compatível com S3. Só as mídias vão para lá: fotos dos imóveis, imagens do site, fotos da equipe e as versões reduzidas. O banco, o backup e a exportação ficam onde estão.

O serviço precisa:

- aceitar a API do S3 com assinatura versão 4 e o bucket no caminho do endereço (`https://servico/bucket/arquivo`);
- ter um bucket **privado**, só para o site (ou para alguns sites, cada um com o seu `S3_PREFIX`). As fotos continuam saindo pelo site, que esconde as de rascunhos e de ofertas retiradas: o bucket não precisa de acesso público e não deve ter;
- dar uma chave de acesso só desse bucket, com permissão de **gravar, ler, apagar e listar**. Sem a de listar, o serviço não diz quando um arquivo não existe, e o instalador acusa.

Crie as variáveis `MEDIA_STORAGE=s3`, `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID` e `S3_SECRET_ACCESS_KEY` (e, se quiser, `S3_PREFIX`), da [tabela acima](#variáveis-opcionais), e reinicie a aplicação. Com alguma faltando, o site não inicia, e o log diz qual. Com o S3, `MEDIA_DIR` não é usado. A verificação **Gravação no bucket** do instalador grava, lê e apaga um arquivo de teste e diz o que corrigir.

Se o serviço sair do ar, o site continua abrindo, e só as fotos falham, depois de no máximo 10 segundos por foto. O erro vai para o log, sem as credenciais.

**Backup.** O backup da hospedagem não inclui o bucket. Ative no serviço a cópia de versões (versionamento) ou outra forma de backup que ele ofereça, ou copie as mídias para um disco de tempos em tempos com o comando abaixo (`s3 disk`).

**Mudar do disco para o S3, ou de volta.** Um comando da aplicação copia as mídias com os mesmos nomes, sem mexer no banco e sem apagar a origem. Ele lê as mesmas variáveis do site (`MEDIA_DIR` e as `S3_*`) e precisa de um terminal no servidor (na instalação por Docker, `docker compose exec app`):

1. Faça o backup do banco e da pasta das fotos.
2. Crie as variáveis `S3_*`, ainda sem `MEDIA_STORAGE`, e rode `node dist/media/copy.js disk s3`. No fim, ele diz quantos arquivos copiou.
3. Crie `MEDIA_STORAGE=s3` e reinicie a aplicação. Abra o site e confira as fotos.
4. Rode o comando de novo, para levar o que alguém enviou entre os passos 2 e 3.
5. Guarde a pasta antiga até ter certeza de que está tudo no bucket; depois, apague-a.

Para voltar ao disco, faça o mesmo com `node dist/media/copy.js s3 disk` e apague `MEDIA_STORAGE` (ou use `disk`). Na hospedagem sem terminal, rode o comando em outro computador com o código da mesma versão (`npm ci` e `npm run build`), as mesmas variáveis e uma pasta local no lugar de `MEDIA_DIR`, e envie a pasta pelo gerenciador de arquivos.

## 5. Publique o site

Inicie a publicação (deploy) pelo painel e aguarde o build terminar. Na primeira inicialização, a aplicação cria as tabelas do banco.

Se a aplicação não conseguir usar o banco (endereço, usuário ou senha errados, por exemplo), o site mostra "Site em manutenção", e o instalador da etapa 6 diz o que corrigir. Depois de corrigir, reinicie a aplicação no painel da hospedagem.

Se a aplicação não iniciar, veja o log no painel da hospedagem. As causas mais comuns são:

- `BASE_URL` sem `https://`;
- `AUTH_SECRET` com menos de 32 caracteres;
- `MEDIA_DIR` sem o caminho completo ou dentro da pasta da aplicação;
- `MEDIA_STORAGE=s3` sem alguma das variáveis `S3_*` obrigatórias.

## 6. Abra o instalador

Abra `https://seu-endereco/instalar` (por exemplo, `https://imobiliaria-exemplo.com.br/instalar`). O instalador confere o ambiente antes de mostrar o formulário:

| Verificação | Se aparecer **Corrigir** |
| --- | --- |
| Versão do Node.js | Escolha o Node.js 22 ou 24 na aplicação e publique de novo. |
| Banco de dados | Siga a mensagem: confira usuário, senha, nome do banco e o endereço `127.0.0.1:3306` em `DATABASE_URL`, ou escolha uma versão compatível do banco. Se faltarem as tabelas, reinicie a aplicação. |
| Gravação em disco | Confira se `MEDIA_DIR` tem o caminho completo de uma pasta da sua conta, fora da pasta da aplicação e da pasta pública. |
| Pasta dos temas (com `THEMES_DIR`) | Só **Atenção**: confira se `THEMES_DIR` tem o caminho completo de uma pasta da sua conta, separada da pasta das fotos e da pasta da aplicação. O instalador cria a pasta que faltar. |
| Gravação no bucket (com `MEDIA_STORAGE=s3`) | Siga a mensagem: confira o bucket, a região, o endereço e a chave de acesso nas variáveis `S3_*`, e se a chave pode gravar, ler, apagar e listar ([mídias no S3](#mídias-num-serviço-compatível-com-s3)). |
| Código de instalação | Crie a variável `INSTALL_CODE` e reinicie a aplicação. |

Itens marcados com **Atenção** não impedem a instalação, mas leia a mensagem. O item **E-mail de envio (recomendado)** aparece quando o e-mail de envio não está configurado: a instalação segue, você entra com passkey e pode configurar o e-mail na última etapa. O aviso **Endereço do site** aparece quando você abre o instalador por um endereço diferente de `BASE_URL`, como um domínio temporário da hospedagem. Nesse caso, abra o site pelo endereço de `BASE_URL`: o link de acesso e a passkey só funcionam nele.

Depois de corrigir uma variável, reinicie a aplicação e recarregue a página.

## 7. Crie o acesso de dono e a identidade do site

Faça esta etapa no aparelho que você vai usar para entrar no painel. Se o navegador não aceitar passkey, o instalador avisa antes de você enviar o formulário: troque para um navegador atualizado, num aparelho com bloqueio de tela.

Preencha o formulário:

- **Código de instalação:** o valor de `INSTALL_CODE`.
- **Seu nome** e **seu e-mail:** o e-mail serve para o link de acesso e a recuperação, quando o e-mail de envio estiver configurado. Confira com atenção: depois de criado, o dono não muda pelo instalador.
- **Nome comercial**, **cidade de atuação** e **cor principal:** aparecem no site público. Depois, em **Painel → Configurações → Identidade do site**, você corrige esses dados e acrescenta outras cidades, WhatsApp, redes sociais, logotipo e foto profissional.

Ao clicar em **Criar o acesso de dono**, o site já passa a mostrar o nome, a cidade e a cor, e você entra no painel neste navegador, sem esperar e-mail. Em seguida, o instalador pede a passkey:

1. Dê um nome ao aparelho (por exemplo, "Celular") e clique em **Cadastrar e continuar** (é o cadastro da passkey).
2. Confirme com a digital, o rosto ou o PIN do aparelho.
3. Configure o e-mail de envio (opcional; veja abaixo) ou clique em **Pular por enquanto**.
4. Escolha se quer informar as estatísticas anônimas: **Informar** ou **Agora não** (veja abaixo). O painel abre.

Se a página fechar ou der erro antes da passkey, abra `/instalar` de novo nas 24 horas seguintes: ele pede só o código de instalação e volta para o cadastro da passkey.

Nos próximos acessos, abra `/entrar` e use **Entrar com a digital ou o rosto**.

### E-mail de envio (opcional)

Sem o e-mail de envio, o cliente não recebe a confirmação do pedido, o convite da visita nem os alertas; o corretor não recebe o aviso de pedido novo nem o resumo da semana; e o link de acesso e o convite ao painel não saem.

Informe o **e-mail que envia** e a **senha** dele. Com verificação em duas etapas, crie uma senha de aplicativo no seu serviço de e-mail. O resto sai daí; mude em **Avançado** só se o seu serviço pedir:

- **Servidor desse e-mail** (SMTP): em branco, `smtp.` mais o domínio do e-mail (por exemplo, `smtp.imobiliaria-exemplo.com.br`). Informe sem `https://`.
- **Porta:** 587 (STARTTLS) ou 465 (TLS). Outras portas não são aceitas.
- **Usuário:** em branco, o próprio e-mail.
- **Nome do remetente:** em branco, o nome do site.

Clique em **Testar e salvar**. O site manda uma mensagem para o seu e-mail e só grava a configuração se ela sair. Se falhar, a tela diz o que conferir, e nada muda. A senha fica guardada cifrada e nunca volta à tela: depois de gravada, a tela avisa que já há uma senha definida, e o campo em branco mantém a senha atual, se o servidor e o usuário não mudarem.

Se as variáveis `SMTP_*` estiverem definidas na hospedagem, esta etapa é pulada.

### Estatísticas anônimas (opcional)

O último passo pergunta se você quer ajudar o projeto com estatísticas anônimas: uma vez por semana, a versão, o banco, a faixa de ofertas no ar e quais recursos o site usa, sem o domínio, o nome do site nem nenhum dado de pessoas. Nenhuma opção vem marcada, e nada sai sem você clicar em **Informar**. A UF só vai se você marcar a caixa dela. Você muda a escolha e vê o conteúdo exato do último envio em **Painel → Configurações → Estatísticas anônimas**. O guia [O que a instalação busca e envia](privacy.md#estatísticas-anônimas-da-instalação) lista os campos.

Se você criar a variável `STATS_URL` vazia, este passo não aparece.

### Sem passkey no navegador

Se o navegador não aceitar passkey, a página explica o que fazer. Você continua no painel por este navegador: a sessão vale 7 dias e se renova a cada dia de uso. Atualize o navegador ou ative o bloqueio de tela e cadastre a passkey em **Painel → Minha conta**, neste mesmo navegador, antes que a sessão termine. Sem passkey e sem e-mail de envio, não há outro jeito de entrar.

## 8. Depois da instalação

- Depois da primeira passkey, o endereço `/instalar` passa a mostrar "Instalação concluída" e não aceita outra instalação.
- Depois da primeira passkey, apague a variável `INSTALL_CODE` se quiser. Ela não é mais usada. Antes disso, e por 24 horas depois da criação do acesso de dono, ela reabre a etapa da passkey no `/instalar`.
- Sem e-mail de envio, o painel mostra ao dono o aviso "E-mail de envio não configurado: o cliente não recebe confirmação, o corretor não recebe aviso e o link de acesso não sai". Para tirar o aviso, configure o e-mail em **Painel → Configurações → E-mails e avisos**, como descrito na etapa 7. Vale na hora, sem reiniciar. Com o e-mail configurado, você pode entrar num aparelho novo pelo link de acesso e cadastrar a passkey dele.
- Se você trocar o `AUTH_SECRET`, a senha do e-mail de envio gravada pelo painel deixa de ser lida: o site para de enviar e-mail, e o painel pede a senha de novo em **Painel → Configurações → E-mails e avisos**.
- Confira se o backup diário da hospedagem inclui o banco, a pasta de `MEDIA_DIR` e a de `THEMES_DIR`. Com as mídias no S3, o backup delas é feito no serviço ([mídias no S3](#mídias-num-serviço-compatível-com-s3)).
- Opcional: para o resumo semanal e as outras tarefas saírem na hora certa mesmo num dia sem visitas, [agende as tarefas](scheduled-tasks.md) em **Painel → Configurações → Tarefas agendadas**. Sem isso, elas rodam quando alguém acessa o site.
- O rodapé do painel mostra a versão instalada, e o painel avisa quando há versão nova. Para atualizar, siga o [roteiro de atualização](updating.md).

## Problemas comuns

| Problema | O que fazer |
| --- | --- |
| O link de acesso não chegou | Confira se o painel mostra o aviso de e-mail de envio não configurado. Procure na caixa de spam. Em **Painel → Configurações → E-mails e avisos**, envie um e-mail de teste (ou confira as variáveis `SMTP_*`, se a hospedagem as define) e use a porta 465 ou 587. Peça um link novo em `/entrar`. |
| O e-mail de teste falhou | Siga a mensagem da tela: confira o servidor, a porta, o usuário, a senha e o remetente com os dados da área de e-mail da hospedagem. A configuração anterior continua valendo. |
| O navegador não aceita passkey | Use um navegador atualizado (Chrome, Edge, Safari ou Firefox) num aparelho com bloqueio de tela (PIN, digital ou rosto). Se já instalou, cadastre a passkey em **Painel → Minha conta** no mesmo navegador em que concluiu a instalação. |
| O link expirou | Peça outro em `/entrar`. Cada link vale por 15 minutos e funciona uma vez. |
| O instalador responde "Too Many Requests" (erro 429) | São mais de 5 tentativas em 15 minutos. Aguarde e tente de novo. |
| Errou o e-mail do dono | O instalador já fechou. A correção exige acesso ao banco: peça ajuda a alguém de confiança com conhecimento técnico. |

Detalhes técnicos da hospedagem estão no [handbook de infra](../../architecture/handbook/handbook-infra.md#1-hospedagem-da-instalação).
