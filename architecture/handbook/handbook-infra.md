# Handbook infra

Guia prático para hospedagem, ambiente local e CI. Fonte normativa: [`../blueprint/blueprint-infra.yaml`](../blueprint/blueprint-infra.yaml). Leia este handbook **antes** de mexer em `compose.yaml`, `Makefile`, `docker/`, `.github/` ou `scripts/`.

---

## 1. Hospedagem da instalação

A instalação roda em hospedagem compartilhada com **Node.js gerenciado** e **MySQL** ou **MariaDB**. A documentação nunca cita provedores pelo nome: descreva requisitos.

| Etapa | O que a hospedagem executa |
| --- | --- |
| Instalação de dependências | `npm ci` |
| Build | `npm run build` (gera `dist/`) |
| Inicialização | `npm start` (`node dist/server.js`), que aplica as migrações e escuta `HOST:PORT` |

Variáveis obrigatórias na hospedagem: `DATABASE_URL`. As demais têm padrão (veja [`src/config.ts`](../../src/config.ts)).

> **Validação pendente.** Persistência de arquivos, variáveis de ambiente, suspensão por inatividade, versões e SMTP ainda precisam ser confirmados numa hospedagem real. Veja o [ADR-002](../../docs/adr/adr-002-stack-da-aplicacao.md#validação-em-hospedagem-real). O roteiro de instalação para o corretor sai depois disso.

---

## 2. Ambiente local

### Pré-requisitos

- Docker Engine com o plugin Compose v2 (`docker compose version`).
- `make` e `git`. Node.js não é necessário no host: tudo roda nos contêineres.
- AMD64 ou ARM64. As imagens `node`, `mysql` e `mariadb` são multiarquitetura.

### Primeiro uso

```sh
git clone https://github.com/angelojrp/open-real-estate.git
cd open-real-estate
make env       # cria .env a partir de .env.example
make verify    # dependências, tipos, lint, XSS, build, migrações, testes e links
make up        # aplicação em http://localhost:3000
```

Com `make up` rodando, `curl http://localhost:3000/healthz` responde `{"status":"ok","database":"ok"}`.

O fim esperado de `make verify` inclui:

```text
Test Files  3 passed (3)
Documentação: N arquivos conferidos, nenhum link quebrado.
```

Para testar com MariaDB, defina `DB_IMAGE=mariadb:11.4` no `.env` e rode `make clean verify`.

### Comandos

| Comando | O que faz |
| --- | --- |
| `make up` / `make down` | Sobe e derruba `db` e `app` (com recarga automática do código). |
| `make install` | `npm ci` no contêiner. |
| `make migrate` | Aplica migrações. |
| `make typecheck` | `tsc --noEmit`. |
| `make lint` | Biome (lint e formatação). Para corrigir: `docker compose run --rm app npm run format`. |
| `make xss` | Procura conteúdo sem escape nos templates TSX. |
| `make test` | Testes contra o banco. |
| `make build` | Gera `dist/`. |
| `make docs-check` | Links, âncoras e caminhos da documentação. |
| `make verify` | Todas as verificações básicas. |
| `make shell` | Shell no contêiner da aplicação. |
| `make clean` | Remove contêineres **e o volume do banco**. |

### Armadilhas

- **Porta 3000 ocupada:** defina `APP_PORT` no `.env`.
- **Erro `defina no .env`:** o `.env` não existe ou faltam variáveis `DB_*`. Rode `make env`.
- **Senha do banco trocada depois do primeiro `up`:** o volume mantém a senha antiga. Rode `make clean` e suba de novo.
- **`Permission denied` em `node_modules` ou `dist`:** o contêiner roda com o seu uid/gid, que o `Makefile` exporta. Se chamar `docker compose` diretamente, rode antes `export HOST_UID=$(id -u) HOST_GID=$(id -g)`.
- **Script de inicialização do banco:** os arquivos em `docker/mysql-init/` **não** podem ter bit de execução. O entrypoint só carrega com `source` os scripts não executáveis.
- **Banco "pronto" cedo demais:** o healthcheck testa via TCP (`127.0.0.1`), porque o servidor temporário da inicialização só aceita socket.

---

## 3. CI

- O [`ci.yml`](../../.github/workflows/ci.yml) roda `make verify` em PRs e em pushes para `main` e `develop`.
- Matriz: MySQL 8.4 em AMD64 e ARM64, e MariaDB 11.4 em AMD64.

### Checklist antes de mexer em infra

- [ ] Variável nova? `ConfigSchema`, `.env.example` e blueprint.
- [ ] Segredo? Só no `.env` local ou na hospedagem; nunca em arquivos versionados.
- [ ] Comando novo? Alvo no `Makefile` e, se for verificação, em `verify`.
- [ ] Dependência nova? Versão exata no `package.json`, `package-lock.json` atualizado e `make verify` verde.
- [ ] Mudança de build ou inicialização? Confira o contrato da seção 1.
