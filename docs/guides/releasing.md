# Como publicar uma versão

Este guia é para quem mantém o projeto. O projeto segue [SemVer](https://semver.org/lang/pt-BR/), e ninguém escolhe a versão à mão: ela sai dos commits, pelo [release-please](https://github.com/googleapis/release-please). O painel de cada site instalado avisa sobre versões novas a partir das versões (releases) publicadas no repositório.

## Padrão dos commits

Os commits e os títulos de PR seguem os [commits convencionais](https://www.conventionalcommits.org/pt-br/), em português, com a descrição em minúsculas e sem ponto final:

```text
feat: busca por bairro no catálogo
fix(security): escapa o nome do site no título da página
feat(config)!: troca SMTP_SECURE por SMTP_PORT
```

| Tipo | Efeito na versão (antes da 1.0) |
| --- | --- |
| `feat` | menor: 0.1.0 → 0.2.0 |
| `fix`, `perf` | correção: 0.1.0 → 0.1.1 |
| `feat!` ou rodapé `BREAKING CHANGE:` | menor (`bump-minor-pre-major`); maior só depois da 1.0 |
| `refactor`, `docs`, `test`, `build`, `ci`, `style`, `chore`, `revert` | nenhum |

Três escopos viram seções próprias nas notas da versão:

| Escopo | Seção | Quando usar |
| --- | --- | --- |
| `security` | Segurança | Correção de falha de segurança. **O título da seção faz o painel mostrar o aviso como atualização de segurança.** |
| `db` | Migrações | Mudança no banco que o corretor precisa conhecer. |
| `config` | Configuração | Variável alterada ou mudança que o corretor precisa conhecer. As novas e as removidas entram sozinhas. |

Uma quarta seção, **Contrato do tema**, não depende de escopo: entra sozinha quando [`config/theme-contract.json`](../../config/theme-contract.json) muda de versão ou ganha um item, para quem faz temas saber ([ADR-030 §5](../adr/adr-030-temas-do-site.md#5-contrato-versionado-e-compatibilidade)).

Os demais escopos são livres. O workflow [`commits.yml`](../../.github/workflows/commits.yml) confere, em cada PR, os commits que não são merge e o título, que vira o commit num merge por *squash*. Os PRs de épico (`wip/*` → `develop`) e os da `develop` para a `main` entram por **merge commit**, que preserva os commits de cada issue. Nunca use *squash* neles. Nesses PRs, só os commits são conferidos. Para conferir antes de abrir o PR, rode `make commit-check` (por padrão, os commits de `origin/develop..HEAD`).

## Fluxo da release

1. O trabalho entra na `develop` e, quando é hora de publicar, a `develop` é mesclada na `main` por PR, com merge commit.
2. A cada push na `main`, o workflow [`release.yml`](../../.github/workflows/release.yml) abre ou atualiza o **PR de release**. Ele traz a versão nova no `package.json`, no `package-lock.json`, no `.release-please-manifest.json` e na imagem do `docker-compose.yml`, mais a entrada nova do `CHANGELOG.md`.
3. Mesclar o PR de release cria a tag `vX.Y.Z` e a GitHub Release em rascunho. Os jobs seguintes rodam no mesmo workflow, logo depois, porque tags criadas pelo `GITHUB_TOKEN` não disparam outros workflows.
4. O job `rascunho` confere se a release existe em rascunho e guarda as notas que o release-please escreveu. Só então começam os jobs que montam: `zip`, `imagem` e `notas`. Eles instalam dependências e, por isso, **só têm permissão de leitura**.
   - O job `zip` monta o `imobiliaria-aberta-vX.Y.Z.zip`, com o código-fonte e os arquivos na raiz. Ele confere se o ZIP passa no `npm ci`, no build e no `require()`, como na hospedagem.
   - O job `imagem` monta a imagem da [instalação por Docker](docker.md), sobe com ela o `docker-compose.yml` de produção e confere HTTPS, `/instalar`, volumes e backup ([`scripts/docker-smoke.sh`](../../scripts/docker-smoke.sh)). Depois, monta a imagem para amd64 e arm64 num arquivo, sem publicar.
   - O job `notas` acrescenta às notas do release-please as seções **Segurança**, **Migrações**, **Configuração** e **Contrato do tema**.
5. O job `anexos` junta os arquivos da release e grava o SHA-256 de cada um no `SHA256SUMS.txt`.
6. Com tudo pronto, entram os dois jobs que publicam. Eles só enviam os arquivos dos jobs anteriores, sem instalar nem montar nada.
   - O job `publicar-imagem` envia a imagem ao GitHub Container Registry, como `ghcr.io/angelojrp/imobiliaria-aberta:X.Y.Z`, grava o [atestado de origem](#atestado-de-origem) dela e move a tag `latest`.
   - O job `publicar` grava o atestado dos anexos, anexa-os com as notas e tira a release do rascunho. O painel ignora rascunhos, então os sites só veem a versão quando ela está completa. Por último, ele grava o mesmo ZIP na branch `dist`, num commit único que substitui o anterior e guarda também o ZIP da versão anterior: é de lá que a hospedagem clona a versão na instalação automática do [assistente de instalação](../adr/adr-009-wizard-de-instalacao.md#5-origem-da-versão), porque o navegador não consegue enviar nem baixar o arquivo. Ao terminar, o [`wizard.yml`](../../.github/workflows/wizard.yml) publica o assistente com o `release.json` apontando para a versão e para a branch, com as marcas de cada versão publicada e o texto das seções Migrações e Configuração, que o roteiro guiado de atualização mostra, e com as explicações das variáveis (o `config/variables.json` da versão publicada; sem ele, o da `main`). Por isso, uma nota editada no GitHub vale para o assistente a partir da próxima publicação dele.
7. O job `demo` grava a versão na branch `demo`, que o [site de demonstração](../../architecture/handbook/handbook-infra.md#8-site-de-demonstração) acompanha. Uma falha nele não afeta a release: refaça só esse job.
8. Depois da release, o job `back-merge` abre o PR da `main` para a `develop`, que leva de volta o commit de release. **Mescle com merge commit, sem squash.** Um squash deixaria a `main` e a `develop` divergentes, e o próximo PR para a `main` teria conflito.

Os sites passam a ver a versão nova em até um dia, quando o dono abre o painel.

O PR de release e o de back-merge são abertos pelo `GITHUB_TOKEN` e não disparam o CI sozinhos. Para rodá-lo, dispare o workflow `CI` na branch do PR ou feche e reabra o PR. As proteções de `main` e `develop` continuam valendo sem exceções: tudo entra por PR.

Para ensaiar a release de uma branch sem publicar, dispare o workflow `release` manualmente (`gh workflow run release.yml --ref <branch>`). O ZIP, a imagem para as duas arquiteturas, as notas desde a última versão e os anexos com o `SHA256SUMS.txt` são montados e testados, e ficam como artefatos do run. O ensaio não roda os jobs que publicam nem grava atestado: um atestado é público e permanente, e só deve existir para o que foi publicado. Para concluir uma release que ficou em rascunho porque algum job falhou, dispare com `-f tag=vX.Y.Z`.

### Atestado de origem

O atestado liga o SHA-256 de um arquivo ao workflow, ao commit e ao run que o publicaram. O GitHub o assina com a identidade do workflow, sem chave guardada no repositório. Cada release tem um atestado para os anexos (o ZIP, o `hosting-package.sh`, o pacote de exemplo e o relatório dele) e outro para a imagem, e eles aparecem na [página de atestados](https://github.com/angelojrp/imobiliaria-aberta/attestations) do repositório.

Depois de cada release, confira os dois com os comandos dos guias: [o do ZIP](updating.md#conferir-o-arquivo-baixado-opcional) e [o da imagem](docker.md#conferir-a-imagem-opcional). Se a gravação do atestado falhar, a release continua em rascunho: refaça os jobs que falharam.

O assistente e o painel não exigem o atestado. As versões anteriores não o têm e continuam disponíveis para instalar, atualizar e voltar.

### Imagem da instalação por Docker

Na primeira publicação, o GitHub Container Registry cria o pacote `imobiliaria-aberta` como **privado**, e o `docker compose pull` de quem instala falha. Uma vez só, em **Packages › imobiliaria-aberta › Package settings**, mude a visibilidade para **Public** e confira se o pacote está ligado ao repositório. As versões seguintes herdam a visibilidade.

O `docker-compose.yml` de cada tag aponta para a imagem da mesma versão. Por isso a release só sai do rascunho com a imagem publicada.

## Atualização das dependências

O Dependabot abre PRs para a `develop` toda segunda-feira, conforme o [`dependabot.yml`](../../.github/dependabot.yml): actions, dependências do npm, a imagem-base do `Dockerfile` e as imagens do Compose, um grupo para cada. As versões maiores do npm vêm em PRs separados. Uma versão nova só é proposta uma semana depois de publicada, exceto as correções de segurança.

Trate esses PRs como os outros: CI verde e leitura das notas do que mudou. Os títulos já saem no padrão (`ci(deps): ...` e `build(deps): ...`) e não mudam o número da versão. Se uma atualização corrige uma falha que atinge os sites instalados, troque o título para `fix(security): ...` e mescle com *squash*, para sair uma versão com o aviso de segurança.

Os PRs com correções de segurança dependem de uma opção do repositório, em **Settings › Advanced Security › Dependabot security updates**.

## Notas da versão

As notas da release são o `CHANGELOG.md` da versão, gerado pelo release-please a partir dos commits (`feat` em **Novidades**; `fix` e `perf` em **Correções**), com as seções acrescentadas pelo job `notas`:

- **Segurança:** os commits com escopo `security`.
- **Migrações:** os commits com escopo `db` e as migrações novas em `drizzle/` desde a versão anterior, com o aviso de backup do banco.
- **Configuração:** os commits com escopo `config` e as variáveis do corretor que entraram ou saíram do `.env.example` desde a versão anterior. Cada variável nova leva a explicação de [`config/variables.json`](../../config/variables.json): para que serve, se é obrigatória, valores aceitos, padrão, exemplo e o que acontece sem ela. O `make variables-check`, parte do `make verify`, falha sem essa explicação.

O assistente lê da seção Configuração só as linhas que declaram variáveis: `Variável nova:`, `Variável alterada:` ou `Variável removida:`, seguidas do nome entre crases. Uma variável citada no meio de uma explicação não conta. Para avisar de uma mudança numa variável que já existe, use um commit como ``feat(config): variável alterada: `X` aceita só https``.

A primeira versão não lista migrações nem variáveis: tudo está no [roteiro de instalação](installation.md). Para corrigir as notas de uma versão já publicada, edite a release no GitHub.

## Primeira versão

A versão inicial é `0.0.0`, no manifest e no `package.json`. Com `initial-version: 0.1.0` no `release-please-config.json`, a primeira release sai como `0.1.0`. Sem esse ajuste, o release-please geraria a `1.0.0`.

Na série 0.x, uma quebra (`!`) sobe só a versão menor. A `1.0.0` fica para quando o projeto for considerado estável. Para forçar um número, use o rodapé `Release-As: X.Y.Z` num commit.

## Onde a versão vive

- `.release-please-manifest.json`: a versão da última release, referência para o release-please.
- `package.json` e `package-lock.json`: a versão instalada que o painel mostra. O release-please atualiza os dois no PR de release.
- `docker-compose.yml`: a versão da imagem, na linha marcada com `x-release-please-version`, também atualizada pelo release-please.
- `SHA256SUMS.txt`, anexado a cada release: o SHA-256 dos outros anexos.
- GitHub Container Registry: a imagem `ghcr.io/angelojrp/imobiliaria-aberta`, com a tag de cada versão.
- `CHANGELOG.md`: o histórico das versões.
- Branch `dist`: o ZIP da versão mais recente e o da anterior, para a instalação automática. Não faça commits nela: o job `publicar` a substitui a cada release.
- Branch `demo`: a versão publicada com os dados fictícios de `demo/`, para o site de demonstração. Também não recebe commits à mão.

Não edite as versões à mão. O `make version-check` (parte do `make verify`) falha no CI se alguma versão divergir.

## Pré-versões

O fluxo não gera pré-versões (`-rc`, `-beta`), e o painel as ignora. Para testar uma versão num site antes de publicá-la, use o ZIP do ensaio (o disparo manual do workflow `release`). Ele não tem atestado.
