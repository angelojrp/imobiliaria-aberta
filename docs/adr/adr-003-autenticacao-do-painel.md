# ADR-003 — Autenticação do painel

- **Status:** Aceito · escolha da biblioteca pendente (ver *Decisão*, item 4)
- **Data:** 2026-11-28
- **Deciders:** angelojrp (dono do produto)
- **Escopo:** backend
- **Relacionado:** [ADR-001](adr-001-instalacao-individual.md), [ADR-002](adr-002-stack-da-aplicacao.md), [ADR-004](adr-004-conexao-com-o-marketplace.md), [handbook backend · segurança](../../architecture/handbook/handbook-backend.md#7-checklist-de-segurança)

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

### 4. Biblioteca

Usar bibliotecas prontas, sem criptografia ou fluxo de autenticação escritos do zero. Avaliar primeiro uma biblioteca completa de autenticação para TypeScript com integração ao Fastify e adaptador Drizzle para MySQL (candidata: Better Auth). Se ela não cobrir passkey e link por e-mail sem atrito, compor plugins oficiais do Fastify (`@fastify/session` com sessões no banco, `@fastify/csrf-protection`, `@fastify/rate-limit`) com `@simplewebauthn/server`. Registrar a escolha neste ADR.

### 5. Login com Google depois

No P1, "Entrar com Google" passa pela conta do marketplace, que faz a ponte (OIDC) para a instalação. O acesso local (passkey e e-mail) continua disponível como reserva.

---

## Alternativas consideradas

### A — Login social configurado por instalação — *rejeitada no MVP porque* exige que o corretor registre um aplicativo no provedor de identidade. Fica como opção avançada para desenvolvedores.

### B — Senha com segundo fator — *rejeitada como padrão porque* senhas vazam e o segundo fator é trabalhoso para o público.

---

## Consequências

### Positivas

- Acesso sem senha e sem depender de serviço externo.
- Sessões guardadas no banco permitem revogar acessos de verdade.

### Negativas / trade-offs

- A passkey fica vinculada ao domínio. Trocar de domínio exige cadastrar os aparelhos de novo, usando o link por e-mail.
- O link por e-mail depende de SMTP autenticado nas portas 465 ou 587, da hospedagem ou de um serviço externo. A porta 25 pode estar bloqueada ([ADR-002](adr-002-stack-da-aplicacao.md#validação-em-hospedagem-real)).

---

## Plano de execução

Implementação na issue de contas e permissões, depois da reorganização das issues. A prova da biblioteca vem antes do primeiro código de autenticação.

---

## Riscos

- Biblioteca de autenticação com evolução rápida. Mitigação: versão fixada, testes do fluxo completo e revisão humana de toda mudança de autenticação.
