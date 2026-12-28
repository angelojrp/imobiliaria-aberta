# ADR-017 — Site de demonstração com dados fictícios

- **Status:** Aceito · implementado nas issues #58 e #224 (entrada no painel por perfil)
- **Data:** 2026-12-07 · revisto em 2026-12-09 (#224) e em 2026-12-13 (#296)
- **Deciders:** mantenedor (angelojrp): hospedagem, endereço, frequência da restauração, entrada no painel por perfil e gravação pelo visitante (8 de dezembro de 2026); instalação separada para o piloto da busca por agentes (13 de dezembro de 2026); detalhes técnicos (marcados com *detalhe a confirmar*) pelo agente, a confirmar na revisão do PR
- **Escopo:** transversal
- **Relacionado:** [ADR-002](adr-002-stack-da-aplicacao.md), [ADR-011](adr-011-dados-pessoais-de-terceiros.md), [ADR-012](adr-012-exportacao-e-importacao-dos-dados.md), [ADR-015](adr-015-identidade-do-projeto.md), épico [#94](https://github.com/angelojrp/imobiliaria-aberta/issues/94), issues [#58](https://github.com/angelojrp/imobiliaria-aberta/issues/58), [#224](https://github.com/angelojrp/imobiliaria-aberta/issues/224) e [#57](https://github.com/angelojrp/imobiliaria-aberta/issues/57), [blueprint-infra.yaml](../../architecture/blueprint/blueprint-infra.yaml)

---

## Contexto

O corretor quer ver o produto funcionando antes de contratar uma hospedagem e instalar. A landing page (#57) precisa apontar para um site real, atualizado a cada versão, sem dado real ou pessoal e sem que um visitante possa estragá-lo.

---

## Decisão

### 1. Hospedagem e endereço

O site fica na conta de hospedagem que o mantenedor já tem, sem custo extra, em `demo.imobiliariaaberta.com.br`. Tem site, banco e pasta de fotos próprios.

### 2. Painel por perfil, com gravações liberadas uma a uma (#224)

Com `DEMO_MODE=true`, quem visita também conhece o painel. A página `/demonstracao` é a porta de entrada, e "Área do corretor", `/entrar` e `/painel` sem sessão levam a ela. Ela tem um cartão por perfil (dono, assistente e corretor), cada um com um formulário que abre a sessão sem senha nem e-mail, e funciona sem JavaScript.

- **Contas fictícias.** Os perfis são três contas de identificador fixo (`src/demo/profiles.ts`), recriadas a cada restauração. A sessão é aberta por um endpoint só de servidor do Better Auth (`src/auth/demo-session.ts`), que só atende com `DEMO_MODE` e só para essas contas. Sem `DEMO_MODE`, a rota de entrada não existe (404).
- **O visitante salva.** A demonstração é uma só para todos: o que um visitante muda, os outros veem até a próxima restauração. Uma faixa no painel diz o perfil em uso, oferece "Trocar de perfil" e "Sair", mostra a hora da próxima restauração e pede para não digitar dados reais.
- **Lista de gravações permitidas.** O hook da demonstração (`src/routes/demo.tsx`) libera só as gravações de `DEMO_ALLOWED_WRITES` (`src/demo/policy.ts`), pela rota registrada e antes de o corpo ser lido. Rota nova nasce fechada. Um teste percorre todas as rotas de gravação e acusa a que não estiver em `DEMO_ALLOWED_WRITES` nem em `DEMO_CLOSED_WRITES`.
- **O que continua fechado.** E-mail e convites (spam), usuários, sessões, passkeys e conta Google (um visitante tiraria o acesso dos outros), importação e exportação, marketplace, portais, estatísticas anônimas e verificação do Google (serviços externos e segredos), o endereço da agenda, o link do relatório ao proprietário e as seleções por link (segredos). Essas telas abrem, mas a ação leva a `/painel/desligado`, com o aviso "Desligado na demonstração". `/api/auth` e `/instalar` continuam fechados.
- **Formulários do site público.** Continuam sem gravar: qualquer envio leva a `/demonstracao` antes de o corpo ser lido. Alguém poderia deixar dados pessoais reais, visíveis a todos no painel.
- **Fotos.** O envio funciona, mas o arquivo é descartado e entra uma das fotos de `demo/media` no lugar, avisado na faixa. Nenhuma imagem enviada por visitante fica no endereço do projeto. Ordem, foto principal e exclusão funcionam normalmente (*detalhe a confirmar*: proposta da issue, a confirmar pelo mantenedor).
- **Limites.** Cada visitante (IP) faz até 120 gravações por hora, e o site aceita até 300 criações (imóvel, oferta, foto, visita, demanda, bairro, campo, pessoa da Equipe) entre duas restaurações. Passado o limite, a ação mostra o aviso (*detalhe a confirmar*).
- **Links de contato.** Os links de WhatsApp, telefone e e-mail, do site e do painel, levam a `/demonstracao`, inclusive a página de passagem do "Responder no WhatsApp".
- Toda página mostra o aviso de dados fictícios e sai com `noindex`, para um imóvel inventado não aparecer nos buscadores (*detalhe a confirmar*).

### 3. Dados

A pasta `demo/` é um pacote de exportação (ADR-012) descompactado. A cidade é fictícia e entra na lista de municípios só nesse banco. Os telefones usam um DDD que não existe, e o e-mail, um domínio reservado. As fotos foram geradas por IA.

Os exemplos acompanham o que o produto faz (#532). No pacote, a casa de praia também tem oferta de temporada, e o sítio é anunciado com preço sob consulta. O movimento do painel tem um contato registrado por telefone, fichas de cliente com histórico, uma seleção pronta por link, uma parceria e uma tarefa de hoje para cada perfil, porque o Início só mostra as da própria pessoa. Criar, mudar ou encerrar uma seleção continua fechado; a pronta abre pelo link.

### 4. Restauração

Os dados voltam ao original **a cada versão**, na inicialização, e **a cada 2 horas**, no primeiro acesso depois do prazo. A restauração roda **antes** de responder a esse acesso: o visitante que chega depois do prazo já vê a base original. Não depende de cron. A hospedagem suspende o processo ocioso, então acordar dentro do prazo não restaura de novo (*detalhe a confirmar*).

Restaurar é, numa transação: apagar o conteúdo do banco, importar `demo/`, recriar as contas dos três perfis e o movimento do painel (`src/demo/sample.ts`: contatos, fichas de cliente, tarefas, visitas de hoje e dos próximos dias, proprietários, seleção por link, parceria, demandas e números, tudo fictício e com datas contadas a partir da restauração). A chave do link da seleção é nova a cada restauração. Depois da confirmação, saem os arquivos que nenhuma foto do pacote usa: fotos, logotipo, capa e fotos da Equipe enviadas por visitantes. As sessões caem junto com as contas, e quem estava no painel volta à página de perfis com o aviso "A demonstração voltou ao início".

A restauração apaga o conteúdo do banco. Por isso, ela só aceita um banco vazio ou já marcado como demonstração, e com nenhuma conta além das três fictícias. Fora disso, a aplicação não inicia e nada é apagado.

O mantenedor dispara a restauração na hora, se aparecer conteúdo impróprio, de dois jeitos:

- **Endpoint autenticado:** `POST /demonstracao/restaurar`, com `Authorization: Bearer <DEMO_RESTORE_TOKEN>`. Só existe com `DEMO_MODE` e com a variável definida (32+ caracteres); sem ela, responde 404. Token comparado em tempo constante, fora da URL e do log, com limite de 5 tentativas por minuto por IP. O mesmo endpoint serve a um cron, se o plano da hospedagem tiver, como reforço: a restauração no acesso continua valendo sem ele. O cron roda `scripts/demo-restore.mjs` com o arquivo de variáveis do site (`node --env-file=...`), para o token ficar só na variável de ambiente (#316). Na hospedagem da demonstração, um cron de comando livre não recebe as variáveis do site; o que roda Node com esse arquivo recebe.
- **Pelo banco:** trocando por `{}` o valor da linha `demo.restored` de `app_settings`. A marca é conferida no máximo a cada minuto, sem reiniciar o site.

### 5. Atualização

Ao publicar uma versão, o `release.yml` grava os arquivos dela, com `demo/`, na branch `demo`. A hospedagem acompanha essa branch e publica sozinha. Nenhuma credencial da hospedagem fica no GitHub.

### 6. Fora do caminho do corretor

`demo/` não vai no ZIP da versão. `DEMO_MODE` e `DEMO_RESTORE_TOKEN` não entram no `.env.example`: uma variável nova ali cria a seção Configuração nas notas e tira todos os sites da atualização automática (*detalhe a confirmar*).

### 7. Piloto da busca por agentes: instalação separada (#296)

A [busca por agentes](adr-026-ofertas-a-agentes-por-marketplaces.md) precisa de uma instalação com ofertas fictícias conectada a um marketplace. **A demonstração não é essa instalação:** ela continua com o marketplace fechado, e nenhuma origem consegue autorização nela.

A verificação usa uma **instalação de teste comum**, sem `DEMO_MODE`, com banco, fotos e endereço próprios. Os dados vêm do mesmo pacote `demo/`, carregado uma única vez por `src/demo/pilot.ts`:

- só três ofertas ficam marcadas para marketplaces: a venda e o aluguel do "Apartamento de 2 quartos com varanda" e o aluguel do "Apartamento compacto de 1 quarto";
- o aluguel do apartamento de 2 quartos fica **oculto dos agentes**: vai no feed com `shareWithAgents: false`, para conferir que o marketplace respeita a marca;
- a carga só roda num site sem imóveis e não apaga nada. Depois dela, o site é uma instalação como outra qualquer: não há restauração, e conexões, revogações e escolhas do dono ficam como estão no reinício e na atualização.

Como é uma instalação comum, ela não tem a faixa de dados fictícios nem o `noindex` da demonstração, e os formulários do site gravam o que receberem. Cada descrição de imóvel diz que ele é fictício. O endereço não é divulgado, e o site sai do ar quando a verificação acabar (*detalhe a confirmar*). Passo a passo no [handbook de infra](../../architecture/handbook/handbook-infra.md#instalação-de-teste-com-marketplace-296).

---

## Alternativas consideradas

| Alternativa | Por que não |
| --- | --- |
| Painel fechado, só com a explicação (decisão da #58) | O corretor não via o painel, que é onde ele passa o dia. Trocado pela entrada por perfil na #224. |
| Painel só de leitura | O visitante não experimentaria cadastrar um imóvel nem responder um contato. O mantenedor preferiu salvar e restaurar a cada 2 horas. |
| Uma cópia da demonstração por visitante | Um banco por sessão não cabe na hospedagem compartilhada. |
| Publicar pela API da hospedagem a partir do GitHub Actions | O token dá acesso à conta inteira, inclusive aos outros sites. |
| Cron da hospedagem para restaurar, como mecanismo principal | Nem todo plano oferece, e o projeto já faz as tarefas periódicas no acesso. Um cron externo (agendamento do GitHub Actions) atrasa e é desligado sem atividade, e deixaria uma janela entre o prazo e a chamada. Fica como reforço opcional, pelo endpoint autenticado. |
| Conectar a própria demonstração a um marketplace (#296), liberando a autorização para uma origem configurada | Qualquer visitante entra no painel como dono, edita textos e cria ofertas, que nascem marcadas para marketplaces: o que ele escrevesse sairia no marketplace e nos agentes. Exigiria também abrir o servidor de autorização na demonstração e preservar a conexão na restauração. |
| Cópia estática das páginas | A busca não funcionaria, e o corretor não veria o produto real. |

---

## Consequências

- O código da demonstração vai em todas as instalações, desligado. A recusa de banco com conta real evita que ligá-lo por engano apague um site real.
- A superfície da demonstração cresce com o painel: toda rota de gravação nova precisa entrar numa das listas de `src/demo/policy.ts`, ou o teste falha; sem isso, ela fica fechada.
- Um visitante vê o que outro gravou até a próxima restauração. A faixa avisa, e as fotos enviadas são trocadas pelas de exemplo.
- As fotos acrescentam cerca de 12 MB ao repositório.
- Toda tabela nova precisa entrar na restauração. Um teste acusa a que faltar.
- Com o banco fora do ar, `/instalar` continua fechado na demonstração; o motivo vai para o log, com a mesma mensagem do instalador, sem credenciais.
- O domínio `imobiliariaaberta.com.br` passa a ser usado pela demonstração. A landing page e o assistente de instalação continuam no GitHub Pages.
- A primeira publicação depende de uma versão nova e de passos manuais na hospedagem e no DNS, descritos no [handbook de infra](../../architecture/handbook/handbook-infra.md#8-site-de-demonstração).
