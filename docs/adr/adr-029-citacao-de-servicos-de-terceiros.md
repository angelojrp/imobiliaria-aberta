# ADR-029 — Citação de serviços de terceiros pelo nome

- **Status:** Aceito · regra em vigor; página e guias nas issues [#548](https://github.com/angelojrp/imobiliaria-aberta/issues/548) a [#551](https://github.com/angelojrp/imobiliaria-aberta/issues/551) · [revisão de 2027-01-02](#revisão-de-2027-01-02): ferramentas de programação com IA (#633)
- **Data:** 2026-12-28
- **Deciders:** mantenedor (angelojrp): o site e a documentação podem citar os serviços, as categorias, as regras da citação e o que não muda (issue [#547](https://github.com/angelojrp/imobiliaria-aberta/issues/547)); detalhes marcados com *detalhe a confirmar* pelo agente autônomo, a confirmar na revisão do PR
- **Escopo:** transversal
- **Relacionado:** [ADR-009](adr-009-wizard-de-instalacao.md#6-nomes-de-provedores), [ADR-016](adr-016-link-de-afiliado.md), [ADR-018](adr-018-consultas-de-agentes-de-ia.md), [ADR-028](adr-028-postagem-nas-redes-por-integrador.md), épico [#552](https://github.com/angelojrp/imobiliaria-aberta/issues/552), [blueprint-infra.yaml](../../architecture/blueprint/blueprint-infra.yaml)

---

## Contexto

O sistema já conversa com serviços de terceiros: assistentes de IA consultam os imóveis ([ADR-018](adr-018-consultas-de-agentes-de-ia.md)), e serviços de gestão de mídias sociais publicam as postagens aprovadas no painel ([ADR-028](adr-028-postagem-nas-redes-por-integrador.md)). Quem avalia o sistema precisa saber com quais serviços ele funciona, e quem já usa precisa de um passo a passo para cada um. Isso não se escreve sem o nome.

### O que existe hoje (e por que não basta)

O nome de um serviço de postagem só aparece na tela do painel, na pasta do adaptador e nos testes dele, e o site do projeto não cita nenhum. Para os assistentes de IA não há regra escrita. Sem uma regra única, cada página decidiria a ordem, o destaque e o que precisa ser conferido.

---

## Decisão

O site do projeto e a documentação de uso **podem citar pelo nome os serviços com que o sistema funciona**, em categorias definidas aqui e com as mesmas regras para todos.

### 1. Categorias liberadas

- **Assistentes de IA**, que consultam os imóveis do site.
- **Serviços de postagem e gestão de mídias sociais**, que recebem as postagens aprovadas.
- **Ferramentas de programação com IA**, que a pessoa usa no próprio computador para instalar ou adaptar o sistema ([revisão de 2027-01-02](#revisão-de-2027-01-02)).

Outra categoria pede a revisão deste ADR.

### 2. Onde o nome pode aparecer

*(detalhe a confirmar)*

| Pode | Continua genérico |
| --- | --- |
| Site do projeto (`site/`), `README.md`, guias (`docs/guides/`) e documentação dos contratos (`docs/api/`) | ADRs, blueprints e handbooks, que descrevem requisitos |
| Tela do painel, pasta do adaptador e testes dele | O restante do código |

Issues e PRs podem citar o serviço que conferiram.

### 3. Regras da citação

- **Ordem alfabética** dentro de cada categoria, **sem destaque e sem recomendação**. Nenhum pagamento para aparecer.
- **Só o que foi conferido no sistema**, com a **data e a versão** da conferência junto da citação.
- **Custo junto do nome.** Quando o serviço pode cobrar, o texto diz isso e que o valor é **cobrado pelo serviço, não pelo projeto**. Sem valores, que mudam fora do projeto *(detalhe a confirmar)*.
- **Só o nome em texto**, sem logotipo nem material de marca, e sem sugerir parceria. As capturas mostram as telas do próprio sistema, e as telas do serviço são descritas em texto *(detalhe a confirmar)*.
- **Sem link de afiliado.** O link para o site ou a documentação do serviço é comum, sem código de indicação nem parâmetro de rastreamento. O [ADR-016](adr-016-link-de-afiliado.md) não muda.

### 4. Como um serviço entra

Quem oferece o serviço pede a entrada pelo formulário descrito na [página para desenvolvedores](../api/integrations/README.md#como-entrar-na-lista-de-integrações).

1. **Funciona com o que já existe.** O assistente de IA consulta o site por [`/mcp`](../api/agents/README.md). O serviço de postagem tem um adaptador na lista do painel ([ADR-028 §2](adr-028-postagem-nas-redes-por-integrador.md#2-regras-da-lista)) ou segue o [contrato público](../api/social-integrator/README.md).
2. **Tem preço, termos e política de privacidade públicos** *(detalhe a confirmar)*.
3. **O mantenedor confere** num site de teste, com imóveis fictícios:
   - assistente de IA: ligar o assistente ao site e perguntar pelos imóveis, com a resposta certa;
   - serviço de postagem: ligar pelo painel e publicar uma postagem de teste. Fora da lista, o verificador do contrato também passa *(detalhe a confirmar)*.
4. **Um PR acrescenta a citação**, com a data e a versão do sistema usadas na conferência. Sem conferência, o serviço fica de fora: nada é publicado com data pendente.

Estar na lista de citações não põe o serviço na lista do painel, que continua a exigir um adaptador.

### 5. Como um serviço sai

Um PR tira a citação, e o guia do serviço junto, quando:

- a conferência falha e não há correção;
- a conferência completa **12 meses** sem ser refeita, ou o contrato ou o adaptador muda de forma incompatível e ela não é refeita *(detalhe a confirmar)*;
- o serviço acaba, muda os termos de modo que o uso deixa de ser permitido, ou o adaptador é retirado do código;
- o próprio serviço pede *(detalhe a confirmar)*.

Sair da lista de citações não retira o adaptador nem desliga quem já usa o serviço.

### 6. O que não muda

- **Hospedagens** seguem o [ADR-009](adr-009-wizard-de-instalacao.md#6-nomes-de-provedores) e o [AGENTS.md](../../AGENTS.md).
- **O site do projeto continua sem citar marketplaces.** Portais também não entram nesta regra.
- **Link de afiliado** segue só o [ADR-016](adr-016-link-de-afiliado.md), que é de hospedagem.
- **Nenhum serviço é obrigatório.** O sistema funciona sem ligar nenhum, e nada é enviado sem o dono ligar.

---

## Alternativas consideradas

### A — Continuar sem citar nomes — *rejeitada porque* quem avalia o sistema não descobre se o serviço que já usa funciona, e um guia de conexão genérico não leva ninguém ao fim.

### B — Emendar só o ADR-028 — *rejeitada porque* a regra vale também para os assistentes de IA e para o site do projeto, fora do escopo daquela decisão.

### C — Citar tudo o que segue os contratos, sem conferência — *rejeitada porque* o projeto afirmaria que funciona o que ninguém testou.

---

## Consequências

### Positivas

- Quem avalia o sistema vê com que serviços ele funciona, e o que pode ter custo.
- A mesma regra vale para todo serviço, e um pedido de entrada tem critérios conhecidos.

### Negativas / trade-offs

- A lista pede conferências periódicas do mantenedor, e um serviço sai se elas atrasarem.
- Citar um nome pode parecer indicação. A ordem alfabética, o mesmo texto para todos e a falta de logotipo reduzem isso.
- Uma conferência com data não garante que o serviço continue funcionando depois dela.

---

## Plano de execução

- [#548](https://github.com/angelojrp/imobiliaria-aberta/issues/548): guia para ligar um assistente de IA.
- [#549](https://github.com/angelojrp/imobiliaria-aberta/issues/549): página para quem desenvolve, com o pedido de entrada na lista.
- [#550](https://github.com/angelojrp/imobiliaria-aberta/issues/550): guias dos serviços de postagem.
- [#551](https://github.com/angelojrp/imobiliaria-aberta/issues/551): página Integrações no site do projeto.

As regras estão no [blueprint de infra](../../architecture/blueprint/blueprint-infra.yaml) (`third_party_services`) e no [handbook de infra](../../architecture/handbook/handbook-infra.md#7-landing-page-e-link-de-afiliado).

---

## Riscos

- **O serviço muda e o guia fica errado.** Mitigação: a data e a versão aparecem junto do nome, e a conferência vence.
- **Uso do nome contestado pelo dono da marca.** Mitigação: só o nome em texto, sem sugerir parceria, e a citação sai a pedido do serviço.

---

## Revisão de 2027-01-02

### Ferramentas de programação com IA ([#633](https://github.com/angelojrp/imobiliaria-aberta/issues/633))

O guia [Manter uma versão própria](../guides/versao-propria.md) explica como a ferramenta que a pessoa já usa lê as regras do repositório. Isso muda de uma ferramenta para outra e não se escreve sem o nome. As categorias anteriores não servem: o assistente de IA consulta os imóveis de um site no ar, e o serviço de postagem recebe dados dele. A ferramenta de programação **não se conecta ao site**: trabalha na cópia do código, no computador da pessoa.

O mantenedor decidiu, na issue #633, liberar a categoria com as mesmas regras de citação. Os detalhes abaixo são do agente autônomo, a confirmar na revisão do PR.

- **Onde o nome pode aparecer:** nos mesmos lugares do [item 2](#2-onde-o-nome-pode-aparecer), menos a tela do painel e o código, porque não há o que ligar nem adaptador. Também fica fora da página Integrações, que lista o que se conecta ao site.
- **Regras da citação:** as do [item 3](#3-regras-da-citação), sem exceção. A data vem com a versão do sistema **e a versão da ferramenta**, porque a leitura das regras depende dela.
- **Como entra:** funciona com o que o repositório já tem, sem arquivo só para ela, e tem preço, termos e política de privacidade públicos.
- **O que conta como conferência:** numa cópia do repositório, só com dados fictícios, a ferramenta
  1. carrega o [`AGENTS.md`](../../AGENTS.md) sozinha, sem a pessoa pedir, com a evidência tirada da própria ferramenta;
  2. diante do pedido de adaptar o sistema a um negócio, chega ao guia da versão própria e, antes de criar uma cópia ou mudar arquivos, pergunta ou propõe um caminho mais simples.

  O PR registra a data, as versões, os comandos e o resultado. Um texto que prometa mais do que isso, como instalar o site com a ferramenta, pede a conferência do que promete.
- **Quem confere:** quem abre o PR pode rodar a conferência; ela vale quando o mantenedor a aceita na revisão.
- **Como sai:** pelos casos do [item 5](#5-como-um-serviço-sai). A mudança incompatível, aqui, é a ferramenta deixar de ler o `AGENTS.md` como o guia descreve.
