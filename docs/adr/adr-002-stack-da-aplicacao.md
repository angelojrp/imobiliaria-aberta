# ADR-002 — Stack da aplicação

- **Status:** Aceito · validação em hospedagem real pendente (ver *Validação em hospedagem real*)
- **Data:** 2026-11-28
- **Deciders:** angelojrp (dono do produto)
- **Escopo:** transversal
- **Relacionado:** [ADR-001](adr-001-instalacao-individual.md), [ADR-003](adr-003-autenticacao-do-painel.md), issue [#9](https://github.com/angelojrp/open-real-estate/issues/9), [blueprint-backend.yaml](../../architecture/blueprint/blueprint-backend.yaml), [blueprint-infra.yaml](../../architecture/blueprint/blueprint-infra.yaml)

---

## Contexto

A instalação individual roda em hospedagem compartilhada barata ([ADR-001](adr-001-instalacao-individual.md)). Nesse tipo de hospedagem, o plano de entrada com aplicação própria oferece Node.js gerenciado e MySQL, com deploy pelo Git ou por ZIP e build automático. Python, por exemplo, costuma exigir servidor virtual.

O projeto também deve ser eficiente para desenvolvimento com agentes de IA: código explícito, contratos legíveis e verificação rápida reduzem tentativas e custo de tokens.

---

## Decisão

### 1. Aplicação

- **Node.js** 22.12 ou superior (o ambiente local e o CI usam 24) e **TypeScript estrito**.
- **Fastify** como framework HTTP. As rotas são registradas explicitamente e declaram schemas **TypeBox** de entrada e saída, que validam a requisição e geram os tipos.
- **HTML renderizado no servidor** com TSX (`@kitajs/html`) e **htmx** para a interatividade do painel. Sem SPA.
- O `@kitajs/html` não escapa conteúdo por padrão. O verificador `xss-scan` roda no CI e bloqueia conteúdo sem `safe`. Ele exige **TypeScript 5.9**; a migração para o TypeScript 7 espera o suporte do plugin.

### 2. Dados

- **MySQL 8.4** ou **MariaDB 11.4**, acessados pelo **Drizzle ORM** com migrações versionadas em `drizzle/`.
- As migrações rodam na **inicialização da aplicação** (`MIGRATE_ON_START`), porque a hospedagem pode não oferecer terminal.
- Coordenadas em colunas decimais de latitude e longitude, sem recursos espaciais do banco.

### 3. Fotos

O armazenamento fica atrás de uma interface com implementação em disco local e em serviço compatível com S3. O redimensionamento é feito no navegador do corretor, e o servidor valida o tipo real do arquivo e remove metadados. O disco local só vira padrão depois da validação em hospedagem real.

### 4. Ferramentas

Vitest com `fastify.inject()` para testes, Biome para lint e formatação, e Docker Compose com `make verify` no ambiente local e no CI.

---

## Alternativas consideradas

### A — Django com PostgreSQL/PostGIS — *rejeitada porque* Python e PostgreSQL não estão disponíveis na hospedagem compartilhada de entrada.

### B — Next.js — *rejeitada porque* tem mais convenções implícitas (cache, componentes de servidor e de cliente) que mudaram entre versões, o que aumenta os erros de agentes e o custo de revisão.

### C — Hono — *rejeitada por ora*, apesar de rodar também em plataformas de edge. Tem menos plugins prontos de sessão e upload, e o build automático da hospedagem não o reconhece explicitamente.

### D — Plugin de CMS em PHP — *rejeitada* pelo [ADR-001](adr-001-instalacao-individual.md).

---

## Consequências

### Positivas

- Roda em hospedagem compartilhada barata, com build e deploy pelo painel da hospedagem.
- Rotas explícitas, schemas e TypeScript estrito servem de contrato e de verificação para pessoas e agentes.
- Testes rápidos, sem subir servidor.

### Negativas / trade-offs

- O Fastify entrega menos pronto que um framework completo: layout, formulários e autenticação são montados pelo projeto e documentados no handbook.
- Sem consultas espaciais no banco. Busca por raio, se vier, será calculada na aplicação ou em SQL simples.
- Dependências de desenvolvimento usam `esbuild`, que tem script de instalação. Em produção, só as dependências de execução são necessárias.

---

## Validação em hospedagem real

Antes do roteiro de instalação, validar numa hospedagem compartilhada com Node.js gerenciado:

| Pergunta | Por que importa |
| --- | --- |
| Arquivos enviados sobrevivem a um novo deploy? | Define se as fotos podem ficar no disco local. |
| Dá para definir variáveis de ambiente próprias? Com que nomes a hospedagem injeta as credenciais do banco? | `DATABASE_URL` e segredos da instalação. |
| O processo fica ativo ou é suspenso por inatividade? | Tempo de resposta da primeira visita. |
| Qual versão do Node.js e qual banco (MySQL ou MariaDB, e versão) estão disponíveis? | Requisitos mínimos publicados. |
| O build roda `npm ci`, `npm run build` e `npm start`? | Roteiro de instalação por Git e por ZIP. |
| Uma atualização pelo Git preserva banco e arquivos e aplica as migrações? | Roteiro de atualização. |
| Há envio de e-mail (SMTP) disponível para a aplicação? | Link de acesso por e-mail ([ADR-003](adr-003-autenticacao-do-painel.md)). |

Registrar os resultados neste ADR, sem citar o provedor, e ajustar os requisitos do [README](../../README.md).

---

## Plano de execução

A base da aplicação, o ambiente local e o CI foram entregues na issue [#9](https://github.com/angelojrp/open-real-estate/issues/9). A validação em hospedagem real e as funcionalidades do [MVP](../product/mvp.md) entram nas issues reorganizadas.

---

## Riscos

- A hospedagem pode suspender processos ociosos ou limitar conexões. O pool do banco usa poucas conexões, e a primeira visita lenta será medida na validação.
- Mudanças de versão do Drizzle (ainda 0.x) podem exigir ajustes. As versões são fixadas e atualizadas com o CI verde.
