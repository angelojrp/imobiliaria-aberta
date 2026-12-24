# ADR-027 — Pacote de mudança de hospedagem

- **Status:** Proposto · especificação, verificador e teste no CI na issue #459; primeira homologação de uma empresa pendente
- **Data:** 2026-12-21
- **Deciders:** mantenedor (angelojrp), no escopo da issue #459 (acesso do dono no site novo e chave da instalação); detalhes técnicos pelo agente autônomo, a confirmar na revisão do PR
- **Escopo:** transversal (infra e backend)
- **Relacionado:** [ADR-002](adr-002-stack-da-aplicacao.md), [ADR-003](adr-003-autenticacao-do-painel.md#revisão-de-2026-12-21), [ADR-009](adr-009-wizard-de-instalacao.md), [ADR-011](adr-011-dados-pessoais-de-terceiros.md), [ADR-012](adr-012-exportacao-e-importacao-dos-dados.md), [ADR-020](adr-020-instalacao-por-docker-compose.md), [especificação](../api/hosting-package/README.md), [homologação](../guides/hosting-package.md), issue [#459](https://github.com/angelojrp/imobiliaria-aberta/issues/459), [blueprint-infra.yaml](../../architecture/blueprint/blueprint-infra.yaml)

---

## Contexto

Empresas podem entregar o site pronto ao corretor: ele assina e recebe o acesso, sem instalar nada. Isso só é aceitável se o corretor puder sair delas com os dados completos, sem contratar ninguém para tratá-los.

### O que existe hoje (e por que não basta)

- A [exportação do painel](adr-012-exportacao-e-importacao-dos-dados.md) leva o catálogo, a equipe e a identidade, mas deixa de fora contatos, visitas, proprietários e alertas, por causa do consentimento do [ADR-011](adr-011-dados-pessoais-de-terceiros.md). Ampliá-la faria o projeto manter uma segunda cópia completa dos dados, campo a campo, a cada mudança do banco.
- O backup da hospedagem copia o banco e as fotos, mas cada uma o entrega de um jeito, e nada garante que ele sobe numa instalação oficial.

A hospedagem já tem o banco e as fotos. Uma cópia do banco com o registro das migrações sobe em qualquer versão igual ou mais nova, que aplica o que falta ao iniciar. Falta dizer como é essa cópia e conferir que ela funciona.

---

## Decisão

### 1. A hospedagem entrega o pacote; o projeto descreve e confere

O pacote de mudança é um `.tar.gz` com `database.sql` (cópia completa do banco), `media/<chave>` (os originais citados no banco), `manifest.json` (versão oficial de referência, banco, data, quantidades e somas) e `README.md` (instruções). O formato está na [especificação](../api/hosting-package/README.md), e o JSON Schema do manifesto sai de `src/hosting-package/format.ts`.

O banco segue a **estrutura de uma versão publicada**, com o registro das migrações igual ao dela, e não leva usuário, senha, permissão nem objeto do servidor. Uma versão modificada pode ter mudado o código, mas o pacote segue a estrutura oficial.

### 2. Mesma família de banco

O pacote sobe num banco da família de origem: MySQL 8.4 ou MariaDB 11.4 ou superior, os dois que o projeto aceita. A cópia do MySQL carrega no MariaDB 11.4, mas a do MariaDB não carrega no MySQL, porque a colação padrão do MariaDB (`utf8mb4_uca1400_ai_ci`) não existe nele. O verificador sobe o banco da família do manifesto, e as instruções trocam a imagem do banco da instalação por Docker quando o pacote é de MariaDB.

### 3. Verificador com a imagem oficial

`scripts/hosting-package.sh` (anexado a cada versão) confere o pacote com contêineres numa rede interna, sem saída para a internet, para nenhum e-mail, aviso ou estatística sair do site de teste:

- manifesto, somas, partes e comandos proibidos no SQL;
- carga num banco vazio, com um usuário comum;
- estrutura e registro das migrações iguais aos que a versão de referência monta num banco vazio ao lado, no mesmo servidor;
- quantidades de cada tabela e mídias citadas;
- a imagem oficial sobe com o pacote e uma chave nova, aplica as migrações que faltam e mostra os imóveis publicados e as fotos;
- com o retrato da origem, a comparação registro a registro.

As conferências que leem o banco ficam em `src/hosting-package/` e rodam na própria imagem (`dist/hosting-package/cli.js`), pelo `information_schema`, sem o schema do Drizzle: o banco conferido pode ser de outra versão que a do verificador. O relatório pode ser publicado: leva nomes de tabelas e colunas, quantidades, chaves primárias que são identificadores (as outras aparecem como o começo de uma soma) e chaves das mídias, nunca o valor de um campo nem o texto de um erro do banco.

### 4. O projeto não mantém exportadores

A exportação no ambiente de cada empresa é dela. O projeto mantém só o exportador de referência da instalação oficial por Docker (`hosting-package.sh create`), que o CI usa e que serve ao corretor com servidor próprio.

### 5. O CI confere a cada versão

O `ci.yml` e o `release.yml` geram o pacote da imagem oficial com os dados fictícios do site de demonstração, mais um proprietário e um alerta, em MySQL e em MariaDB, conferem que ele passa e é igual à origem, e que um pacote com uma foto, um registro ou uma tabela a menos é reprovado com a indicação do que faltou. A release anexa o pacote de exemplo, o relatório e o verificador.

### 6. Acesso do dono no site novo

A passkey fica presa ao domínio do `BASE_URL`. Com o mesmo domínio, continua valendo. Com outro, o dono gera no servidor um link de acesso de uso único (`node dist/auth/owner-link.js <e-mail>`), o mesmo do e-mail, com 15 minutos de validade, e cadastra uma passkey nova. Quem tem acesso ao servidor já tem o banco, então o comando não abre nada novo. Sem terminal, vale o link por e-mail ([ADR-003](adr-003-autenticacao-do-painel.md#revisão-de-2026-12-21)).

### 7. A chave da instalação fica fora do pacote

O pacote nunca leva o `AUTH_SECRET`. A empresa o mostra à parte, na mesma tela da exportação. Com a mesma chave, tudo continua; com outra, o corretor refaz uma lista fixa, publicada na especificação: entrar de novo, a senha do e-mail de envio do painel, os avisos no celular, o endereço do feed de cada portal e a conexão dos marketplaces com aviso de mudança. Os endereços da agenda e do relatório ao proprietário continuam valendo, mas o painel não consegue mostrá-los de novo.

### 8. Homologação

Antes de entrar na lista do assistente e a cada 12 meses, a empresa faz as etapas da [homologação](../guides/hosting-package.md) (carga, uso, exportação, importação, comparação, caminho inverso e saída) e publica os relatórios na issue da candidatura. Reprovou: 30 dias para corrigir. Se o corretor não consegue sair de jeito nenhum, a empresa sai da lista na hora.

---

## Alternativas consideradas

### A — Ampliar a exportação do painel — *rejeitada porque* o projeto manteria uma segunda cópia completa dos dados, campo a campo, e os dados de terceiros pedem a revisão do ADR-011 que a cópia do banco pela hospedagem, dona do contrato com o corretor, não pede.

### B — JSON próprio para o pacote completo — *rejeitada porque* obrigaria cada empresa a escrever um exportador, e o projeto, um importador para cada tabela. A cópia do banco já existe em toda hospedagem.

### C — Pacote que sobe em qualquer família de banco — *rejeitada porque* a cópia do MariaDB não carrega no MySQL sem reescrever a colação das tabelas, e reescrever o SQL de outra pessoa abre espaço para erro e edição de dados. As duas famílias continuam aceitas.

### D — Chave da instalação dentro do pacote — *rejeitada pelo mantenedor porque* quem obtivesse o pacote teria também a chave do site antigo, que segue no ar.

### E — Reabrir o `/instalar` com o `INSTALL_CODE` para o dono cadastrar outra passkey — *rejeitada pelo mantenedor porque* abriria uma página pública enquanto a opção estivesse ligada. O comando no servidor não expõe nada.

---

## Consequências

### Positivas

- O corretor sai da empresa com tudo, inclusive contatos, visitas, proprietários e alertas, e o site sobe na imagem oficial sem tratamento.
- A empresa testa sozinha, com um comando, antes de se candidatar.
- O relatório pode ser publicado sem expor dados de clientes.

### Negativas / trade-offs

- O verificador precisa de Docker e baixa a imagem da versão de referência e a do banco.
- Um pacote de MariaDB só sobe em MariaDB; a instalação por Docker precisa do override com a imagem dele.
- Com uma chave nova, o corretor refaz o e-mail de envio do painel, os avisos no celular e os endereços dos feeds dos portais.
- O verificador não confere o conteúdo dos campos de uma versão modificada: só estrutura, quantidades, mídias, o site no ar e, com o retrato da origem, cada registro.

---

## Plano de execução

Na issue #459: `src/hosting-package/` (formato, conferências, retrato, relatório e comandos), `src/auth/owner-link.ts`, `scripts/hosting-package.sh`, `scripts/hosting-package-smoke.sh`, o job `hosting-package` do CI, o anexo na release e os guias. A tela do assistente com a hospedagem pronta e a lista das empresas ficam na #460, que depende desta homologação.

---

## Riscos

- **Pacote de clientes vazado:** o download pede nova autenticação e sai por um link que expira; o verificador roda na máquina de quem verifica e não manda nada para fora.
- **Site de teste falando com serviços reais:** a rede do verificador é interna, e as variáveis de envio ao projeto ficam vazias.
- **SQL malicioso:** o pacote carrega com um usuário sem privilégios de administrador num banco descartável, e os comandos de servidor são apontados antes.
- **Versão de referência sem imagem publicada:** o verificador reprova, pedindo uma versão publicada.
