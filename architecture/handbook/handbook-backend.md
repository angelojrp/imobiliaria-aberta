# Handbook backend

Guia prático para o código em `src/`, `test/` e `drizzle/`. Fonte normativa: [`../blueprint/blueprint-backend.yaml`](../blueprint/blueprint-backend.yaml). Leia este handbook **antes** de codificar.

> Itens marcados como *planejado* têm regra definida, mas ainda não têm código. Ao implementá-los, siga a regra e atualize o `status` no blueprint.

---

## 1. Layout

```text
src/
  server.ts        entrada: config → migrações → listen
  app.ts           buildApp(): registra os plugins; sem abrir porta
  config.ts        ConfigSchema (TypeBox) + loadConfig()
  db/              client.ts, schema.ts, migrate.ts
  routes/          um plugin por área (health.ts, home.tsx, ...)
  views/           componentes TSX compartilhados
drizzle/           migrações SQL versionadas
test/              Vitest + app.inject() contra MySQL real
```

### Faça / não faça

- **Faça:** registre cada área como plugin em `buildApp` e passe dependências (`db`, `config`) pelas opções do plugin.
- **Faça:** termine imports relativos em `.js`, mesmo para arquivos `.ts`/`.tsx`.
- **Não faça:** use top-level await em `src/`. A hospedagem pode carregar a entrada com `require()`, que recusa esse tipo de módulo. Coloque a inicialização numa função `main()` async. O `make require-check` falha se algum módulo de `dist/` não carregar com `require()`.
- **Não faça:** importe o banco ou a configuração como singleton global dentro das rotas.
- **Não faça:** acesse `process.env` fora de `src/config.ts`.

---

## 2. Configuração

Variável nova:

1. Adicione ao `ConfigSchema` em [`src/config.ts`](../../src/config.ts), com `default` só se não for segredo.
2. Adicione ao [`.env.example`](../../.env.example) com valor fictício.
3. Adicione à lista `configuration.variables` do blueprint.

---

## 3. Rotas

Modelo de rota com schema (veja [`src/routes/health.ts`](../../src/routes/health.ts)):

```ts
import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "typebox";

const Params = Type.Object({ id: Type.String({ format: "uuid" }) }, { additionalProperties: false });

export const offerRoutes: FastifyPluginAsyncTypebox<{ db: Database }> = async (app, { db }) => {
  app.get("/ofertas/:id", { schema: { params: Params } }, async (request, reply) => {
    // request.params.id já validado e tipado
  });
};
```

- Toda rota declara `params`, `querystring`, `body` e `response` quando existirem.
- Objetos de entrada usam `additionalProperties: false`.
- Registre o plugin em [`src/app.ts`](../../src/app.ts).

---

## 4. Views (TSX)

- Componentes em `.tsx`, sem React: o `@kitajs/html` transforma TSX em string.
- **Todo conteúdo dinâmico usa `safe`:** `<h1 safe>{offer.title}</h1>`. O `make xss` falha se faltar.
- Atributos são escapados automaticamente. Conteúdo entre tags, não.
- Componentes com filhos usam `PropsWithChildren` de `@kitajs/html` (veja [`src/views/layout.tsx`](../../src/views/layout.tsx)).
- Interatividade do painel com atributos `hx-*` do htmx. Sem `<script>` inline.
- Responda HTML com `reply.type("text/html; charset=utf-8").send(html)`.

---

## 5. Banco e migrações

1. Altere o schema em [`src/db/schema.ts`](../../src/db/schema.ts).
2. Gere a migração: `docker compose run --rm app npm run db:generate -- --name <descricao>`.
3. Revise o SQL gerado em `drizzle/` e rode `make migrate test`.

Regras:

- Nunca edite uma migração já publicada. Crie outra.
- Use só recursos comuns a MySQL 8.4 e MariaDB 11.4. O CI testa os dois.
- Coordenadas: `decimal("latitude", { precision: 9, scale: 6 })` e `decimal("longitude", { precision: 9, scale: 6 })`, opcionais.
- Consultas pelo Drizzle. **Proibido** `sql.raw` com dado vindo do usuário. Use o template `sql\`...\``, que parametriza.

---

## 6. Autenticação e painel (*planejado*, [ADR-003](../../docs/adr/adr-003-autenticacao-do-painel.md))

- Acesso por passkey e por link enviado por e-mail, com biblioteca pronta. Não escreva fluxo de autenticação nem criptografia à mão.
- Rotas do painel ficam **dentro de um plugin encapsulado** com o hook de autenticação. Assim, toda rota nova do painel já nasce protegida:

  ```ts
  app.register(async (panel) => {
    panel.addHook("preHandler", requireSession);   // bloqueio por padrão
    await panel.register(offerPanelRoutes, { db });
  }, { prefix: "/painel" });
  ```

- Papéis: `owner` e `assistant`. Confira o papel no servidor em toda ação sensível.

---

## 7. Checklist de segurança

Use em toda mudança que envolva autenticação, formulários, upload, dados pessoais ou o feed do marketplace.

**Sessão e acesso**

- [ ] Sessão no banco, revogável; cookie `HttpOnly`, `Secure`, `SameSite=Lax`; ID novo a cada login.
- [ ] Limite de tentativas em login e envio de link. Na hospedagem, o endereço remoto da conexão é sempre `127.0.0.1`: confirme a origem do IP real (cabeçalho de proxy confiável) antes de limitar por IP ([ADR-002](../../docs/adr/adr-002-stack-da-aplicacao.md#validação-em-hospedagem-real)).
- [ ] Rota do painel registrada dentro do plugin com hook de autenticação.
- [ ] Ação restrita ao dono confere o papel no servidor.
- [ ] Instalador exige o código de instalação.

**Entrada e saída**

- [ ] Schema TypeBox com `additionalProperties: false`.
- [ ] Formulário com proteção CSRF (o htmx envia o token no cabeçalho).
- [ ] Conteúdo dinâmico em TSX com `safe`; `make xss` verde.
- [ ] Nenhum `sql.raw` com dado do usuário.
- [ ] Erro em produção sem stack trace; log sem dados pessoais nem segredos.

**Upload**

- [ ] Limites de tamanho e quantidade.
- [ ] Tipo conferido pelo conteúdo (JPEG, PNG, WebP); SVG recusado.
- [ ] Metadados removidos antes de publicar, inclusive geolocalização.
- [ ] Nome aleatório, arquivo fora da pasta pública, `Content-Type` fixo.

**Feed do marketplace**

- [ ] Credencial de somente leitura, guardada como hash, revogável.
- [ ] Só ofertas autorizadas e sem dados internos.
- [ ] Limite de requisições.

---

## 8. Testes

- Rode `make test`. O [`test/global-setup.ts`](../../test/global-setup.ts) aplica as migrações no banco de testes.
- Monte a aplicação com `createTestApp()` de [`test/helpers.ts`](../../test/helpers.ts) e use `app.inject()`.
- Toda rota nova tem teste do caso feliz e de um caso de erro. Rotas do painel também testam acesso sem sessão.
- Dados fictícios: "Imobiliária Exemplo", telefones e e-mails inventados.
- Antes de abrir PR, rode `make verify`.
