# Manter uma versão própria

Este guia é para quem quer adaptar a Imobiliária Aberta ao próprio negócio, com ou sem um agente de IA. Ele ajuda a decidir se uma versão própria é mesmo necessária e mostra como criá-la, atualizá-la e publicá-la sem perder dados.

A maioria das pessoas não precisa de uma versão própria. Comece por [Decida primeiro](#decida-primeiro).

## Decida primeiro

Para cada coisa que você quer de diferente, pare no primeiro caminho que resolver:

1. **Já existe, basta configurar.** Procure no painel, no [MVP](../product/mvp.md) e nos [guias](../../README.md). Instale a versão oficial pelo [roteiro de instalação](installation.md).
2. **É só visual: um tema resolve.** Um [tema](criar-um-tema.md) muda cores, letras, imagens e o CSS do site, num repositório próprio e sem mexer no código do projeto.
3. **Uma integração que já existe resolve.** Veja [o que dá para conectar hoje](../api/integrations/README.md#o-que-dá-para-conectar-hoje). O seu programa conversa com o site e continua separado dele.
4. **Serve a outras imobiliárias: sugira ao projeto.** Abra uma [sugestão](../../CONTRIBUTING.md#2-avise-de-um-erro-ou-sugira-uma-melhoria) ou [envie o código](../../CONTRIBUTING.md#para-quem-desenvolve). Se entrar, a manutenção passa a ser do projeto.
5. **É só do seu negócio: pede uma versão própria.** Siga este guia.

Se nenhum pedido chegou ao item 5, use a versão oficial.

## O que passa a ser seu

- **Juntar as versões novas** do projeto com as suas mudanças e resolver os conflitos.
- **Aplicar as correções de segurança.** Só a versão oficial mais recente recebe correções. Até você juntar e publicar, o seu site continua com a falha.
- **Testar** o que você mudou e o que veio do projeto.
- **Publicar**, com backup antes, e voltar atrás se der errado.

Se ninguém vai cuidar disso daqui a um ano, prefira um dos quatro primeiros caminhos.

## Fork ou repositório privado

| | Fork | Repositório privado |
| --- | --- | --- |
| Quem vê o código | **Todo mundo.** O fork de um repositório público é público, e isso não muda nas configurações dele | Só quem você convidar |
| Onde fica | Em outra conta ou organização, diferente da dona do original | Em qualquer conta |
| Ligação com o projeto no GitHub | Mostra que veio do projeto e oferece **Sync fork** | Nenhuma: a ligação fica só no Git do seu computador |
| Como junta as versões oficiais | `git merge` da tag da versão | O mesmo |

Em qualquer um dos dois, não grave senhas, chaves nem dados de clientes. No fork, o que você envia pode continuar acessível mesmo depois de apagado.

### Criar a cópia

Você precisa de Git, Docker com Compose v2 e `make`. Os comandos são de um terminal do Linux ou do macOS. Nos exemplos, a conta é `minha-conta`, a branch de trabalho é `minha-versao`, e a versão oficial é a `v0.19.0`: use a [mais recente](https://github.com/angelojrp/imobiliaria-aberta/releases/latest).

**Com fork:**

1. Na [página do projeto](https://github.com/angelojrp/imobiliaria-aberta), clique em **Fork** e **desmarque** a opção de copiar só a branch padrão. Ela deixaria de fora a `main`, que tem as versões publicadas.
2. Baixe o fork e ligue-o ao projeto oficial:

   ```sh
   git clone https://github.com/minha-conta/imobiliaria-aberta.git
   cd imobiliaria-aberta
   git remote add oficial https://github.com/angelojrp/imobiliaria-aberta.git
   ```

**Com repositório privado:**

1. Crie um repositório **privado e vazio**, sem README nem licença. Em **Settings → Actions → General**, desative as Actions antes do primeiro envio ([por quê](#actions-do-github)).
2. Baixe o projeto oficial e troque os endereços:

   ```sh
   git clone https://github.com/angelojrp/imobiliaria-aberta.git minha-imobiliaria
   cd minha-imobiliaria
   git remote rename origin oficial
   git remote add origin https://github.com/minha-conta/minha-imobiliaria.git
   ```

**Nos dois casos,** crie a sua branch a partir de uma versão publicada e envie:

```sh
git fetch oficial --tags
git switch --no-track -c minha-versao v0.19.0
git push -u origin minha-versao
git push origin oficial/main:refs/heads/main
```

- **`minha-versao`** é a sua: é dela que o site é publicado. Nas configurações do repositório, faça dela a branch padrão.
- **`main`** é uma cópia da oficial. Não faça commits nela: assim, `git diff main minha-versao` ajuda a ver o que você mudou.
- Não parta da `develop`: ela tem trabalho ainda não publicado, que pode mudar.

Ao abrir um *pull request* a partir de um fork, o GitHub sugere como destino o projeto oficial. Confira o destino e troque-o pelo seu repositório.

Por fim, confira se tudo passa **antes** de mudar qualquer coisa:

```sh
make env
make verify
```

### Actions do GitHub

O projeto traz automações que são dele. Com as Actions ligadas, um envio à `main` pode abrir um pedido de versão nova (`release`) ou tentar publicar a página do projeto (`wizard`). No fork, elas vêm desligadas até você ligá-las; no repositório privado, vêm ligadas.

Para usar só os testes automáticos (`CI`), ligue as Actions e, na aba **Actions**, abra `release` e `wizard` e escolha **Disable workflow** em cada uma. Num repositório privado, os testes consomem os minutos do seu plano.

## Trabalhar com um agente de IA

As regras do projeto para quem programa, pessoa ou agente, estão no [`AGENTS.md`](../../AGENTS.md). As ferramentas abaixo o leem sozinhas quando são abertas **na pasta do repositório**. Estão em ordem alfabética, sem recomendação, e você pode usar outra ou nenhuma. Elas são de terceiros e recebem o que você mostrar a elas.

### Claude Code

- **Conferência no sistema:** em 2027-01-02, na versão 0.19.0, com o Claude Code 2.1.358.
- **Custo:** pode ser cobrado pelo serviço, não pelo projeto.
- **Como lê:** abre o `AGENTS.md` direto, a partir da versão 2.1.277, se não houver um `CLAUDE.md` na pasta ou acima dela. Ao abrir a pasta pela primeira vez, confirme que confia nela: sem isso, o arquivo não é carregado.
- **Se você criar um `CLAUDE.md`,** ou usar uma versão anterior, ponha nele uma linha com `@AGENTS.md`. Sem ela, só o `CLAUDE.md` é lido.
- **Como conferir:** digite `/context all` e procure o `AGENTS.md` em **Memory files**.

Detalhes na [documentação da ferramenta](https://code.claude.com/docs/en/memory).

### Codex

- **Conferência no sistema:** pendente.
- **Custo:** pode ser cobrado pelo serviço, não pelo projeto.
- **Como lê:** junta o `AGENTS.md` da raiz do repositório com os das pastas até aquela em que foi aberto. Um `AGENTS.override.md` na mesma pasta toma o lugar do `AGENTS.md`.
- **Como conferir:** rode `codex debug prompt-input "teste"` na pasta e procure o texto do `AGENTS.md` na saída.

Detalhes na [documentação da ferramenta](https://developers.openai.com/codex/guides/agents-md).

### O que pedir

Diga ao agente que você **mantém uma versão própria** e peça que ele siga este guia. Peça uma mudança pequena por vez, com teste, e não aceite que ele enfraqueça o login, as permissões, a privacidade ou os testes para uma mudança passar. Use só dados fictícios.

Regras que são só suas ficam melhor num arquivo à parte, citado numa linha no fim do `AGENTS.md`: o arquivo do projeto muda a cada versão, e uma linha é fácil de juntar.

## Mudar o código

- **Prefira arquivos novos.** Cada linha mudada num arquivo do projeto pode virar conflito na próxima versão.
- **Siga o [handbook](../../architecture/handbook/README.md)** do que vai mexer e escreva testes para o que é seu.
- **Não mude a versão** do `package.json`. O painel compara esse número com as versões oficiais para avisar quando há uma nova.
- Rode `make verify` antes de cada commit na `minha-versao`.

### Mudar o banco

Siga esta seção à risca. O migrador compara só a **data** de cada migração (o campo `when` de `drizzle/meta/_journal.json`) com a da última aplicada. Uma migração com data anterior é **pulada sem erro**, e a tela não avisa. Se a sua migração levar a data de hoje e a próxima versão oficial trouxer uma criada na semana passada, a oficial não roda.

A regra que evita isso: **a migração própria recebe a data da migração anterior da lista, mais 1**. Assim, toda migração oficial que vier depois tem data maior.

**Uma vez só,** prepare um arquivo para as suas tabelas:

1. Crie `src/db/propria.ts` e declare nele as suas tabelas, com nomes que comecem por `propria_`. Evite mudar as tabelas do projeto: se precisar guardar mais um dado do imóvel, crie uma tabela sua ligada a ele.
2. Em `drizzle.config.ts`, troque a linha do `schema`:

   ```ts
   schema: ["./src/db/schema.ts", "./src/db/propria.ts"],
   ```

**A cada migração própria:**

1. Gere-a com um nome que comece por `propria_`:

   ```sh
   export HOST_UID=$(id -u) HOST_GID=$(id -g)
   docker compose -f compose.dev.yaml run --rm --no-deps app npm run db:generate -- --name propria_plantoes
   ```

   Aparecem `drizzle/NNNN_propria_plantoes.sql`, `drizzle/meta/NNNN_snapshot.json` e um item no fim de `drizzle/meta/_journal.json`.
2. Renomeie o retrato do banco para `9999_snapshot.json`, trocando o anterior, se houver. O nome não colide com os oficiais, e o gerador usa sempre o último da pasta:

   ```sh
   mv drizzle/meta/NNNN_snapshot.json drizzle/meta/9999_snapshot.json
   ```

3. No `_journal.json`, troque o `when` do item novo pelo `when` do item de cima **mais 1**:

   ```json
   {
     "idx": 62,
     "version": "5",
     "when": 1798384839897,
     "tag": "0062_preco_sob_consulta",
     "breakpoints": true
   },
   {
     "idx": 63,
     "version": "5",
     "when": 1798384839898,
     "tag": "0063_propria_plantoes",
     "breakpoints": true
   }
   ```

4. Leia o SQL gerado, rode `make migrate` e [confira o banco](#conferir-se-todas-foram-aplicadas).

Depois que uma migração própria rodou num site de verdade, não mude mais o SQL nem o `when` dela. Crie outra.

**Migração própria que ainda não foi publicada:** se, antes de publicá-la, você juntar uma versão oficial com migrações, ponha o item dela de volta no fim da lista, com o `when` do anterior mais 1. Isso também vale para uma migração feita numa branch separada. Sem isso, um site que já recebeu as oficiais pula a sua. No banco local que já a aplicou, rode `make clean` (apaga o banco local) e `make migrate`.

## Juntar uma versão oficial nova

O painel do seu site continua avisando quando sai uma versão oficial. Para receber o aviso também por e-mail, use **Watch → Custom → Releases** na página do projeto. Com **correção de segurança**, junte o quanto antes.

1. Leia as notas de todas as versões do intervalo, com atenção às seções **Migrações** e **Configuração**.
2. Junte a tag da versão:

   ```sh
   git fetch oficial --tags
   git switch minha-versao
   git merge v0.20.0
   ```

3. Resolva os conflitos. O de `drizzle/meta/_journal.json` é esperado quando você tem migrações próprias: **não o edite à mão**, siga a próxima seção.
4. Rode `make verify` e conclua com `git commit`.
5. Atualize a cópia da oficial: `git push origin oficial/main:refs/heads/main`.
6. [Ensaie e publique](#publicar).

Para desistir no meio, `git merge --abort`.

### Juntar as migrações

Só para quem tem migrações próprias.

1. Com o conflito aberto, una as duas listas pela data:

   ```sh
   export HOST_UID=$(id -u) HOST_GID=$(id -g)
   git show :2:drizzle/meta/_journal.json > proprias.json
   git show :3:drizzle/meta/_journal.json > oficiais.json
   docker compose -f compose.dev.yaml run --rm --no-deps -T app node -e '
     const fs = require("fs");
     const ler = (arquivo) => JSON.parse(fs.readFileSync(arquivo, "utf8"));
     const lista = ler("oficiais.json");
     const oficiais = new Set(lista.entries.map((item) => item.tag));
     lista.entries.push(...ler("proprias.json").entries.filter((item) => !oficiais.has(item.tag)));
     lista.entries.sort((a, b) => a.when - b.when);
     fs.writeFileSync("drizzle/meta/_journal.json", JSON.stringify(lista, null, 2));
   '
   rm proprias.json oficiais.json
   git add drizzle/meta/_journal.json
   ```

   Se o Git juntou esse arquivo sem conflito, pule esta etapa.
2. Resolva os outros conflitos e rode `make install`.
3. Refaça o retrato do banco, que ainda não conhece as mudanças oficiais. O gerador cria uma migração de descarte, e só o retrato dela interessa:

   ```sh
   rm drizzle/meta/9999_snapshot.json
   docker compose -f compose.dev.yaml run --rm --no-deps app npm run db:generate -- --name descarte
   cat drizzle/*_descarte.sql
   ```

   O SQL deve ter **só as suas tabelas e colunas**, todas de uma vez. Se aparecer algo do projeto, algum conflito do código foi resolvido errado: corrija antes de seguir. Depois, guarde o retrato e descarte o resto:

   ```sh
   numero=$(basename drizzle/*_descarte.sql _descarte.sql)
   mv "drizzle/meta/${numero}_snapshot.json" drizzle/meta/9999_snapshot.json
   rm drizzle/*_descarte.sql
   git restore drizzle/meta/_journal.json
   ```

4. Rode `make migrate` e confira o banco.

### Conferir se todas foram aplicadas

A mensagem "Migrações aplicadas" aparece mesmo quando uma foi pulada. Compare a lista com o banco. No ambiente local:

```sh
docker compose -f compose.dev.yaml run --rm -T app node -e '
  const { entries } = require("./drizzle/meta/_journal.json");
  require("mysql2/promise").createConnection(process.env.DATABASE_URL).then(async (banco) => {
    const [linhas] = await banco.query("SELECT created_at FROM __drizzle_migrations");
    const aplicadas = new Set(linhas.map((linha) => Number(linha.created_at)));
    const faltam = entries.filter((item) => !aplicadas.has(item.when)).map((item) => item.tag);
    console.log(faltam.length ? "FALTAM: " + faltam.join(", ") : entries.length + " de " + entries.length + " aplicadas");
    await banco.end();
  });
'
```

No servidor com Docker, o mesmo comando começa por `docker compose exec -T app node -e '`. Na hospedagem compartilhada, rode no gerenciador do banco `SELECT COUNT(*) FROM __drizzle_migrations;` e compare com o número de itens do arquivo publicado (`grep -c '"tag"' drizzle/meta/_journal.json`).

### Se uma migração foi pulada

Acontece com quem publicou uma migração própria com a data do dia. Faça o backup do banco e pare o site antes de mexer.

- **Nenhuma migração oficial mais nova que a sua foi aplicada depois:** corrija a data da sua no `_journal.json` (a do item anterior mais 1, na posição certa da lista) e no banco, com os números do seu caso. Depois, inicie o site: as que faltam rodam.

  ```sql
  UPDATE __drizzle_migrations SET created_at = 1798384839898 WHERE created_at = 1798901458524;
  ```

- **Nos outros casos,** restaure o backup de antes da atualização, corrija as datas nos dois lugares e atualize de novo.

Ensaie numa cópia do banco antes de fazer no site.

## Publicar

**Ensaie antes.** Restaure um backup do site num ambiente de teste, publique ali a versão nova e [confira as migrações](#conferir-se-todas-foram-aplicadas). Só assim você vê o que acontece com o banco que já existe. O backup tem dados de clientes: cuide da cópia como do site e apague-a no fim.

**Faça o backup** do banco, das fotos e dos temas antes de publicar, como no [roteiro de atualização](updating.md#antes-de-atualizar) ou no [guia do VPS](docker.md#backup). Quando a versão tem migração, ele é o único caminho de volta.

Daqui em diante, **nada do que atualiza a versão oficial serve para o seu site**: trocaria o seu código pelo do projeto.

| Onde | O que não usar | O que usar |
| --- | --- | --- |
| Hospedagem, por Git | O repositório oficial e a sua branch `main` | O seu repositório, branch `minha-versao` |
| Hospedagem, por ZIP | O `imobiliaria-aberta-vX.Y.Z.zip` da página de versões e o assistente de instalação, inclusive **Atualizar com o assistente** | O ZIP que você gera |
| Servidor com Docker | A imagem `ghcr.io/angelojrp/imobiliaria-aberta`, que está no `docker-compose.yml` | A sua imagem, no `docker-compose.override.yml` |

### Na hospedagem compartilhada

Crie a variável `UPDATE_WIZARD_URL` **vazia** e reinicie a aplicação. O aviso de versão nova continua, sem o link do assistente. As instruções do aviso são para a versão oficial: siga este guia no lugar delas.

- **Por Git:** aponte a aplicação para o seu repositório e a branch `minha-versao`. Se for privado, a hospedagem precisa de permissão para lê-lo. Com a implantação automática ligada, todo envio a essa branch publica: faça o backup antes do envio.
- **Por ZIP:** gere o arquivo da sua branch. O comando também confere se ele instala e compila. Ele precisa de `jq` e `unzip`.

  ```sh
  sh scripts/release-zip.sh minha-versao ../publicar
  ```

  Envie `../publicar/imobiliaria-aberta-minha-versao.zip` como no [roteiro de atualização](updating.md#atualizar-por-zip), com as mesmas opções.

### No servidor com Docker

1. Monte a sua imagem, com um nome seu e uma etiqueta nova a cada publicação, e envie-a ao servidor:

   ```sh
   docker build --platform linux/amd64 -t minha-imobiliaria:2027-01-02 .
   docker save minha-imobiliaria:2027-01-02 | gzip | ssh usuario@servidor 'gunzip | docker load'
   ```

   Num servidor arm64, troque a plataforma. Se preferir um registro de imagens, use um privado quando o código for privado.
2. No servidor, crie o `docker-compose.override.yml` ao lado do `docker-compose.yml`, ou acrescente a ele:

   ```yaml
   services:
     app:
       image: minha-imobiliaria:2027-01-02
       pull_policy: never
     scheduler:
       image: minha-imobiliaria:2027-01-02
       pull_policy: never
   ```

   Com um registro de imagens, tire as linhas `pull_policy`.
3. Confira qual imagem vai subir e suba:

   ```sh
   docker compose --profile tarefas config --images
   docker compose up -d
   docker compose ps
   ```

   A lista não pode ter `ghcr.io/angelojrp/imobiliaria-aberta`.

O Compose lê o `docker-compose.override.yml` sozinho, e ele vale sobre o `docker-compose.yml`. Por isso, você pode trocar o `docker-compose.yml` pelo de uma versão oficial nova sem perder a sua imagem. Não apague o arquivo de ajustes: sem ele, o próximo `up` volta à imagem oficial.

### Depois de publicar

Abra o site, entre no painel e veja no rodapé a versão oficial em que a sua se baseia. [Confira as migrações](#conferir-se-todas-foram-aplicadas) e o que você mudou.

**Para voltar,** publique o commit ou a imagem anterior. Se a versão nova aplicou migrações, próprias ou oficiais, restaure também o backup do banco.

## Licença e marca

Este resumo não substitui a leitura da [licença](../../LICENSE) nem a orientação de um advogado.

- **Você pode** usar, mudar e vender a sua versão, e manter o código fechado. A [Apache 2.0](../../LICENSE) não obriga a publicar as suas mudanças.
- **Ao entregar o código ou a imagem a outra pessoa,** mantenha o `LICENSE`, o [`NOTICE`](../../NOTICE) e os avisos de direitos autorais, e indique os arquivos que você mudou. Não os tire do repositório, mesmo que hoje só você use.
- **A licença não dá direito à marca.** Dê outro nome à sua versão e não use o nome nem o logo da Imobiliária Aberta como se fossem seus ou como se o projeto respondesse por ela. Dizer que ela é "baseada na Imobiliária Aberta" é correto.
- **O selo do rodapé** ("Feito com Imobiliária Aberta") continua verdadeiro e pode ficar como está.
- **Bibliotecas novas** têm licença própria. O `make license-check` recusa as incompatíveis.

As [estatísticas anônimas](privacy.md#estatísticas-anônimas-da-instalação) e os outros serviços do projeto continuam valendo na sua versão, com as mesmas escolhas do dono. A página [O que a instalação busca e envia](privacy.md) mostra como desligar cada um.

Achou uma falha de segurança que também existe na versão oficial? [Relate em particular](../../SECURITY.md), mesmo que já tenha corrigido na sua.
