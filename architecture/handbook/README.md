# Handbooks de codificação

Os **handbooks** são a versão prática do blueprint [`fastify-single-site`](../blueprint-fastify-single-site.yaml), voltada à etapa de codificação. Os documentos em [`../blueprint/`](../blueprint/) são a fonte normativa: regras, contratos e invariantes. Os handbooks traduzem essas regras em passos, checklists e exemplos.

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
| Backend (Fastify, rotas, views TSX, banco, autenticação, mídia, feed) | [handbook-backend.md](handbook-backend.md) | [blueprint-backend.yaml](../blueprint/blueprint-backend.yaml) |
| Infra (hospedagem, Compose, Makefile, CI, atualização) | [handbook-infra.md](handbook-infra.md) | [blueprint-infra.yaml](../blueprint/blueprint-infra.yaml) |

## Precedência

Em caso de conflito entre handbook e blueprint, **o blueprint YAML prevalece**. Se notar divergência, corrija o handbook ou abra uma issue. Quando um ADR muda uma regra, o blueprint e o handbook mudam no mesmo PR.

Os links e caminhos citados são conferidos por `make docs-check`, que também roda em `make verify` e no CI.

## Variáveis do projeto

- Node.js `>= 22.12` (local e CI: 24) · TypeScript `5.9` · Fastify `5` · Drizzle · MySQL `8.4` ou MariaDB `11.4`
- ESM (`NodeNext`): imports relativos terminam em `.js`
