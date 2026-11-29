#!/bin/sh
# Publica a versão do package.json: tag vX.Y.Z, release com as notas de
# docs/releases/vX.Y.Z.md e o ZIP com os arquivos na raiz. Roda no workflow
# release.yml depois do CI verde na main; sai sem fazer nada se a versão já
# foi publicada. Convenções em docs/guides/releasing.md.
#
# Precisa de git, jq, unzip, docker e gh (autenticado por GH_TOKEN).
# DRY_RUN=1 monta e confere tudo, mas não consulta nem cria a release.
set -eu

fail() {
  echo "::error::$1" >&2
  exit 1
}

version=$(jq -r .version package.json)
tag="v$version"
notes="docs/releases/$tag.md"
head=$(git rev-parse HEAD)

if [ "$version" = "0.0.0" ]; then
  echo "Versão 0.0.0: nenhuma versão preparada. Nada a publicar."
  exit 0
fi

if [ -z "${DRY_RUN:-}" ] && gh release view "$tag" >/dev/null 2>&1; then
  echo "A versão $tag já foi publicada. Nada a fazer."
  exit 0
fi

if tagged=$(git rev-parse -q --verify "refs/tags/$tag^{commit}"); then
  [ "$tagged" = "$head" ] || fail "A tag $tag já existe em outro commit ($tagged). Prepare uma versão nova com make release-prepare."
fi

[ -f "$notes" ] || fail "Faltam as notas $notes. Prepare a versão com make release-prepare."
if grep -q REVISAR "$notes"; then
  fail "As notas $notes ainda têm marcas REVISAR."
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# Corpo da release: as notas sem o título "# Versão X.Y.Z" e sem linhas em branco no início.
sed '1{/^# /d;}' "$notes" | sed '/./,$!d' >"$work/body.md"

zip="$work/open-real-estate-$tag.zip"
git archive --format=zip --output "$zip" "$head"

# O ZIP precisa ter os arquivos na raiz e gerar dist/ como a hospedagem faz:
# npm install com as dependências de desenvolvimento, build e carga por require().
mkdir "$work/zip"
unzip -q "$zip" -d "$work/zip"
[ -f "$work/zip/package.json" ] || fail "O ZIP não tem o package.json na raiz."
[ "$(jq -r .version "$work/zip/package.json")" = "$version" ] || fail "A versão do ZIP não é $version."
docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp -e npm_config_update_notifier=false \
  -v "$work/zip:/app" -w /app node:24-bookworm-slim \
  sh -c 'npm ci --no-audit --no-fund && npm run build && npm run check:require'

if [ -n "${DRY_RUN:-}" ]; then
  echo "DRY_RUN: publicaria $tag no commit $head com o ZIP $(basename "$zip"). Notas:"
  cat "$work/body.md"
  exit 0
fi

gh release create "$tag" "$zip" --target "$head" --title "$tag" --notes-file "$work/body.md"
echo "Versão $tag publicada."
