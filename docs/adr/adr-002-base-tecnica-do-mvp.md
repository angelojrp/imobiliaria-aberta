# ADR-002 — Base técnica do MVP

- **Status:** Proposto · validado no ambiente local em AMD64 e ARM64 em 2026-11-28 (ver *Validação inicial*)
- **Data:** 2026-11-25
- **Deciders:** angelojrp (dono do produto)
- **Escopo:** transversal
- **Relacionado:** [ADR-001](adr-001-modalidades-de-implantacao.md), [ADR-003](adr-003-isolamento-e-publicacao-de-sites.md), issue [#9](https://github.com/angelojrp/open-real-estate/issues/9), [blueprint-backend.yaml](../../architecture/blueprint/blueprint-backend.yaml), [blueprint-infra.yaml](../../architecture/blueprint/blueprint-infra.yaml)

---

## Contexto

O [MVP](../product/mvp.md) combina um painel autenticado, um site público e um catálogo com fotos, localização e busca simples. A [direção do produto](adr-001-modalidades-de-implantacao.md) exige que a hospedagem gerenciada e a futura instalação independente usem o mesmo núcleo.

### O que existe hoje (e por que não basta)

A documentação anterior sugeria uma aplicação multi-tenant com PostgreSQL/PostGIS, mas deixava em aberto a linguagem, o armazenamento de fotos, o empacotamento e o impacto na implantação independente.

---

## Decisão

### 1. Aplicação

Usar Python 3.13, Django 5.2 LTS e HTML renderizado no servidor, com JavaScript pontual para prévia, filtros e edição de fotos. Os módulos de contas e sites, catálogo, mídia e páginas públicas ficam no mesmo processo de implantação, como um monólito modular. O Django oferece autenticação, formulários, templates, migrações e interface de armazenamento. [Notas do Django 5.2](https://docs.djangoproject.com/en/5.2/releases/5.2/) · [API de armazenamento](https://docs.djangoproject.com/en/5.2/ref/files/storage/)

### 2. Persistência

Usar PostgreSQL 17 com PostGIS 3.5 e GeoDjango. Representar coordenadas opcionais como ponto com SRID 4326. A busca por localidade usa os dados de cadastro e funciona para imóveis sem ponto. [Compatibilidade do PostGIS 3.5](https://postgis.net/docs/manual-3.5/postgis_installation.html) · [Instalação do GeoDjango](https://docs.djangoproject.com/en/5.2/ref/contrib/gis/install/)

### 3. Fotos

Guardar metadados e chaves no banco. A aplicação usa o contrato de armazenamento do Django para conectar volume persistente local ou serviço privado compatível com S3. As chaves incluem o identificador do site e um identificador opaco do arquivo. A autorização de leitura vem da aplicação.

### 4. Hospedagem

Empacotar a aplicação em uma imagem OCI. Usar Docker Compose no desenvolvimento. Na hospedagem gerenciada, o serviço de borda termina o HTTPS e encaminha somente hosts esperados. O artefato da aplicação permite configurar banco, mídia, domínio e segredos por instalação. [Docker Compose](https://docs.docker.com/compose/)

---

## Alternativas consideradas

### A — SPA separada com API — *rejeitada por ora*

Dobraria artefatos, pipelines e contratos antes de haver um consumidor externo. O site público precisa de HTML indexável, e o painel tem formulários simples.

### B — Banco por site — *rejeitada para o MVP*

Isola mais, mas multiplica provisionamento, migrações e backups por corretor. O [ADR-003](adr-003-isolamento-e-publicacao-de-sites.md) adota banco compartilhado com RLS.

---

## Consequências

### Positivas

- Um deploy atualiza painel e site público juntos. A implantação independente usa a mesma imagem com outra configuração.
- O contrato de armazenamento do Django troca o volume local por S3 sem alterar o domínio.

### Negativas / trade-offs

- As fronteiras entre módulos ficam no código e dependem de testes das regras compartilhadas.
- GeoDjango exige GDAL, GEOS e PROJ na imagem da aplicação.
- A imagem oficial `postgis/postgis` publica apenas AMD64. Em ARM64, o ambiente usa a variante multiarquitetura `imresamu/postgis`, do mesmo mantenedor. [Docker-PostGIS](https://github.com/postgis/docker-postgis)
- O backup precisa cobrir banco e mídia com um ponto de recuperação compatível. A restauração deve ser verificada antes do piloto, incluindo os vínculos entre ofertas e fotos.
- Django e PostgreSQL devem acompanhar as atualizações de manutenção das séries escolhidas. [Suporte do Django](https://www.djangoproject.com/download/) · [Política de versões do PostgreSQL](https://www.postgresql.org/support/versioning/)

---

## Validação inicial

A issue [#9](https://github.com/angelojrp/open-real-estate/issues/9) validou, num clone limpo, uma inicialização com `make verify`: build da imagem, migrações, `manage.py check`, `makemigrations --check`, lint, testes e uma consulta espacial no PostGIS. O procedimento está no [handbook de infra](../../architecture/handbook/handbook-infra.md#2-ambiente-local).

| Item | AMD64 (local, 2026-11-28) | ARM64 (CI `ubuntu-24.04-arm`, 2026-11-28) |
| --- | --- | --- |
| Python · Django | 3.13.18 · 5.2.19 | 3.13.18 · 5.2.19 |
| GDAL · GEOS (aplicação) | 3.10.3 · 3.13.1 (Debian trixie) | 3.10.3 · Debian trixie |
| PostgreSQL · PostGIS | 17.5 · 3.5.2 (`postgis/postgis:17-3.5`) | 17.6 · 3.5.3 (`imresamu/postgis:17-3.5`) |
| Resultado | 5 testes ok · `check_postgis` 18,9 km | 5 testes ok · `check_postgis` 18,9 km |

---

## Plano de execução

Isolamento entre sites em [#10](https://github.com/angelojrp/open-real-estate/issues/10), fotos em [#16](https://github.com/angelojrp/open-real-estate/issues/16), recuperação em [#22](https://github.com/angelojrp/open-real-estate/issues/22) e implantação independente em [#24](https://github.com/angelojrp/open-real-estate/issues/24).

---

## Riscos

- A variante ARM64 do PostGIS é comunitária e já usa um patch diferente da oficial (3.5.3 × 3.5.2). Fixar digests se a diferença causar comportamento divergente, e revisar quando a imagem oficial publicar ARM64.
- A mídia servida pela aplicação pode pesar no tráfego do piloto. Medir antes de escolher cache ou CDN ([ADR-003](adr-003-isolamento-e-publicacao-de-sites.md)).
