# Atalhos do ambiente local. Os comandos rodam dentro dos contêineres:
# o host precisa apenas de Docker (com Compose v2) e make.
# Ambiente local: compose.dev.yaml. O docker-compose.yml da raiz é o de produção
# (instalação por Docker num VPS, ADR-020) e não é usado aqui.
COMPOSE ?= docker compose -f compose.dev.yaml
# Imagem de produção montada por make docker-build e testada por make docker-smoke.
IMAGE ?= imobiliaria-aberta:local
# Banco do teste do pacote de mudança (make hosting-package-smoke): mysql:8.4 ou mariadb:11.4.
PACKAGE_DB_IMAGE ?= mysql:8.4
RUN = $(COMPOSE) run --rm app
RUN_NODB = $(COMPOSE) run --rm --no-deps app
# Sem TTY, para receber pela entrada padrão os dados do git extraídos no host.
RUN_PIPE = $(COMPOSE) run --rm --no-deps -T

# Commits conferidos por make commit-check (o CI passa o intervalo do PR).
COMMIT_RANGE ?= origin/develop..HEAD

# O contêiner app roda com o mesmo uid/gid do host (ver compose.dev.yaml).
export HOST_UID ?= $(shell id -u)
export HOST_GID ?= $(shell id -g)

.PHONY: env install up down migrate typecheck lint xss test build require-check license-check version-check variables-check variables-guide workflows-check commit-check release-notes docs-check verify docker-build docker-smoke hosting-package-smoke shell clean

env: ## Cria .env a partir de .env.example, sem sobrescrever
	@test -f .env || cp .env.example .env

install: env ## Instala as dependências com versões do package-lock.json
	$(RUN_NODB) npm ci

up: env ## Sobe banco e aplicação em http://localhost:3000
	$(COMPOSE) up

down:
	$(COMPOSE) down

migrate: env
	$(RUN) npm run db:migrate

typecheck: env
	$(RUN_NODB) npm run typecheck

lint: env
	$(RUN_NODB) npm run lint

xss: env ## Procura conteúdo sem escape nos templates TSX
	$(RUN_NODB) npm run xss

test: env ## Roda os testes, com o banco e o serviço compatível com S3 local
	$(COMPOSE) up -d --wait s3
	$(RUN) npm test

build: env
	$(RUN_NODB) npm run build

require-check: env ## Carrega dist/ com require(), como o carregador da hospedagem
	$(RUN_NODB) npm run check:require

license-check: env ## Confere se as licenças das dependências são compatíveis com a Apache-2.0
	$(RUN_NODB) npm run check:licenses

version-check: env ## Confere a mesma versão no package.json, no package-lock.json e no manifest do release-please
	$(RUN_NODB) npm run --silent check:versions

variables-check: env ## Confere se toda variável de ambiente tem explicação completa em config/variables.json
	$(RUN_NODB) npm run --silent check:variables

variables-guide: env ## Atualiza as tabelas de variáveis do roteiro de instalação
	$(RUN_NODB) npm run --silent variables:guide

workflows-check: env ## Confere actions por SHA, permissões dos jobs e imagens-base por digest
	$(RUN_NODB) npm run --silent check:workflows

commit-check: env ## Confere o padrão das mensagens de commit em COMMIT_RANGE (e PR_TITLE, se definido)
	input=$$(sh scripts/git-input.sh commits "$(COMMIT_RANGE)") && \
	  printf '%s' "$$input" | $(RUN_PIPE) -e PR_TITLE app npm run --silent check:commits

release-notes: env ## Notas da release TAG: as do release-please (arquivo BODY) com Segurança, Migrações e Configuração
	input=$$(sh scripts/git-input.sh notes "$(TAG)") && \
	  printf '%s' "$$input" | $(RUN_PIPE) app npm run --silent release:notes -- "$(BODY)"

docs-check: env ## Confere links relativos dos Markdown e caminhos dos blueprints
	$(RUN_NODB) npm run docs:check

verify: install license-check version-check variables-check workflows-check typecheck lint xss build require-check migrate test docs-check ## Executa todas as verificações básicas

docker-build: ## Monta a imagem de produção (Dockerfile) como IMAGE
	docker build -t $(IMAGE) .

docker-smoke: docker-build ## Confere com IMAGE o docker-compose.yml de produção (HTTPS, /instalar, volumes) e o kit dos temas
	sh scripts/docker-smoke.sh $(IMAGE)
	sh scripts/theme-kit-smoke.sh $(IMAGE)

hosting-package-smoke: docker-build ## Gera o pacote de mudança com IMAGE e PACKAGE_DB_IMAGE e confere o verificador
	sh scripts/hosting-package-smoke.sh $(IMAGE) $(PACKAGE_DB_IMAGE)

shell: env
	$(RUN) bash

clean: ## Remove contêineres e o volume do banco (apaga o banco local)
	$(COMPOSE) down --volumes
