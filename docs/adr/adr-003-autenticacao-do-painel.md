# ADR-003 — Autenticação do painel

- **Status:** Aceito · biblioteca escolhida (Better Auth) e implementada em 2026-11-28 (ver *Decisão*, item 4, e *Prova da biblioteca*)
- **Data:** 2026-11-28
- **Deciders:** angelojrp (dono do produto)
- **Escopo:** backend
- **Relacionado:** [ADR-001](adr-001-instalacao-individual.md), [ADR-002](adr-002-stack-da-aplicacao.md), [ADR-004](adr-004-conexao-com-o-marketplace.md), issue [#10](https://github.com/angelojrp/open-real-estate/issues/10), [blueprint-backend.yaml](../../architecture/blueprint/blueprint-backend.yaml), [handbook backend · segurança](../../architecture/handbook/handbook-backend.md#7-checklist-de-segurança)

---

## Contexto

Só o corretor e, eventualmente, assistentes entram no painel. O visitante não faz login: o contato vai pelo WhatsApp. O controle de segurança precisa ser fácil para quem não é técnico.

### O que existe hoje (e por que não basta)

O login social parece o caminho mais fácil, mas na instalação individual cada site teria de registrar o próprio aplicativo no provedor de identidade (identificador, segredo, URL de retorno). Para o corretor, isso é mais difícil que a instalação.

---

## Decisão

### 1. Formas de acesso no MVP

- **Passkey** (digital, rosto ou PIN do aparelho) como forma principal, sem senha.
- **Link de acesso por e-mail** para o primeiro acesso, para cadastrar um aparelho novo e para recuperar o acesso.
- O **instalador** exige um código gerado na instalação para criar o primeiro dono. Sem o código, ninguém assume uma instalação recém-publicada.

### 2. Papéis

**Dono** (administra tudo, inclusive usuários, segurança e conexão com o marketplace) e **assistente** (gerencia imóveis e fotos). A autorização é conferida no servidor, e as rotas do painel são bloqueadas por padrão.

### 3. Tela de Segurança

O painel mostra usuários e papéis, passkeys por aparelho, sessões ativas com "sair de todas", histórico de acesso, estado da conexão com o marketplace e aviso de atualização.

Entregue na issue #10: usuários e papéis (com convite, remoção e encerramento das sessões de outra pessoa, só para o dono), passkeys da própria pessoa (cadastro e remoção) e sessões da própria pessoa (encerrar uma ou todas). O histórico de acesso, o estado da conexão com o marketplace ([ADR-004](adr-004-conexao-com-o-marketplace.md)) e o aviso de atualização entram nas issues dessas funcionalidades.

### 4. Biblioteca

Usar bibliotecas prontas, sem criptografia ou fluxo de autenticação escritos do zero.

**Escolha: [Better Auth](https://www.better-auth.com/) 1.7**, com o adaptador Drizzle para MySQL e os plugins `magicLink` (núcleo) e `@better-auth/passkey` (que usa o `@simplewebauthn/server`). As versões ficam fixadas no `package.json`. Ela cobre, sem código próprio de autenticação: sessões no banco com token assinado em cookie, link de uso único guardado como hash, cerimônias WebAuthn e conferência de origem nas requisições com cookie. A prova está em *Prova da biblioteca*, abaixo.

Composição em volta da biblioteca:

- A integração com o Fastify é uma rota `/api/auth/*` que converte a requisição para a API `Request` da web e devolve a resposta, cookies inclusive. O Better Auth não tem plugin oficial do Fastify; essa ponte é o padrão da documentação dele.
- O **limite de tentativas** fica no `@fastify/rate-limit`, e não no limitador interno do Better Auth. Assim, um só mecanismo usa o IP calculado pelo Fastify a partir de `TRUST_PROXY` (ver *Riscos*).
- O **CSRF** dos formulários do painel, do instalador e do pedido de link usa o `@fastify/csrf-protection` (segredo em cookie assinado; token no campo `_csrf` ou no cabeçalho `x-csrf-token`, como o htmx envia). Os endpoints do Better Auth usam a conferência de origem dele.
- O **e-mail** sai por SMTP autenticado com o `nodemailer` (porta 465 com TLS direto ou 587 com STARTTLS obrigatório). Sem SMTP, a aplicação não inicia em produção.

### 5. Detalhes do acesso

- **Código de instalação:** é a variável `INSTALL_CODE` (pelo menos 12 caracteres), gerada pelo corretor durante a instalação e definida no painel da hospedagem, como `AUTH_SECRET`. Assim o código não aparece em log nem fica no banco. O instalador compara em tempo constante, limita as tentativas e fecha de vez quando o primeiro dono é criado. Uma marca com chave primária fixa impede dois donos em instalações simultâneas.
- **Link por e-mail:** só sai para quem já tem acesso (sem cadastro aberto), vale por 15 minutos, é de uso único e fica no banco só como hash. A resposta ao pedido é a mesma, exista ou não o e-mail. O link abre uma página de confirmação, e só o botão dela consome o token, porque leitores automáticos de e-mail visitam links. O log não registra a querystring.
- **Passkey:** vinculada ao domínio de `BASE_URL`. Cadastrar uma passkey exige sessão recente (até 1 dia desde a entrada); depois disso, a pessoa entra de novo.
- **Sessões:** valem 7 dias, renovadas a cada dia de uso, sem cache em cookie: apagar a linha no banco encerra a sessão na requisição seguinte. Cookie `HttpOnly`, `SameSite=Lax` e, com `BASE_URL` em HTTPS (obrigatório em produção), `Secure` com prefixo `__Secure-`. Toda entrada cria uma sessão nova.
- **Usuários:** o dono dá acesso a uma pessoa (dono ou assistente) informando nome e e-mail; ela recebe o link de primeiro acesso. Remover a pessoa apaga as sessões e passkeys dela. Ninguém remove o próprio acesso, e a remoção trava as linhas dos donos numa transação: mesmo dois donos removendo um ao outro ao mesmo tempo, sempre resta um.

### 6. Login com Google depois

No P1, "Entrar com Google" passa pela conta do marketplace, que faz a ponte (OIDC) para a instalação. O acesso local (passkey e e-mail) continua disponível como reserva.

---

## Alternativas consideradas

### A — Login social configurado por instalação — *rejeitada no MVP porque* exige que o corretor registre um aplicativo no provedor de identidade. Fica como opção avançada para desenvolvedores.

### B — Senha com segundo fator — *rejeitada como padrão porque* senhas vazam e o segundo fator é trabalhoso para o público.

### C — Plugins do Fastify com `@simplewebauthn/server` — *não usada porque* o Better Auth passou na prova. Era a reserva: `@fastify/session` com sessões no banco, `@fastify/csrf-protection`, `@fastify/rate-limit` e `@simplewebauthn/server`. O link por e-mail, o armazenamento de desafios e o ciclo de vida das sessões teriam de ser escritos no projeto. O CSRF e o limite de tentativas desta composição foram aproveitados.

### D — Lucia, Auth.js e similares — *não avaliadas a fundo*. O Lucia virou material de referência, sem biblioteca mantida. O Auth.js é voltado a provedores OAuth e a frameworks com roteador próprio, e o suporte a passkey dele é experimental.

---

## Prova da biblioteca

Feita em 2026-11-28, com Better Auth 1.7.28 e `@better-auth/passkey` 1.7.28, antes do código do painel.

| Pergunta | Resultado |
| --- | --- |
| Adaptador Drizzle com MySQL 8.4 e MariaDB 11.4? | **Sim.** Tabelas `users`, `sessions`, `accounts`, `verifications` e `passkeys` no schema do projeto, com migração do drizzle-kit. Os testes rodam no CI nos dois bancos. Um ajuste: os IDs precisam de `generateId: "uuid"`, porque o Better Auth cria IDs determinísticos que não cabem em `varchar(36)` em outro formato. |
| Passkey e link por e-mail sem atrito? | **Sim**, pelos plugins oficiais. Cadastro sem cadastro aberto (`disableSignUp`), token como hash (`storeToken: "hashed"`), validade configurável. Os testes usam um autenticador WebAuthn em software, com assinaturas ES256 reais. |
| Integração com o Fastify? | **Por uma rota-ponte** de ~30 linhas (`src/auth/fastify.ts`), sem plugin de terceiros. Chamadas de servidor (`auth.api.*`) servem para sessão, saída e envio do link. |
| Funciona com `require()` e sem top-level await? | **Sim.** Os pacotes são só ESM, mas carregam com `require()` no Node.js 22.12+; o `make require-check` passa com a aplicação inteira. |
| Binários nativos ou scripts de instalação? | **Nenhum.** Dependências em JavaScript puro, com licenças aceitas pelo `make license-check`. |
| Telemetria? | Desligada por padrão; a configuração desliga de forma explícita. |

---

## Consequências

### Positivas

- Acesso sem senha e sem depender de serviço externo.
- Sessões guardadas no banco permitem revogar acessos de verdade.
- A biblioteca cuida das partes sensíveis (cerimônias WebAuthn, tokens, cookies assinados); o projeto só compõe e testa.

### Negativas / trade-offs

- A passkey fica vinculada ao domínio. Trocar de domínio exige cadastrar os aparelhos de novo, usando o link por e-mail.
- O corretor define três valores na instalação: `BASE_URL`, `AUTH_SECRET` e `INSTALL_CODE`, além do SMTP. O [roteiro de instalação](../guides/installation.md) ensina a gerar valores aleatórios.
- O link por e-mail depende de SMTP autenticado nas portas 465 ou 587, da hospedagem ou de um serviço externo. A porta 25 pode estar bloqueada ([ADR-002](adr-002-stack-da-aplicacao.md#validação-em-hospedagem-real)).

---

## Plano de execução

Prova da biblioteca e implementação na issue [#10](https://github.com/angelojrp/open-real-estate/issues/10): instalador, entrada por passkey e por link, papéis, tela de Segurança e testes dos itens de sessão e acesso do [checklist de segurança](../../architecture/handbook/handbook-backend.md#7-checklist-de-segurança). A issue [#11](https://github.com/angelojrp/open-real-estate/issues/11) completou o instalador com a verificação de ambiente e a identidade inicial do site.

---

## Riscos

- Biblioteca de autenticação com evolução rápida (várias versões por semana). Mitigação: versão fixada, testes do fluxo completo e revisão humana de toda mudança de autenticação.
- IP do visitante na hospedagem compartilhada: o carregador informa `127.0.0.1` em toda requisição ([ADR-002](adr-002-stack-da-aplicacao.md#validação-em-hospedagem-real)). Sem `TRUST_PROXY`, o limite de tentativas vale para todos os visitantes juntos: continua barrando força bruta, mas um ataque pode atrasar o pedido de link do dono por alguns minutos. A passkey tem um limite próprio, mais folgado (30 requisições por minuto), separado do pedido de link (5 a cada 15 minutos). Pendente: conferir na hospedagem se o IP real chega em `X-Forwarded-For` e, se chegar, documentar `TRUST_PROXY=127.0.0.1` no roteiro de instalação.
- O limite de tentativas fica na memória do processo e zera quando a hospedagem reinicia a aplicação. Aceitável para uma instalação com um processo; revisar se houver mais de um.
