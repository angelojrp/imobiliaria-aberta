# ADR-002 — Stack da aplicação

- **Status:** Aceito · validado em hospedagem compartilhada em 2026-11-28 (ver *Validação em hospedagem real*)
- **Data:** 2026-11-28
- **Deciders:** angelojrp (dono do produto)
- **Escopo:** transversal
- **Relacionado:** [ADR-001](adr-001-instalacao-individual.md), [ADR-003](adr-003-autenticacao-do-painel.md), issues [#502](https://github.com/angelojrp/imobiliaria-aberta/issues/502), [#9](https://github.com/angelojrp/imobiliaria-aberta/issues/9), [#35](https://github.com/angelojrp/imobiliaria-aberta/issues/35), [#105](https://github.com/angelojrp/imobiliaria-aberta/issues/105) e [#448](https://github.com/angelojrp/imobiliaria-aberta/issues/448), [blueprint-backend.yaml](../../architecture/blueprint/blueprint-backend.yaml), [blueprint-infra.yaml](../../architecture/blueprint/blueprint-infra.yaml)

---

## Contexto

A instalação individual roda em hospedagem compartilhada barata ([ADR-001](adr-001-instalacao-individual.md)). Nesse tipo de hospedagem, o plano de entrada com aplicação própria oferece Node.js gerenciado e MySQL, com deploy pelo Git ou por ZIP e build automático. Python, por exemplo, costuma exigir servidor virtual.

O projeto também deve ser eficiente para desenvolvimento com agentes de IA: código explícito, contratos legíveis e verificação rápida reduzem tentativas e custo de tokens.

---

## Decisão

### 1. Aplicação

- **Node.js** 22.12 ou superior (o ambiente local e o CI usam 24) e **TypeScript estrito**.
- **Fastify** como framework HTTP. As rotas são registradas explicitamente e declaram schemas **TypeBox** de entrada e saída, que validam a requisição e geram os tipos.
- **HTML renderizado no servidor** com TSX (`@kitajs/html`) e **htmx** para a interatividade do painel. Sem SPA.
- **Sem top-level await** nos módulos de execução. O Node.js gerenciado da hospedagem carrega o arquivo de entrada com `require()`, e o Node.js recusa `require()` de módulos ESM com top-level await. O alvo `make require-check` confere isso no CI.
- O `@kitajs/html` não escapa conteúdo por padrão. O verificador `xss-scan` roda no CI e bloqueia conteúdo sem `safe`. Ele exige **TypeScript 5.9**; a migração para o TypeScript 7 espera o suporte do plugin.

### 2. Dados

- **MySQL 8.4** ou **MariaDB 11.4** ou superior, acessados pelo **Drizzle ORM** com migrações versionadas em `drizzle/`.
- O pool usa poucas conexões e fecha as ociosas em 10 s, antes do `wait_timeout` curto (20 s) encontrado na hospedagem.
- As migrações rodam na **inicialização da aplicação** (`MIGRATE_ON_START`), porque a hospedagem pode não oferecer terminal.
- Coordenadas em colunas decimais de latitude e longitude, sem recursos espaciais do banco.

### 3. Fotos

O armazenamento fica atrás de uma interface com implementação em disco local e em serviço compatível com S3. O redimensionamento é feito no navegador do corretor, e o servidor valida o tipo real do arquivo e remove metadados.

O **disco local é o padrão**, num diretório configurável (`MEDIA_DIR`) **fora da pasta de deploy**, que o instalador confere antes de liberar a instalação. A validação mostrou que cada deploy recria a pasta da aplicação e a pasta pública, e que arquivos fora delas sobrevivem. O serviço compatível com S3 fica como alternativa para quem precisar.

O **serviço compatível com S3** entrou na issue [#448](https://github.com/angelojrp/imobiliaria-aberta/issues/448), para quem roda em contêiner sem volume persistente: o volume prende o site a uma máquina e, em algumas nuvens, tem tamanho mínimo cobrado. Regras:

- **Escolha por variável:** `MEDIA_STORAGE=s3`, com endereço do serviço, região, bucket, chave de acesso e um prefixo opcional (`S3_*`). Sem a variável, nada muda. Com a configuração incompleta, a aplicação não inicia e diz o que falta.
- **Só as mídias:** fotos dos imóveis, imagens da identidade do site, fotos da equipe e as versões reduzidas, com as mesmas chaves do disco. Banco, backup, pacote de exportação e arquivos estáticos ficam onde estão.
- **Bucket privado:** as mídias continuam saindo pelas rotas da aplicação, que respondem 404 à foto de um rascunho ou de uma oferta retirada. Entrega direta do bucket (URL pública, assinada ou CDN) e envio direto do navegador ao bucket ficam fora.
- **Prefixo:** mais de uma instalação pode usar o mesmo bucket; cada uma lê, lista e apaga só debaixo do próprio prefixo.
- **Falha não é "não existe":** só a resposta 404 `NoSuchKey` vale como arquivo inexistente. Rede, permissão e prazo esgotado são erro, sem credenciais no log. Cada chamada tem prazo, para um serviço lento não prender as requisições.
- **Cliente:** só a assinatura (aws4fetch, MIT, sem dependências), carregada quando o S3 está ligado; as chamadas usam o `fetch` do Node.js. O SDK oficial foi descartado pelo tamanho e pela memória na hospedagem compartilhada. O endereçamento é por caminho (`endereço/bucket/chave`).
- **Mudança de armazenamento:** um comando da aplicação copia as mídias do disco para o bucket ou de volta, com as mesmas chaves, sem mexer no banco ([roteiro](../guides/installation.md#mídias-num-serviço-compatível-com-s3)).

### 4. Ferramentas

Vitest com `fastify.inject()` para testes, Biome para lint e formatação, e Docker Compose com `make verify` no ambiente local e no CI.

### 5. Tarefas periódicas (revisão de 2026-12-26)

A hospedagem compartilhada não garante tarefa agendada, então o que é periódico roda **quando alguém acessa o site**, depois da resposta. A issue [#502](https://github.com/angelojrp/imobiliaria-aberta/issues/502) acrescenta um **disparo externo opcional**, para as tarefas que precisam sair mesmo num dia sem visitas. Antes, um cron chamando uma rota protegida tinha sido descartado, por exigir um segredo e um passo a mais na instalação. Como opção ligada pelo painel, ele não pesa em quem não o usa.

- **O acesso continua como reserva.** Sem chave gerada, o endereço responde 404 e nada muda. Nenhum recurso pode depender do disparo externo para funcionar: ele só melhora a pontualidade.
- **Endereço:** `POST /tarefas/executar`, com a chave no cabeçalho `Authorization: Bearer`, nunca na URL. O dono gera, troca e apaga a chave em `/painel/tarefas`. Ela tem 256 bits, aparece uma única vez e fica no banco como SHA-256, fora da exportação.
- **Recusa única:** sem chave, com a chave errada ou num site sem chave gerada, a resposta é o mesmo 404 vazio. As recusas têm limite por IP. A chave certa é conferida antes e tem limite próprio, porque sem `TRUST_PROXY` todos chegam com o mesmo IP.
- **Resposta mínima:** só `{"ran": true}` ou `{"ran": false}` (o disparo anterior ainda não acabou). A falha de uma tarefa aparece na tela e no log.
- **Registro único** (`src/tasks/`): cada tarefa declara nome e intervalo e é idempotente. O acesso e o disparo externo passam pelas mesmas funções, com uma trava por tarefa no banco.
- **Quem agenda é de fora:** o agendador da hospedagem, o serviço opcional `scheduler` do `docker-compose.yml` ou um serviço de chamadas periódicas ([guia](../guides/scheduled-tasks.md)). A aplicação não ganha fila nem processo em segundo plano. O intervalo recomendado é de 5 minutos.

O disparo da restauração do site de demonstração ([ADR-017](adr-017-site-de-demonstracao.md)) continua separado, com outra chave e só com `DEMO_MODE`. O wizard ainda não configura o agendador da hospedagem.

---

## Alternativas consideradas

### A — Django com PostgreSQL/PostGIS — *rejeitada porque* Python e PostgreSQL não estão disponíveis na hospedagem compartilhada de entrada.

### B — Next.js — *rejeitada porque* tem mais convenções implícitas (cache, componentes de servidor e de cliente) que mudaram entre versões, o que aumenta os erros de agentes e o custo de revisão.

### C — Hono — *rejeitada por ora*, apesar de rodar também em plataformas de edge. Tem menos plugins prontos de sessão e upload, e o build automático da hospedagem não o reconhece explicitamente.

### D — Plugin de CMS em PHP — *rejeitada* pelo [ADR-001](adr-001-instalacao-individual.md).

---

## Consequências

### Positivas

- Roda em hospedagem compartilhada barata, com build e deploy pelo painel da hospedagem.
- Rotas explícitas, schemas e TypeScript estrito servem de contrato e de verificação para pessoas e agentes.
- Testes rápidos, sem subir servidor.

### Negativas / trade-offs

- O Fastify entrega menos pronto que um framework completo: layout, formulários e autenticação são montados pelo projeto e documentados no handbook.
- Sem consultas espaciais no banco. Busca por raio, se vier, será calculada na aplicação ou em SQL simples.
- Dependências de desenvolvimento usam `esbuild`, que tem script de instalação. Em produção, só as dependências de execução são necessárias.

---

## Validação em hospedagem real

Validado em 2026-11-28 (issue [#35](https://github.com/angelojrp/imobiliaria-aberta/issues/35)) numa hospedagem compartilhada com Node.js gerenciado, MariaDB, deploy por ZIP e acesso por SSH. A aplicação subiu, aplicou as migrações e respondeu `/healthz` com `{"status":"ok","database":"ok"}`. O deploy por Git não foi testado: ele usa o mesmo build, e a conexão com o repositório é configuração do painel.

| Pergunta | Resultado | Consequência |
| --- | --- | --- |
| Arquivos enviados sobrevivem a um novo deploy? | **Só fora da pasta de deploy.** Cada deploy cria uma versão nova da pasta da aplicação (guarda as três últimas) e sincroniza a pasta pública, apagando o que não veio do build. Arquivos em outro diretório da conta sobreviveram. | Fotos no disco local, num diretório configurável fora da pasta de deploy. |
| Dá para definir variáveis de ambiente próprias? Com que nomes a hospedagem injeta as credenciais do banco? | Sim, pelo painel ou pela API, e salvar reinicia a aplicação. O banco criado pelo painel **não injeta** credenciais: o corretor monta `DATABASE_URL`. Pela API, a criação do banco do site grava `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` e `DATABASE_URL`, com host `localhost` e uma senha que a API não devolve (issue [#105](https://github.com/angelojrp/imobiliaria-aberta/issues/105)). A aplicação funcionou com `localhost` e com `127.0.0.1`; o roteiro mantém `127.0.0.1`, porque `localhost` pode resolver para IPv6. | O roteiro de instalação ensina a montar `DATABASE_URL`. A troca das variáveis é total e devolve os valores mascarados: a instalação automática gera a senha do banco e grava todas as variáveis juntas. |
| O processo fica ativo ou é suspenso por inatividade? | **É suspenso.** Depois de cerca de 5 min sem requisições, a hospedagem encerra o processo. A primeira visita seguinte leva cerca de 2 s, por causa da partida a frio com a checagem das migrações; as seguintes, cerca de 0,1 s. | A inicialização tem de ser rápida: sem trabalho pesado antes do `listen()` e migrações curtas. |
| Qual versão do Node.js e qual banco (MySQL ou MariaDB, e versão) estão disponíveis? | Node.js 18, 20, 22 e 24, à escolha. MariaDB 11.8, com `wait_timeout` de 20 s e limite de 75 conexões por usuário. | Requisito mínimo mantido: Node.js 22.12 e MySQL 8.4 ou MariaDB 11.4. |
| O build roda `npm ci`, `npm run build` e `npm start`? | **Em parte.** Roda `npm install` com as dependências de desenvolvimento e `npm run build`. As variáveis do site valem no build: com `NODE_ENV=production` definida, o npm pularia as dependências de desenvolvimento, e o `.npmrc` do repositório (`include=dev`) as mantém (#118). Não roda `npm start`: carrega o arquivo de entrada (`dist/server.js`) com `require()`, intercepta o `listen()` (a porta é ignorada) e define `NODE_ENV=production`. | Entrada sem top-level await e verificação `make require-check`. O arquivo de entrada é informado no painel. |
| Uma atualização preserva banco e arquivos e aplica as migrações? | Sim para o banco: os dados ficaram, e as migrações já aplicadas não rodaram de novo. Arquivos, só fora da pasta de deploy (primeira linha). Testado por ZIP. | Atualização pelo mesmo caminho do deploy. |
| Há envio de e-mail (SMTP) disponível para a aplicação? | A saída pela porta 25 é bloqueada. As portas 465 e 587 aceitam sessões TLS com autenticação para servidores SMTP externos. A caixa de e-mail da própria hospedagem depende de um plano de e-mail para o domínio. | O link de acesso por e-mail ([ADR-003](adr-003-autenticacao-do-painel.md)) usa SMTP autenticado nas portas 465 ou 587. |

Outros achados:

- O carregador da hospedagem informa `127.0.0.1` como endereço de toda requisição. O limite de tentativas do login ([ADR-003](adr-003-autenticacao-do-painel.md)) precisa confirmar se o IP real chega por cabeçalho de proxy confiável antes de usá-lo.
- O log do console fica num arquivo dentro da versão publicada e é descartado junto com ela.
- O carregador registra um alerta quando a aplicação demora mais de 3 s para chamar `listen()`. As migrações rodam antes do `listen()`, então uma migração longa aparece como esse alerta. O alerta tem nível `ERROR` no log, e a primeira inicialização (banco e migrações) costuma gerá-lo, mesmo quando a aplicação sobe logo depois (#118).

---

## Plano de referência

A validação acima foi feita no plano **Unlimited** da hospedagem de aplicações web da **Hostinger**, contratado em 2026-11-28. Ele serve de **parâmetro de recursos** para os requisitos e o roteiro de instalação. Não é uma exigência: qualquer hospedagem que atenda aos [requisitos do README](../../README.md#requisitos-de-hospedagem) serve.

| Recurso | Plano de referência | Uso observado da aplicação |
| --- | --- | --- |
| Disco | 50 GB NVMe | Cerca de 330 MB, incluindo as três versões de deploy guardadas. Fotos: cerca de 2 GB para 100 imóveis com 20 fotos em 3 tamanhos. |
| Memória e CPU | 3 GB de RAM, 2 vCPU | Cerca de 120 MB por processo. |
| Banco | MySQL gerenciado (MariaDB 11.8), até 3 GB por banco | Pool de até 5 das 75 conexões permitidas por usuário. |
| Node.js | 18, 20, 22 e 24; Fastify listado entre os frameworks | Node.js 22. |
| Backup | Diário e sob demanda | — |
| E-mail | Contas ilimitadas, grátis no primeiro ano | Link de acesso por e-mail ([ADR-003](adr-003-autenticacao-do-painel.md)). |

Condições comerciais em 2026-11-28 (mudam com frequência): R$ 12,99/mês com pagamento de 48 meses adiantado, renovação a R$ 64,99/mês. Domínio e e-mail são grátis só no primeiro ano. O plano Premium, mais barato, também lista Node.js, mas tem 20 GB de SSD e backup semanal, e não foi testado.

Perfil mínimo derivado: 1 GB de RAM para a conta, 10 GB de disco, backup diário de banco e arquivos, e SMTP (caixa no domínio do site ou serviço externo; recomendado, mas opcional desde a [revisão de 2026-11-30 do ADR-003](adr-003-autenticacao-do-painel.md#revisão-de-2026-11-30)).

---

## Plano de execução

A base da aplicação, o ambiente local e o CI foram entregues na issue [#9](https://github.com/angelojrp/imobiliaria-aberta/issues/9). A validação em hospedagem real foi feita na issue [#35](https://github.com/angelojrp/imobiliaria-aberta/issues/35). As funcionalidades do [MVP](../product/mvp.md) entram nas issues seguintes. As fotos, com a interface de armazenamento e o disco local, entraram na issue [#16](https://github.com/angelojrp/imobiliaria-aberta/issues/16); a implementação compatível com S3 fica para uma issue própria.

---

## Riscos

- A hospedagem limita conexões por usuário e encerra conexões ociosas do banco. O pool usa poucas conexões e fecha as ociosas antes do servidor.
- Mudanças de versão do Drizzle (ainda 0.x) podem exigir ajustes. As versões são fixadas e atualizadas com o CI verde.
