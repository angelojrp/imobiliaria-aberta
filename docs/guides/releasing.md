# Como publicar uma versão

Este guia é para quem mantém o projeto. O painel de cada site instalado avisa sobre versões novas a partir das versões (releases) publicadas no repositório. Por isso, o número, as notas e o ZIP seguem as convenções abaixo, e a publicação é automática a partir da `main`.

## Fluxo

```text
commits feat:/fix: ──► develop ──► PR chore(release): vX.Y.Z ──► develop ──► PR develop → main ──► CI verde ──► tag, release e ZIP
                                   (make release-prepare)
```

1. O trabalho entra na `develop` por PR, com commits no padrão abaixo.
2. Para lançar uma versão, o mantenedor prepara o número e as notas com `make release-prepare` e abre o PR da versão para a `develop`.
3. Um PR leva a `develop` para a `main`. A `main` é a branch que os sites instalados pelo Git publicam.
4. Com o CI verde no push da `main`, o workflow [`release.yml`](../../.github/workflows/release.yml) cria a tag `vX.Y.Z`, a release com as notas e o ZIP.

As duas branches só aceitam código por PR, sem exceções, inclusive para os workflows. Por isso, a versão sobe num PR comum, e o CI só cria a tag e a release, que não passam pela proteção das branches.

## Padrão dos commits

Toda mensagem de commit segue `tipo(escopo opcional): descrição`, em português, com a descrição em minúsculas e sem ponto final:

```text
feat: busca por bairro no catálogo
fix(security): escapa o nome do site no título da página
feat(config)!: troca SMTP_SECURE por SMTP_PORT
```

| Tipo | Quando usar | Efeito na versão |
| --- | --- | --- |
| `feat` | Funcionalidade nova para o corretor ou o visitante | Sobe o número do meio (`0.3.2` → `0.4.0`) |
| `fix`, `perf` | Correção de erro ou de desempenho | Sobe o último número (`0.3.2` → `0.3.3`) |
| `refactor`, `docs`, `test`, `build`, `ci`, `style`, `chore`, `revert` | Mudanças que não alteram o comportamento | Nenhum |

- **Mudança incompatível:** `!` antes dos dois-pontos (`feat!:`) ou o rodapé `BREAKING CHANGE: o que muda`. Enquanto a versão for `0.x`, ela sobe o número do meio. A `1.0.0` é escolhida à mão (`VERSION=1.0.0`).
- **Escopos que viram seção nas notas:** `security` (Segurança), `db` (Migrações) e `config` (Configuração). Os demais escopos são livres.
- **Título do PR:** segue o mesmo padrão, porque vira o commit num merge por *squash*. Os PRs de épico (`wip/*` → `develop`) e da `develop` para a `main` entram por **merge commit**, que preserva os commits de cada issue. Nunca use *squash* neles. Nesses PRs, o CI confere só os commits.

O workflow [`commits.yml`](../../.github/workflows/commits.yml) confere os commits de cada PR, exceto os de merge, e o título. Para conferir antes de abrir o PR, rode `make commit-check` (por padrão, os commits de `origin/develop..HEAD`).

## Convenções da versão

- **Número da versão:** `X.Y.Z` ([SemVer](https://semver.org/lang/pt-BR/)), no campo `version` do `package.json` e do `package-lock.json`. A tag é `vX.Y.Z`. O painel mostra o `version` do `package.json` como versão instalada.
- **Notas da versão:** em `docs/releases/vX.Y.Z.md`, em português, com estas seções quando se aplicarem:
  - `## Segurança`: falhas de segurança corrigidas. **Esse título faz o painel mostrar o aviso como atualização de segurança.** Não use o título em versões sem correção de segurança.
  - `## Migrações`: mudanças no banco, aplicadas na inicialização. Diga se a volta para a versão anterior exige restaurar o backup do banco.
  - `## Configuração`: variáveis novas, alteradas ou removidas, com o que o corretor precisa fazer.
  - `## Novidades` e `## Correções`: o que muda para o corretor e para os visitantes do site.
- **ZIP:** `open-real-estate-vX.Y.Z.zip`, com o código-fonte e os arquivos na raiz. A hospedagem instala as dependências e roda o build, como no [roteiro de instalação](installation.md). Antes de publicar, o CI confere se o ZIP passa no `npm ci`, no build e no `make require-check`.
- **Pré-versões e rascunhos** não aparecem no painel e não são gerados pelo fluxo. Para testar uma versão num site antes de publicá-la, crie uma pré-release à mão (por exemplo, `vX.Y.Z-rc.1`) e anexe um ZIP gerado com `git archive --format=zip -o open-real-estate-vX.Y.Z-rc.1.zip HEAD`.

## Passo a passo

1. Atualize a `develop` local e crie uma branch para a versão:

   ```sh
   git switch develop && git pull
   git switch -c release/proxima
   make release-prepare
   ```

   O comando calcula o número pelos commits desde a última tag `vX.Y.Z`, atualiza o `package.json` e o `package-lock.json` e gera o rascunho `docs/releases/vX.Y.Z.md`. O rascunho já separa as correções de segurança, lista as migrações novas de `drizzle/` e as variáveis que entraram ou saíram do `.env.example`. Para escolher o número, use `make release-prepare VERSION=X.Y.Z`.
2. Reescreva as notas para o corretor e apague todas as marcas `REVISAR`. O `make verify` falha enquanto houver marcas.
3. Faça o commit `chore(release): vX.Y.Z` e abra o PR para a `develop`.
4. Abra o PR da `develop` para a `main`, com o título `chore(release): vX.Y.Z`, e mescle com **merge commit**.
5. Acompanhe o workflow **Release** na aba *Actions*. Ele roda depois do CI da `main`. Confira se a versão apareceu com o ZIP nos arquivos.

Os sites passam a ver a versão nova em até um dia, quando o dono abre o painel.

Se a `main` receber um push sem versão nova, o workflow não faz nada. Se falhar depois do CI (por exemplo, por notas sem revisão ou por um ZIP que não compila), corrija pela `develop` e leve a correção para a `main` de novo. Uma falha temporária pode ser repetida com *Re-run jobs*.
