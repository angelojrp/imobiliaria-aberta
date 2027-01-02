# ADR-020 — Instalação por Docker Compose num servidor próprio

- **Status:** Proposto · implementado na issue #242, prova num VPS real pendente
- **Data:** 2026-12-10
- **Deciders:** mantenedor (angelojrp), no escopo da issue #242; detalhes técnicos (marcados com *detalhe a confirmar*) pelo agente autônomo, a confirmar na revisão do PR e na prova no VPS
- **Escopo:** infra
- **Relacionado:** [ADR-001](adr-001-instalacao-individual.md), [ADR-002](adr-002-stack-da-aplicacao.md), [ADR-003](adr-003-autenticacao-do-painel.md), [ADR-009](adr-009-wizard-de-instalacao.md), [ADR-014](adr-014-novidades-e-estatisticas-da-instalacao.md#revisão-de-2026-12-10), [ADR-016](adr-016-link-de-afiliado.md#revisão-de-2026-12-10), issue [#242](https://github.com/angelojrp/imobiliaria-aberta/issues/242), [blueprint-infra.yaml](../../architecture/blueprint/blueprint-infra.yaml)

---

## Contexto

O [ADR-002](adr-002-stack-da-aplicacao.md) escolheu a stack pela hospedagem compartilhada com Node.js gerenciado, e o [ADR-009](adr-009-wizard-de-instalacao.md) leva o corretor até o `/instalar` por ela. É o caminho certo para quem não é técnico.

Há quem prefira um servidor próprio (VPS): quem já tem um, quem quer mais controle ou quem chega por um catálogo de aplicativos de VPS. Programas de parceria de provedores, que dão visibilidade a projetos de software livre, pedem uma instalação por Docker Compose em um clique.

### O que existe hoje (e por que não basta)

- O único `compose.yaml` do repositório é o do ambiente local: monta o código da pasta, roda `npm run dev` e define senhas de exemplo. Não serve para produção, e o Compose o leria antes de um arquivo de produção na mesma pasta.
- Não há imagem publicada. Num VPS, a pessoa teria de clonar o repositório, montar a imagem e resolver HTTPS, volumes e segredos sozinha.

---

## Decisão

A **instalação por Docker Compose num servidor próprio** passa a ser a **segunda forma suportada** de instalar a Imobiliária Aberta. A hospedagem compartilhada com o assistente continua sendo o caminho recomendado ao corretor; a instalação por Docker é para quem administra um servidor.

### 1. Imagem pública com número de versão

- Uma imagem `ghcr.io/angelojrp/imobiliaria-aberta`, publicada no GitHub Container Registry a cada versão, com a tag `X.Y.Z` (e `latest`, que acompanha a mais nova). Arquiteturas amd64 e arm64.
- Montada pelo [`Dockerfile`](../../Dockerfile) da raiz: build e dependências numa etapa, e só `dist/`, `drizzle/`, `assets/` e as dependências de produção na imagem final, sobre `node:24-bookworm-slim`. As ferramentas de desenvolvimento saem por [`scripts/prune-production.cjs`](../../scripts/prune-production.cjs), porque o `npm prune --omit=dev` mantém as que uma dependência de produção declara como peer opcional.
- Cada versão leva um atestado de origem, que liga a imagem ao workflow de publicação deste repositório ([como conferir](../guides/docker.md#conferir-a-imagem-opcional)). Conferir é opcional. (Atualizado na [#579](https://github.com/angelojrp/imobiliaria-aberta/issues/579).)
- Roda como o usuário `node`, sem root, e tem `HEALTHCHECK` em `/healthz`.
- Define `NODE_ENV=production`, `MEDIA_DIR=/data/media`, `THEMES_DIR=/data/themes` (temas de fora, [ADR-030](adr-030-temas-do-site.md)) e `INSTALL_METHOD=docker`.

### 2. Um `docker-compose.yml` de produção que funciona sozinho

- Fica na raiz, com o nome `docker-compose.yml`. Não tem `build:`, caminho relativo nem outro arquivo do repositório: basta baixá-lo e definir as variáveis.
- Três serviços: a aplicação, o banco (`mysql:8.4`) e um proxy com **HTTPS automático** (Caddy 2, pelo comando `caddy reverse-proxy`, sem arquivo de configuração) (*detalhe a confirmar*).
- Só o proxy publica portas, e só a 80 e a 443. Banco e aplicação ficam na rede interna do Compose.
- Banco, fotos, temas e certificados ficam em volumes nomeados, que sobrevivem a recriar os contêineres e a trocar a versão.
- A versão da imagem é fixa no arquivo e muda no PR de release, pelo release-please (`extra-files`). O `make version-check` confere se ela acompanha o `package.json`.
- O IP de quem visita vem do proxy, que descarta o `X-Forwarded-For` recebido de fora. Como só ele alcança a aplicação, o arquivo define `TRUST_PROXY=uniquelocal` (*detalhe a confirmar*).

### 3. Segredos sem valor padrão

`DOMAIN`, `AUTH_SECRET`, `INSTALL_CODE` e `DB_PASSWORD` são obrigatórios (`${VAR:?}`): sem eles, o Compose se recusa a subir. A pessoa os preenche no painel do servidor ou num `.env` ao lado do arquivo, gerados como o [guia](../guides/docker.md#3-defina-as-variáveis) ensina. Nada é gerado na primeira inicialização, então o `INSTALL_CODE` continua fora do log, como o [ADR-003](adr-003-autenticacao-do-painel.md) exige, e esse ADR não muda (*detalhe a confirmar* na prova no VPS: se o painel do servidor não permitir preencher variáveis antes de subir, a geração volta a ser avaliada, com o código lido de um arquivo e nunca do log).

O root do banco recebe uma senha sorteada que não fica em lugar nenhum: a aplicação usa só o usuário próprio.

### 4. HTTPS e domínio antes do `/instalar`

A passkey exige HTTPS no domínio de `BASE_URL`. O `BASE_URL` sai de `DOMAIN`, e o [guia do VPS](../guides/docker.md) pede para apontar o domínio para o servidor antes de subir e de abrir o `/instalar`.

### 5. Ambiente local separado

O ambiente de desenvolvimento passa para `compose.dev.yaml`, e o `Makefile` o usa por padrão (`COMPOSE ?= docker compose -f compose.dev.yaml`). Assim o `docker-compose.yml` da raiz é só o de produção.

### 6. Teste antes de publicar

[`scripts/docker-smoke.sh`](../../scripts/docker-smoke.sh) (`make docker-smoke`) copia só o `docker-compose.yml` para uma pasta vazia, troca a imagem pela montada na hora e a porta do HTTPS por uma local, e confere: recusa sem os segredos, só 80 e 443 publicadas, `/healthz` pelo HTTPS do proxy, o `/instalar`, os volumes depois de recriar os contêineres e o backup e a restauração do guia numa instalação zerada. Roda no CI (amd64 e arm64) e no `release.yml` antes de publicar a imagem. A release só sai do rascunho depois da imagem publicada, porque o `docker-compose.yml` da tag aponta para ela.

### 7. Atualização e aviso de versão nova

A pessoa atualiza trocando o `docker-compose.yml` pelo da versão nova e rodando `docker compose pull && docker compose up -d`; as migrações rodam na inicialização. Com `INSTALL_METHOD=docker`, o aviso de versão nova do painel não oferece o assistente de atualização, que é da hospedagem compartilhada, e leva ao [guia do VPS](../guides/docker.md#atualizar).

### 8. Estatísticas anônimas

`docker` entra como valor de `installMethod` nas estatísticas anônimas, na versão 1.1 do contrato ([revisão do ADR-014](adr-014-novidades-e-estatisticas-da-instalacao.md#revisão-de-2026-12-10)).

### 9. Responsabilidade de quem administra o servidor

O projeto entrega a imagem, o arquivo do Compose e o guia. Sistema operacional, Docker, firewall, acesso ao servidor, backup fora dele e monitoramento ficam com quem administra o servidor, e o guia diz isso.

### 10. O que continua igual

- Os requisitos e o roteiro da hospedagem compartilhada, o assistente e o ZIP da release.
- A documentação não cita provedores de VPS pelo nome. A exceção do botão de instalação no README está na [revisão do ADR-016](adr-016-link-de-afiliado.md#revisão-de-2026-12-10).

---

## Alternativas consideradas

### A — Só documentar um Compose de exemplo, sem imagem publicada — *rejeitada porque* a pessoa teria de clonar o repositório e montar a imagem no servidor, o que não é instalação em um clique e deixa cada instalação com um build diferente.

### B — Proxy com arquivo de configuração próprio (Caddyfile, configuração do Nginx ou rótulos do Traefik) — *rejeitada porque* o Compose deixaria de funcionar sozinho: o arquivo extra teria de ir junto, e o painel do servidor pode receber só o `docker-compose.yml`. O comando do Caddy dispensa o arquivo.

### C — Gerar os segredos na primeira inicialização — *adiada porque* o `INSTALL_CODE` precisa chegar à pessoa, e o caminho óbvio, o log, é proibido pelo ADR-003. Volta a ser avaliada se a prova no VPS mostrar que o painel não permite preencher variáveis.

### D — Manter o `compose.yaml` de desenvolvimento na raiz e dar outro nome ao de produção — *rejeitada porque* painéis de VPS e quem chega ao repositório procuram o `docker-compose.yml` na raiz, e o Compose leria primeiro o `compose.yaml`.

---

## Consequências

### Positivas

- Quem tem um servidor instala com um arquivo e quatro variáveis, com HTTPS automático, e atualiza trocando o arquivo.
- A imagem é a mesma em qualquer servidor e só é publicada depois de testada com o Compose de produção.
- O projeto pode entrar em catálogos de aplicativos de VPS.

### Negativas / trade-offs

- Mais um caminho para manter: imagem, Compose, guia e um job a mais no CI e na release. Uma falha na imagem segura a release inteira.
- Na instalação por Docker, segurança e backup do servidor ficam com a pessoa, não com a hospedagem gerenciada.
- A senha do banco vai dentro do `DATABASE_URL`, então só pode ter letras e números.
- Quem roda `docker compose` direto no ambiente local precisa de `-f compose.dev.yaml`.

---

## Plano de execução

- [#242](https://github.com/angelojrp/imobiliaria-aberta/issues/242): `Dockerfile`, `.dockerignore`, `docker-compose.yml`, `compose.dev.yaml`, `scripts/prune-production.cjs`, `scripts/docker-smoke.sh`, `docker/compose.smoke.yaml`, jobs `docker` no `ci.yml` e `imagem` no `release.yml`, `make docker-build` e `make docker-smoke`, aviso de versão nova com `INSTALL_METHOD=docker`, contrato 1.1 das estatísticas, [guia do VPS](../guides/docker.md) e a seção do README.
- Prova num VPS real, feita pelo mantenedor: botão do painel (só o arquivo ou o repositório, formato da URL), preenchimento das variáveis, volumes depois de atualizar, domínio e HTTPS, o mesmo arquivo num VPS de outro provedor e a restauração do backup em outro servidor. O resultado é registrado neste ADR.
- Depois da prova e da imagem publicada: o botão de instalação no README ([revisão do ADR-016](adr-016-link-de-afiliado.md#revisão-de-2026-12-10)) e a inscrição no programa de parceria, feitas pelo mantenedor.
- Regras no [blueprint de infra](../../architecture/blueprint/blueprint-infra.yaml) (`docker_installation`) e passos no [handbook de infra](../../architecture/handbook/handbook-infra.md#9-instalação-por-docker).

---

## Riscos

- **O painel do VPS não aceitar o arquivo como está** (proxy próprio na porta 80/443, variáveis sem formulário, só repositório inteiro). Mitigação: a prova no VPS vem antes do botão; o arquivo continua funcionando por linha de comando.
- **Pacote do GHCR privado.** O primeiro envio cria o pacote como privado; o mantenedor precisa torná-lo público uma vez ([guia de publicação](../guides/releasing.md#imagem-da-instalação-por-docker)). O teste de fumaça não pega isso, porque usa a imagem local.
- **Imagens de terceiros** (`mysql:8.4` e `caddy:2.10`) mudam de patch sem PR. Mitigação: a linha de versão fixa só recebe correções; o CI sobe o Compose a cada PR.
- **Backup esquecido.** O guia insiste no backup fora do servidor, mas não há como garanti-lo.
