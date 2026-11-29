# Atalhos do ambiente local. Os comandos rodam dentro dos contêineres:
# o host precisa apenas de Docker (com Compose v2) e make.
COMPOSE ?= docker compose
RUN = $(COMPOSE) run --rm app
RUN_NODB = $(COMPOSE) run --rm --no-deps app

# O contêiner app roda com o mesmo uid/gid do host (ver compose.yaml).
export HOST_UID ?= $(shell id -u)
export HOST_GID ?= $(shell id -g)

.PHONY: env install up down migrate typecheck lint xss test build require-check license-check docs-check verify shell clean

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

test: env
	$(RUN) npm test

build: env
	$(RUN_NODB) npm run build

require-check: env ## Carrega dist/ com require(), como o carregador da hospedagem
	$(RUN_NODB) npm run check:require

license-check: env ## Confere se as licenças das dependências são compatíveis com a Apache-2.0
	$(RUN_NODB) npm run check:licenses

docs-check: env ## Confere links relativos dos Markdown e caminhos dos blueprints
	$(RUN_NODB) npm run docs:check

verify: install license-check typecheck lint xss build require-check migrate test docs-check ## Executa todas as verificações básicas

shell: env
	$(RUN) bash

clean: ## Remove contêineres e o volume do banco (apaga o banco local)
	$(COMPOSE) down --volumes
