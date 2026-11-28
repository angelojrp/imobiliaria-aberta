# Orientações para trabalhar no repositório

- Leia o [README](README.md), a [visão](docs/strategy/vision.md) e o [MVP](docs/product/mvp.md) antes de propor mudanças de escopo.
- Escreva a documentação em português do Brasil. Ao propor identificadores de contratos técnicos, use inglês e documente seu significado em português.
- Preserve a distinção entre decisões registradas, propostas e hipóteses. Para decisões arquiteturais que afetam outros componentes, registre um ADR a partir do [template](docs/adr/_ADR-TEMPLATE.md) no [registro de decisões](docs/adr/README.md).
- Atualize os documentos afetados quando uma decisão mudar. Use links relativos entre arquivos e confira se os destinos existem.
- Use dados fictícios nos exemplos. Mantenha credenciais e dados pessoais fora do repositório.

## Contexto de arquitetura: leia o handbook antes de codificar

A documentação arquitetural tem três camadas:

- **ADRs** ([`docs/adr/`](docs/adr/README.md)) registram o porquê de cada decisão.
- **Blueprints** ([`architecture/blueprint/`](architecture/blueprint-django-modular-monolith.yaml)) trazem as regras normativas por escopo, em YAML.
- **Handbooks** ([`architecture/handbook/`](architecture/handbook/README.md)) traduzem os blueprints em passos e checklists de codificação.

Regras:

1. Antes de qualquer tarefa de código, identifique o escopo (**backend** ou **infra**) e leia o handbook correspondente: [backend](architecture/handbook/handbook-backend.md) ou [infra](architecture/handbook/handbook-infra.md). Se a tarefa cruza escopos, leia todos os afetados.
2. Em caso de conflito, o blueprint YAML prevalece sobre o handbook. Corrija o handbook quando notar divergência.
3. Quando um ADR mudar uma regra, atualize o blueprint e o handbook no mesmo PR.
4. Antes de abrir PR, rode `make verify`. Ele inclui `make docs-check`, que confere links e caminhos.
