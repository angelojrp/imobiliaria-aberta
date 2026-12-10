# ADR-010 — Estatísticas dos anúncios sem rastrear visitantes

- **Status:** Aceito · implementado na issue #154
- **Data:** 2026-12-02
- **Deciders:** agente autônomo na issue #154, a confirmar pelo dono do produto (angelojrp) na revisão do PR
- **Escopo:** backend
- **Relacionado:** [ADR-002](adr-002-stack-da-aplicacao.md), [ADR-006](adr-006-modelo-do-catalogo.md), [ADR-008](adr-008-identidade-visual.md), issue [#154](https://github.com/angelojrp/imobiliaria-aberta/issues/154), épico [#157](https://github.com/angelojrp/imobiliaria-aberta/issues/157), [blueprint-backend.yaml](../../architecture/blueprint/blueprint-backend.yaml)

---

## Contexto

O corretor não sabe quais anúncios atraem visitas nem tem números para mostrar ao proprietário. As soluções comuns (scripts de análise de terceiros, pixels de redes sociais) exigem liberar a CSP, mandam o IP e o navegador do visitante a outro provedor e pedem aviso de cookies. Isso contraria duas regras já registradas: a CSP só com `'self'` e "o site não guarda nada de quem visita" ([ADR-008](adr-008-identidade-visual.md#contexto)).

Restrições:

- **Hospedagem compartilhada** ([ADR-002](adr-002-stack-da-aplicacao.md)): poucas conexões com o banco, sem tarefa agendada garantida e sem serviço extra (fila, cache, banco de séries temporais).
- **Sem dado pessoal do visitante:** nada que identifique uma pessoa ou um aparelho, nem por pouco tempo no banco.
- **Funciona sem JavaScript**: o clique no WhatsApp precisa ser contado mesmo sem script.
- As propostas seguintes do épico usam estes números: a marca de origem da placa (#155) e o resumo semanal (#156).

### O que existe hoje (e por que não basta)

O site não conta nada. O botão do WhatsApp do anúncio leva direto ao `wa.me`, sem passar pelo servidor, e não há como saber de onde veio a visita.

---

## Decisão

### 1. Só contadores agregados: contador não é dado de visitante

O site guarda **números somados por oferta, por dia e por origem**, e mais nada. Cada linha diz, por exemplo, "a oferta X teve 12 visualizações e 1 clique no WhatsApp vindos do Google em 02/12/2026". Nenhuma linha descreve uma visita.

**Nunca se guarda**, em tabela, arquivo ou cookie: IP, User-Agent, Referer, cookie, identificador do visitante ou do aparelho, impressão digital do navegador, hora exata do evento, nem o endereço de onde a pessoa veio. O site não grava cookie para contar.

O User-Agent e o Referer são **lidos só durante a requisição**, para decidir se ela conta (robôs) e de onde veio (origem), e descartados em seguida. O log de requisição continua como antes (método, caminho sem a querystring e IP da conexão, ADR-002); as estatísticas não acrescentam nada a ele.

A regra "o site não guarda nada de quem visita" do ADR-008 continua valendo: um contador agregado por dia não é dado de quem visitou.

### 2. O que se conta

| Evento | Quando conta | Em qual oferta |
| --- | --- | --- |
| **Visualização** | `GET /imoveis/:id` respondido com 200 | a oferta em destaque (a da `?finalidade=`, ou a publicada mais recente) |
| **Clique no WhatsApp** | `GET /whatsapp/:offerId` de uma oferta no ar | a oferta do botão |

O clique passa por uma rota própria, `GET /whatsapp/:offerId?o=<origem>`, que soma o clique e responde **303** para o `wa.me` com a mensagem pronta. O link funciona sem JavaScript. A resposta leva `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex, nofollow` e `Cache-Control: no-store`; o botão leva `rel="nofollow"`, e o `robots.txt` bloqueia `/whatsapp/`. Oferta fora do ar volta à página do imóvel (que responde 410) sem contar; endereço que não existe responde 404.

A contagem é de **carregamentos de página**, não de pessoas: quem recarrega a página conta de novo. Contar pessoas exigiria reconhecer o visitante, que é justamente o que esta decisão proíbe.

### 3. Origem: lista fechada

| Código | Rótulo | Como se reconhece |
| --- | --- | --- |
| `google` | Busca no Google | `o=google` ou Referer de `google.*` |
| `qr` | QR Code da placa | `o=qr` (a ficha impressa e a placa, #155) |
| `wa` | WhatsApp | `o=wa` (o botão "Compartilhar" do anúncio e o link curto `/i/<código>` da tela Divulgar, #172, já levam a marca) |
| `ig` | Instagram | `o=ig` (o link curto da legenda da tela Divulgar, #172) ou Referer de `instagram.com` |
| `site` | Navegação no site | `o=site` ou Referer do próprio site (`BASE_URL`) |
| `direct` | Direto e outros | o resto: endereço digitado, aplicativo sem Referer, outro site |

O parâmetro `o` vale primeiro; um valor fora da lista é ignorado, sem erro (a página abre normalmente). O botão do WhatsApp leva a origem da visita da página, então o clique fica na mesma origem que trouxe a pessoa.

### 4. O que não conta

- **Robôs conhecidos**, pelo User-Agent: buscadores, leitores de prévia de link (o WhatsApp busca a página para montar a prévia), monitores e clientes HTTP de linha de comando. Requisição **sem User-Agent** também não conta. A lista fica em `src/stats/model.ts` (`isBot`).
- **`HEAD`** e **pré-carregamento** do navegador (`Sec-Purpose` ou `Purpose` com `prefetch`/`prerender`).
- **A equipe com o painel aberto:** requisição com o cookie de sessão do painel (`imobiliaria-aberta.session_token`; `ore.session_token` até a #327). Só a presença do cookie é olhada; a sessão não é lida.

### 5. Gravação leve: uma escrita por evento

Cada evento é um único `INSERT … ON DUPLICATE KEY UPDATE` em `offer_daily_stats`, cuja chave primária é `(offer_id, day, source)`. Não há leitura antes, fila nem transação. Uma falha ao gravar vai para o log (sem dados da visita) e não impede a página nem o redirecionamento.

O **dia** é o de Brasília (`America/Sao_Paulo`), o fuso da maior parte do país, calculado pela aplicação; o fuso do servidor e do banco não importa.

### 6. Retenção: dias por 180 dias, depois totais mensais

| Tabela | Linha | Fica |
| --- | --- | --- |
| `offer_daily_stats` | oferta, dia, origem: visualizações e cliques | do começo do mês de (hoje − 180 dias) em diante |
| `offer_monthly_stats` | oferta, mês (primeiro dia), origem: visualizações e cliques | enquanto a oferta existir |

Os dias anteriores viram **totais mensais**, sempre por meses inteiros, e são apagados. 180 dias cobrem o maior período em dias do painel (90) e o período anterior, usado na comparação. Como a hospedagem compartilhada não garante tarefa agendada, a consolidação roda quando alguém abre a tela Estatísticas. Ela trava as linhas (`SELECT … FOR UPDATE`) antes de somar: duas consolidações ao mesmo tempo não somam o mesmo dia duas vezes. Um dia está sempre em uma das duas tabelas, nunca nas duas; a leitura soma as duas.

As duas tabelas têm chave estrangeira para `offers` com cascata. Ofertas não são excluídas no MVP ([ADR-006](adr-006-modelo-do-catalogo.md)), então na prática os números ficam enquanto o site existir.

### 7. Painel Estatísticas

`/painel/estatisticas`, para todos os papéis:

- **Período:** últimos 7, 30 ou 90 dias (só os dias guardados) ou últimos 12 meses (meses inteiros, somando os totais mensais e os dias). Cada número é comparado com o período anterior de mesmo tamanho, em texto ("+18% em relação ao período anterior").
- **Totais:** visualizações, cliques no WhatsApp e acessos pelo QR Code da placa.
- **Origem das visitas:** visualizações por origem, com número e porcentagem; a barra é decorativa.
- **Por anúncio:** uma linha por oferta no ar ou com algum evento no período, com visualizações, cliques, "contato a cada N visitas" e os alertas:
  - **Muitas visitas, poucos contatos:** 50 ou mais visualizações no período e menos de 1 clique a cada 50.
  - **Pouco visto:** oferta no ar desde antes do começo do período, com menos de 25% da média de visualizações das ofertas nessa situação. Só acende quando essa média passa de 8, para um site quase sem tráfego não marcar tudo.
- **Corretor (#139, #140):** vê e soma só as ofertas dos imóveis que mantém (`managedPropertiesFilter`), inclusive nos totais e nas origens. Dono e assistente veem todas.

---

## Alternativas consideradas

### A — Script de análise de terceiros — *rejeitada porque* exige liberar a CSP, manda o IP e o navegador do visitante a outro provedor e pede aviso de cookies.

### B — Registrar cada visita (log de eventos) e somar depois — *rejeitada porque* cada linha descreveria uma visita, com hora e, na prática, mais campos ao longo do tempo. Também cresce sem limite e pesa no banco da hospedagem compartilhada.

### C — Contar pessoas únicas com cookie ou hash de IP e navegador — *rejeitada porque* o hash de IP e navegador continua sendo um identificador do visitante, e o cookie pede consentimento. A contagem de carregamentos basta para comparar anúncios entre si.

### D — Contar o clique no navegador (JavaScript com `sendBeacon`) — *rejeitada porque* não funciona sem JavaScript e é bloqueada por extensões; a rota com redirecionamento funciona sempre.

### E — Guardar só os totais mensais — *rejeitada porque* impede os períodos de 7 e 30 dias e a comparação com o período anterior.

---

## Consequências

### Positivas

- O corretor vê o que atrai visitas e contatos, sem cookie, sem script de terceiros e sem aviso de privacidade novo.
- A CSP continua só com `'self'`.
- Uma escrita pequena por evento, com crescimento limitado: no máximo uma linha por oferta, dia e origem por 180 dias, depois uma por mês.
- A marca de origem `o` serve à ficha impressa e à placa (#155), e os números servem ao resumo semanal (#156).

### Negativas / trade-offs

- Os números são aproximados: recarregar conta de novo, e um robô que se apresenta como navegador conta como visita.
- O `?o=` copiado junto com o endereço leva a origem adiante (alguém que copia o link da placa e o manda por mensagem continua contando como `qr`).
- O clique passa por um redirecionamento a mais antes do WhatsApp.
- A consolidação dos dias antigos depende de alguém abrir a tela Estatísticas; até lá, os dias ficam na tabela diária, e a soma continua certa.
- O dia é o de Brasília, mesmo para sites em outros fusos do país.

---

## Plano de execução

Implementado na issue #154: tabelas `offer_daily_stats` e `offer_monthly_stats` (migração `0015`), regras em `src/stats/model.ts`, gravação, consolidação e relatório em `src/stats/counters.ts`, contagem em `src/routes/listing.tsx` e tela em `src/routes/panel/stats.tsx`. Regras normativas no [blueprint backend](../../architecture/blueprint/blueprint-backend.yaml) (seção `stats`) e passos no [handbook backend](../../architecture/handbook/handbook-backend.md#82-estatísticas-dos-anúncios-154).

---

## Riscos

- **Contagem inflada de propósito** (alguém recarregando a página ou chamando a rota do clique): não há limite por IP, para não guardar IP nem em memória. O efeito é só nos números do próprio site; se aparecer, um limite em memória pela rota é a primeira resposta.
- **Robôs novos** passam até entrarem na lista de `isBot`. Os testes cobrem os conhecidos.
- **Lista de origens:** uma origem nova (outra rede, outro buscador) é uma mudança desta lista, com o código, o rótulo e o teste.
