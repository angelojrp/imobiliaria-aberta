# Handbooks de codificação

Os **handbooks** são a versão prática do blueprint [`django-modular-monolith`](../blueprint-django-modular-monolith.yaml), voltada à etapa de codificação. Os documentos em [`../blueprint/`](../blueprint/) são a fonte normativa: regras, contratos e invariantes. Os handbooks traduzem essas regras em passos, checklists e exemplos para usar enquanto você escreve código.

## Como usar (obrigatório)

> **Antes de codificar qualquer tarefa, leia o handbook do escopo correspondente.** Esta é uma regra do projeto. Veja o [`AGENTS.md`](../../AGENTS.md).

1. Identifique o escopo da tarefa: **backend** ou **infra**.
2. Leia o handbook do escopo (tabela abaixo).
3. Consulte o blueprint YAML do escopo quando precisar de detalhe normativo.
4. Se a tarefa cruza escopos, leia o handbook de cada escopo afetado.
5. Se a tarefa exige uma decisão que afeta outros componentes, registre um [ADR](../../docs/adr/README.md) antes de codificar.

## Escopos

| Escopo | Handbook | Blueprint (normativo) |
| --- | --- | --- |
| Backend (Django, banco, RLS, mídia, páginas renderizadas) | [handbook-backend.md](handbook-backend.md) | [blueprint-backend.yaml](../blueprint/blueprint-backend.yaml) |
| Infra (imagem, Compose, Makefile, CI, hospedagem, backup) | [handbook-infra.md](handbook-infra.md) | [blueprint-infra.yaml](../blueprint/blueprint-infra.yaml) |

O HTML é renderizado pelo Django e pertence ao escopo backend. Um escopo frontend será criado quando o JavaScript do painel ganhar build próprio.

## Precedência

Em caso de conflito entre handbook e blueprint, **o blueprint YAML prevalece**. Se notar divergência, corrija o handbook ou abra uma issue. Os ADRs explicam o porquê das regras. Quando um ADR muda uma regra, o blueprint e o handbook mudam no mesmo PR.

Os links e caminhos citados são conferidos por `make docs-check`, que também roda em `make verify` e no CI.

## Variáveis do projeto

- Python `3.13` · Django `5.2` LTS · PostgreSQL `17` · PostGIS `3.5` · SRID `4326`
- Settings: `config.settings` · módulos em `apps/`
