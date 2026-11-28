# Open Real Estate

Open Real Estate é um projeto de plataforma imobiliária open source para corretores independentes e pequenas imobiliárias criarem e administrarem seus próprios sites. A hospedagem gerenciada deve publicar o site ao concluir a configuração inicial. Quem quiser operar em infraestrutura própria terá uma opção de implantação independente com o mesmo núcleo do produto.

A validação inicial está prevista para **Santa Cruz Cabrália, Bahia**. O projeto está em fase de concepção, com o ambiente de desenvolvimento configurado. A licença, a governança e a abertura do repositório serão decididas posteriormente.

| Onde começar | O que você encontra |
| --- | --- |
| [Visão](docs/strategy/vision.md) e [princípios](docs/strategy/principles.md) | Público, problema e decisões que orientam o produto |
| [Modelo de negócio](docs/strategy/business-model.md) | Hipóteses de oferta e custos a validar |
| [Experiência do produto](docs/product/overview.md), [MVP](docs/product/mvp.md) e [roadmap](docs/product/roadmap.md) | Jornada do corretor, requisitos e etapas de evolução |
| [Arquitetura](docs/architecture/overview.md), [modelo de domínio](docs/architecture/domain-model.md) e [interoperabilidade](docs/architecture/interoperability.md) | Limites do produto e propostas técnicas |
| [Blueprints](architecture/blueprint-django-modular-monolith.yaml) e [handbooks](architecture/handbook/README.md) | Regras normativas por escopo e guias práticos para codificar |
| [Referências de produto](docs/research/competitors.md) e [padrões existentes](docs/research/existing-standards.md) | O que vale estudar antes de escolher integrações |
| [Decisões](docs/adr/README.md) e [especificação](specification/README.md) | Histórico de decisões e ponto de partida para contratos técnicos |

## Desenvolvimento local

Pré-requisitos: Docker com Compose v2 e `make`.

```sh
make env      # cria .env a partir de .env.example
make verify   # build, migrações, checks, lint, testes, PostGIS e links
make up       # aplicação em http://localhost:8000
```

Em ARM64, defina `POSTGIS_IMAGE=imresamu/postgis:17-3.5` no `.env`. Detalhes, comandos e armadilhas estão no [handbook de infra](architecture/handbook/handbook-infra.md#2-ambiente-local).
