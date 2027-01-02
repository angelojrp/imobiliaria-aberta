#!/bin/sh
# Monta o ZIP de uma versão, com os arquivos na raiz, e confere se ele gera
# dist/ como a hospedagem faz: npm ci com NODE_ENV=production (a hospedagem
# carrega as variáveis do site no build; o .npmrc mantém as dependências de
# desenvolvimento, #118), build e carga por require(). Usado pelo release.yml.
#
#   sh scripts/release-zip.sh <ref> <pasta>   cria <pasta>/imobiliaria-aberta-<ref>.zip
#
# Precisa de git, jq, unzip e docker.
set -eu

ref="${1:?informe a ref, por exemplo v0.2.0}"
out="${2:?informe a pasta de saída}"
name=$(printf '%s' "$ref" | tr '/' '-')

mkdir -p "$out"
# Caminho absoluto: o docker run -v trata um caminho relativo como nome de
# volume, e o release.yml passa a pasta relativa "dist".
out=$(cd "$out" && pwd -P)
zip="$out/imobiliaria-aberta-$name.zip"
git archive --format=zip --output "$zip" "$ref"

# Pasta temporária própria para a conferência, apagada ao sair. Fica dentro
# da pasta de saída: no macOS, o Docker não enxerga a pasta padrão do mktemp.
work=$(mktemp -d "$out/.conferencia.XXXXXX")
cleanup() { rm -r -f -- "${work:?}"; }
trap cleanup EXIT

unzip -q "$zip" -d "$work"
if [ ! -f "$work/package.json" ]; then
  echo "::error::O ZIP não tem o package.json na raiz." >&2
  exit 1
fi
# A mesma imagem-base do Dockerfile, com o digest: um lugar só para atualizar.
node_image=$(sed -n -E 's/^FROM (--platform=[^ ]+ )?(node:[^ ]+).*$/\2/p' "$work/Dockerfile" | tail -n 1)
if [ -z "$node_image" ]; then
  echo "::error::O Dockerfile não tem a imagem do Node.js." >&2
  exit 1
fi
echo "ZIP $(basename "$zip"): versão $(jq -r .version "$work/package.json")."
docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp -e NODE_ENV=production -e npm_config_update_notifier=false \
  -v "$work:/app" -w /app "$node_image" \
  sh -c 'npm ci --no-audit --no-fund && npm run build && npm run check:require'
