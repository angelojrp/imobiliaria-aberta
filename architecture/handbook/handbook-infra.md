# Handbook infra

Guia prático para imagem, ambiente local, CI e hospedagem. Fonte normativa: [`../blueprint/blueprint-infra.yaml`](../blueprint/blueprint-infra.yaml). Leia este handbook **antes** de mexer em `Dockerfile`, `compose.yaml`, `Makefile`, `.github/` ou `scripts/`.

---

## 1. Layout da raiz

| Arquivo | Papel |
| --- | --- |
| [`Dockerfile`](../../Dockerfile) | Imagem única da aplicação: Python 3.13 slim (Debian trixie), GDAL, GEOS, PROJ e usuário não-root. |
| [`compose.yaml`](../../compose.yaml) | Ambiente local com os serviços `db` (PostGIS) e `app` (Django). |
| [`Makefile`](../../Makefile) | Fonte única dos comandos. O CI chama os mesmos alvos. |
| [`.env.example`](../../.env.example) | Todas as variáveis, com valores fictícios. |
| [`requirements.txt`](../../requirements.txt), [`requirements-dev.txt`](../../requirements-dev.txt) | Dependências com versão exata. |
| [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml) | `make verify` em AMD64 e ARM64. |
| [`scripts/check_docs.py`](../../scripts/check_docs.py) | Confere links relativos e caminhos dos blueprints. |

### Checklist antes de mexer em infra

- [ ] Variável nova? Adicione ao `.env.example`, a `config/settings.py` e ao blueprint do escopo.
- [ ] Segredo? Nunca no `compose.yaml`, no `Dockerfile` ou em exemplos. Use só o `.env`, que não é versionado.
- [ ] Comando novo? Crie um alvo no `Makefile` e, se for verificação, inclua-o em `verify`.
- [ ] Dependência nova? Use versão exata no `requirements*.txt` e rode `make verify`.

---

## 2. Ambiente local

### Pré-requisitos

- Docker Engine com o plugin Compose v2 (`docker compose version`).
- `make` e `git`. Python não é necessário no host, porque tudo roda nos contêineres.
- AMD64 ou ARM64. Em ARM64 (Apple Silicon, Graviton), edite o `.env` e defina `POSTGIS_IMAGE=imresamu/postgis:17-3.5`, porque a imagem oficial publica só AMD64.

### Primeiro uso

```sh
git clone https://github.com/angelojrp/open-real-estate.git
cd open-real-estate
make env       # cria .env a partir de .env.example (troque as senhas se quiser)
make verify    # build, migrações, checks, lint, testes, PostGIS e links
make up        # aplicação em http://localhost:8000
```

Com `make up` rodando, `curl http://localhost:8000/healthz/` deve responder `{"status": "ok", "database": "ok"}`.

O resultado esperado de `make verify` termina assim:

```text
Ran 5 tests in ...s
OK
PostGIS 3.5.x · distância de teste 18.9 km
Documentação: N arquivos conferidos, nenhum link quebrado.
```

### Comandos

| Comando | O que faz |
| --- | --- |
| `make up` / `make down` | Sobe e derruba `db` e `app`. |
| `make migrate` | Aplica migrações. |
| `make check` | Roda `manage.py check` e falha se faltar migração. |
| `make lint` | Roda `ruff check` e `ruff format --check`. Para formatar, use `docker compose run --rm app ruff format .`. |
| `make test` | Roda os testes contra o PostGIS. |
| `make postgis` | Roda a consulta espacial de referência. |
| `make docs-check` | Confere links e caminhos da documentação. |
| `make verify` | Executa todas as verificações básicas. |
| `make shell` | Abre o shell do Django. |
| `make clean` | Remove contêineres **e o volume do banco**, apagando o banco local. A mídia local fica em `./media`. |

### Armadilhas

- **Porta 8000 ocupada:** defina `APP_PORT` no `.env`.
- **Erro `defina no .env`:** o `.env` não existe ou faltam variáveis `POSTGRES_*`. Rode `make env`.
- **`no matching manifest for linux/arm64`:** defina `POSTGIS_IMAGE=imresamu/postgis:17-3.5` no `.env`.
- **Senha do banco trocada depois do primeiro `up`:** o volume `db-data` mantém a senha antiga. Use `make clean` e suba de novo.
- **`Permission denied` no código montado:** o contêiner `app` roda com o seu uid/gid, que o `Makefile` exporta como `HOST_UID`/`HOST_GID`. Se chamar `docker compose` diretamente, rode antes `export HOST_UID=$(id -u) HOST_GID=$(id -g)`. Sem isso, o padrão é 1000:1000.

---

## 3. CI

- O [`ci.yml`](../../.github/workflows/ci.yml) roda em PRs e em pushes para `main` e `develop`.
- A matriz usa `ubuntu-24.04` (AMD64, imagem oficial) e `ubuntu-24.04-arm` (ARM64, `imresamu/postgis`).
- Cada job roda `make verify` e registra as versões de Python, Django, GDAL, PostgreSQL e PostGIS.

---

## 4. Hospedagem (*planejado*)

- **Gerenciada** ([#12](https://github.com/angelojrp/open-real-estate/issues/12), [#22](https://github.com/angelojrp/open-real-estate/issues/22)): a borda HTTPS aceita só hosts esperados, com DNS e certificado curinga provisionados antes do tráfego. A aplicação usa a imagem padrão (`gunicorn`), PostgreSQL/PostGIS compartilhado e armazenamento de objetos privado compatível com S3.
- **Independente** ([#24](https://github.com/angelojrp/open-real-estate/issues/24)): mesma imagem. O operador configura domínio, HTTPS, banco, mídia, atualizações e backups.
- **Backup** ([#22](https://github.com/angelojrp/open-real-estate/issues/22)): sempre o par banco + mídia, com restauração ensaiada antes do piloto.
