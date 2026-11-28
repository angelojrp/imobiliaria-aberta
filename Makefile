# Atalhos para o ambiente local. Todos os comandos rodam dentro dos contêineres.
COMPOSE ?= docker compose
RUN = $(COMPOSE) run --rm app

# O contêiner app roda com o mesmo uid/gid do host (ver compose.yaml).
export HOST_UID ?= $(shell id -u)
export HOST_GID ?= $(shell id -g)

.PHONY: env build up down migrate check lint test postgis docs-check verify shell clean

env: ## Cria o .env a partir do exemplo, sem sobrescrever
	@test -f .env || cp .env.example .env

build: env
	$(COMPOSE) build

up: env ## Sobe banco e aplicação em http://localhost:8000
	$(COMPOSE) up --build

down:
	$(COMPOSE) down

migrate: env
	$(RUN) python manage.py migrate

check: env
	$(RUN) python manage.py check
	$(RUN) python manage.py makemigrations --check --dry-run

lint: env
	$(RUN) ruff check .
	$(RUN) ruff format --check .

test: env
	$(RUN) python manage.py test

postgis: env
	$(RUN) python manage.py check_postgis

docs-check: env ## Confere links relativos dos Markdown e caminhos dos blueprints
	$(RUN) python scripts/check_docs.py

verify: build migrate check lint test postgis docs-check ## Executa todas as verificações básicas

shell: env
	$(RUN) python manage.py shell

clean: ## Remove contêineres e o volume do banco (apaga o banco de desenvolvimento)
	$(COMPOSE) down --volumes
