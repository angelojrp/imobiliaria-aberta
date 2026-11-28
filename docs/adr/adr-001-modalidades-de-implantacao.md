# ADR-001 — Hospedagem gerenciada e implantação independente

- **Status:** Aceito como direção do produto
- **Data:** 2026-11-24
- **Deciders:** angelojrp (dono do produto)
- **Escopo:** transversal
- **Relacionado:** [visão](../strategy/vision.md), [MVP](../product/mvp.md), [ADR-002](adr-002-base-tecnica-do-mvp.md), issue [#24](https://github.com/angelojrp/open-real-estate/issues/24)

---

## Contexto

O público inicial precisa publicar sites imobiliários com poucos passos. A definição do produto também dá a cada corretor a opção de contratar sua própria infraestrutura.

---

## Decisão

Oferecer hospedagem gerenciada com publicação imediata ao concluir a configuração do site e prever implantação em infraestrutura escolhida pelo usuário. Usar o mesmo núcleo de funcionalidades nas duas modalidades.

---

## Consequências

- A primeira entrega valida a publicação gerenciada. A implantação independente está planejada para P1.
- As responsabilidades de operação e de atualização variam entre as modalidades.
- Isolamento entre sites, banco de dados e empacotamento da implantação independente dependem de decisões técnicas posteriores, tratadas no [ADR-002](adr-002-base-tecnica-do-mvp.md) e no [ADR-003](adr-003-isolamento-e-publicacao-de-sites.md).

---

## Plano de execução

A publicação gerenciada segue o épico [#2](https://github.com/angelojrp/open-real-estate/issues/2). A implantação independente segue a issue [#24](https://github.com/angelojrp/open-real-estate/issues/24).
