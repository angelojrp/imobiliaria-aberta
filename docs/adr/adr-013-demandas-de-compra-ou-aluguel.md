# ADR-013 — Demandas de compra ou aluguel

- **Status:** Proposto
- **Data:** 2026-12-03
- **Deciders:** angelojrp (dono do produto), a confirmar na revisão do PR da issue #28
- **Escopo:** backend
- **Relacionado:** [ADR-001](adr-001-instalacao-individual.md), [ADR-004](adr-004-conexao-com-o-marketplace.md), [ADR-006](adr-006-modelo-do-catalogo.md), [ADR-012](adr-012-exportacao-e-importacao-dos-dados.md), issue [#28](https://github.com/angelojrp/imobiliaria-aberta/issues/28), [blueprint-backend.yaml](../../architecture/blueprint/blueprint-backend.yaml)

---

## Contexto

O corretor recebe pedidos de clientes que querem comprar ou alugar ("procuro casa de até 500 mil no Centro"). Hoje esse pedido fica no caderno ou no WhatsApp, e o corretor não lembra dele quando entra uma oferta compatível. O [MVP](../product/mvp.md#próximas-etapas) prevê o cadastro de demandas na etapa P1, junto da conexão com o marketplace.

Uma demanda tem dados pessoais do cliente (nome e contato). No futuro, o marketplace pode cruzar demandas de várias instalações com ofertas de outras, mas isso só vale se o corretor quiser e se o cliente não ficar exposto. A issue pede que a visibilidade da demanda seja definida e verificada **antes** de qualquer compartilhamento.

### O que existe hoje (e por que não basta)

O feed do marketplace ([ADR-004](adr-004-conexao-com-o-marketplace.md)) leva só ofertas. Não há onde registrar a intenção de um cliente nem regra sobre o que dela pode sair da instalação.

---

## Decisão

### 1. Demanda no painel

Uma demanda (`demands`) guarda:

- **finalidade**: compra (`sale`), aluguel (`rent`) ou, desde a #241, temporada (`seasonal`, com a faixa de preço na diária), com os códigos da oferta. A demanda de temporada não sai da instalação: o marketplace só conhece venda e aluguel ([ADR-004](adr-004-conexao-com-o-marketplace.md#atualização--temporada-fora-dos-feeds-241));
- **tipo de imóvel**: um tipo do catálogo, ou nenhum (qualquer tipo);
- **região**: município da lista do IBGE, obrigatório, e bairro da lista do dono, opcional (qualquer bairro). Excluir o bairro deixa a demanda com o município (`ON DELETE SET NULL`);
- **faixa de preço**: mínimo e máximo opcionais, em centavos, com o mínimo até o máximo. Na compra, o valor total; no aluguel, por mês;
- **mínimos** (#492): quartos, vagas e área, todos opcionais. Quartos e vagas têm os limites da busca pública; a área é a do terreno em Terreno e Rural e a construída nos demais tipos;
- **cliente**: nome, contato e observações, todos opcionais;
- **visibilidade** e **estado** (abaixo).

A tela é `/painel/demandas`, com Ativas, Encerradas e Todas. O corretor cria, edita, encerra e reabre. A página da demanda ativa lista os imóveis no ar que combinam, com o link para enviar ao cliente (#274). A demanda não é excluída: encerrar preserva o histórico. O que sai, a pedido ou no prazo, são os dados do cliente, e os critérios ficam só para consulta (#574, [ADR-011](adr-011-dados-pessoais-de-terceiros.md#emenda--procura-sem-ficha-de-cliente-574)). O piloto (#23) pode pedir outros campos (várias regiões); eles entram por migração nova.

### 2. Quem vê

Dono e assistente mantêm todas as demandas. O corretor (#139) mantém só as que cadastrou (`created_by_user_id`). A demanda de outro corretor responde 404, a mesma resposta da inexistente. Remover o acesso do corretor limpa o autor, e a demanda fica para o dono e o assistente.

### 3. Visibilidade, definida no cadastro

- `private` (**padrão**): a demanda fica só no painel.
- `marketplace`: o corretor autoriza levar ao marketplace a parte da demanda sem dados do cliente.

O formulário pede a escolha explícita, já marcada em "Só no painel".

### 4. Uma única porta de saída

Nada sai da instalação sem passar por `listShareableDemands` (`src/demands/demands.ts`), que exige, nesta ordem:

1. a conexão com o marketplace ativa, ligada pelo dono ([ADR-004 §2](adr-004-conexao-com-o-marketplace.md#2-autorização-pelo-corretor)). Revogar a conexão corta todas as demandas;
2. a demanda **ativa**. Encerrar corta a demanda na hora;
3. a visibilidade `marketplace`.

A função devolve `ShareableDemand`, uma projeção com id, finalidade, tipo, município, bairro, faixa de preço e data da última alteração. **Nome, contato, observações e quem cadastrou nunca saem.** Os mínimos de quartos, vagas e área (#492) também não estão nela: levá-los ao marketplace muda o contrato e pede nova decisão. A regra de visibilidade fica numa função pura (`isShareable`), aplicada de novo na projeção, para a consulta e a regra não divergirem.

Esta issue não cria o canal: o feed `/v1` continua só com ofertas. Quando o marketplace consumir demandas, o canal (campo novo no feed, com MINOR, ou outro endpoint autenticado pela mesma credencial) lê só por `listShareableDemands`.

### 5. Portabilidade

As demandas entram na exportação ([ADR-012](adr-012-exportacao-e-importacao-dos-dados.md)) a partir da versão **1.1** do formato, no campo opcional `demands`. Da 1.1 à 1.13, a demanda sem ficha levava o nome, o contato e as observações do cliente; desde a **1.14**, toda demanda vai só com os critérios (#574). Um pacote antigo ainda entra com esses dados, que passam a ter o prazo de guarda do site de destino. A importação valida cada demanda com as regras do formulário, mantém o id, pula a que já existe e casa o bairro pela lista importada (sem o bairro, a demanda é pulada). A demanda importada entra sem autor, porque os acessos não vão no pacote.

### 6. Imóvel compatível (#492)

**Uma regra só** (`offerMatches`, `src/demands/matches.ts`) vale para os dois lados: a demanda lista os imóveis, e o imóvel lista as demandas. Ela compara com o que o anúncio mostra, sobre as ofertas publicadas e disponíveis. O mínimo vazio não restringe, então a demanda anterior aos mínimos combina como antes; com o mínimo informado, o imóvel sem o dado fica de fora, como na busca pública. Demanda encerrada não entra.

**No imóvel**, o Resumo tem "Quem procura algo assim", com as demandas ativas que a pessoa pode ver (§2). Ao publicar, o aviso da tela diz quantas combinam.

**Avisos.** Quem é avisado é o **responsável pela demanda**: quem a cadastrou ou, na demanda sem autor (acesso removido ou importação), o dono. A contagem é só a das demandas dele.

- **No painel:** o Início mostra os imóveis publicados nos últimos 7 dias que combinam, um por linha ("1 imóvel novo combina com 3 demandas"). É calculado na leitura, sem tabela: a demanda encerrada e a oferta fora do ar somem sozinhas. Não conta como pendência.
- **No celular:** nos aparelhos em que a pessoa ativou os avisos ([ADR-022](adr-022-avisos-no-celular.md)), enviado na primeira publicação da oferta, com a contagem e o título do anúncio. Nunca um dado do cliente.

Os dois abrem `/painel/demandas/combinam/:propertyId`. Mudança de preço ou de dados de um anúncio já no ar não gera aviso.

**Nada vai ao cliente.** O corretor envia pelo WhatsApp ou copia a mensagem com o link do anúncio.

---

## Alternativas consideradas

### A — Compartilhar a demanda inteira com o marketplace — *rejeitada porque* exporia o contato do cliente a terceiros sem consentimento dele.

### B — Visibilidade pública por padrão, como a divulgação das ofertas — *rejeitada porque* a oferta é um anúncio feito para ser visto; a demanda é um pedido privado de um cliente. O padrão seguro é não compartilhar.

### C — Já acrescentar as demandas ao feed `/v1` — *adiada porque* o marketplace ainda não existe e não há contrato de consumo. A porta única garante que o canal futuro aplique a mesma regra.

### D — Excluir a demanda em vez de encerrar — *rejeitada porque* o corretor perderia o histórico; encerrar já tira a demanda de qualquer compartilhamento. *Desde a #574, "Apagar agora" tira os dados do cliente e mantém os critérios.*

### E — Gravar cada aviso numa tabela, com "lido" — *adiada porque* pede uma tabela, limpeza e a reconciliação com demanda encerrada e oferta retirada, para um cartão que já sai sozinho em 7 dias. Entra se o piloto pedir o histórico dos avisos.

---

## Consequências

### Positivas

- O corretor registra e acompanha o que cada cliente procura, sem depender do marketplace.
- A regra de visibilidade é testável hoje, antes de existir um canal.
- O contato do cliente fica só na instalação, com prazo de guarda e "Apagar agora" (#574).

### Negativas / trade-offs

- O cartão do Início não tem "marcar como visto": sai depois de 7 dias.
- O assistente vê o cartão das próprias demandas, mas não tem a tela de avisos no celular.
- Uma região por demanda; o cliente que aceita dois bairros vira duas demandas ou fica com "qualquer bairro".

---

## Plano de execução

Implementado na issue #28: tabela `demands` (migração `0027_demandas`), `src/demands/`, tela `src/routes/panel/demands.tsx` e exportação 1.1. Os mínimos (migração `0053_detalhes_da_demanda`, exportação 1.7) e o aviso de imóvel compatível (`src/demands/alerts.ts`) vieram na #492. O prazo e a exclusão dos dados do cliente (migração `0064_procura_com_prazo`, `src/demands/retention.ts`, exportação 1.14) vieram na #574. O canal para o marketplace fica para uma issue futura.

---

## Riscos

- **Cliente da demanda fora do [ADR-011](adr-011-dados-pessoais-de-terceiros.md).** Este ADR foi escrito antes de o ADR-011 chegar a esta branch. O ADR-011 diz que dados pessoais de terceiros só entram pelos casos da tabela dele, com finalidade, base legal, prazo de guarda e exclusão fixos, e o nome, o contato e as observações do cliente da demanda não estão lá. A demanda também não tem exclusão (só encerrar) e vai com o contato na exportação, que deixa de fora os demais dados de terceiros ([ADR-012 §4](adr-012-exportacao-e-importacao-dos-dados.md#4-o-que-vai-e-o-que-fica)). **Questão em aberto:** incluir o cliente da demanda como caso do ADR-011 (base legal, prazo contado do encerramento, "Apagar agora") e decidir se o contato continua na exportação. *Resolvida em parte em 2026-12-26 pela [ficha de cliente](adr-011-dados-pessoais-de-terceiros.md#emenda--ficha-de-cliente-486) (#486, implementada na #487):* a demanda ligada a uma ficha não guarda nome nem contato, segue a exclusão da ficha e vai na exportação só com os critérios. A demanda sem ficha ficou em aberto até 2027-01-02. *Resolvida pela [emenda da #574](adr-011-dados-pessoais-de-terceiros.md#emenda--procura-sem-ficha-de-cliente-574):* ela é um caso do ADR-011, com finalidade, base, prazo e "Apagar agora", e vai na exportação só com os critérios.
- **Canal futuro que ignore a porta única.** Mitigação: a regra está no handbook e no blueprint, e os testes travam que contato e observações não saem da projeção.
- **Dado pessoal na exportação.** Um pacote gerado antes da versão 1.14 tem o nome e o contato dos clientes. Mitigação: só o dono exporta, e o guia do formato avisa para guardar o arquivo como um documento.
