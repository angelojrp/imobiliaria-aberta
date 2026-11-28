# Registro de decisões arquiteturais (ADR)

Use um ADR quando uma escolha alterar limites de componentes, contratos ou responsabilidades de operação. Copie o [template](_ADR-TEMPLATE.md), numere o arquivo em sequência (`adr-NNN-slug.md`) e preencha status, data, decisores, escopo e relações.

Os ADRs registram **por que** uma regra existe. A regra normativa vigente fica no [blueprint](../../architecture/blueprint-django-modular-monolith.yaml) do escopo, e o [handbook](../../architecture/handbook/README.md) traduz essa regra em passos de codificação. Quando um ADR mudar uma regra, atualize o blueprint e o handbook no mesmo PR. Ao substituir uma decisão, vincule os dois registros para preservar o histórico.

| Registro | Escopo | Status |
| --- | --- | --- |
| [ADR-001 · Hospedagem gerenciada e implantação independente](adr-001-modalidades-de-implantacao.md) | transversal | Aceito como direção do produto |
| [ADR-002 · Base técnica do MVP](adr-002-base-tecnica-do-mvp.md) | transversal | Proposto · validado no ambiente local |
| [ADR-003 · Isolamento e publicação de sites](adr-003-isolamento-e-publicacao-de-sites.md) | backend, infra | Proposto |
