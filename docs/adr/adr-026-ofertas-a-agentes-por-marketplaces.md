# ADR-026 — Ofertas a agentes de IA por marketplaces

- **Status:** Proposto · especificação na issue #401; marca no feed, consentimento, aviso de mudança e painel implementados na #402; link do assistente no site implementado na #302; dados do piloto na #296, com a conferência num marketplace ainda por fazer
- **Data:** 2026-12-13
- **Deciders:** angelojrp (dono do produto), em duas regras: a oferta oculta dos agentes continua no feed com uma marca que o marketplace é obrigado a respeitar, e cada operador publica o próprio plugin, sem marketplace fixo (épico #293 e issue #401). O resto é do agente autônomo na #401 e fica para confirmar na revisão do PR: a marca só para a conexão autorizada (§2), o alcance do botão de acesso (§3), o texto do consentimento (§4), o contrato da busca (§5 e §6), o prazo de 24 horas (§7) e o endereço do assistente (§8).
- **Escopo:** backend
- **Relacionado:** [ADR-018](adr-018-consultas-de-agentes-de-ia.md) (MCP do próprio site e a escolha por oferta, que passa a valer também nos marketplaces), [ADR-019](adr-019-conexao-a-marketplaces-por-oauth.md) (este ADR acrescenta uma capacidade e um campo opcional ao documento do cliente), [ADR-023](adr-023-feed-do-marketplace-v2.md) (este ADR acrescenta um campo opcional ao feed v2), [ADR-024](adr-024-destinos-de-divulgacao.md) (seleção por conexão), [contrato da busca](../api/marketplace/agent-search/README.md), épico #293, [blueprint-backend.yaml](../../architecture/blueprint/blueprint-backend.yaml) (`marketplace_agent_search`)

---

## Contexto

Uma pessoa pode pedir imóveis a um agente de IA por dois caminhos: o MCP do site de um corretor ([ADR-018](adr-018-consultas-de-agentes-de-ia.md)) ou a busca de um marketplace, que reúne ofertas de vários sites conectados. Este ADR trata do segundo.

O projeto define o padrão e implementa só o lado da instalação. A busca, o plugin e a interface são de cada marketplace.

### O que existe hoje (e por que não basta)

- **A escolha do dono não sai da instalação.** Ele pode ocultar uma oferta dos agentes (`offers.share_with_agents`), mas o feed não informa isso. O marketplace entregaria a agentes uma oferta que o dono escondeu deles.
- **O consentimento não fala de agentes.** O dono autoriza a divulgação num portal sem saber que as ofertas podem aparecer em respostas de assistentes. A instalação ignora as capacidades que não conhece, então nem a declaração do marketplace chega a ele.
- **Não há contrato de busca.** Cada marketplace criaria o seu, com regras próprias para preço sem unidade, custo não informado, localização e falha.

---

## Decisão

A exposição a agentes vira uma **capacidade opcional** do protocolo de conexão, com uma **marca por oferta** no feed e um **contrato de busca** publicado. A referência normativa dos detalhes é o [contrato da busca](../api/marketplace/agent-search/README.md), a seção [Busca por agentes de IA](../api/marketplace/README.md#busca-por-agentes-de-ia) do protocolo e a [Marca para agentes de IA](../api/README.md#marca-para-agentes-de-ia) do guia do feed.

### 1. Capacidade `agents.search`

- O marketplace a declara em `imobiliaria_aberta.capabilities`. Declarar obriga a seguir o contrato da busca.
- **Sem ela, nada muda** para o marketplace: nem a conexão, nem o feed, nem o consentimento. Ele só não pode entregar ofertas a agentes.
- "Agente" inclui o assistente do próprio marketplace, e a regra vale para qualquer caminho até um agente, não só para a ferramenta do contrato.
- A versão do protocolo continua `"1"`: a capacidade e o campo do §8 são opcionais ([ADR-019 §11](adr-019-conexao-a-marketplaces-por-oauth.md#11-contrato-publicado-como-especificação-própria)).

### 2. Marca `shareWithAgents`, só para a conexão autorizada

- A oferta ganha `shareWithAgents`, sim ou não, com o mesmo nome que a exportação do site já usa. É um campo opcional, e o feed passa a **2.2**.
- `true`: pode ir a agentes. `false`: o dono a ocultou, e ela continua no feed e pode aparecer nas páginas do marketplace. **Ausente vale como `false`.**
- A instalação só manda o campo à conexão cujo **último consentimento** trouxe `agents.search`. Para ela, todas as ofertas trazem o campo.

Com isso, a autorização do dono viaja na própria marca. O marketplace segue uma regra só, "entregue apenas o que veio `true`", e não precisa saber quando cada dono consentiu, se a conexão é manual nem qual é a versão da instalação. Quem não declarou a capacidade continua recebendo o feed de antes.

### 3. A escolha por oferta vale em todo lugar; o botão de acesso, só no site

- `offers.share_with_agents` vale para as consultas do próprio site (o `/mcp` e o [experimento de WebMCP](adr-018-consultas-de-agentes-de-ia.md#atualização--experimento-de-webmcp-na-busca-pública-295)) e para todos os marketplaces com a capacidade.
- O botão de acesso da tela Agentes de IA (`agents.enabled`) **continua controlando só as consultas do próprio site**. Com ele desligado, as ofertas liberadas ainda vão a agentes pelos marketplaces que o dono autorizou.

O botão começa desligado, e a instalação não distingue "nunca liguei" de "não quero". Se ele valesse para os marketplaces, o dono leria no consentimento que as ofertas podem aparecer em agentes, autorizaria, e nada apareceria. A autorização de cada marketplace é o próprio consentimento. O texto do consentimento e o da tela Agentes de IA dizem até onde o botão vai.

### 4. Consentimento com aviso, e reautorização para as conexões anteriores

- Com a capacidade declarada, a tela de consentimento mostra o aviso definido na [especificação](../api/marketplace/README.md#consentimento-para-agentes): que o marketplace responde a agentes, quantas ofertas estão liberadas e quantas não, onde mudar a escolha e que o botão de acesso não vale para ele.
- Conexão anterior à capacidade continua lendo o feed, **sem a marca**, até uma nova autorização, como no `feed.notify`. Conexões manuais e migradas nunca a recebem.
- A instalação passou a reconhecer `agents.search` na #402, junto com o aviso. Guardar a capacidade antes disso faria uma autorização sem aviso parecer autorização para agentes.

### 5. Contrato da busca

- Uma ferramenta MCP de leitura, `search_offers`, que parte da ferramenta de mesmo nome do MCP do site: valores em reais, `priceUnit`, filtro exigido (`purpose`, `type` ou `locality`) e até 50 ofertas por busca.
- **O que muda em relação à do site:**
  - sem temporada, que não entra no feed (#241);
  - entra o filtro `state`, porque um marketplace cobre municípios de mesmo nome;
  - entram anunciante (nome e CRECI), condomínio, IPTU, condições, foto principal, a última confirmação da disponibilidade e o momento da leitura. O agente decide só com a busca, porque não há `get_offer`;
  - ficam fora descrição, campos adicionais, corretor responsável, contatos, referência e coordenadas. Isso reduz a cópia, o texto livre que chega ao modelo e os dados de pessoas enviados a um provedor de IA. O contato acontece no anúncio original.
- **Identidade.** Uma oferta é o par `site` (a origem da instalação) e `offerId`. Ids de sites diferentes podem coincidir, por exemplo depois de uma importação.
- **Schema fechado.** Um campo a mais reprova a resposta, o que também acusa vazamento de dado interno.
- O contrato é independente do MCP do site. Uma mudança no `/mcp` não altera o que os marketplaces já publicaram.

### 6. Estados distintos na resposta

`status` separa `results`, `empty`, `needs_refinement` (pedido impreciso, busca não feita) e `unavailable` (falha). `coverage` diz, quando houve busca, se todos os sites entraram (`complete`) ou se falta algum (`partial`). São dois campos porque uma busca vazia também pode ser parcial.

Os dois últimos estados vão com `isError: true` **e** com o conteúdo estruturado. Assim o modelo tenta corrigir o pedido, e o marketplace prova pelo schema que não confundiu falha com ausência de imóveis.

### 7. A marca não pode ficar velha

O marketplace aderente faz uma leitura completa ao menos a cada 24 horas. A oferta lida há mais tempo do que isso não vai a agentes, e a busca responde `partial`. Sem esse prazo, um site fora do ar deixaria valendo por tempo indefinido uma escolha que o dono pode já ter mudado.

### 8. Endereço público do assistente

`imobiliaria_aberta.assistant_uri`, opcional, no documento do cliente. É uma página para pessoas, em `https`, e **pode estar fora da origem do `client_id`**, como a `policy_uri`: o plugin costuma ficar no domínio do assistente. A instalação só o usa como link e nunca manda a ele credencial nem dado. Pode relê-lo depois do consentimento, para atualizar ou retirar o link (#302), mas uma releitura nunca acrescenta capacidade.

**Atualização — link no site (#302).** Decisões do agente autônomo, para confirmar na revisão do PR:

- **Escolha do dono.** Desligada por padrão, na tela Portais e marketplaces: nenhum ou uma das conexões que declaram o endereço. Fica em `app_settings`, fora da exportação.
- **Onde aparece.** Na página inicial e nos resultados da busca do site, com o nome que o marketplace informou e o aviso de que a busca é de fora do site e inclui imóveis de outros anunciantes. É um link comum: a página não carrega nada do assistente, e o clique não é contado.
- **Só com a conexão aprovada.** O último status lido precisa ser `approved`.
- **Sem tarefa em segundo plano.** Para o link sair sem ação do dono, o acesso à página inicial dispara, depois da resposta e no máximo de hora em hora, a consulta do status e a releitura do documento da conexão escolhida. A página em andamento ainda mostra o que estava gravado.
- **Releitura.** Só grava `assistant_uri`. Ela também preenche o endereço de quem autorizou `agents.search` antes desta versão, sem nova autorização. A falha não muda nada; o documento que não declara mais o endereço o apaga.

### 9. Onde o contrato vive

Os schemas ficam em `src/marketplace/agent-search.ts`, e os arquivos de [`docs/api/marketplace/agent-search/`](../api/marketplace/agent-search/README.md) são gerados por `npm run marketplace:schema`, como os do protocolo. Há dois schemas para a resposta: o `outputSchema` da ferramenta, sem composição, porque clientes MCP nem sempre a aceitam, e o de **conformidade**, com as regras entre os campos. [`test/marketplace-agent-search.test.ts`](../../test/marketplace-agent-search.test.ts) confere arquivos, exemplos e guia.

---

## Alternativas consideradas

### A — Tirar do feed a oferta oculta dos agentes — *rejeitada pelo dono do produto*: ocultar de agentes tiraria o imóvel também das páginas do marketplace.

### B — Mandar a marca a todas as conexões — *rejeitada porque* o marketplace teria de cruzar a marca com a data em que declarou a capacidade e a de cada consentimento. Um erro nessa conta exporia ofertas de quem não foi avisado, e a instalação não teria como impedir.

### C — Sem o campo, a oferta vai a agentes — *rejeitada porque* toda instalação antiga e toda conexão manual ficariam expostas sem que o dono soubesse.

### D — O botão de acesso vale também para os marketplaces — *rejeitada pelo motivo do §3*. Quem não quer uma oferta em agentes a oculta, e quem não quer o marketplace não o autoriza.

### E — Escolha por conexão no consentimento ("permitir agentes neste marketplace") — *adiada.* Daria ao dono um meio-termo entre recusar o marketplace e ocultar oferta por oferta. Pede mais um estado na conexão e mais uma decisão na tela. O contrato já comporta: bastaria não mandar a marca àquela conexão, sem mudança para os marketplaces. Volta se o piloto mostrar a necessidade.

### F — Escopo OAuth novo (`agents.read`) em vez de capacidade — *rejeitada porque* o marketplace lê os mesmos dados, e o que muda é o uso. Também quebraria o perfil de escopo único do [ADR-019 §3](adr-019-conexao-a-marketplaces-por-oauth.md#3-oauth-20-padrão-com-papéis-definidos).

### G — Reaproveitar o contrato do MCP do site sem mudança — *rejeitada porque* ele não diz quem anuncia, usa um id que se repete entre sites, não traz custos e não separa falha de busca vazia quando há várias fontes.

### H — Incluir `get_offer` no contrato — *rejeitada por ora*. Descrição e contatos facilitariam a cópia e levariam mais texto livre ao modelo. O anúncio original já cumpre esse papel e leva a visita ao corretor. Pode entrar depois, como ferramenta opcional.

### I — Um estado só, com `error` em texto livre — *rejeitada porque* o agente diria "não há imóveis" quando a busca falhou, e o schema não teria como reprovar isso.

### J — Assistente só na origem do `client_id` — *rejeitada porque* impediria o caso principal, um plugin publicado no domínio do assistente. O campo não recebe credencial, então a regra de origem não protege nada aqui.

---

## Consequências

### Positivas

- A escolha do dono vale nos marketplaces, e a ausência de informação nunca expõe uma oferta.
- O dono sabe, antes de autorizar, que as ofertas podem aparecer em agentes.
- Um marketplace implementa a busca pelo guia e confere a resposta pelos schemas, com um validador qualquer.
- Marketplaces sem a capacidade e conexões existentes não mudam.

### Negativas / trade-offs

- A instalação não confere se o marketplace respeita a marca. O que ela pode fazer é não mandar a marca, e o dono pode desligar a conexão.
- Todo marketplace que aderir precisa pedir uma nova autorização a cada site conectado.
- Quem quer um marketplace sem agentes precisa ocultar as ofertas, e isso também as tira das consultas do próprio site (alternativa E).
- Dois contratos de busca parecidos, o do site e o dos marketplaces, para manter.
- A resposta sem descrição limita o que o agente conta antes de a pessoa abrir o anúncio.

---

## Plano de execução

| Issue | Entrega |
| --- | --- |
| #401 | Este ADR, o contrato da busca, a marca no contrato do feed 2.2, a capacidade e o `assistant_uri` no protocolo, schemas, exemplos e testes. |
| #402 | `agents.search` reconhecida e guardada; aviso no consentimento; `shareWithAgents` na página e na busca por ids; aviso de mudança quando a escolha muda; painel e guia de privacidade. |
| #302 | Link do assistente no site, a partir do `assistant_uri` (§8, *Atualização*). |
| #296 | Carga dos dados do piloto numa instalação de teste separada da demonstração, com uma oferta oculta dos agentes ([ADR-017 §7](adr-017-site-de-demonstracao.md#7-piloto-da-busca-por-agentes-instalação-separada-296)). |

**Aviso de mudança (#402).** A escolha que mudou de fato entra em `feed_offer_changes`, sem tocar o `updated_at`: é uma escolha do dono, não uma mudança do anúncio. Ela só é registrada se alguma conexão com aviso tiver a capacidade. Havendo uma, as outras conexões com aviso também recebem o id, porque esse registro vale para todas ([ADR-024 §6](adr-024-destinos-de-divulgacao.md#6-feed-v2-e-aviso-de-mudança-por-conexão)). Para elas, a busca por ids traz a oferta como estava. Evitar esse aviso a mais pediria uma migração, que não se paga.

O blueprint de backend registra as regras em `marketplace_agent_search`. O que o piloto revelar volta para o contrato.

---

## Riscos

- **Marketplace que ignora a marca.** Nada técnico o impede. Mitigação: a obrigação é explícita no contrato, há casos de conformidade com uma oferta oculta, e o dono pode revogar a conexão.
- **O modelo distorce a resposta.** O marketplace não controla a frase final do agente. Mitigação: unidade, custo não informado, cobertura e falha vão em campos próprios, e as `instructions` recomendadas repetem as regras.
- **Texto malicioso em anúncio.** Com vários anunciantes, o risco é maior do que no MCP do site. Mitigação: só título e nome saem como texto livre, tratados como dados, e a ferramenta só lê.
- **Cópia do catálogo pelo marketplace.** Mitigação: filtro exigido, teto por busca, sem filtro por anunciante e limite de pedidos. Como na #334, isso encarece a cópia, sem impedi-la.
- **Janela entre ocultar e sair.** Com o aviso de mudança, são minutos; sem ele, até a leitura seguinte, com o teto de 24 horas.
- **Evolução do MCP.** Mitigação: o contrato depende só de nome, schemas e resultado estruturado da ferramenta, e não de uma versão do protocolo.
