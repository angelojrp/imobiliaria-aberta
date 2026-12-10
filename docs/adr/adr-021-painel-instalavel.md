# ADR-021 — Painel instalável no celular

- **Status:** Proposto · implementado na issue [#233](https://github.com/angelojrp/imobiliaria-aberta/issues/233) · conferência em Android e iPhone reais pendente · atualizado em 2026-12-10: o service worker mostra a notificação do aviso de contato novo ([ADR-022](adr-022-avisos-no-celular.md))
- **Data:** 2026-12-10
- **Deciders:** angelojrp (dono do produto)
- **Escopo:** backend
- **Relacionado:** [ADR-003](adr-003-autenticacao-do-painel.md#revisão-de-2026-12-10), [ADR-008](adr-008-identidade-visual.md), issue [#233](https://github.com/angelojrp/imobiliaria-aberta/issues/233), [blueprint-backend.yaml](../../architecture/blueprint/blueprint-backend.yaml), [guia do painel no celular](../guides/painel-no-celular.md)

---

## Contexto

O corretor trabalha na rua e abre o painel pelo endereço no navegador do celular. Um aplicativo de loja exigiria conta de desenvolvedor, revisão e publicação por quem instala o site, o que não cabe na instalação individual ([ADR-001](adr-001-instalacao-individual.md)). O navegador já sabe instalar um site como aplicativo (PWA): ícone na tela de início, abertura sem a barra do navegador e, no iPhone, a condição para receber notificações no futuro.

### O que existe hoje (e por que não basta)

O painel funciona no celular desde o redesenho (#69, #250), mas abre como uma aba qualquer: some entre as outras abas e mostra a barra de endereço.

---

## Decisão

### 1. Só o painel é instalável

O manifesto (`/aplicativo/manifesto.webmanifest`) só é ligado pelas telas do painel e da entrada (`/entrar`, `/entrar/codigo`, `/entrar/confirmar`). As páginas públicas não ligam manifesto nem registram o service worker: o visitante do site nunca vê o pedido de instalação.

- `start_url` e `id`: `/painel`. `display`: `standalone` (sem a barra do navegador; a barra de status do aparelho fica, porque o corretor consulta hora e bateria).
- `scope`: a raiz, `/`. É o único caminho que contém `/painel` e `/entrar`, e o login precisa ficar dentro do aplicativo. O efeito colateral é que "Ver o site" também abre dentro dele, o que é aceitável.
- Nome e cor do site no manifesto, lidos da identidade a cada pedido (`no-cache`).

### 2. Ícones do logotipo ou da inicial

Com logotipo, os ícones são o logotipo inteiro, centralizado sobre o branco (o iPhone pinta de preto o fundo transparente). Eles são variantes do logotipo (`i180`, `i192`, `i512` e `m512`, este "maskable", com o logotipo dentro da área segura), geradas e apagadas como as outras ([ADR-008 §8](adr-008-identidade-visual.md)).

Sem logotipo, o ícone é a inicial do nome (sem acento; uma casa quando o nome não tem letra latina) na cor de contraste, sobre a cor do site. O iPhone só aceita ícone em PNG, e o servidor não tem fonte nem rasterizador: a inicial é desenhada por traços próprios (`src/pwa/initial.ts`), sem dependência nova.

O endereço dos ícones no manifesto leva uma versão (`?v=`) que muda com o logotipo, a inicial ou a cor.

### 3. Service worker sem dados

O service worker (`assets/painel-sw.js`, servido em `/aplicativo/sw.js` com `Service-Worker-Allowed: /`) não guarda nada:

- Não usa Cache Storage, IndexedDB nem outro armazenamento. Na ativação, apaga qualquer cache do site.
- Responde só às navegações `GET` de `/painel` e `/entrar`, buscando na rede. Arquivos, fotos, formulários, a exportação e o site público passam direto, sem ele.
- Sem rede, a navegação recebe só a página fixa "Você está sem conexão", montada no próprio service worker, sem dado do painel.
- `skipWaiting` e `clients.claim`, e o arquivo é servido com `no-cache`: uma atualização do site vale na abertura seguinte, sem reinstalar.

Um teste roda o service worker num contexto isolado, com o armazenamento vigiado, e falha se ele guardar ou ler qualquer coisa.

Desde a #234, o service worker também mostra a notificação do aviso de contato novo e, no toque, abre a página do painel indicada ([ADR-022 §7](adr-022-avisos-no-celular.md#7-service-worker)). Ele continua sem guardar nada: a mensagem recebida vira a notificação do aparelho, só com o tipo do pedido e o imóvel.

### 4. Sem uso offline

O painel instalado precisa de internet, como no navegador. Guardar páginas ou dados no aparelho levaria dados pessoais de terceiros ([ADR-011](adr-011-dados-pessoais-de-terceiros.md)) para fora do servidor, sem prazo nem revogação, e exigiria resolver conflitos de edição. Fica fora do escopo.

### 5. Entrada dentro do aplicativo

A passkey funciona no aplicativo instalado. O link por e-mail, no iPhone, abre no Safari, cujos cookies o aplicativo não enxerga. O e-mail do link passa a levar também um código para digitar na tela de entrada ([ADR-003, revisão de 2026-12-10](adr-003-autenticacao-do-painel.md#revisão-de-2026-12-10)).

### 6. Tela "Instalar no celular"

`/painel/aplicativo`, aberta por Minha conta, para todos os papéis: botão "Instalar o painel" nos navegadores que oferecem o pedido de instalação (`beforeinstallprompt`, só com JavaScript), passo a passo no Android e no iPhone, e o aviso de instalar já no endereço definitivo do site, porque o aplicativo fica preso à origem.

---

## Alternativas consideradas

### A — Aplicativo de loja (nativo ou empacotado) — *rejeitada porque* cada instalação precisaria publicar o próprio aplicativo, com conta de desenvolvedor e revisão.

### B — Service worker com cache das páginas (offline) — *rejeitada porque* guarda dados do painel e de terceiros no aparelho e mostra versão velha depois de uma atualização.

### C — Escopo `/painel` com a entrada em `/painel/entrar` — *rejeitada porque* move a entrada, que outros fluxos (convite, `?voltar=`, OAuth do marketplace, provedor de identidade) já usam, sem ganho para o corretor.

### D — Biblioteca de imagem ou fonte para desenhar a inicial — *rejeitada porque* traz binário nativo ou dependência grande para desenhar uma letra; os traços próprios bastam.

---

## Consequências

### Positivas

- Ícone e abertura em tela própria, sem loja e sem custo para quem instala.
- Nenhum dado do painel fica no aparelho; perder o celular não expõe nada além da sessão, que é revogável em Minha conta.
- Atualizações chegam sem reinstalar.

### Negativas / trade-offs

- Sem internet, o painel não abre.
- Trocar o endereço do site exige reinstalar o ícone.
- No iPhone, a sessão do aplicativo é separada da do Safari: a pessoa entra de novo no aplicativo.
- Imprimir a ficha, baixar a exportação e entrar com Google têm limitações no iPhone; o [guia](../guides/painel-no-celular.md) indica o Safari para essas tarefas.

---

## Plano de execução

Issue [#233](https://github.com/angelojrp/imobiliaria-aberta/issues/233). A conferência em Android e iPhone reais (instalação, entrada com passkey e com o código, atualização, envio de fotos, WhatsApp, exportação e ficha) fica com o mantenedor; o resultado atualiza o guia e o status deste registro.

---

## Riscos

- **Comportamento do iPhone muda entre versões.** O isolamento dos cookies do aplicativo e o suporte a impressão e download no modo instalado variam. Mitigação: passkey e código funcionam em qualquer caso; o guia diz o que fazer pelo Safari.
- **Service worker preso numa versão com defeito.** Mitigação: o arquivo é servido com `no-cache`, assume na hora (`skipWaiting`) e não guarda nada, então trocar o arquivo no servidor basta.
