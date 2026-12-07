# ADR-005 — Licença do projeto

- **Status:** Aceito
- **Data:** 2026-11-28
- **Deciders:** angelojrp (dono do produto)
- **Escopo:** transversal
- **Relacionado:** [ADR-001](adr-001-instalacao-individual.md), issue #36, [blueprint-infra.yaml](../../architecture/blueprint/blueprint-infra.yaml)

---

## Contexto

O Open Real Estate precisa de uma licença antes da primeira versão pública. O critério da [visão](../product/vision.md) é atrair a comunidade para contribuir: corretores, desenvolvedores que prestam serviço a corretores e pessoas que usam agentes de IA para manter o código.

O [ADR-001](adr-001-instalacao-individual.md) separa três partes. A instalação individual é este repositório, aberto. O marketplace e a versão cloud paga são projetos separados, e a versão cloud pode reaproveitar o código da instalação. A licença precisa permitir esse reaproveitamento sem exigir um acordo de cessão de direitos de cada contribuidor.

As dependências usam apenas licenças permissivas ou de copyleft fraco por arquivo: MIT, ISC, BSD-2-Clause, BSD-3-Clause, 0BSD, Apache-2.0 e MPL-2.0 (esta só em ferramenta de desenvolvimento).

### O que existe hoje (e por que não basta)

O repositório não tinha licença. Sem licença, o código fica, na prática, com todos os direitos reservados: ninguém pode usar, modificar nem redistribuir com segurança, e contribuições ficam sem termos claros.

---

## Decisão

### 1. Apache License 2.0

O projeto adota a [Apache-2.0](../../LICENSE). O arquivo `NOTICE` traz o aviso de copyright exigido pela licença, e `package.json` declara `"license": "Apache-2.0"`.

### 2. Contribuições sob a mesma licença, sem CLA

Pela cláusula 5 da licença, toda contribuição enviada ao projeto entra sob a Apache-2.0, salvo declaração em contrário. O projeto não exige acordo de licença de contribuidor (CLA).

### 3. Licenças aceitas nas dependências

Dependências novas só entram com licença compatível com a Apache-2.0. A lista aceita fica em `dependency_licenses` no [blueprint-infra](../../architecture/blueprint/blueprint-infra.yaml), e `make license-check` (parte de `make verify`) confere o `package-lock.json` inteiro. Licenças copyleft fortes (GPL, LGPL, AGPL) e pacotes sem licença declarada são recusados; uma exceção exige um novo ADR.

Exceção registrada: arquivos de fonte sob a SIL Open Font License 1.1, copiados em `assets/fonts/` ([ADR-008 §4](adr-008-identidade-visual.md#4-fonte-figtree-servida-pelo-próprio-site)) ou em `site/fonts/` ([ADR-015 §4](adr-015-identidade-do-projeto.md#4-fonte-inter-servida-do-próprio-site)), com o texto da licença ao lado.

---

## Alternativas consideradas

### A — MIT — *rejeitada porque* não traz concessão explícita de patentes nem regra para contribuições. A diferença de atrito para quem contribui é pequena.

### B — AGPL-3.0 — *rejeitada porque* afasta parte das empresas e dos prestadores de serviço que instalariam o projeto para corretores. Para a versão cloud reaproveitar contribuições da comunidade num serviço fechado, seria preciso um CLA, o que também reduz contribuições.

---

## Consequências

### Positivas

- Licença conhecida, aceita pela maioria das empresas e compatível com todas as dependências atuais.
- Concessão explícita de patentes protege quem usa e quem contribui.
- A versão cloud e o marketplace podem reaproveitar o código sem acordos extras.

### Negativas / trade-offs

- Terceiros também podem oferecer o projeto como serviço fechado, sem devolver melhorias. O projeto aceita esse risco em troca de adoção.
- A licença não cobre marcas. Se o nome "Open Real Estate" precisar de proteção, isso será tratado à parte.
- Redistribuições precisam manter `LICENSE` e `NOTICE` e indicar arquivos modificados.

---

## Plano de execução

Issue #36: `LICENSE`, `NOTICE`, `package.json`, README, verificação `make license-check` e regra no blueprint e no handbook de infra.

---

## Riscos

- Dependência nova com licença incompatível, inclusive transitiva. Mitigação: `make license-check` no CI recusa o PR.
- Pacote que declara a licença de forma incorreta no registro. Mitigação: revisão humana de dependências novas no PR.
