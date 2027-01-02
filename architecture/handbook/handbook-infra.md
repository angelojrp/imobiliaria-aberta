# Handbook infra

Guia prático para hospedagem, ambiente local e CI. Fonte normativa: [`../blueprint/blueprint-infra.yaml`](../blueprint/blueprint-infra.yaml). Leia este handbook **antes** de mexer em `compose.dev.yaml`, `docker-compose.yml`, `Dockerfile`, `Makefile`, `docker/`, `.github/` ou `scripts/`.

---

## 1. Hospedagem da instalação

A instalação roda em hospedagem compartilhada com **Node.js gerenciado** e **MySQL** ou **MariaDB**. A documentação descreve requisitos e não cita provedores pelo nome. As exceções são o [plano de referência](../../docs/adr/adr-002-stack-da-aplicacao.md#plano-de-referência) do ADR-002, a interface e os adaptadores do [wizard de instalação](#5-wizard-de-instalação) ([ADR-009](../../docs/adr/adr-009-wizard-de-instalacao.md)) e o [link de afiliado](#7-landing-page-e-link-de-afiliado) na landing page ([ADR-016](../../docs/adr/adr-016-link-de-afiliado.md)).

A segunda forma suportada é a [instalação por Docker num servidor próprio](#9-instalação-por-docker) ([ADR-020](../../docs/adr/adr-020-instalacao-por-docker-compose.md)), para quem administra um VPS. O caminho recomendado ao corretor continua sendo a hospedagem compartilhada.

| Etapa | O que a hospedagem executa |
| --- | --- |
| Instalação de dependências | `npm install` ou `npm ci`, **com** as dependências de desenvolvimento (o build precisa do `tsc`). O `.npmrc` (`include=dev`) as mantém mesmo com `NODE_ENV=production` nas variáveis do site, que a hospedagem carrega no build. |
| Build | `npm run build` (gera `dist/`) |
| Inicialização | `npm start` (`node dist/server.js`) ou um carregador próprio que faz `require()` do arquivo de entrada `dist/server.js`. Em ambos os casos, a aplicação aplica as migrações e chama `listen()`. |

Configuração no painel da hospedagem:

- **Versão do Node.js:** 22 ou 24.
- **Arquivo de entrada:** `dist/server.js`. **Script de build:** `build`.
- **Variáveis obrigatórias:**
  - `DATABASE_URL`, no formato `mysql://usuario:senha@127.0.0.1:3306/banco`. Use `127.0.0.1`, e não `localhost`, que pode resolver para IPv6. O banco criado pelo painel não injeta as credenciais. Algumas hospedagens, quando o banco é criado pela API, gravam sozinhas `DB_*` e `DATABASE_URL` (com `localhost` e uma senha que não devolvem). Como a troca das variáveis costuma ser total, a instalação automática gera a senha do banco e grava todas as variáveis juntas.
  - `BASE_URL`: o endereço público do site, com `https://`. As passkeys ficam vinculadas a esse domínio.
  - `AUTH_SECRET`: pelo menos 32 caracteres aleatórios.
  - `INSTALL_CODE`: pelo menos 12 caracteres, exigido pelo instalador (`/instalar`) para criar o primeiro dono. Pode sair depois.
  - `MEDIA_DIR`: caminho absoluto de um diretório gravável **fora da pasta de deploy**, onde ficam as fotos (ex.: `/home/usuario/fotos-do-site`). Sem ele, ou com um caminho relativo ou dentro da pasta da aplicação, a aplicação não inicia em produção. O instalador confere a gravação e recusa diretório dentro da aplicação, inclusive por link simbólico. Inclua esse diretório no backup. Com `MEDIA_STORAGE=s3` ([#448](https://github.com/angelojrp/imobiliaria-aberta/issues/448)), as mídias vão para um serviço compatível com S3, configurado pelas `S3_*`, e `MEDIA_DIR` não é conferido nem usado; o backup das mídias passa a ser feito no serviço ([roteiro](../../docs/guides/installation.md#mídias-num-serviço-compatível-com-s3)).
- **Pasta dos temas (opcional, [ADR-030](../../docs/adr/adr-030-temas-do-site.md)):** `THEMES_DIR`, caminho absoluto de uma pasta ao lado da das fotos, fora da pasta de deploy e separada de `MEDIA_DIR`. Sem ela, o site usa só os temas do projeto. O `/instalar` cria a pasta que faltar e, se o caminho não servir, só avisa.
- **E-mail de envio (recomendado):** `SMTP_HOST`, `SMTP_PORT` (465 ou 587), `SMTP_USER`, `SMTP_PASSWORD` e `SMTP_FROM`. Sem os quatro obrigatórios (a porta tem padrão), a aplicação inicia em produção, mas não envia e-mail: o dono entra só com passkey, sem link de acesso nem recuperação por e-mail, e o painel mostra esse aviso a ele ([ADR-003](../../docs/adr/adr-003-autenticacao-do-painel.md)).
- **Variáveis opcionais:** `TRUST_PROXY` (proxies confiáveis para o IP do visitante, usado no limite de tentativas), `SITE_NAME` (nome exibido só antes da instalação), `UPDATE_CHECK_URL` (lista de versões publicadas; vazio desliga o aviso de versão nova), `UPDATE_WIZARD_URL` (página do assistente de atualização; vazio tira o link do aviso), `IDENTITY_PROVIDER_URL` (endereço do provedor de identidade para "Entrar com Google", `https://` em produção; vazio, o padrão, desliga a opção, [ADR-003](../../docs/adr/adr-003-autenticacao-do-painel.md#atualização--entrar-com-google-pelo-provedor-de-identidade-37)), `MARKETPLACE_URL` (nome antigo de `IDENTITY_PROVIDER_URL`: com ela vazia, liga o "Entrar com Google", com aviso no log, `https://` em produção; não conecta marketplaces, que se conectam pelo painel com o endereço informado pelo dono, [ADR-019](../../docs/adr/adr-019-conexao-a-marketplaces-por-oauth.md#9-marketplace_url-deixa-de-configurar-marketplace)), `IDENTITY_PROVIDER_NAME` (nome do provedor nas telas; `Google` por padrão), `IDENTITY_PROVIDER_ONLY` (painel só com a entrada pelo provedor, sem passkey, link por e-mail nem `/instalar`; `false` por padrão) e, para o dono de um site novo nesse modo, `IDENTITY_PROVIDER_OWNER_EMAIL`, `IDENTITY_PROVIDER_OWNER_SUB` e `IDENTITY_PROVIDER_OWNER_NAME` ([ADR-003](../../docs/adr/adr-003-autenticacao-do-painel.md#revisão-de-2026-12-15), #414), `CONTACT_RETENTION_MONTHS` (prazo de guarda dos contatos, dos pedidos de proprietários e das visitas, de 6 a 60 meses; `6` por padrão, e um valor inválido vale o padrão sem impedir a inicialização, [ADR-011](../../docs/adr/adr-011-dados-pessoais-de-terceiros.md#4-prazos-de-guarda), #483), `CUSTOMER_RETENTION_MONTHS` (prazo da ficha de cliente e dos registros ligados a ela, de 6 a 60 meses; `24` por padrão, com as mesmas regras, #487), `WEBMCP_EXPERIMENTAL` (experimento de WebMCP na busca pública, #295; `false` por padrão), `NEWS_FEED_URL` (feed de Novidades do projeto; vazia por padrão até ele existir), `STATS_URL` (envio das estatísticas anônimas, só com a escolha do dono) e `AGENCY_DIRECTORY_URL` (serviço da [lista pública de imobiliárias](../../docs/adr/adr-025-lista-publica-de-imobiliarias.md), `https` sem querystring, só com o aceite do dono), as duas com o serviço do projeto como padrão em produção e vazias em desenvolvimento e nos testes (#434; vazia desliga a opção), `INSTALL_METHOD` (`automatic` ou `guided`, gravado pelo assistente, `manual`, pelo roteiro, ou `docker`, definido pela imagem da [instalação por Docker](#9-instalação-por-docker); [ADR-014](../../docs/adr/adr-014-novidades-e-estatisticas-da-instalacao.md)) e as que têm padrão em [`src/config.ts`](../../src/config.ts).

O que a validação mostrou ([ADR-002](../../docs/adr/adr-002-stack-da-aplicacao.md#validação-em-hospedagem-real)):

- **Cada deploy recria a pasta da aplicação e a pasta pública.** Tudo o que precisa sobreviver (fotos, arquivos enviados) fica num diretório fora delas.
- **Migrações que falham na inicialização** (banco errado, por exemplo) não derrubam o processo: a aplicação abre em modo de manutenção, com 503 em tudo menos `/instalar`, que mostra o que corrigir, e `/tema.css`. Num site já instalado (uma atualização cuja migração falhou), o `/instalar` mostra só a verificação do banco, sem o formulário. Depois de corrigir, reinicie a aplicação.
- **O carregador pode usar `require()`.** Por isso, nenhum módulo de execução pode ter top-level await. O `make require-check` confere isso.
- **O carregador intercepta o `listen()`.** A porta é ignorada, e o endereço remoto das requisições aparece como `127.0.0.1`.
- **O log do console** fica dentro da versão publicada e se perde com ela.
- **O banco encerra conexões ociosas em 20 s.** O pool fecha as dele antes disso.
- **SMTP (quando usado):** a porta 25 pode estar bloqueada. Use 465 ou 587 com autenticação.

### Tarefas periódicas

A hospedagem compartilhada não garante tarefa agendada, então o que é periódico roda no acesso, sem configuração na hospedagem. O dono pode ligar também um **disparo externo** (#502, [ADR-002 §5](../../docs/adr/adr-002-stack-da-aplicacao.md#5-tarefas-periódicas-revisão-de-2026-12-26)): um agendador chama `POST /tarefas/executar` a cada 5 minutos, com a chave gerada em `/painel/tarefas`. O acesso continua como reserva, e nenhum recurso pode depender do disparo externo.

Os dois caminhos passam pelo registro de [`src/tasks/`](../../src/tasks/registry.ts), com as regras no [handbook de backend](handbook-backend.md#817-tarefas-periódicas-502). Para configurar o agendador, veja o [guia](../../docs/guides/scheduled-tasks.md): o da hospedagem, o serviço `scheduler` do `docker-compose.yml` ou um serviço externo.

O que roda hoje:

- **Consolidação das estatísticas** (#154): ao abrir `/painel/estatisticas`.
- **Resumo semanal por e-mail** (#156): decisão registrada aqui. O primeiro acesso ao site (qualquer página, inclusive de robôs de busca) a partir de **segunda-feira às 7h**, no horário de Brasília, dispara o envio num hook `onResponse`, depois da resposta. Cada pessoa tem a semana reivindicada no banco (`weekly_digests`) antes do envio, então dois processos ou duas requisições ao mesmo tempo não duplicam o e-mail. Concluída a semana, o processo guarda isso em memória e não consulta mais o banco até a segunda seguinte. Sem e-mail de envio configurado, nada é reivindicado e o resumo sai assim que o dono configurar. Um site sem nenhum acesso na semana não manda o resumo dela.
- **Aviso do alerta de imóvel novo** (#175): mesma estratégia do resumo. O hook `onResponse` chama o disparo depois de cada resposta. Um `POST` do painel (publicar, editar, importar) faz a rodada sair logo; sem isso, ela sai no máximo a cada 15 minutos. Antes do envio, cada oferta é reivindicada por alerta em `search_alert_notifications` (chave única), então dois processos não mandam a mesma oferta duas vezes. Sem e-mail de envio, nada sai.
- **Lembrete das tarefas do atendimento** (#499, tarefa periódica `task-reminders`): sai na primeira rodada depois do horário marcado, pelo acesso a qualquer página ou pelo disparo externo. Cada processo confere no máximo uma vez por minuto. Antes do envio, cada tarefa é reivindicada em `service_tasks.reminded_at`, então dois processos não duplicam o lembrete. Num site sem visitas nem disparo externo, ele atrasa, e a tela avisa; a tarefa vencida aparece no Início sem depender dele.
- **Novidades do projeto** (#204, [ADR-014](../../docs/adr/adr-014-novidades-e-estatisticas-da-instalacao.md)): o primeiro acesso do dia ao painel busca o feed num hook `onResponse`, depois da resposta; o feed guardado em `app_settings` continua valendo se a busca falhar, e uma nova tentativa só sai depois de uma hora.
- **Estatísticas anônimas da instalação** (#205, ADR-014): com a escolha do dono, o primeiro acesso da semana ao site (qualquer página) envia o resumo num hook `onResponse`, com a semana reivindicada em `app_settings` antes do envio para não duplicar; uma falha tenta de novo uma hora depois, na mesma semana. Com `STATS_URL` vazio ou com `DEMO_MODE`, nada é enviado.
- **Dados do site de demonstração** (#58, ADR-017): só com `DEMO_MODE`, a cada 2 horas ([seção 8](#8-site-de-demonstração)).
- **Também no registro:** a limpeza dos dados com prazo de guarda (ADR-011), os avisos aos marketplaces (ADR-023), as postagens nas redes (ADR-028) e o aviso à lista de imobiliárias (ADR-025).
- **Fora do registro:** a consolidação das estatísticas, a busca das Novidades e a consulta de versões rodam só quando alguém abre o painel, porque só servem a quem o abre.

O passo a passo para o corretor está no [roteiro de instalação](../../docs/guides/installation.md). O instalador (`/instalar`) confere Node.js, banco (versão e tabelas), gravação em `MEDIA_DIR` e `INSTALL_CODE` antes de liberar o formulário, cria a pasta de `THEMES_DIR` (só avisa se não der), e recomenda o e-mail de envio quando ele falta. Mudou um requisito? Atualize o roteiro, as verificações em [`src/installer/environment.ts`](../../src/installer/environment.ts) e o README no mesmo PR.

---

## 2. Ambiente local

### Pré-requisitos

- Docker Engine com o plugin Compose v2 (`docker compose version`).
- `make` e `git`. Node.js não é necessário no host: tudo roda nos contêineres.
- AMD64 ou ARM64. As imagens `node`, `mysql` e `mariadb` são multiarquitetura.

### Primeiro uso

```sh
git clone https://github.com/angelojrp/imobiliaria-aberta.git
cd imobiliaria-aberta
make env       # cria .env a partir de .env.example
make verify    # dependências, licenças, tipos, lint, XSS, build, migrações, testes e links
make up        # aplicação em http://localhost:3000
```

Com `make up` rodando, `curl http://localhost:3000/healthz` responde `{"status":"ok","database":"ok"}`.

Para experimentar temas de fora ([ADR-030](../../docs/adr/adr-030-temas-do-site.md)), ponha `THEMES_DIR=storage/themes` no `.env` e crie uma subpasta por tema em `storage/themes/`. A pasta do projeto é montada no contêiner, `storage/` fica fora do git, e o desenvolvimento aceita o caminho relativo. Uma pasta de fora do projeto (o repositório de um tema, por exemplo) precisa ser montada no serviço `app` por um arquivo extra do Compose: um link simbólico em `storage/themes/` para fora do que é montado não existe dentro do contêiner.

O fim esperado de `make verify` inclui:

```text
Licenças: N pacotes conferidos, todos compatíveis com a Apache-2.0.
Test Files  N passed (N)
Documentação: N arquivos conferidos, nenhum link quebrado.
```

Para testar com MariaDB, defina `DB_IMAGE=mariadb:11.4` no `.env` e rode `make clean verify`.

### Comandos

| Comando | O que faz |
| --- | --- |
| `make up` / `make down` | Sobe e derruba `db`, `s3` e `app` (com recarga automática do código). |
| `make install` | `npm ci` no contêiner. |
| `make migrate` | Aplica migrações. |
| `make typecheck` | `tsc --noEmit`. |
| `make lint` | Biome (lint e formatação). Para corrigir: `docker compose -f compose.dev.yaml run --rm app npm run format`. |
| `make xss` | Procura conteúdo sem escape nos templates TSX. |
| `make test` | Sobe o `s3` e roda os testes contra o banco e o bucket de teste. |
| `make build` | Gera `dist/`. |
| `make require-check` | Carrega `dist/` com `require()`, como o carregador da hospedagem (pega top-level await). |
| `make license-check` | Licenças das dependências contra a lista aceita ([ADR-005](../../docs/adr/adr-005-licenca-do-projeto.md)), e licença e `NOTICE` dos arquivos de terceiros em `assets/`, `themes/*/fonts/` e `site/fonts/`. |
| `make version-check` | Mesma versão no `package.json`, no `package-lock.json`, no `.release-please-manifest.json` e na imagem do `docker-compose.yml`. |
| `make variables-check` | Explicação completa de toda variável em [`config/variables.json`](../../config/variables.json), igual ao que o código e os arquivos do Compose usam, e tabelas do roteiro de instalação em dia. |
| `make variables-guide` | Atualiza as tabelas de variáveis do [roteiro de instalação](../../docs/guides/installation.md). |
| `make workflows-check` | Actions pelo SHA, permissões dos jobs, credencial do checkout e imagens-base pelo digest ([seção 3](#segurança-dos-workflows)). |
| `make commit-check` | Padrão das mensagens de commit em `COMMIT_RANGE` (padrão `origin/develop..HEAD`) e em `PR_TITLE`, se definido. |
| `make release-notes` | Usado pelo `release.yml`: notas da release `TAG` (as do release-please, no arquivo `BODY`) com as seções Segurança, Migrações e Configuração. |
| `make docs-check` | Links, âncoras e caminhos da documentação e da landing page (`site/`). |
| `make verify` | Todas as verificações básicas. |
| `make docker-build` | Monta a imagem de produção (`Dockerfile`) como `IMAGE` (padrão `imobiliaria-aberta:local`). |
| `make docker-smoke` | Monta a imagem, sobe o `docker-compose.yml` de produção com ela e testa o kit dos temas ([seção 9](#9-instalação-por-docker)). Fora do `verify`; roda no job `docker` do CI. |
| `make shell` | Shell no contêiner da aplicação. |
| `make clean` | Remove contêineres **e o volume do banco**. |

### Armadilhas

- **`docker compose` direto lê o arquivo de produção:** o ambiente local está em `compose.dev.yaml`, que o `Makefile` usa (`COMPOSE ?= docker compose -f compose.dev.yaml`). Fora do `make`, passe `-f compose.dev.yaml` (ou exporte `COMPOSE_FILE=compose.dev.yaml`). Para um ambiente isolado, `make <alvo> COMPOSE="docker compose -f compose.dev.yaml -p <nome>"`.
- **Porta 3000 ocupada:** defina `APP_PORT` no `.env`.
- **Erro `defina no .env`:** o `.env` não existe ou faltam variáveis `DB_*`. Rode `make env`.
- **Senha do banco trocada depois do primeiro `up`:** o volume mantém a senha antiga. Rode `make clean` e suba de novo.
- **`Permission denied` em `node_modules` ou `dist`:** o contêiner roda com o seu uid/gid, que o `Makefile` exporta. Se chamar `docker compose` diretamente, rode antes `export HOST_UID=$(id -u) HOST_GID=$(id -g)`.
- **Script de inicialização do banco:** os arquivos em `docker/mysql-init/` **não** podem ter bit de execução. O entrypoint só carrega com `source` os scripts não executáveis.
- **Primeiro dono e link de acesso no ambiente local:** abra `/instalar` e use o `INSTALL_CODE` do `.env`; o instalador abre a sessão e pede a passkey, que funciona em `localhost` sem HTTPS. Sem `SMTP_*` no `.env`, o e-mail com o link de acesso aparece no log do `make up` (só em desenvolvimento; em produção, nada é registrado). O link aponta para o `BASE_URL` do `.env` (`http://localhost:3000`).
- **`make commit-check` e `make release-notes` usam o git do host:** o contêiner não tem git. O `scripts/git-input.sh` extrai os commits e as tags e os passa pela entrada padrão. A versão anterior é a maior tag `vX.Y.Z` abaixo da nova, e não a alcançável pelo histórico, porque as tags ficam em commits da `main`.
- **Serviço `s3` local:** um serviço compatível com S3 (`versity/versitygw`, Apache-2.0), com credenciais fictícias fixas no `compose.dev.yaml` e os arquivos dentro do contêiner, que somem com ele. Os testes usam o bucket `imobiliaria-aberta-teste`, criado pelo `test/global-setup.ts`, com um prefixo por teste. Para experimentar `MEDIA_STORAGE=s3` no `make up`, crie um bucket com `docker compose -f compose.dev.yaml exec s3 mkdir -p /data/fotos-local` e ponha no `.env` `MEDIA_STORAGE=s3`, `S3_ENDPOINT=http://s3:7070`, `S3_REGION=us-east-1`, `S3_BUCKET=fotos-local`, `S3_ACCESS_KEY_ID=teste-acesso-local` e `S3_SECRET_ACCESS_KEY=teste-segredo-local-ficticio`. O `createTestApp()` ignora essas variáveis do `.env`.
- **Banco "pronto" cedo demais:** o healthcheck testa via TCP (`127.0.0.1`), porque o servidor temporário da inicialização só aceita socket.

---

## 3. CI

- O [`ci.yml`](../../.github/workflows/ci.yml) roda `make verify` em PRs e em pushes para `main` e `develop`.
- O job **conferência dos serviços citados** só roda em PR para `develop` ou `main` e reprova guia em `docs/guides/` ou ficha em `site/` com a conferência `pendente` (rótulo **Conferência no sistema:**, célula de tabela ou `<dd>`) ([ADR-029 §4](../../docs/adr/adr-029-citacao-de-servicos-de-terceiros.md#4-como-um-serviço-entra)). O mantenedor confere o serviço e preenche a data e a versão, ou o serviço sai do guia e da página.
- Matriz: MySQL 8.4 em AMD64 e ARM64, e MariaDB 11.4 em AMD64.
- O job `docker` roda `make docker-smoke` em AMD64 e ARM64: monta a imagem de produção na arquitetura do runner e sobe o `docker-compose.yml` com ela ([seção 9](#9-instalação-por-docker)).
- O job `hosting-package` roda `make hosting-package-smoke` em AMD64, com MySQL 8.4 e MariaDB 11.4: gera o pacote de mudança da imagem e confere o verificador ([seção 10](#10-pacote-de-mudança-de-hospedagem)).
- O [`commits.yml`](../../.github/workflows/commits.yml) roda `make commit-check` em cada PR: commits que não são merge e título no padrão `tipo(escopo opcional): descrição`. Nos PRs com origem em `wip/*` ou `develop`, que entram por merge commit, o título não é conferido.
- O [`release.yml`](../../.github/workflows/release.yml) roda a cada push na `main`: abre ou atualiza o PR de release e, quando ele é mesclado, publica a versão (seção 4).
- O [`wizard.yml`](../../.github/workflows/wizard.yml) publica a landing page (seção 7) e o wizard de instalação (seção 5) no GitHub Pages, a partir da `main`.
- `main` e `develop` só aceitam código por PR, sem exceções, nem para os workflows. Os workflows abrem PRs (o de release e o de back-merge), mas não fazem push nessas branches. A opção do repositório que permite ao GitHub Actions criar PRs precisa estar ligada.
- PRs abertos pelo `GITHUB_TOKEN` não disparam o CI sozinhos. Dispare o workflow `CI` na branch do PR ou feche e reabra o PR.

### Segurança dos workflows

O que a publicação gera chega a todos os sites instalados. O `make workflows-check` ([`scripts/workflows/rules.ts`](../../scripts/workflows/rules.ts), parte do `make verify`) reprova o que foge destas regras:

- **Action pelo SHA:** `uses: dono/action@<SHA de 40 caracteres> # vX.Y.Z`. Uma tag pode mudar de conteúdo; o SHA não. Para achar o SHA de uma versão: `gh api repos/<dono>/<action>/commits/<tag> --jq .sha`.
- **Permissões:** todo workflow declara `permissions` no topo, só com leitura. A escrita fica no job que precisa dela.
- **Escrita separada da instalação:** um job com alguma permissão `write` não roda `npm`, `make`, `docker build` nem `docker run`, nem por um script de `scripts/`. Um pacote adulterado que rode na instalação não encontra um token que publique. O que precisa ser montado vem pronto de um job de leitura, como artefato.
- **Artefato de publicação longe do npm:** o job `notas` instala dependências com o repositório montado no contêiner, então não recebe o ZIP nem a imagem. Esta regra não é conferida pelo comando.
- **Credencial do checkout:** sempre `persist-credentials: false`. Quem envia uma branch passa a credencial só no comando: `git -c credential.helper='!gh auth git-credential' push`, com o `GH_TOKEN` no `env` do passo.
- **Imagem-base pelo digest:** no `Dockerfile` e nas imagens fixas do `compose.dev.yaml`, use o digest do índice, que serve a amd64 e arm64 (`docker buildx imagetools inspect <imagem>`). O `scripts/release-zip.sh` lê a do `Dockerfile`.

Ficam só com a tag, de propósito: os bancos dos testes (`mysql:8.4` e `mariadb:11.4`), que acompanham as correções de cada série, e o `db` e o `proxy` do `docker-compose.yml` de produção. Com o digest, quem administra o servidor deixaria de receber as correções de segurança do MySQL e do Caddy no `docker compose pull` e dependeria de uma versão nova deste projeto.

O [Dependabot](../../.github/dependabot.yml) atualiza o SHA, o digest e as dependências do npm, em PRs agrupados para a `develop`. Não defina `target-branch` nele: as correções de segurança passariam a ignorar a configuração, com títulos fora do padrão. Como revisar esses PRs: [guia de publicação](../../docs/guides/releasing.md#atualização-das-dependências).

---

## 4. Atualizações

O corretor atualiza pelo mesmo caminho da instalação (Git ou ZIP), seguindo o [roteiro de atualização](../../docs/guides/updating.md). Banco e `MEDIA_DIR` ficam fora da pasta recriada pelo deploy, e as migrações rodam na inicialização.

- **Versão instalada:** o `version` do `package.json`, lido por [`src/updates/releases.ts`](../../src/updates/releases.ts) e mostrado no rodapé do painel.
- **Aviso de versão nova:** quando o dono abre o painel, a aplicação consulta `UPDATE_CHECK_URL` (padrão: a lista pública de releases do projeto) se o resultado guardado em `app_settings` (`updates.check`) tiver mais de 24 h, ou 1 h depois de uma falha. Tempo limite de 3 s; a falha não bloqueia o painel nem apaga as versões já conhecidas.
- **Link do assistente:** com `UPDATE_WIZARD_URL` preenchida (padrão: o assistente publicado do projeto), o aviso, só para o dono, ganha **Atualizar com o assistente**, que abre o assistente em `?atualizar&dominio=<host de BASE_URL>&de=v<versão instalada>`. A URL não leva nenhum outro dado ([`updateWizardLink`](../../src/updates/releases.ts)). O assistente confere esses valores com a API da hospedagem antes de pular a escolha do site. Em forks, a variável aponta para o assistente do fork.
- **Segurança:** uma release cujas notas têm um título `Segurança` vira alerta no painel. Rascunhos, pré-releases e tags fora de `vX.Y.Z` são ignorados.
- **Número da versão:** SemVer, calculado pelo [release-please](../../release-please-config.json) a partir dos commits convencionais. `feat` sobe o número do meio, `fix` e `perf` sobem o último. Enquanto a versão for `0.x`, uma mudança incompatível (`!` ou `BREAKING CHANGE:`) também sobe o do meio (`bump-minor-pre-major`). A primeira versão é a `0.1.0` (`initial-version`).
- **Publicar uma versão:** siga o [guia de publicação](../../docs/guides/releasing.md). A `develop` vai para a `main` por PR. O [`release.yml`](../../.github/workflows/release.yml) abre o PR de release (versão no `package.json`, no `package-lock.json` e no manifest, mais o `CHANGELOG.md`). Mesclar esse PR cria a tag `vX.Y.Z` e a release em rascunho. No mesmo workflow:
  - o job `rascunho` confere se a release está em rascunho e guarda o texto dela como artefato. Um rascunho só aparece para um token com escrita, e o job `notas` só lê;
  - o job `zip` monta o `imobiliaria-aberta-vX.Y.Z.zip` (até a #327, `open-real-estate-vX.Y.Z.zip`) com os arquivos na raiz ([`scripts/release-zip.sh`](../../scripts/release-zip.sh)) e confere se ele passa no `npm ci`, no build e no `require()`. O que fica fora do ZIP está no [`.gitattributes`](../../.gitattributes), sempre com a barra no começo (`/site/`): sem ela, o padrão tira também `src/site/`;
  - o job `imagem` monta a imagem, roda o teste de fumaça do `docker-compose.yml` e o do pacote de mudança e só então monta amd64 e arm64 num arquivo OCI ([seção 9](#9-instalação-por-docker)). O pacote de exemplo e o relatório dele saem como artefato para o `anexos` ([seção 10](#10-pacote-de-mudança-de-hospedagem));
  - o job `notas` acrescenta às notas as seções Segurança (escopo `security`), Migrações (escopo `db` e `drizzle/*.sql` novos) e Configuração (escopo `config` e variáveis do corretor que entraram ou saíram do `.env.example`, com a explicação de `config/variables.json`);
  - o job `anexos` junta o ZIP, o `hosting-package.sh`, o `pacote-de-exemplo-vX.Y.Z.tar.gz` e o relatório dele, e grava o SHA-256 de cada um no `SHA256SUMS.txt`;
  - o job `publicar-imagem`, que espera as notas e os anexos, envia o arquivo da imagem com o `skopeo` ao GitHub Container Registry, com a tag `X.Y.Z`, grava o atestado de origem e move a `latest` (só na release nova);
  - o job `publicar` confere o `SHA256SUMS.txt`, grava o atestado dos anexos, anexa-os, tira a release do rascunho e grava o ZIP na branch `dist`;
  - o job `back-merge` abre o PR da `main` para a `develop`, que deve ser mesclado com merge commit.
- **Atualização pelo assistente** ([#133](https://github.com/angelojrp/imobiliaria-aberta/issues/133)): o modo Atualizar do wizard (seção 5) atualiza sozinho só as versões cujo intervalo não tem as seções Migrações nem Configuração, pelas marcas do `release.json`. Nos outros casos, guia a atualização com backup obrigatório ([#136](https://github.com/angelojrp/imobiliaria-aberta/issues/136)); o `release.json` traz também o texto dessas seções (`notes`).
- **Conferência do que foi baixado (#579):** opcional, pelo `SHA256SUMS.txt` e por `gh attestation verify` ([ZIP](../../docs/guides/updating.md#conferir-o-arquivo-baixado-opcional) e [imagem](../../docs/guides/docker.md#conferir-a-imagem-opcional)). O assistente e o painel não exigem o atestado, que as versões até a 0.19.0 não têm.
- **Pré-versões** não são geradas pelo fluxo. O disparo manual do `release.yml` numa branch é um ensaio: monta e testa o ZIP, a imagem, as notas e os anexos como artefatos, sem publicar nem atestar.

Nos testes, `createTestApp()` deixa `UPDATE_CHECK_URL`, `UPDATE_WIZARD_URL`, `NEWS_FEED_URL`, `STATS_URL` e `AGENCY_DIRECTORY_URL` vazios e `INSTALL_METHOD` ausente; os testes de atualização, das Novidades e das estatísticas passam um `fetch` falso em `buildApp`.

---

### Checklist antes de mexer em infra

- [ ] Variável nova ou alterada? Siga os passos do [handbook de backend](handbook-backend.md#2-configuração), com a explicação completa em `config/variables.json`, e rode `make variables-guide variables-check`.
- [ ] Segredo? Só no `.env` local ou na hospedagem; nunca em arquivos versionados.
- [ ] Comando novo? Alvo no `Makefile` e, se for verificação, em `verify`.
- [ ] Dependência nova? Versão exata no `package.json`, `package-lock.json` atualizado, licença na lista `dependency_licenses` do blueprint (`make license-check`) e `make verify` verde.
- [ ] Mudança de build ou inicialização? Confira o contrato da seção 1 e rode `make build require-check`.
- [ ] Mudança no fluxo de versão (`release-please-config.json`, `scripts/release*`, `release.yml`, `commits.yml`)? Atualize o [guia de publicação](../../docs/guides/releasing.md) e ensaie com o disparo manual do `release.yml` na branch. O ensaio não roda `rascunho`, `publicar-imagem`, `publicar`, `demo` nem `back-merge`: diga no PR o que só a release real confere.
- [ ] Workflow novo ou alterado? Siga a [segurança dos workflows](#segurança-dos-workflows) e rode `make workflows-check`.
- [ ] Variável obrigatória nova, arquivo novo lido pela aplicação em execução ou mudança na inicialização? Confira o `docker-compose.yml`, o `Dockerfile` (o que a etapa final copia) e o [guia do VPS](../../docs/guides/docker.md), e rode `make docker-smoke`.

---

## 5. Wizard de instalação

Decisão: [ADR-009](../../docs/adr/adr-009-wizard-de-instalacao.md). Uma página estática em [`wizard/`](../../wizard/README.md), fora de `src/` e do ZIP da release (`export-ignore` no [`.gitattributes`](../../.gitattributes)), que leva o corretor até o `/instalar` rodando só no navegador dele. A escolha do provedor e o caminho guiado vieram na issue [#108](https://github.com/angelojrp/imobiliaria-aberta/issues/108); o primeiro adaptador automático, o do provedor do plano de referência, na [#109](https://github.com/angelojrp/imobiliaria-aberta/issues/109).

- **Publicação:** <https://angelojrp.github.io/imobiliaria-aberta/wizard/>, pelo [`wizard.yml`](../../.github/workflows/wizard.yml), sempre com o conteúdo da `main`: a cada push na `main` que muda `site/` ou `wizard/` e ao fim do `release.yml`. O mesmo workflow publica a [landing page](#7-landing-page-e-link-de-afiliado): o Pages guarda um pacote só. O workflow grava o `release.json` com a versão mais recente, para o link direto do ZIP, e com a branch `dist` quando ela tem o ZIP dessa versão, além das explicações das variáveis do corretor (`variables`, do `config/variables.json` da versão). O repositório precisa do Pages com a fonte "GitHub Actions" e do ambiente `github-pages` aceitando a `main` e a `develop`.
- **Sem build:** HTML, CSS e módulos JavaScript servidos como estão, sem dependências. A lógica pura (`wizard/lib/`, `wizard/providers/`) tem `// @ts-check` e entra no `make typecheck` (`allowJs`).
- **Etapas do guiado:** hospedagem (`BASE_URL`), banco (`DATABASE_URL`, com usuário, senha e nome codificados por `encodeURIComponent`), pastas das fotos (`MEDIA_DIR`) e dos temas (`THEMES_DIR`, separada dela), com aviso dentro de `public_html`, e-mail opcional (`SMTP_*`), configurações (todas as variáveis, `AUTH_SECRET` e `INSTALL_CODE` gerados, copiar e baixar `.env`) e publicar (ZIP, opções de build, código e link do `/instalar`).
- **Testes:** `test/wizard-config.test.ts` confere as variáveis geradas contra o `loadConfig` e o leitor de URL do mysql2, inclusive senhas com caracteres especiais, e o `.env` contra o `util.parseEnv` do Node. `test/wizard-ui.test.ts` percorre as etapas com happy-dom e confere que nada secreto vai para o armazenamento do navegador e que a única requisição é a do `release.json`.

- **Adaptadores** em `wizard/providers/<id>/`, `automatic` (API do provedor) ou `guided` (telas do painel). "Outro provedor" é o guiado genérico, sem imagens. Cada um declara `id`, `name`, `mode`, `requirements`, `steps`, `updateSteps` (backup, variáveis e envio do ZIP no roteiro guiado de atualização) e `checkedAt`; o automático implementa, por etapa, leitura do estado, plano, execução e desfazer.
- **Entrada e permanência na lista** ([#441](https://github.com/angelojrp/imobiliaria-aberta/issues/441)): os requisitos, a evidência, a nova conferência e a saída estão no [guia para hospedagens](../../docs/guides/hosting-providers.md), e a candidatura usa o formulário [`hospedagem.yml`](../../.github/ISSUE_TEMPLATE/hospedagem.yml). Mudou um requisito de hospedagem? Atualize juntos o README, o guia, o formulário e o `HOSTING_REQUIREMENTS` do contrato; `test/hosting-providers.test.ts` confere.
- **Nomes de provedores:** no wizard, só na interface e em `wizard/providers/`. README, guias, ADRs, blueprints e handbooks continuam genéricos. O [link de afiliado](#7-landing-page-e-link-de-afiliado) não entra no wizard.
- **Segredos:** token e senhas só na memória da página. O progresso salvo no navegador não guarda segredo. `AUTH_SECRET`, `INSTALL_CODE` e as senhas do banco e da caixa de e-mail são gerados com `crypto.getRandomValues`. Segredos saem só para a hospedagem.
- **CSP estrita:** `default-src 'self'`, `connect-src` limitado à própria página e às APIs dos adaptadores automáticos, `frame-ancestors 'none'`. Nenhum script, fonte ou estilo de terceiros, nenhum analytics. No GitHub Pages a CSP vai em `<meta>`, onde `frame-ancestors` não vale: a página se recusa a rodar dentro de frame por script. Nada de `style=` nem de script inline, que a CSP bloqueia.
- **Conta da hospedagem:** nunca substituir nem apagar um site ou uma caixa de e-mail existente; nada de "sobrescrever". O desfazer remove só o que o wizard criou, na ordem inversa, e **nunca o site principal da conta**, que pode levar a conta inteira junto.
- **E-mail de envio no automático** ([#120](https://github.com/angelojrp/imobiliaria-aberta/issues/120)): etapa opcional antes das configurações. Com domínio próprio e e-mail ativo, cria uma caixa com nome livre e grava `SMTP_*` na mesma troca das variáveis; servidor e porta ficam fixos no adaptador quando a API não os informa. Sem e-mail ativo, no endereço temporário ou com a criação recusada, a etapa é pulada sem falhar e a tela final orienta a configuração no painel do site.
- **Origem da versão:** o ZIP da release mais recente (seção 4), sem conectar o GitHub ao painel. O nome do ZIP de cada versão vem do campo `zip` do `release.json` (`zipName` em `wizard/lib/releases.js`), porque as versões anteriores à #327 têm o nome antigo. No automático, o navegador não envia o ZIP: o `release.yml` grava o ZIP na branch pública `dist` (commit único, com o ZIP da versão anterior ao lado), a hospedagem a clona por HTTPS numa pasta do site e faz o build do ZIP clonado.
- **Caminho automático:** `wizard/auto.js` (telas), `wizard/lib/automatic.js` (execução, retomada e desfazer), `wizard/lib/api.js` (cliente preso à `apiOrigin` do adaptador) e `wizard/providers/<id>/` (etapas). Cada etapa lê a conta antes de criar, marca no progresso o que pediu para criar e roda de novo sem duplicar. Os segredos não ficam salvos: ao retomar numa página nova, a etapa de configurações troca a senha do banco criado pelo wizard e grava chaves novas, e a do e-mail troca a senha da caixa criada pelo wizard. Testes contra a API simulada em `test/wizard-automatic.test.ts`.
- **Modo Atualizar** ([#133](https://github.com/angelojrp/imobiliaria-aberta/issues/133)): `AutomaticAdapter.update` (`readSites`, `steps`, `details`), telas em `wizard/auto.js` e revisão das versões em `wizard/lib/releases.js`. A versão no ar sai do ZIP do último build **concluído** do site; site publicado pelo Git ou com build em andamento fica de fora. Se alguma versão do intervalo tiver `migrations` ou `config`, ou se a lista de versões não permitir conferir, o botão de atualizar não aparece. O build novo clona a `dist` numa pasta nova e copia as opções do último build concluído; nada é apagado nem desfeito, e banco, variáveis e e-mail não mudam. Antes de clonar, o adaptador relê o último build e para se a versão no ar mudou desde a revisão. Testes em `test/wizard-update.test.ts`.
- **Roteiro guiado de atualização** ([#136](https://github.com/angelojrp/imobiliaria-aberta/issues/136)): `wizard/guided-update.js` e `Adapter.updateSteps` (`backup`, `config`, `publish`, obrigatório em todo adaptador). Com `migrations` ou `config` no intervalo, ou sem como conferir, a revisão do automático leva ao backup (duas confirmações) e às variáveis (explicação do campo `variables` do `release.json` e linha `NOME=valor`, com confirmação só das obrigatórias ou sem explicação: `configPlan` e `needsConfirmation`, [#435](https://github.com/angelojrp/imobiliaria-aberta/issues/435)); só então o build sai pela API, e o passo de deploy recusa começar sem `backupConfirmed` no progresso. Sem token, o mesmo roteiro pede a versão no ar e o envio do ZIP. Valores das variáveis só na memória; variáveis removidas só na conferência. Testes em `test/wizard-guided-update.test.ts`.
- **Voltar à versão anterior** ([#135](https://github.com/angelojrp/imobiliaria-aberta/issues/135)): `update.rollbackSteps` e `update.rollbackDetails`, com `InstalledSite.assistant` e `InstalledSite.previous` vindos da lista de builds, e `reviewRollback` em `wizard/lib/releases.js`. A opção aparece na tela final da atualização e na revisão do modo Atualizar, só se a versão no ar foi montada pelo assistente (pasta `imobiliaria-aberta-vX.Y.Z-…` ou, antes da #327, `ore-release-…`) e nenhuma versão do intervalo tem `migrations`; com migração ou lista incompleta, a tela aponta o roteiro (backup do banco). O build usa o ZIP da pasta guardada (`toArchive`); se a hospedagem recusar o pedido ou o build falhar, o passo clona a `dist` numa pasta nova. O `mode` `rollback` do progresso segue a retomada da atualização. Testes em `test/wizard-update.test.ts`.
- **CORS:** se a API de um provedor recusar o navegador, o caminho automático dele vai para um executável local com o mesmo adaptador. Proxy do projeto não é opção.

### Checklist antes de mexer no wizard

- [ ] Algum segredo foi para `localStorage`, `sessionStorage`, IndexedDB, cookie, endereço da página ou log? Não pode.
- [ ] Alguma chamada nova altera a conta? Precisa ler o estado antes, pedir confirmação e ter o desfazer correspondente, que nunca toca no site principal.
- [ ] Dependência ou domínio novo? Empacotado no repositório, licença na lista aceita e, se for API, no `connect-src` da CSP.
- [ ] Adaptador novo ou alterado? `checkedAt` atualizado e evidência de instalação completa até o `/instalar` no PR.
- [ ] Hospedagem nova? Candidatura com contato técnico e instalação repetida pelo projeto, conforme o [guia](../../docs/guides/hosting-providers.md).

---

## 6. Marca do projeto

Decisão: [ADR-015](../../docs/adr/adr-015-identidade-do-projeto.md). Uso do logo e das cores: [guia da marca](../../docs/design/marca-do-projeto.md). A pasta `site/` guarda a [landing page](#7-landing-page-e-link-de-afiliado), a marca, os tokens e a fonte, fora da aplicação instalada e do ZIP da release.

A única marca do projeto no site instalado é o selo do rodapé público ([exceção do ADR-015](../../docs/adr/adr-015-identidade-do-projeto.md#6-alcance)). Como `site/` não vai no ZIP, o símbolo dele é servido de `assets/project-symbol.svg`, e o endereço fica em `PROJECT_PAGE_URL` ([`src/project.ts`](../../src/project.ts)).

- [ ] Mexeu no selo? Mantenha `rel="nofollow noopener noreferrer"`, nada carregado de outro domínio e o símbolo igual a `site/brand/symbol-white.svg` (`test/site-footer.test.ts`). Não leve a marca do projeto ao painel, aos e-mails nem à ficha.
- [ ] Texto novo com o nome do projeto? Use **Imobiliária Aberta** e diga que é um software.
- [ ] Identificador novo (cookie, cabeçalho, formato, prefixo, pasta, chave)? Use o espaço de nomes `imobiliaria-aberta`, nunca `open-real-estate` nem a sigla `ORE`; em prefixo curto, evite a sigla "IA".
- [ ] Não tire a leitura do nome antigo das constantes `LEGACY_*` da [lista do ADR-015](../../docs/adr/adr-015-identidade-do-projeto.md#troca-dos-identificadores-antigos-327): sites já instalados perderiam dados ou links (`test/project-name.test.ts`).
- [ ] Cor, fonte ou medida nova na landing? Entra como token em `site/tokens.css`.
- [ ] Par novo de texto e fundo? Entra em `test/site-brand.test.ts`, que confere o contraste AA.
- [ ] Fonte nova em `site/fonts/`? Só OFL-1.1, com o `OFL.txt` ao lado e o aviso no `NOTICE` (`make license-check`).

---

## 7. Landing page e link de afiliado

Páginas estáticas em `site/` apresentam o projeto ([#57](https://github.com/angelojrp/imobiliaria-aberta/issues/57)): `index.html`, `recursos.html`, `integracoes.html`, `instalacao.html`, `software-livre.html` e `perguntas.html`, para o corretor, e `para-quem-instala.html` e `folha-de-instalacao.html`, para quem instala o site para ele ([#533](https://github.com/angelojrp/imobiliaria-aberta/issues/533)). Decisão do link de afiliado: [ADR-016](../../docs/adr/adr-016-link-de-afiliado.md).

- **Publicação:** <https://angelojrp.github.io/imobiliaria-aberta/>, pelo [`wizard.yml`](../../.github/workflows/wizard.yml), com a landing na raiz e o wizard em `/wizard/`. O único passo de montagem é `npm run site:build -- <destino>` ([`scripts/site-build.ts`](../../scripts/site-build.ts)), que copia `site/` e aplica o link de afiliado.
- **Link de afiliado:** o mantenedor define `HOSTING_AFFILIATE_URL` em **Settings › Secrets and variables › Actions › Variables** e aciona o workflow à mão. O que depende dela fica entre `<!-- afiliado:inicio -->` e `<!-- afiliado:fim -->` e sai da página quando a variável falta ou não é `https://`.
- **Sem JavaScript nem recurso de terceiros:** a CSP em `<meta>` só libera CSS, fonte, imagens e manifesto do próprio site. Nada de `style=`. Caminhos relativos, porque o Pages publica numa subpasta.
- **Corretor e quem instala:** `instalacao.html` responde o que contratar, quanto tempo leva e o que fazer depois, sem termo de instalação (versões, nomes de banco, variáveis de ambiente, `.env`). Requisitos técnicos e guias ficam em `para-quem-instala.html`. A folha cabe numa A4 e não tem campo para preencher.
- **Testes:** `test/site-landing.test.ts` (link de afiliado, CSP, textos e peso) e `make docs-check` (links).
- **Serviços de terceiros pelo nome** ([ADR-029](../../docs/adr/adr-029-citacao-de-servicos-de-terceiros.md), `third_party_services` no blueprint): só assistentes de IA e serviços de postagem e gestão de mídias sociais, na landing, no README, em `docs/guides/` e em `docs/api/`. Hospedagens e marketplaces não entram nesta regra.
- **Página Integrações** (`integracoes.html`, [#551](https://github.com/angelojrp/imobiliaria-aberta/issues/551)): uma ficha por integrador citado e por assistente do [guia](../../docs/guides/assistentes-de-ia.md), com os mesmos campos. Quem acrescenta ou retira um serviço, ou preenche a conferência no guia, muda a ficha no mesmo PR: `test/site-landing.test.ts` compara os dois. Para tirar um integrador das citações e manter o adaptador ([ADR-029 §5](../../docs/adr/adr-029-citacao-de-servicos-de-terceiros.md#5-como-um-serviço-sai)), apague o guia, a linha na [entrada dos guias](../../docs/guides/postar-nas-redes.md), a ficha e o campo `guide` do adaptador, e ponha o id em `UNCITED_INTEGRATORS` ([`test/cited-integrators.ts`](../../test/cited-integrators.ts)).

### Checklist antes de mexer na landing

- [ ] O texto descreve só o que já existe e não cita marketplace, piloto nem localidade.
- [ ] Nada promete instalação sem conhecimento técnico fora do caminho em que isso vale: os textos apresentam instalar sozinho ou pedir a alguém ([#534](https://github.com/angelojrp/imobiliaria-aberta/issues/534)).
- [ ] Em `index.html` e `instalacao.html`, o que o sistema não tem vem antes do primeiro botão Instalar do conteúdo. Recurso novo que muda essa lista atualiza também o quadro "O que fica de fora" de `recursos.html`.
- [ ] Custo com hospedagem e domínio sem valores, avisando que a renovação costuma custar mais que o primeiro ano.
- [ ] Cabeçalho e rodapé iguais em todas as páginas, e a responsabilidade do corretor antes do último botão Instalar.
- [ ] Requisito ou variável obrigatória que muda entra em `para-quem-instala.html` e na folha.
- [ ] Captura nova com dados fictícios, a legenda dizendo isso e sem nome de provedor.
- [ ] Serviço de terceiro citado: conferido no sistema, com data e versão; em ordem alfabética na categoria; custo dito como cobrado pelo serviço, não pelo projeto; só o nome em texto; sem link de afiliado ([ADR-029](../../docs/adr/adr-029-citacao-de-servicos-de-terceiros.md#3-regras-da-citação)).
- [ ] Página conferida em 1280 px e 360 px.
- [ ] Folha mudou: conferida na impressão, em uma página A4.

### Checklist do link de afiliado

- [ ] Nome do provedor só nas seções "O que contratar" e do instalador; fora do título, dos metadados e das imagens.
- [ ] URL só pela variável `HOSTING_AFFILIATE_URL` do GitHub Actions, aceita apenas com `https://` e escapada no `href`. Nenhum arquivo do repositório a contém.
- [ ] Link com o rótulo visível "link de afiliado" e `rel="sponsored"`; rodapé com o aviso de comissão, sem custo a mais para o corretor.
- [ ] Sem a variável, a página sai sem link, sem nome do provedor e sem o aviso. Teste os dois casos.
- [ ] A página diz que o site funciona em qualquer hospedagem compatível e mostra os requisitos, com ou sem o link.
- [ ] Nada de script, pixel ou banner do programa; nada de superlativo, comparação ou preço.
- [ ] O link não aparece no `wizard/`, na aplicação nem em outro documento.

---

## 8. Site de demonstração

Decisão: [ADR-017](../../docs/adr/adr-017-site-de-demonstracao.md). Uma instalação pública com dados fictícios, em `https://demo.imobiliariaaberta.com.br`, na conta de hospedagem do mantenedor. O visitante usa o site público e entra no painel por `/demonstracao`, escolhendo um perfil (dono, assistente ou corretor), sem senha (#224). O que ele grava no painel fica até a próxima restauração; formulários públicos, e-mail, contas, importação e serviços externos continuam fechados.

### Publicar pela primeira vez

A branch `demo` nasce na primeira versão publicada com o job `demo`. Depois dela:

1. Crie na hospedagem um **site novo**, um **banco novo e vazio** e uma pasta de fotos só dele. Não reaproveite nada de outro site.
2. Conecte o repositório do projeto pelo painel da hospedagem, na branch `demo`, com **publicação automática a cada push**. Script de build `build` e arquivo de entrada `dist/server.js`, como em qualquer instalação.
3. Defina as variáveis `DEMO_MODE=true`, `BASE_URL=https://demo.imobiliariaaberta.com.br`, `DATABASE_URL`, `MEDIA_DIR` e `AUTH_SECRET`. Não defina `SMTP_*` nem `INSTALL_CODE`. Para restaurar na hora pelo endpoint, defina também `DEMO_RESTORE_TOKEN`, com 32 caracteres aleatórios ou mais (por exemplo, `openssl rand -hex 32`), e guarde-o no gerenciador de senhas.
4. Aponte o DNS do subdomínio para o site e ative o HTTPS.
5. Confira: a página inicial mostra a faixa "Site de demonstração" e os imóveis com fotos, a busca responde, `/painel` leva a `/demonstracao` e cada cartão abre o painel com o perfil dele.

### Atualizar

Não há passo manual. Ao publicar uma versão, o job `demo` do [`release.yml`](../../.github/workflows/release.yml) grava os arquivos dela na branch `demo` ([`scripts/demo-branch.sh`](../../scripts/demo-branch.sh)), e a hospedagem publica. Se o site ficar na versão antiga, confira o job e depois o último build no painel da hospedagem.

### Restaurar

[`src/demo/restore.ts`](../../src/demo/restore.ts) apaga o conteúdo do banco, importa `demo/` de novo, recria as contas dos três perfis ([`profiles.ts`](../../src/demo/profiles.ts)) e o movimento do painel ([`sample.ts`](../../src/demo/sample.ts)), numa transação. O link da seleção de exemplo é cifrado com o `AUTH_SECRET` e muda a cada restauração. Ao criar uma função que o visitante deva conhecer, acrescente o exemplo dela em `demo/` ou em `sample.ts`. Depois, apaga os arquivos que nenhuma foto do pacote usa:

- **a cada versão:** na inicialização, quando a versão ou o pacote mudou;
- **a cada 2 horas:** no primeiro acesso depois do prazo, **antes da resposta**. Sem acesso, nada roda.

As datas dos anúncios e dos exemplos são contadas a partir da restauração, e os arquivos das fotos do pacote são mantidos. As sessões caem com as contas, e quem estava no painel volta aos perfis com o aviso "A demonstração voltou ao início".

**Restaurar na hora** (conteúdo impróprio, por exemplo), com `DEMO_RESTORE_TOKEN` definido:

```sh
curl -fsS -X POST -H "Authorization: Bearer $DEMO_RESTORE_TOKEN" \
  https://demo.imobiliariaaberta.com.br/demonstracao/restaurar
```

A resposta 204 diz que a base voltou ao original. 401 é token errado; 404, variável ausente ou site sem `DEMO_MODE`.

**Cron a cada 2 horas** (opcional, reforço da restauração no acesso): rode [`scripts/demo-restore.mjs`](../../scripts/demo-restore.mjs) com o arquivo de variáveis do site, no horário `0 */2 * * *`:

```sh
node --env-file=<arquivo de variáveis do site> scripts/demo-restore.mjs
```

O script lê `DEMO_RESTORE_TOKEN` e `BASE_URL` do ambiente, então o token não fica escrito no comando do cron. A saída tem o status e o tempo, nunca o token; sem a variável ou sem resposta 204, ele sai com código 1 e o cron registra a falha. O arquivo vai junto em cada versão publicada, no mesmo caminho.

Confira se o cron recebe as variáveis antes de confiar nele: um cron de comando livre costuma rodar num shell sem as variáveis do site, e aí o script responde "falta DEMO_RESTORE_TOKEN". Se a hospedagem não tiver um cron que rode Node com essas variáveis, use o `curl` acima no comando do cron, com o token escrito nele.

Sem o token, troque por `{}` o valor da linha `demo.restored` da tabela `app_settings` (não apague a linha). O primeiro acesso depois de no máximo 1 minuto restaura, sem reiniciar o site.

Se a aplicação não iniciar com a mensagem "este banco não é de uma demonstração", o banco tem uma conta além das três fictícias ou dados de outro site, e nada foi apagado. Corrija o `DATABASE_URL` ou tire o `DEMO_MODE`.

Se o site mostrar "Site em manutenção", o banco não respondeu ou as migrações falharam. Na demonstração, `/instalar` fica fechado: o motivo está no log da aplicação, na linha "Demonstração em manutenção", com a mesma mensagem do instalador e sem credenciais.

### Mudar os dados

Edite [`demo/data.json`](../../demo/README.md) e as fotos em `demo/media/`. Para ver o resultado, use um banco local vazio: `make clean`, que apaga o banco local, e depois `make up` com `DEMO_MODE=true` no `.env`.

- [ ] Só dados fictícios: a Cidade Exemplo, telefones com o DDD 23 (que não existe) e e-mail `.test`.
- [ ] Foto nova com nome novo (UUID), sem pessoas, marcas, placas nem metadados, com a origem no [README da pasta](../../demo/README.md).
- [ ] Contagens do `manifest.json` em dia (`test/demo.test.ts`).
- [ ] Tabela nova no schema? Ela entra em `RESTORED_TABLES` ou cai em cascata. O teste acusa.
- [ ] Imóvel ou oferta usado nos exemplos do painel mudou? Atualize `SAMPLE_OFFERS` em `src/demo/sample.ts` (`test/demo-panel.test.ts` confere).

### Instalação de teste com marketplace (#296)

Para conferir um marketplace de ponta a ponta com ofertas fictícias, use uma instalação **separada** da demonstração ([ADR-017 §7](../../docs/adr/adr-017-site-de-demonstracao.md#7-piloto-da-busca-por-agentes-instalação-separada-296)). A demonstração não muda.

1. Crie um site, um banco vazio e uma pasta de fotos só dele, e publique a branch `demo`, que leva a pasta `demo/`. O ZIP da versão não leva essa pasta. A branch precisa ser de uma versão que já tenha `dist/demo/pilot.js`.
2. Instale como qualquer site, pelo [guia de instalação](../../docs/guides/installation.md): HTTPS, `BASE_URL` e a conta do dono em `/instalar`. **Sem `DEMO_MODE`.**
3. Carregue os dados **uma vez**, no servidor, com o arquivo de variáveis do site. Sem terminal, um cron que rode Node com essas variáveis serve; apague o cron depois.

   ```sh
   node --env-file=<arquivo de variáveis do site> dist/demo/pilot.js --confirm
   ```

   A carga troca a identidade do site pela da imobiliária fictícia, traz os 16 imóveis e marca três ofertas para marketplaces, uma delas oculta dos agentes. Num site que já tem imóveis, ela é recusada sem mudar nada.
4. No marketplace, peça a conexão e autorize com a conta do dono. Carregue os dados antes de conectar: a carga não envia aviso de mudança.
5. Confira: o feed `GET /api/marketplace/v2/offers` responde 401 sem a chave, e o marketplace recebe três ofertas, uma com `shareWithAgents: false`.
6. Não divulgue o endereço: o site aceita pedidos pelos formulários e pode ser indexado. Ao terminar, revogue a conexão e tire o site do ar.

No ambiente local, o equivalente é `npm run demo:pilot -- --confirm`, depois da instalação em `/instalar`.

---

## 9. Instalação por Docker

Decisão: [ADR-020](../../docs/adr/adr-020-instalacao-por-docker-compose.md). Guia para quem instala: [guia do VPS](../../docs/guides/docker.md). É a segunda forma suportada, para quem administra um servidor próprio.

| Arquivo | Papel |
| --- | --- |
| [`Dockerfile`](../../Dockerfile) | Imagem de produção. Build no `BUILDPLATFORM` (as dependências de produção não têm binário nativo); a etapa final, sobre `node:24-bookworm-slim` (fixada pelo digest), copia só `dist/`, `drizzle/`, `assets/`, `themes/` (os temas do projeto), `theme-kit/` e `demo/` (o ambiente de quem cria temas, [ADR-030 §10](../../docs/adr/adr-030-temas-do-site.md#10-ferramentas-de-quem-faz-temas-593)), as dependências de produção, `package.json`, `LICENSE` e `NOTICE`. Usuário `node`, `HEALTHCHECK` em `/healthz`, `INSTALL_METHOD=docker`, `MEDIA_DIR=/data/media` e `THEMES_DIR=/data/themes`, as duas pastas em `VOLUME`. |
| [`.dockerignore`](../../.dockerignore) | Lista de permissão: só o que o `Dockerfile` copia. O `.env` nunca entra. |
| [`scripts/prune-production.cjs`](../../scripts/prune-production.cjs) | Apaga de `node_modules/` o que as dependências de produção não alcançam. O `npm prune --omit=dev` não basta: o `better-auth` declara `vitest` e `drizzle-kit` como peers opcionais, e o npm os mantém. |
| [`docker-compose.yml`](../../docker-compose.yml) | Produção: `app` (imagem com a versão fixa), `db` (`mysql:8.4`) e `proxy` (`caddy:2.10`, HTTPS automático pelo comando `caddy reverse-proxy`). O `scheduler` (#502) só sobe com `COMPOSE_PROFILES=tarefas`: a mesma imagem, rodando `dist/tasks/caller.js`. Funciona sozinho. |
| [`scripts/docker-smoke.sh`](../../scripts/docker-smoke.sh) e [`docker/compose.smoke.yaml`](../../docker/compose.smoke.yaml) | Teste de fumaça: o `docker-compose.yml` numa pasta vazia, com a imagem local e o HTTPS numa porta local. |
| [`theme-kit/`](../../theme-kit/compose.yaml) e [`scripts/theme-kit-smoke.sh`](../../scripts/theme-kit-smoke.sh) | Kit de quem cria um tema, copiado de dentro da imagem, e o teste do fluxo do [guia](../../docs/guides/criar-um-tema.md): kit, conferência, ZIP, prévia, painel e recarga. |

Regras:

- **Temas de fora:** volume `themes` em `/data/themes` ([ADR-030](../../docs/adr/adr-030-temas-do-site.md)). Um `docker-compose.yml` sem ele continua subindo, com um volume anônimo criado pelo `VOLUME` da imagem.
- **Funciona sozinho:** nada de `build:`, caminho relativo ou outro arquivo do repositório no `docker-compose.yml`. O painel do servidor pode receber só ele.
- **Segredos:** `DOMAIN`, `AUTH_SECRET`, `INSTALL_CODE` e `DB_PASSWORD` com `${VAR:?mensagem}`, sem valor padrão. Nada é gerado na inicialização, e o `INSTALL_CODE` nunca vai para o log ([ADR-003](../../docs/adr/adr-003-autenticacao-do-painel.md)).
- **Portas:** só o `proxy` publica, e só 80 e 443. O `TRUST_PROXY=uniquelocal` vale porque só o proxy alcança a aplicação e ele descarta o `X-Forwarded-For` de quem não é proxy confiável.
- **Versão:** a linha da imagem (a do `app` e a do `scheduler`) termina em `# x-release-please-version`. O release-please a atualiza no PR de release (`extra-files`), e o `make version-check` confere.
- **Aviso de versão nova:** com `INSTALL_METHOD=docker`, o painel não mostra o link do assistente e aponta o guia do VPS (`DOCKER_UPDATE_GUIDE_URL` em [`src/views/updates.tsx`](../../src/views/updates.tsx), teste em `test/updates.test.ts`).
- **Mídias no S3 (#448):** o `docker-compose.yml` continua com o volume `media`, que fica vazio com `MEDIA_STORAGE=s3`. As variáveis `S3_*` entram pelo `docker-compose.override.yml`, como as outras opcionais ([guia do VPS](../../docs/guides/docker.md#mídias-num-serviço-compatível-com-s3-opcional)), e o comando de cópia roda com `docker compose exec app node dist/media/copy.js disk s3`.
- **Nomes de provedores:** o guia e este handbook são genéricos. O botão de instalação de um provedor de VPS no README é exceção do [ADR-016](../../docs/adr/adr-016-link-de-afiliado.md#revisão-de-2026-12-10) e só entra depois da prova num VPS real.

O teste de fumaça (`make docker-smoke`, ou `sh scripts/docker-smoke.sh <imagem>` com uma imagem já montada) confere, nesta ordem: o Compose recusa subir sem cada segredo; só 80 e 443 publicadas, no proxy; o `docker-compose.yml` sem o volume dos temas sobe com a imagem nova; `/healthz` responde `ok` pelo HTTPS do proxy (domínio `localhost`, certificado da CA interna do Caddy); o `/instalar` pede o código; a aplicação aceita `/data/themes`; banco, fotos e temas continuam depois de `--force-recreate` com outra imagem; o backup e a restauração do guia funcionam numa instalação zerada; e o disparo das tarefas responde 404 sem chave e roda com ela, pelo HTTPS e pelo `scheduler`. O HTTPS fica em `127.0.0.1:8443` (`SMOKE_HTTPS_PORT` muda). Precisa de Compose 2.24 ou superior (`!override`), `curl` e `openssl`.

Primeira publicação da imagem: o GitHub Container Registry cria o pacote como privado. O mantenedor precisa torná-lo público uma vez ([guia de publicação](../../docs/guides/releasing.md#imagem-da-instalação-por-docker)).

### Checklist antes de mexer na instalação por Docker

- [ ] O `docker-compose.yml` continua funcionando sozinho, sem valor padrão para segredo e só com 80 e 443 publicadas?
- [ ] Arquivo novo lido em execução? Entra no `COPY` da etapa final do `Dockerfile` e na lista do `.dockerignore`.
- [ ] Dependência de produção com binário nativo? Quebra o build no `BUILDPLATFORM`: a etapa de dependências passa a rodar na arquitetura de destino.
- [ ] Comando do guia do VPS mudou (backup, restauração, atualização)? Atualize o mesmo comando no `scripts/docker-smoke.sh`.
- [ ] `make docker-smoke` verde.

---

## 10. Pacote de mudança de hospedagem

Decisão: [ADR-027](../../docs/adr/adr-027-pacote-de-mudanca-de-hospedagem.md). Formato: [especificação](../../docs/api/hosting-package/README.md). Homologação das empresas: [guia](../../docs/guides/hosting-package.md).

| Arquivo | Papel |
| --- | --- |
| [`scripts/hosting-package.sh`](../../scripts/hosting-package.sh) | Verificador (`verify`, `compare`) e exportador de referência da instalação por Docker (`create`). Anexado a cada release. Só shell POSIX e Docker. |
| [`src/hosting-package/`](../../src/hosting-package/cli.ts) | Conferências que leem o pacote e o banco, o retrato e o relatório. Rodam na imagem (`node dist/hosting-package/cli.js`), chamadas pelo script. |
| [`scripts/hosting-package-smoke.sh`](../../scripts/hosting-package-smoke.sh) e [`docker/compose.package.yaml`](../../docker/compose.package.yaml) | Teste: o `docker-compose.yml` com a imagem local, o banco da matriz e os dados fictícios da `demo/` (montada no contêiner a partir do repositório). |

Regras:

- **Rede interna.** O `verify` cria uma rede `--internal` para o banco e o site de teste: nenhum e-mail, aviso a marketplace ou estatística sai, mesmo com um pacote de dados reais. Não publique porta nem ligue o contêiner a outra rede.
- **Usuário comum.** O pacote carrega com um usuário que só tem o banco dele. Não carregue como root: um `GRANT` ou um `DEFINER` no SQL passaria despercebido.
- **Referência no mesmo servidor.** A estrutura do pacote é comparada com a que a versão de referência monta num banco vazio do mesmo servidor, para a comparação não depender das diferenças entre MySQL e MariaDB.
- **Relatório sem dados.** Mensagens novas citam tabela, coluna, quantidade, chave primária (por `recordLabel`) ou chave de mídia, nunca um valor nem o texto de um erro do banco. O log do site de teste vai só para a tela.
- **Arquivos dos contêineres.** Os contêineres que escrevem na pasta de trabalho rodam com o uid do host (`--user`), para a limpeza no fim apagar tudo.
- **Campo novo que cita mídia.** Entra em `MEDIA_COLUMNS` ou `MEDIA_SETTINGS` ([`format.ts`](../../src/hosting-package/format.ts)), senão o verificador não confere a foto e o exportador não a copia.

O teste (`make hosting-package-smoke`, ou `sh scripts/hosting-package-smoke.sh <imagem> [banco]`) sobe a instalação com a demonstração, acrescenta um proprietário e um alerta, gera o pacote com `create`, confere que ele passa e é igual à origem e que os pacotes com uma foto, um registro ou uma tabela a menos são reprovados com o que faltou. Com `PACKAGE_OUT`, o pacote aprovado e o relatório ficam nessa pasta.

### Checklist antes de mexer no pacote de mudança

- [ ] Mudou o formato do manifesto? Rode `npm run hosting-package:schema`, atualize o [exemplo](../../docs/api/hosting-package/examples/manifest.json) e suba o MINOR (campo novo e opcional) ou o MAJOR.
- [ ] Mudou as instruções (`instructions.ts`)? Rode `npm run hosting-package:schema`, que gera de novo o `README.md` do exemplo: o teste confere que são iguais.
- [ ] Mudou um comando do `create` ou do guia do VPS (`mysqldump`, `tar`)? Mantenha os dois iguais e rode `make hosting-package-smoke` com `PACKAGE_DB_IMAGE=mysql:8.4` e `mariadb:11.4`.

