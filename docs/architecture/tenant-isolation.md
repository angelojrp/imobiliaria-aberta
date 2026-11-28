# Isolamento por site e catálogo global

Esta especificação detalha o [ADR de isolamento e publicação](../adr/adr-003-isolamento-e-publicacao-de-sites.md). Cada site é um tenant no PostgreSQL compartilhado. O site da imobiliária consulta seu catálogo. A rota global consulta todas as ofertas públicas elegíveis da hospedagem gerenciada.

## Contexto definido pelo backend

| Operação | Como o backend resolve o escopo | Acesso ao banco |
| --- | --- | --- |
| Painel | Autentica a conta e valida seu vínculo e sua permissão para a operação no site selecionado. | Transação com `site_id` autorizado e papel `tenant_app`. |
| Catálogo da imobiliária | Resolve o site ativo a partir do host validado pela borda e cadastrado na aplicação. Aplica a regra de visibilidade pública. | Transação com o `site_id` resolvido e papel `tenant_app`. |
| Catálogo global | Reconhece a rota de catálogo no host exato da plataforma, configurado no servidor. | Conexão dedicada com papel `global_catalog_reader`. |

O catálogo global é escolhido pelo roteamento do servidor. Parâmetros, campos de formulário, cookies e cabeçalhos de escopo fornecidos pelo cliente jamais concedem acesso global. A borda valida os hosts aceitos e controla os cabeçalhos de encaminhamento. Hosts desconhecidos recebem 404. No catálogo global, os filtros enviados pelo visitante apenas refinam a projeção pública.

## Políticas nas tabelas por site

- Todo registro pertencente ao site, como imóvel, oferta, configuração de catálogo ou referência de mídia, tem `site_id` obrigatório. Chaves estrangeiras compostas incluem o `site_id` nos vínculos entre registros do mesmo site.
- Habilitar e forçar RLS nas tabelas por site. O papel de migração mantém a propriedade das tabelas. Os papéis usados em requisições têm privilégios mínimos, são distintos do proprietário e operam sem `BYPASSRLS`.
- Após autorizar ou resolver o site, definir `app.site_id` com escopo local à transação. Consultas, gravações e tarefas internas por site devem entrar por esse mesmo caminho. A transação engloba todas as consultas dependentes do contexto, inclusive avaliações feitas ao preparar a resposta.
- A resolução inicial de host e vínculo usa consultas de acesso restrito aos registros de roteamento e associação. As tabelas de conteúdo passam a ser consultadas depois de fixado o contexto.

Para `tenant_app`, a expressão abaixo é aplicada nos pontos indicados da política. A parametrização da transação é responsabilidade do código do servidor.

```sql
site_id = NULLIF(current_setting('app.site_id', true), '')::uuid
```

| Comando | Política para `tenant_app` |
| --- | --- |
| `SELECT` | `USING` restringe as linhas ao site da transação. |
| `INSERT` | `WITH CHECK` exige que a nova linha pertença ao site da transação. |
| `UPDATE` | `USING` restringe a linha original e `WITH CHECK` exige que a linha resultante continue no mesmo site. |
| `DELETE` | `USING` restringe a remoção ao site da transação. |

Com contexto ausente, as consultas retornam zero linhas e a política rejeita a criação de registros. Atualizações e remoções de linhas fora do escopo afetam zero linhas. A camada de aplicação valida a permissão de editar antes de executar comandos de escrita e mantém `site_id` fora dos campos editáveis. [Políticas do PostgreSQL](https://www.postgresql.org/docs/17/sql-createpolicy.html) · [Contexto local à transação](https://www.postgresql.org/docs/17/sql-set.html)

## Projeção pública global

- Criar a view `global_public_catalog` com `security_barrier`. A origem são as ofertas publicadas e disponíveis, vinculadas a um site ativo da hospedagem gerenciada. Filtros por tipo, finalidade e localidade operam sobre essa projeção.
- A view lista explicitamente os campos públicos, como título, finalidade, tipo, preço, localidade pública, URL canônica e imagem autorizada. Coordenadas exatas reservadas, rascunhos, versões privadas de imagens e dados administrativos ficam nas tabelas de origem. A referência da imagem usa uma rota pública que revalida sua visibilidade.
- Um papel dedicado `catalog_view_owner`, sem login, propriedade das tabelas de origem ou `BYPASSRLS`, possui a view. Ele recebe apenas os privilégios de leitura e políticas de RLS necessários para montá-la. Com `security_invoker` desativado, as políticas das tabelas de origem são avaliadas para esse proprietário da view.
- Conceder a `global_catalog_reader` somente `SELECT` sobre a view e acesso ao schema que a contém. O papel global fica sem permissões nas tabelas de origem e sem capacidade de escrita ou de assumir o papel do proprietário. O papel `tenant_app` fica sem acesso à view global.
- Usar a mesma elegibilidade para as duas listagens públicas. Despublicar uma oferta, marcá-la como indisponível ou desativar o site a retira do catálogo global. Ofertas de instalações independentes permanecem sujeitas à futura adesão voluntária à rede, conforme o [roadmap](../product/roadmap.md).

Para `catalog_view_owner`, as permissões nas tabelas de origem são de `SELECT` nas colunas necessárias. Aplicar as seguintes condições às respectivas políticas de leitura.

| Dados de origem | Linhas elegíveis para o proprietário da view |
| --- | --- |
| Sites | Site ativo da hospedagem gerenciada. |
| Ofertas | Oferta publicada e disponível de um site elegível. |
| Imóveis | Imóvel vinculado a pelo menos uma oferta elegível pelo par `(site_id, property_id)`. |

A view deriva os endereços públicos das ofertas elegíveis. As credenciais da consulta global ficam disponíveis somente no backend, e a conexão nunca é usada pelas rotas do painel ou das imobiliárias.

[Permissões e políticas aplicadas por views no PostgreSQL](https://www.postgresql.org/docs/17/sql-createview.html)

## Verificações de aceite

Executar os testes com os papéis reais da aplicação, em PostgreSQL, com sites fictícios A e B.

| Cenário | Resultado esperado |
| --- | --- |
| Conta A consulta ou altera registros de B, inclusive em consulta sem filtro explícito no ORM. | Zero linhas de B retornadas ou alteradas. Inserção ou mudança de `site_id` para B rejeitada. |
| Oferta de A referencia um imóvel de B. | A chave estrangeira composta rejeita a operação. |
| Duas transações de sites diferentes reutilizam a conexão, inclusive após rollback. | Cada transação só vê seu próprio site. Uma transação sem contexto não vê linhas. |
| Catálogo de A recebe filtros, parâmetros ou cabeçalhos que solicitam B ou escopo global. | O roteamento mantém o escopo de A. O resultado contém apenas ofertas elegíveis de A. |
| Catálogo global consulta dados de A e B. | Retorna as ofertas elegíveis de ambos. Rascunhos, indisponíveis, sites inativos e campos privados ficam fora da projeção. |
| Papel global tenta consultar tabelas de origem ou gravar. Papel do tenant tenta consultar a view global. | O PostgreSQL nega essas operações. |
