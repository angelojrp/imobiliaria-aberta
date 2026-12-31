# Pacote de mudança de hospedagem

Formato do pacote com que uma hospedagem entrega ao corretor o site **inteiro**, para ele levar a outra hospedagem ou a uma instalação oficial ([ADR-027](../../adr/adr-027-pacote-de-mudanca-de-hospedagem.md), #459). Quem gera o pacote é a hospedagem, a partir do banco e das mídias que ela já guarda. O projeto descreve o formato e oferece o [verificador](#verificador), que confere o pacote com a imagem oficial.

O documento normativo do `manifest.json` é o [JSON Schema](manifest-v1.schema.json), gerado de [`src/hosting-package/format.ts`](../../../src/hosting-package/format.ts) por `npm run hosting-package:schema`. Há um [exemplo fictício](examples/manifest.json) do manifesto e das instruções.

Não confunda com a [exportação do painel](../site-export/README.md) ([ADR-012](../../adr/adr-012-exportacao-e-importacao-dos-dados.md)), que continua como está: ela leva o catálogo em JSON, de uma instalação para outra, e deixa de fora os acessos e os dados pessoais de terceiros. O pacote de mudança é a cópia completa do banco.

## Partes

Um arquivo `.tar.gz` (ou `.tar`) com estes itens na raiz, e nada mais:

| Item | Conteúdo |
| --- | --- |
| `database.sql` | Cópia completa do banco, em SQL, com a estrutura de uma versão publicada do projeto e o registro das migrações. |
| `media/<chave>` | O arquivo original de cada mídia citada no banco, com o nome que o banco cita. |
| `manifest.json` | Versão oficial de referência, banco de origem, data, quantidades e a soma SHA-256 de cada arquivo. |
| `README.md` | Como subir o pacote numa instalação comum. |

Só arquivos comuns: nada de links simbólicos nem pastas além de `media/`.

## `database.sql`

- **Todas as tabelas, com todos os registros**, inclusive acessos, passkeys, sessões, contatos, fichas de cliente, visitas, proprietários, alertas e estatísticas.
- **A estrutura de uma versão publicada**, a indicada em `application.version`: as mesmas tabelas, colunas, índices e chaves estrangeiras que essa versão cria num banco vazio. Uma versão modificada pode ter mudado o código, mas o pacote segue a estrutura oficial: converter é obrigação de quem modificou.
- **O registro das migrações** (`__drizzle_migrations`) igual ao que a versão grava. É ele que faz a versão indicada, ou uma mais nova, aplicar só as migrações que faltam ao iniciar.
- **Nada do servidor:** sem `CREATE USER`, `GRANT`, `REVOKE`, `SET PASSWORD`, `DEFINER`, `CREATE DATABASE`, `USE` nem configuração global (`SET GLOBAL`, `GTID_PURGED`). Sem gatilhos, rotinas, eventos e visões, que a estrutura oficial não tem. O arquivo carrega num banco vazio, de qualquer nome, com um usuário comum.
- **Mesma família de banco:** o pacote sobe num banco da família de origem, MySQL 8.4 ou MariaDB 11.4 ou superior, os dois que o projeto aceita. A cópia do MySQL carrega também no MariaDB 11.4, mas a do MariaDB não carrega no MySQL (a colação padrão do MariaDB não existe no MySQL), e o verificador compara sempre dentro da mesma família.

Com MySQL, o comando que gera um arquivo assim é:

```sh
mysqldump --single-transaction --no-tablespaces --set-gtid-purged=OFF --skip-triggers \
  --hex-blob --default-character-set=utf8mb4 -u <usuário> -p <banco> > database.sql
```

Com MariaDB, `mariadb-dump` com as mesmas opções, menos `--set-gtid-purged`.

## O que não vai no pacote

A chave do site (`AUTH_SECRET`) e os temas de fora do projeto, os da pasta de `THEMES_DIR` ([ADR-030](../../adr/adr-030-temas-do-site.md)). Os dois são entregues à parte. Sem o tema, o site novo continua no ar, com os temas do projeto.

## `media/`

O arquivo original de cada mídia citada no banco, com o mesmo nome (`<uuid>.<jpg|png|webp>`):

| Onde o banco cita | Campo |
| --- | --- |
| Fotos dos imóveis | `property_photos.storage_key` |
| Fotos da equipe | `team_members.photo_key` |
| Logotipo, retrato, capa e foto do Sobre | `key` no JSON de `app_settings`, nas chaves `site.logo`, `site.portrait`, `site.cover` e `site.about_photo` |

As versões reduzidas (`<uuid>-<nome>.webp`) não vão: o site as gera de novo quando precisa. Com as mídias num serviço compatível com S3, a hospedagem copia os arquivos para a pasta do pacote.

## `manifest.json`

```json
{
  "format": "imobiliaria-aberta/hosting-package",
  "formatVersion": "1.0",
  "createdAt": "2026-12-21T14:30:00.000Z",
  "application": { "version": "0.16.0", "modified": false },
  "database": { "engine": "mysql", "version": "8.4.3" },
  "counts": {
    "tables": { "app_settings": 13, "contacts": 9, "properties": 16, "…": 0 },
    "media": 3
  },
  "files": [
    { "path": "README.md", "size": 3925, "sha256": "…" },
    { "path": "database.sql", "size": 1843210, "sha256": "…" },
    { "path": "media/033dd7db-1d16-4b40-b8eb-c2f0678f25a7.webp", "size": 81234, "sha256": "…" }
  ]
}
```

| Campo | Significado |
| --- | --- |
| `format`, `formatVersion` | `imobiliaria-aberta/hosting-package`, versão `MAJOR.MINOR`. Um campo novo e opcional sobe o MINOR; o verificador aceita qualquer MINOR do seu MAJOR. |
| `createdAt` | Momento da cópia do banco, em ISO 8601 com fuso. |
| `application.version` | Versão oficial publicada (`X.Y.Z`) cuja estrutura o banco segue. |
| `application.modified`, `application.changes` | Se a hospedagem roda uma versão modificada e, nesse caso, o que ela muda, em termos simples. |
| `database.engine`, `database.version` | `mysql` ou `mariadb` e a versão do servidor de origem (`SELECT VERSION()`). |
| `counts.tables` | Quantidade de registros de **cada** tabela no momento da cópia. |
| `counts.media` | Quantidade de arquivos em `media/`. |
| `files` | Todos os arquivos do pacote, menos o próprio manifesto, com o tamanho em bytes e a soma SHA-256 em hexadecimal. |

## `README.md`

Diz, em português e sem jargão, como subir o pacote numa instalação comum: na instalação oficial por Docker e numa hospedagem com Node.js gerenciado, como entrar no site novo e o que muda com uma chave nova. O [exemplo](examples/README.md) é o texto que o exportador de referência escreve, e a hospedagem pode usá-lo como está.

## Acesso ao site novo

- **Mesmo domínio:** as passkeys continuam valendo, porque ficam presas ao domínio do `BASE_URL`.
- **Domínio novo:** o dono gera no servidor um link de acesso de uso único, que vale por 15 minutos, e cadastra uma passkey nova em **Segurança** ([ADR-003](../../adr/adr-003-autenticacao-do-painel.md#revisão-de-2026-12-21)):

  ```sh
  docker compose exec app node dist/auth/owner-link.js dono@exemplo.com.br
  ```

  Sem terminal na hospedagem, o dono entra pelo link por e-mail, com o e-mail de envio configurado.

## A chave do site

O pacote **nunca** leva o `AUTH_SECRET`. A hospedagem o mostra à parte, na mesma tela da exportação, para quem quiser manter tudo funcionando como estava. Com uma chave nova, os dados continuam todos lá, mas o que foi cifrado ou assinado com a antiga precisa ser refeito (a lista está no [`README.md` do exemplo](examples/README.md#com-uma-chave-nova)):

| O que muda | Por quê |
| --- | --- |
| Todos entram de novo no painel | As sessões são assinadas com a chave. |
| Senha do e-mail de envio configurado pelo painel | Cifrada com a chave; as variáveis `SMTP_*` não mudam. |
| Avisos no celular | O par de chaves de envio é cifrado com a chave e gerado de novo ([ADR-022](../../adr/adr-022-avisos-no-celular.md)). |
| Chave do integrador de redes sociais | Cifrada com a chave; o dono a cola de novo no painel ([ADR-028](../../adr/adr-028-postagem-nas-redes-por-integrador.md)). |
| Endereço do feed de cada portal | É assinado com a chave e muda. |
| Aviso de mudança e situação da aprovação nos marketplaces | O token da conexão é cifrado com a chave; o feed continua sendo lido. |
| Endereço da agenda e links do relatório ao proprietário | Continuam valendo, mas o painel não consegue mostrá-los de novo. |
| Links já enviados por e-mail | São assinados com a chave e deixam de valer. |

## Entrega ao corretor

O pacote tem dados de clientes. Na hospedagem:

- o download fica no painel do cliente, sem chamado e sem custo;
- pede uma nova autenticação antes de começar;
- sai por um link que expira e não é enviado por e-mail com o arquivo anexado;
- continua disponível depois do cancelamento da conta, por um prazo publicado.

## Verificador

Um comando confere o pacote com a imagem oficial, numa rede interna sem saída para a internet: nenhum e-mail, aviso ou estatística sai do site de teste. Precisa de Docker.

```sh
curl -fsSLO https://github.com/angelojrp/imobiliaria-aberta/releases/latest/download/hosting-package.sh
sh hosting-package.sh verify pacote.tar.gz
```

| Etapa | O que confere |
| --- | --- |
| Manifesto e arquivos | Manifesto no formato, cada arquivo com o tamanho e a soma do manifesto, nada a mais nem a menos, as partes obrigatórias e os comandos proibidos no SQL. |
| Carga do banco | O `database.sql` carrega num banco vazio da mesma família, com um usuário sem privilégios de administrador. |
| Estrutura do banco e migrações | Tabelas, colunas, índices, chaves estrangeiras e registro das migrações iguais aos da versão indicada, que monta a própria estrutura num banco vazio ao lado. |
| Quantidades | Cada tabela com o número de registros do manifesto, e nenhuma sem número. |
| Mídias citadas | Toda mídia citada no banco está em `media/`. |
| Site no ar com o pacote | A imagem oficial sobe com o pacote e uma chave nova, aplica as migrações que faltam e mostra a página inicial, os imóveis publicados e as fotos deles. |
| Comparação com a origem | Com `--origin`, cada registro do banco carregado é comparado com o retrato da origem. |

O resultado fica em `relatorio-pacote/`: `report.md` e `report.json`, com a data, as versões e o que faltou ou mudou, e `fingerprint.json`, o retrato do banco carregado. **Nenhum dos três leva o valor de um campo**: só nomes de tabelas e colunas, quantidades, chaves primárias que são identificadores (as outras aparecem como o começo de uma soma) e chaves das mídias. Podem ser publicados.

Outras opções:

| Opção | Uso |
| --- | --- |
| `--image <imagem>` | Versão em que o site sobe, igual ou mais nova que a de referência (padrão: a do verificador). |
| `--reference <imagem>` | Imagem da versão de referência (padrão: a publicada com a versão do manifesto). |
| `--db-image <imagem>` | Banco da verificação (padrão: `mysql:8.4` ou `mariadb:11.4`, conforme o manifesto). |
| `--origin <retrato>` | `fingerprint.json` da origem, para comparar registro a registro. |
| `--report <pasta>` | Onde gravar o relatório. |

`sh hosting-package.sh compare a.json b.json` compara dois retratos, e `sh hosting-package.sh create pacote.tar.gz`, na pasta do `docker-compose.yml` de uma [instalação oficial por Docker](../../guides/docker.md#mudar-de-hospedagem), gera o pacote dela. Esse exportador de referência serve à instalação oficial e ao CI; a hospedagem pode se basear nele, mas a exportação do ambiente dela é dela ([ADR-027](../../adr/adr-027-pacote-de-mudanca-de-hospedagem.md#4-o-projeto-não-mantém-exportadores)).

A cada versão, o CI gera o pacote da imagem oficial com dados fictícios, em MySQL e em MariaDB, confere que ele passa e que um pacote com uma foto, um registro ou uma tabela a menos é reprovado com a indicação do que faltou ([`scripts/hosting-package-smoke.sh`](../../../scripts/hosting-package-smoke.sh)). O pacote de exemplo e o relatório dele vão anexados à release.

A homologação das hospedagens, que usa este verificador, está em [Pacote de mudança e homologação](../../guides/hosting-package.md).
