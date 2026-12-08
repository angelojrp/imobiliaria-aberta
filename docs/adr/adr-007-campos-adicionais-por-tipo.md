# ADR-007 — Campos adicionais por tipo de imóvel

- **Status:** Aceito · implementado na issue #18, em revisão no PR
- **Data:** 2026-11-29
- **Deciders:** agente autônomo na issue #18, a confirmar pelo dono do produto (angelojrp) na revisão do PR
- **Escopo:** backend
- **Relacionado:** [ADR-002](adr-002-stack-da-aplicacao.md), [ADR-003](adr-003-autenticacao-do-painel.md), [ADR-006](adr-006-modelo-do-catalogo.md), issue [#18](https://github.com/angelojrp/imobiliaria-aberta/issues/18), [blueprint-backend.yaml](../../architecture/blueprint/blueprint-backend.yaml)

---

## Contexto

O [MVP](../product/mvp.md) pede que o corretor configure e preencha um atributo adicional por tipo de imóvel "sem alterar o cadastro comum". O exemplo da issue é a distância da praia de uma casa. Os critérios de aceite são dois: o corretor cria um atributo para um tipo e preenche o valor no painel; o valor aparece no anúncio publicado quando autorizado.

O cadastro comum ([ADR-006](adr-006-modelo-do-catalogo.md)) guarda as características em colunas fixas de `properties`. Os campos adicionais precisam:

- ser criados pelo painel, sem migração nem código novo;
- valer para um tipo de imóvel e só para ele;
- ficar fora do site até o corretor autorizar;
- servir depois à exportação (#25) e ao mapeamento VRSync/RESO (#26), que vão precisar de valores tipados.

Restrições: MySQL 8.4 e MariaDB 11.4 sem recursos específicos de um deles ([ADR-002](adr-002-stack-da-aplicacao.md)).

---

## Decisão

### 1. Definição e valor em tabelas próprias

- **Definição** (`property_attributes`): tipo do imóvel, nome, formato, unidade e se aparece no site. Vale para todos os imóveis daquele tipo. O nome é único por tipo.
- **Valor** (`property_attribute_values`): uma linha por imóvel e campo (chave primária `property_id, attribute_id`). Campo em branco não tem linha.

As colunas de `properties` não mudam. O cadastro comum segue igual para todos os tipos.

### 2. Dois formatos: texto e número

| Formato | Código | Coluna do valor | Limite |
| --- | --- | --- | --- |
| Texto | `text` | `text_value varchar(200)` | até 200 caracteres |
| Número | `number` | `number_value int unsigned` | inteiro de 0 a 999.999.999, com unidade opcional (ex.: `m`) |

O formato e o tipo do imóvel são escolhidos na criação e não mudam, para que valores já gravados não fiquem inválidos. Nome, unidade e exibição no site podem mudar. Cada tipo aceita até 20 campos.

Sim/não, lista de opções, datas e números com casas decimais ficam para depois do MVP: cada um seria um código novo em `ATTRIBUTE_VALUE_TYPES` e, se preciso, uma coluna nova.

### 3. Fora do site até autorizar

Cada campo tem `is_public`, **desmarcado por padrão**. O site só mostra o valor quando três condições valem juntas: o campo está marcado como "Mostrar no site", o valor está preenchido e o campo é do tipo atual do imóvel. A leitura pública continua passando por `listPublishedOffers` ([ADR-006](adr-006-modelo-do-catalogo.md#5-uma-consulta-pública-só)), que só traz ofertas publicadas.

Desmarcar "Mostrar no site" tira o valor do site sem apagá-lo. Isso permite guardar informação interna, como onde ficam as chaves.

### 4. Quem faz o quê

- **Dono** cria, edita e exclui campos em `/painel/imoveis/campos`: uma lista por tipo e uma página para cada campo, como em Bairros (#274). Definir o que o site pode mostrar é decisão de administração ([ADR-003](adr-003-autenticacao-do-painel.md)).
- **Dono e assistente** preenchem os valores na página de cada imóvel, como já fazem com os dados comuns; o **corretor** (#139), só nos imóveis dele.

### 5. Exclusão e mudança de tipo

- Um campo só pode ser excluído enquanto nenhum imóvel o preencheu. A chave estrangeira do valor para o campo não tem cascata, e o banco recusa a exclusão se um valor for gravado ao mesmo tempo. Para tirar um campo usado do site, desmarca-se "Mostrar no site".
- Excluir um imóvel apaga os valores dele (cascata), mas o MVP não exclui imóveis.
- Se o imóvel muda de tipo, os valores do tipo antigo ficam guardados e somem do painel e do site. Voltar ao tipo antigo traz os valores de volta.

---

## Alternativas consideradas

### A — Coluna JSON em `properties` — *rejeitada porque* o tipo `JSON` do MySQL é um alias de `LONGTEXT` no MariaDB, com funções e índices diferentes, e a busca e a exportação teriam de interpretar o JSON na aplicação. Também não daria para garantir no banco que um campo com valores não seja excluído.

### B — Colunas novas em `properties` por tipo — *rejeitada porque* cada campo exigiria migração e código, o oposto de "configurar pelo painel".

### C — Valor num só `varchar`, para qualquer formato — *rejeitada porque* números guardados como texto ordenam e filtram mal (`"1000" < "300"`), e a busca (#20) e o feed vão precisar comparar números.

### D — Campos adicionais visíveis no site por padrão — *rejeitada porque* o MVP pede exibição "quando autorizado", e a visão do produto trata o compartilhamento como decisão explícita do corretor.

### E — Assistente também configura os campos — *rejeitada por ora porque* o campo decide o que aparece no site de todos os imóveis de um tipo. Se o piloto mostrar a necessidade, a permissão pode ser ampliada.

---

## Consequências

### Positivas

- O corretor cria campos sem migração e sem mexer no cadastro comum.
- Valores tipados servem à busca, à exportação e ao mapeamento para padrões do mercado.
- Nada sai no site sem a marcação explícita do campo.

### Negativas / trade-offs

- Cada valor é uma linha; a lista pública faz uma consulta a mais para trazer os valores das ofertas listadas.
- Sem formatos sim/não, lista ou decimal, alguns casos usam texto livre por enquanto.
- O formato não muda depois de criado: para trocar, cria-se outro campo.

---

## Plano de execução

- #18: tabelas, tela `/painel/imoveis/campos`, formulário na página do imóvel e exibição na página inicial.
- #20 e #21 usam os valores públicos vindos de `listPublishedOffers`.
- #25 e #26 decidem como os campos entram na exportação e no mapeamento VRSync/RESO. O [mapeamento](../research/vrsync-reso-mapping.md#campos-adicionais-adr-007) (#26) concluiu que nenhum dos dois padrões tem lugar para eles, porque os dois têm vocabulário fechado. A proposta é o feed próprio (#27) levar rótulo, valor e unidade dos campos públicos; os internos nunca saem.

---

## Riscos

- **Vazamento de informação interna** gravada num campo marcado por engano como público. Mitigação: padrão desmarcado, aviso "Aparece no site" ou "Só no painel" ao lado de cada campo no formulário do imóvel.
- **Proliferação de campos** com nomes parecidos. Mitigação: limite de 20 por tipo, nome único por tipo e exclusão permitida enquanto o campo não tem valores.
