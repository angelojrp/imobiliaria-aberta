# Instalar com Docker num servidor próprio (VPS)

Este guia é para quem administra um servidor próprio (VPS) e quer instalar a Imobiliária Aberta com Docker Compose. É uma opção a mais, para quem tem conhecimento técnico. Para o corretor, o caminho recomendado continua sendo a hospedagem compartilhada, com o [assistente de instalação](https://angelojrp.github.io/imobiliaria-aberta/wizard/) ou o [roteiro de instalação](installation.md). A decisão está no [ADR-020](../adr/adr-020-instalacao-por-docker-compose.md).

O [`docker-compose.yml`](../../docker-compose.yml) da raiz do repositório funciona sozinho: você não precisa clonar o projeto nem montar a imagem. Ele sobe três serviços:

| Serviço | Imagem | O que faz |
| --- | --- | --- |
| `app` | `ghcr.io/angelojrp/imobiliaria-aberta`, com o número da versão | A aplicação. Roda sem root, aplica as migrações ao iniciar, guarda as fotos no volume `media` e lê os [temas de fora](#temas-de-fora-do-projeto) do volume `themes`. |
| `db` | `mysql:8.4` | O banco, no volume `db`. Não fica exposto à internet. |
| `proxy` | `caddy:2.10` | Recebe as portas 80 e 443, obtém e renova sozinho o certificado HTTPS do domínio e repassa à aplicação. |

Só o proxy publica portas, e só a 80 e a 443. Um quarto serviço, `scheduler`, é [opcional](#7-agende-as-tarefas-opcional) e vem desligado.

## Requisitos

- Servidor **amd64 ou arm64** com **Docker Engine** e o plugin **Compose v2** (`docker compose version`).
- Pelo menos **1 GB de RAM** (2 GB recomendados, por causa do MySQL) e **10 GB de disco** livres.
- Um **domínio** (ou subdomínio) cujo registro DNS (A e, se houver IPv6, AAAA) aponta para o IP do servidor.
- As portas **80 e 443** livres no servidor e abertas no firewall. A 80 é usada na emissão do certificado.
- Recomendado: uma caixa de e-mail com **SMTP autenticado** nas portas 465 ou 587, para o link de acesso e a recuperação por e-mail. Sem ela, o site funciona e o dono entra só com passkey.

## O que fica com quem administra o servidor

O projeto entrega a imagem e o arquivo do Compose. Ficam com você:

- as atualizações do sistema operacional e do Docker, e o firewall;
- o acesso ao servidor (SSH com chave, sem senha);
- o **backup** do banco, das fotos e dos temas, guardado fora do servidor (veja [Backup](#backup));
- o acompanhamento do espaço em disco e de que o site está no ar;
- a guarda do arquivo de variáveis, que tem os segredos do site.

## Instalar

### 1. Aponte o domínio

No painel do seu domínio, crie o registro A (e AAAA, se o servidor tiver IPv6) com o IP do servidor. Espere a propagação: `getent hosts imoveis.exemplo.com.br` no servidor deve mostrar o IP dele. Sem isso, o proxy não obtém o certificado, e a passkey só funciona com HTTPS.

### 2. Baixe o arquivo do Compose

```sh
mkdir -p /opt/imobiliaria-aberta && cd /opt/imobiliaria-aberta
curl -fsSLO https://raw.githubusercontent.com/angelojrp/imobiliaria-aberta/main/docker-compose.yml
```

O arquivo da `main` aponta para a versão publicada mais recente. Para uma versão específica, troque `main` pela tag (`v0.8.0`, por exemplo).

### 3. Defina as variáveis

Nenhuma variável tem valor padrão: sem elas, o Compose se recusa a subir. Crie o arquivo `.env` ao lado do `docker-compose.yml`:

```sh
cat > .env <<EOF
DOMAIN=imoveis.exemplo.com.br
AUTH_SECRET=$(openssl rand -hex 32)
INSTALL_CODE=$(openssl rand -hex 8)
DB_PASSWORD=$(openssl rand -hex 24)
EOF
chmod 600 .env
```

| Variável | O que é |
| --- | --- |
| `DOMAIN` | O domínio do site, sem `https://` e sem barra. Define o endereço público (`https://DOMAIN`), ao qual as passkeys ficam vinculadas, e o certificado do proxy. |
| `AUTH_SECRET` | Segredo das sessões e da cifra da senha do e-mail de envio, com pelo menos 32 caracteres aleatórios. Trocá-lo derruba as sessões e exige configurar de novo o e-mail de envio do painel. |
| `INSTALL_CODE` | Código que o `/instalar` pede para criar o primeiro dono, com pelo menos 12 caracteres. |
| `DB_PASSWORD` | Senha do usuário do banco. Use **só letras e números**: ela vai dentro do endereço de conexão, e símbolos o quebram. Defina antes do primeiro `up`: depois, o banco guarda a senha antiga. |

Se o painel do seu servidor tem uma tela própria para Docker Compose, cole nela o endereço do `docker-compose.yml` (ou o conteúdo dele) e preencha as mesmas quatro variáveis no formulário de variáveis, com valores gerados como acima.

Guarde uma cópia do `.env` num gerenciador de senhas. Para restaurar o site em outro servidor, você vai precisar do mesmo `AUTH_SECRET` e do mesmo `DOMAIN`.

As [variáveis opcionais](installation.md#variáveis-opcionais), como as da [entrada só pelo provedor de identidade](installation.md#entrada-só-pelo-provedor-de-identidade), não estão no `docker-compose.yml`. Para usá-las, crie ao lado dele um `docker-compose.override.yml`, que o Compose lê sozinho e que as atualizações não trocam:

```yaml
services:
  app:
    environment:
      IDENTITY_PROVIDER_URL: https://login.exemplo.test
```

O [prazo de guarda](privacy.md#mudar-o-prazo-de-guarda) dos contatos, das visitas e das procuras sem ficha também se muda aí, com `CONTACT_RETENTION_MONTHS: "12"`, por exemplo. Sem a variável, são 6 meses. O das fichas de cliente muda com `CUSTOMER_RETENTION_MONTHS`, e o padrão é 24 meses. Depois, rode `docker compose up -d`.

#### Mídias num serviço compatível com S3 (opcional)

Por padrão, as fotos ficam no volume `media`, que prende o site ao servidor. Para guardá-las num serviço compatível com S3, com bucket privado e uma chave só dele, acrescente ao `docker-compose.override.yml`:

```yaml
services:
  app:
    environment:
      MEDIA_STORAGE: s3
      S3_ENDPOINT: https://s3.exemplo.test
      S3_REGION: us-east-1
      S3_BUCKET: fotos-imobiliaria-exemplo
      S3_ACCESS_KEY_ID: ${S3_ACCESS_KEY_ID:?defina S3_ACCESS_KEY_ID}
      S3_SECRET_ACCESS_KEY: ${S3_SECRET_ACCESS_KEY:?defina S3_SECRET_ACCESS_KEY}
```

Ponha a chave e o segredo no `.env`, ao lado dos outros segredos. Os requisitos do serviço, o prefixo para dividir um bucket entre sites e a verificação do `/instalar` estão no [roteiro de instalação](installation.md#mídias-num-serviço-compatível-com-s3). Com o S3, o volume `media` fica vazio. Para levar as fotos que já estão no volume, use o comando de cópia do mesmo roteiro:

```sh
docker compose exec app node dist/media/copy.js disk s3
```

### 4. Suba o site

```sh
docker compose up -d
docker compose ps
```

O `app` fica `healthy` quando responde e alcança o banco, em até um minuto. O certificado sai na primeira visita ou logo depois da subida; acompanhe com `docker compose logs proxy`.

### 5. Crie o primeiro dono

Abra `https://imoveis.exemplo.com.br/instalar`. O instalador confere o ambiente, pede o `INSTALL_CODE` e cria o dono, que cadastra a passkey em seguida. É o mesmo instalador da hospedagem compartilhada ([roteiro de instalação](installation.md#7-crie-o-acesso-de-dono-e-a-identidade-do-site)).

O `INSTALL_CODE` pode continuar no `.env`: depois que o primeiro dono existe, o instalador não cria outro.

### 6. Configure o e-mail de envio

Na última etapa do instalador ou depois, em **Painel → Configurações → E-mails e avisos**, informe o servidor SMTP, a porta (465 ou 587), o usuário, a senha e o remetente. A configuração só passa a valer depois que um e-mail de teste chega ao dono. Muitos provedores de VPS bloqueiam a porta 25: use 465 ou 587 com autenticação.

### 7. Agende as tarefas (opcional)

Algumas tarefas, como o resumo semanal, só rodam quando alguém acessa o site. Para saírem na hora certa mesmo sem visitas, gere a chave em **Painel → Configurações → Tarefas agendadas** e ligue o serviço `scheduler`, que já está no `docker-compose.yml`, com duas linhas no `.env`:

```sh
COMPOSE_PROFILES=tarefas
TASKS_KEY=SUA-CHAVE
```

Depois, `docker compose up -d`. O serviço usa a mesma imagem do site e o chama a cada 5 minutos pela rede interna. Veja o [guia das tarefas agendadas](scheduled-tasks.md).

## Temas de fora do projeto

Os temas de fora do projeto ([ADR-030](../adr/adr-030-temas-do-site.md)) ficam no volume `themes`, montado em `/data/themes`, uma subpasta por tema. A imagem já define `THEMES_DIR=/data/themes`: não há variável para criar. O volume sobrevive às atualizações do site, e você administra o que está nele.

O caminho mais simples é o painel: em **Identidade do site**, **Instalar tema** recebe o ZIP, atualiza e remove ([guia](usar-um-tema.md)). Para impedir isso, ponha `THEMES_INSTALL: "false"` na seção `environment` do serviço `app`, no `docker-compose.override.yml`.

Para copiar um tema do servidor para o volume, ou para trocar os arquivos de um que já está lá:

```sh
cd /opt/imobiliaria-aberta
tar -C /caminho/dos/temas -cf - meu-tema | docker compose exec -T app tar -xf - -C /data/themes
```

Para conferir ou criar um tema, veja [Como criar um tema](criar-um-tema.md); para quem só vai usar um, [Usar um tema no site](usar-um-tema.md).

Depois, escolha o tema em **Painel → Configurações → Identidade do site**, na aba **Marca**. Ele aparece sem reiniciar; se não puder ser usado, a tela diz o motivo.

Os arquivos chegam ao volume como do usuário da aplicação, que os lê. Um arquivo apagado no servidor continua no volume: para tirar um tema, ou antes de copiar uma versão nova dele: `docker compose exec app rm -r /data/themes/meu-tema`.

## Atualizar

Quando há versão nova, o painel mostra o aviso **Versão nova disponível**, com o link para este guia e as notas de cada versão. Na instalação por Docker, o aviso não leva ao assistente de atualização, que é da hospedagem compartilhada.

1. **Leia as notas** de todas as versões entre a instalada e a nova. As seções **Migrações** e **Configuração** dizem se a versão muda o banco ou pede uma variável nova.
2. **Faça o backup** do banco, das fotos e dos temas ([Backup](#backup)). Com migração, o backup do banco é o único caminho de volta.
3. **Troque o arquivo do Compose** pelo da versão nova, mantendo o `.env`:

   ```sh
   cd /opt/imobiliaria-aberta
   cp docker-compose.yml docker-compose.yml.anterior
   curl -fsSLO https://raw.githubusercontent.com/angelojrp/imobiliaria-aberta/v0.8.0/docker-compose.yml
   ```

   Se a seção **Configuração** pedir uma variável nova, acrescente-a ao `.env` antes de subir.

   Troque mesmo o arquivo: é nele que está o volume `themes`, dos [temas de fora](#temas-de-fora-do-projeto). Com um arquivo anterior a esse volume, o site sobe sem erro, mas os temas ficam num volume sem nome, que um `docker compose down` deixa para trás.
4. **Suba a versão nova:**

   ```sh
   docker compose pull
   docker compose up -d
   docker compose ps
   ```

   As migrações rodam na inicialização. Os volumes do banco, das fotos, dos temas e dos certificados continuam.
5. **Confira** se o rodapé do painel mostra a versão nova e se o site abre.

Para pular versões, use direto o arquivo da versão mais nova: as migrações de todas as versões do meio rodam em ordem.

### Conferir a imagem (opcional)

Este passo não é necessário para instalar nem para atualizar. Nas versões **posteriores à 0.19.0**, a imagem leva um atestado de origem: ele mostra que ela saiu do processo de publicação deste repositório. Com o [GitHub CLI](https://cli.github.com) instalado e uma conta do GitHub (`gh auth login`), troque `X.Y.Z` pela versão, sem o `v`, e rode em qualquer computador:

```sh
gh attestation verify oci://ghcr.io/angelojrp/imobiliaria-aberta:X.Y.Z --repo angelojrp/imobiliaria-aberta --signer-workflow angelojrp/imobiliaria-aberta/.github/workflows/release.yml
```

A resposta `Verification succeeded!` confirma a origem e mostra o digest da imagem (`sha256:...`). O servidor baixou a mesma imagem se esse digest aparecer em `docker image inspect --format '{{.RepoDigests}}' ghcr.io/angelojrp/imobiliaria-aberta:X.Y.Z`. Se aparecer um erro numa versão que tem o atestado, não suba a imagem e avise pela [política de segurança](../../SECURITY.md).

## Voltar à versão anterior

- **Sem migração no intervalo:** volte o arquivo anterior e suba de novo.

  ```sh
  mv docker-compose.yml.anterior docker-compose.yml
  docker compose up -d
  ```

- **Com migração:** a versão anterior pode não entender o banco novo. Volte o arquivo anterior, restaure o banco do backup feito antes da atualização ([Restaurar](#restaurar)) e suba de novo.

Se a aplicação abrir em **modo de manutenção** depois de uma atualização (o site mostra "Site em manutenção" e o `app` fica `unhealthy`), uma migração falhou. Abra `/instalar`, que mostra o que corrigir, veja `docker compose logs app` e, se preciso, volte a versão como acima.

## Backup

Os dados ficam em quatro volumes: `db` (o banco), `media` (as fotos), `themes` (os [temas de fora](#temas-de-fora-do-projeto)) e `caddy-data` (os certificados, que o proxy obtém de novo se faltarem). Faça o backup do banco, das fotos e dos temas, e guarde-o **fora do servidor**:

```sh
cd /opt/imobiliaria-aberta
docker compose exec -T db sh -c \
  'exec mysqldump -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" --single-transaction --no-tablespaces "$MYSQL_DATABASE"' \
  > banco-$(date +%F).sql
docker compose exec -T app tar czf - -C /data/media . > fotos-$(date +%F).tar.gz
docker compose exec -T app tar czf - -C /data/themes . > temas-$(date +%F).tar.gz
```

Os três comandos rodam com o site no ar. Numa versão anterior à pasta dos temas, o terceiro falha, e não há temas para guardar. Com as mídias no S3, o segundo comando não leva nada (os temas continuam no volume `themes`): faça o backup delas no serviço (versionamento ou cópia do bucket) ou traga uma cópia para o servidor com `docker compose exec app node dist/media/copy.js s3 disk` antes do `tar`. Agende-os (com o `cron` do servidor, por exemplo) e copie os arquivos para outro lugar. O backup do servidor oferecido pelo provedor, quando existe, é um reforço: ele não substitui uma cópia que você consegue restaurar em outro servidor.

O `.env` não entra nesse backup. Guarde-o à parte, num gerenciador de senhas.

## Restaurar

Num servidor novo (ou no mesmo, depois de apagar os volumes), com o mesmo `docker-compose.yml` da versão do backup e o mesmo `.env`:

```sh
cd /opt/imobiliaria-aberta
# Só o banco, para restaurar antes de a aplicação criar as tabelas.
docker compose up -d --wait db
docker compose exec -T db sh -c 'exec mysql -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" "$MYSQL_DATABASE"' \
  < banco-AAAA-MM-DD.sql
docker compose up -d --wait
docker compose exec -T app tar xzf - -C /data/media < fotos-AAAA-MM-DD.tar.gz
docker compose exec -T app tar xzf - -C /data/themes < temas-AAAA-MM-DD.tar.gz
```

Aponte o domínio para o servidor novo antes de abrir o site: as passkeys continuam valendo porque ficam vinculadas ao domínio, e não ao servidor. Com outro `AUTH_SECRET`, todos precisam entrar de novo e o e-mail de envio do painel precisa ser configurado outra vez. Com outro domínio, o dono entra pelo [link de acesso gerado no servidor](#mudar-de-hospedagem).

O CI do projeto roda esses comandos de backup e restauração a cada mudança, numa instalação zerada ([`scripts/docker-smoke.sh`](../../scripts/docker-smoke.sh)).

## Mudar de hospedagem

Para levar o site inteiro a outro servidor ou a uma hospedagem que entrega o site pronto, gere o [pacote de mudança](../api/hosting-package/README.md): o banco completo, as fotos, o manifesto e as instruções num arquivo só. Baixe o script da versão instalada (ou de uma mais nova) e rode na pasta do `docker-compose.yml`:

```sh
cd /opt/imobiliaria-aberta
curl -fsSLO https://github.com/angelojrp/imobiliaria-aberta/releases/latest/download/hosting-package.sh
sh hosting-package.sh create pacote-$(date +%F).tar.gz
```

A aplicação para durante a cópia, por alguns segundos, e volta sozinha. Os temas de fora não vão no pacote: copie à parte o `temas-AAAA-MM-DD.tar.gz` do [backup](#backup). O pacote tem dados de clientes: guarde-o como o backup. Antes de levar, confira-o com `sh hosting-package.sh verify pacote-AAAA-MM-DD.tar.gz`, que sobe uma cópia do site com ele, sem saída para a internet, e grava o relatório em `relatorio-pacote/`.

No destino, siga o `README.md` do pacote. Se o endereço do site mudar, a passkey não vale mais: gere no servidor novo um link de acesso de uso único, que vale por 15 minutos, e cadastre uma passkey nova em **Segurança**:

```sh
docker compose exec app node dist/auth/owner-link.js dono@exemplo.com.br
```

O `AUTH_SECRET` não vai no pacote. Leve o do `.env` para manter o e-mail de envio do painel, os avisos no celular e os endereços dos feeds dos portais; com outro, o `README.md` do pacote diz o que refazer.

## Problemas comuns

| Sintoma | O que fazer |
| --- | --- |
| `required variable DOMAIN is missing` (ou outra variável) | Falta a variável no `.env` ou no formulário do painel. Veja [Defina as variáveis](#3-defina-as-variáveis). |
| O navegador avisa que o certificado não é válido | O domínio ainda não aponta para o servidor, ou a porta 80 está fechada. Veja `docker compose logs proxy`. |
| O `app` reinicia com erro de acesso ao banco | `DB_PASSWORD` mudou depois do primeiro `up` (o banco guarda a antiga) ou tem símbolos. Volte a senha antiga ou, numa instalação ainda sem dados, apague o volume com `docker compose down --volumes` e suba de novo. |
| "Site em manutenção" | O banco não respondeu ou uma migração falhou. Abra `/instalar` para o diagnóstico e veja `docker compose logs app`. |
| A passkey não aparece | O site precisa abrir por `https://` no mesmo domínio de `DOMAIN`. |

## Detalhes técnicos

- A imagem define `NODE_ENV=production`, `MEDIA_DIR=/data/media`, `THEMES_DIR=/data/themes` e `INSTALL_METHOD=docker`. Com `MEDIA_STORAGE=s3`, a pasta `/data/media` só é usada pelo comando de cópia. O último só identifica a forma de instalação: muda o link do aviso de versão nova e vai nas [estatísticas anônimas](privacy.md), se o dono escolher informá-las.
- O proxy descarta o `X-Forwarded-For` que vem de fora e informa à aplicação o IP de quem visita. Como só ele alcança a aplicação, o Compose define `TRUST_PROXY=uniquelocal` (endereços da rede interna).
- As demais variáveis da aplicação (as opcionais do [roteiro de instalação](installation.md#4-defina-as-variáveis-de-ambiente)) podem ser acrescentadas na seção `environment` do serviço `app`.
- A imagem é publicada a cada versão, para amd64 e arm64, depois de o CI subir este mesmo `docker-compose.yml` e conferir o HTTPS, o `/instalar`, os volumes e o backup.
