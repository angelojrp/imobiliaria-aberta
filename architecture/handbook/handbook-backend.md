# Handbook backend

Guia prático para código Django, banco e regras de acesso aos dados. Fonte normativa: [`../blueprint/blueprint-backend.yaml`](../blueprint/blueprint-backend.yaml). Leia este handbook **antes** de mexer em `apps/` ou `config/`.

> Os itens marcados como *planejado* indicam regras aceitas como proposta nos ADRs, cujo código ainda não existe. Ao implementá-los, siga a regra e atualize o `status` no blueprint.

---

## 1. Layout

```text
manage.py
config/            settings, urls, wsgi — sem regra de domínio
apps/
  core/            /healthz/, check_postgis, utilitários técnicos
  <módulo>/        um app Django por módulo do monólito
    tests/         testes do módulo, sempre contra PostgreSQL/PostGIS
```

| Módulo | Situação | Issues |
| --- | --- | --- |
| `core` | implementado | [#9](https://github.com/angelojrp/open-real-estate/issues/9) |
| contas e sites | planejado | [#10](https://github.com/angelojrp/open-real-estate/issues/10), [#11](https://github.com/angelojrp/open-real-estate/issues/11), [#12](https://github.com/angelojrp/open-real-estate/issues/12), [#13](https://github.com/angelojrp/open-real-estate/issues/13) |
| catálogo | planejado | [#15](https://github.com/angelojrp/open-real-estate/issues/15), [#17](https://github.com/angelojrp/open-real-estate/issues/17), [#18](https://github.com/angelojrp/open-real-estate/issues/18), [#19](https://github.com/angelojrp/open-real-estate/issues/19) |
| mídia | planejado | [#16](https://github.com/angelojrp/open-real-estate/issues/16) |
| sites públicos | planejado | [#20](https://github.com/angelojrp/open-real-estate/issues/20), [#21](https://github.com/angelojrp/open-real-estate/issues/21) |

Para criar um módulo, rode `mkdir apps/<nome>` e depois `docker compose run --rm app python manage.py startapp <nome> apps/<nome>`. Em seguida, ajuste `name = "apps.<nome>"` no `apps.py` e registre o app em `INSTALLED_APPS`.

### Faça / não faça

- **Faça:** exponha funções de serviço explícitas entre módulos.
- **Não faça:** importe modelos de outro módulo em views.
- **Faça:** use identificadores em inglês (modelos, tabelas, papéis) e textos ao usuário em pt-BR.

---

## 2. Configuração

- Leia variáveis só em `config/settings.py`, com os helpers `env`, `env_bool` e `env_list`.
- Variável obrigatória? Use `env("NOME")` sem padrão: a aplicação falha na inicialização com `ImproperlyConfigured`.
- Variável nova? Adicione ao [`.env.example`](../../.env.example) com valor fictício e à lista `configuration.variables` do blueprint.

---

## 3. Banco e GeoDjango

- O engine é `django.contrib.gis.db.backends.postgis`. Coordenadas opcionais usam `PointField(srid=4326, null=True, blank=True)`.
- A busca por localidade usa município, bairro e localidade do cadastro e funciona sem ponto.
- Depois de mudar modelos, rode `make check`, que falha se faltar migração.
- Consultas espaciais de referência estão em [`apps/core/postgis.py`](../../apps/core/postgis.py).

---

## 4. Isolamento por site (*planejado*, [#10](https://github.com/angelojrp/open-real-estate/issues/10))

A especificação completa está em [isolamento por site](../../docs/architecture/tenant-isolation.md). Na prática:

1. Autorize a conta (painel) ou resolva o site pelo host (site público) **antes** de tocar tabelas de conteúdo.
2. Abra uma transação e defina o contexto com escopo local:

   ```python
   from django.db import connection, transaction

   with transaction.atomic():
       with connection.cursor() as cursor:
           cursor.execute("SELECT set_config('app.site_id', %s, true)", [str(site.id)])
       ...  # todas as consultas dependentes do site aqui dentro
   ```

3. Renderize a resposta dentro da mesma transação se o template avaliar querysets.

### Checklist de toda tabela por site

- [ ] `site_id` obrigatório e fora dos campos editáveis do formulário.
- [ ] Chaves estrangeiras compostas `(site_id, <id>)` para vínculos dentro do site.
- [ ] Migração com `ENABLE` e `FORCE ROW LEVEL SECURITY` e as políticas de `SELECT`, `INSERT`, `UPDATE` e `DELETE` para `tenant_app`.
- [ ] Teste com os sites fictícios A e B cobrindo a [matriz de aceite](../../docs/architecture/tenant-isolation.md#verificações-de-aceite).

### Proibido

- Ler `site_id` de parâmetro, formulário, cookie ou cabeçalho do cliente.
- Usar a conexão `global_catalog_reader` fora da rota de catálogo da plataforma.
- Conectar requisições com o papel dono das tabelas ou com `BYPASSRLS`.

---

## 5. Visibilidade pública e mídia (*planejado*)

- Uma única função decide se a oferta é pública. Busca, detalhe e mídia a reutilizam.
- Rascunho ou oferta retirada fica só no painel. Oferta indisponível sai da busca.
- Para gravar arquivos, use `django.core.files.storage.default_storage`. A chave é `<site_id>/<uuid>`, nunca o nome enviado pelo usuário.
- Remova metadados EXIF, inclusive geocoordenadas, antes de gerar a versão pública.

---

## 6. HTTP

- `/healthz/` (GET) responde 200 com `{"status": "ok", "database": "ok"}` ou 503 se o banco não responder. Não coloque regra de negócio nele.
- Host desconhecido ou site inativo responde 404 (*planejado*, [#12](https://github.com/angelojrp/open-real-estate/issues/12)).

---

## 7. Testes

- Rode `make test`. Os testes executam no contêiner contra o PostGIS do Compose, e o Django cria o banco de teste com a extensão.
- Use dados fictícios: sites A e B, nomes e telefones inventados.
- Antes de abrir PR, rode `make verify`.
