# Como publicar uma versão

Este guia é para quem mantém o projeto. O painel de cada site instalado avisa sobre versões novas a partir das versões (releases) publicadas no repositório. Por isso, a tag, o título das notas e o ZIP seguem as convenções abaixo.

## Convenções

- **Número da versão:** `X.Y.Z`, no campo `version` do `package.json`. A tag é `vX.Y.Z`. O painel mostra o `version` do `package.json` como versão instalada.
- **Pré-releases e rascunhos** não aparecem no painel. Use-os para testar antes de publicar.
- **Notas da versão**, em português, com estas seções quando se aplicarem:
  - `## Segurança` — falhas de segurança corrigidas. **Esse título faz o painel mostrar o aviso como atualização de segurança.** Não use o título em versões sem correção de segurança.
  - `## Migrações` — mudanças no banco, aplicadas na inicialização. Diga se a volta para a versão anterior exige restaurar o backup do banco.
  - `## Configuração` — variáveis novas, alteradas ou removidas, com o que o corretor precisa fazer.
  - `## Novidades` e `## Correções` — o que muda para o corretor e para os visitantes do site.
- **ZIP:** ao publicar a versão, o workflow [`release.yml`](../../.github/workflows/release.yml) confere se a tag bate com o `package.json` e anexa `open-real-estate-vX.Y.Z.zip`, com o código e os arquivos na raiz, para quem instala ou atualiza por ZIP. Se a tag não bater, o workflow falha e a versão fica sem ZIP.

## Passo a passo

1. Na `develop`, atualize `version` no `package.json` e no `package-lock.json` (`npm version X.Y.Z --no-git-tag-version` no contêiner) e abra o PR.
2. Leve a `develop` para a `main` com o CI verde. A `main` é a branch que os sites instalados pelo Git publicam.
3. Crie a release `vX.Y.Z` a partir da `main`, com as notas nas seções acima.
4. Confira se o ZIP apareceu nos arquivos da versão.

Os sites passam a ver a versão nova em até um dia, quando o dono abre o painel.
