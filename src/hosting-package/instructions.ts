import type { DatabaseEngine } from "./format.js";

/**
 * README.md que o exportador de referência põe no pacote (#459). A hospedagem
 * pode escrever o próprio, desde que diga o mesmo: o texto do exemplo publicado
 * em docs/api/hosting-package/examples/ sai daqui, e um teste confere.
 */
export function packageInstructions(version: string, engine: DatabaseEngine): string {
  const client = engine === "mariadb" ? "mariadb" : "mysql";
  return `# Pacote de mudança do site

Este pacote tem uma cópia completa do site: o banco (\`database.sql\`), as fotos e imagens (\`media/\`) e o \`manifest.json\`, que diz a versão, o banco de origem, as quantidades e a soma de cada arquivo.

**Ele tem dados de clientes** (contatos, visitas, proprietários e alertas). Guarde-o num lugar seguro e apague as cópias que não forem mais usadas.

- Versão oficial de referência: **${version}**. Instale essa versão ou uma mais nova: as migrações que faltam rodam quando o site inicia.
- Banco de origem: **${engine === "mariadb" ? "MariaDB" : "MySQL"}**. Use um banco da mesma família, vazio.
- A chave do site (\`AUTH_SECRET\`) não vem no pacote. Quem a recebeu à parte deve usá-la no site novo.

## Na instalação por Docker

Numa pasta nova, com o \`docker-compose.yml\` da versão ${version} ou mais nova e as variáveis do guia de instalação por Docker. Não abra o \`/instalar\`: os acessos vêm no pacote.${
    engine === "mariadb"
      ? `

O \`docker-compose.yml\` usa MySQL. Para este pacote, crie ao lado dele um \`docker-compose.override.yml\` com o MariaDB:

\`\`\`yaml
services:
  db:
    image: mariadb:11.4
    healthcheck:
      test: ["CMD-SHELL", "mariadb-admin ping -h 127.0.0.1 -u\\"$$MYSQL_USER\\" -p\\"$$MYSQL_PASSWORD\\" --silent"]
\`\`\``
      : ""
  }

1. Suba só o banco:

   \`\`\`sh
   docker compose up -d --wait db
   \`\`\`

2. Carregue o banco do pacote:

   \`\`\`sh
   docker compose exec -T db sh -c 'exec ${client} -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" "$MYSQL_DATABASE"' < database.sql
   \`\`\`

3. Suba o site e copie as mídias:

   \`\`\`sh
   docker compose up -d --wait
   tar -C media -cf - . | docker compose exec -T app tar -xf - -C /data/media
   \`\`\`

## Na hospedagem com Node.js gerenciado

1. Crie um banco vazio e importe o \`database.sql\` pela ferramenta de importação do painel.
2. Envie o conteúdo da pasta \`media/\` para a pasta das fotos, a mesma do \`MEDIA_DIR\`.
3. Publique a versão ${version} ou mais nova, com as variáveis do roteiro de instalação, e inicie o site.

## Temas de fora do projeto

Os temas que não vêm com o projeto, os da pasta de \`THEMES_DIR\`, **não vão neste pacote**: copie essa pasta à parte. Sem eles, o site novo abre do mesmo jeito, com os temas do projeto.

- **Docker:** no site antigo, \`docker compose exec -T app tar czf - -C /data/themes . > temas.tar.gz\`; no novo, depois de subir o site, \`docker compose exec -T app tar xzf - -C /data/themes < temas.tar.gz\`.
- **Hospedagem com Node.js gerenciado:** copie pelo gerenciador de arquivos para uma pasta ao lado da das fotos e ponha o caminho completo dela em \`THEMES_DIR\`.

## Entrar no site novo

- **Mesmo domínio:** a passkey continua valendo.
- **Domínio novo:** a passkey não vale no endereço novo. Gere um link de acesso de uso único, que vale por 15 minutos, e cadastre uma passkey nova em Minha conta:

  \`\`\`sh
  docker compose exec app node dist/auth/owner-link.js dono@exemplo.com.br
  \`\`\`

  Sem terminal na hospedagem, entre pelo link por e-mail, com o e-mail de envio configurado.

## Com uma chave nova

Se o site novo usa outro \`AUTH_SECRET\`, os dados continuam todos lá, mas o que foi cifrado ou assinado com a chave antiga precisa ser refeito:

- todos entram de novo no painel;
- a senha do e-mail de envio configurado pelo painel é digitada de novo (as variáveis \`SMTP_*\` não mudam);
- cada pessoa ativa de novo os avisos no celular;
- a chave do integrador de redes sociais é colada de novo no painel;
- o endereço do feed de cada portal muda e precisa ser trocado no portal;
- os marketplaces conectados continuam lendo o feed, mas o aviso de mudança e a situação da aprovação só voltam depois de conectar de novo;
- os endereços da agenda no celular e os links do relatório ao proprietário continuam valendo, mas o painel não consegue mostrá-los: gere outros para copiar;
- os links que já saíram por e-mail (descadastro de alertas e pedidos sobre dados pessoais) deixam de valer, e a pessoa usa o do próximo e-mail ou o formulário do site.
`;
}
