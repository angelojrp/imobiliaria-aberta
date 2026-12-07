# ADR-001 — Instalação individual como produto aberto

- **Status:** Aceito
- **Data:** 2026-11-28
- **Deciders:** angelojrp (dono do produto)
- **Escopo:** transversal
- **Relacionado:** [visão](../product/vision.md), [MVP](../product/mvp.md), [ADR-002](adr-002-stack-da-aplicacao.md), [ADR-004](adr-004-conexao-com-o-marketplace.md), [ADR-009](adr-009-wizard-de-instalacao.md), issue [#9](https://github.com/angelojrp/imobiliaria-aberta/issues/9)

---

## Contexto

O projeto tem dois focos: permitir que um desenvolvedor ou o próprio corretor instale o site de forma independente, e oferecer uma versão cloud paga. Se o código aberto incluísse toda a infraestrutura multi-site da versão cloud, qualquer um poderia montar o mesmo serviço, e o projeto aberto ficaria pesado para quem só quer um site.

### O que existe hoje (e por que não basta)

O ensaio anterior previa uma aplicação multi-site com isolamento por linha no PostgreSQL, publicação em subdomínio e catálogo global, voltada à hospedagem gerenciada. Isso exige infraestrutura que um corretor não opera e não roda em hospedagem compartilhada barata.

---

## Decisão

### 1. Um site por instalação

O projeto aberto atende **uma instalação por corretor ou imobiliária**, administrada por quem instalou. Não há multi-tenancy, isolamento entre sites nem provisionamento no código aberto.

### 2. Hospedagem compartilhada comum como alvo

A instalação roda em hospedagem compartilhada com Node.js gerenciado e MySQL, que o corretor contrata por conta própria. A documentação descreve **requisitos**, sem citar provedores, para que qualquer hospedagem compatível sirva. As exceções são o [plano de referência](adr-002-stack-da-aplicacao.md#plano-de-referência) do ADR-002, usado como parâmetro de recursos, e a interface e os adaptadores do [wizard de instalação](adr-009-wizard-de-instalacao.md#6-nomes-de-provedores) (ADR-009), que precisam citar o provedor para guiar o corretor.

### 3. Marketplace e versão cloud fora deste repositório

- O **marketplace** é um serviço separado que busca os imóveis de uma instalação somente com autorização do corretor. Este repositório define o lado da instalação ([ADR-004](adr-004-conexao-com-o-marketplace.md)).
- A **versão cloud** é um projeto separado, focado em infraestrutura e ferramentas administrativas, que roda uma instalação por cliente.
- A instalação funciona completa sem nenhum dos dois.

---

## Alternativas consideradas

### A — Aplicação multi-site única para cloud e instalação independente — *rejeitada porque* leva ao projeto aberto a complexidade e o diferencial da versão cloud, e não roda em hospedagem compartilhada.

### B — Plugin para um CMS existente — *rejeitada porque* prende o produto às convenções do CMS e dificulta reutilizar a mesma aplicação na versão cloud.

---

## Consequências

### Positivas

- Projeto aberto pequeno, fácil de instalar, entender e contribuir.
- A versão cloud reutiliza a mesma aplicação, uma instância por cliente, sem código de multi-tenancy no núcleo.
- A vantagem comercial fica na operação, no marketplace e na rede de corretores, não em código fechado.

### Negativas / trade-offs

- Cada corretor é responsável por atualizar e proteger a própria instalação. O produto precisa tornar isso fácil (avisos de atualização, tela de segurança).
- Um catálogo comum depende do marketplace e da adesão dos corretores.

---

## Plano de execução

As issues criadas para o modelo anterior (hospedagem gerenciada, isolamento entre sites, subdomínios) serão reorganizadas numa sessão de planejamento.

---

## Riscos

- Instalações desatualizadas expõem corretores a falhas conhecidas. Mitigação: aviso de versão no painel e roteiro de atualização testado.
- A hospedagem compartilhada pode mudar recursos ou limites. Mitigação: requisitos documentados e verificação de ambiente no instalador.
