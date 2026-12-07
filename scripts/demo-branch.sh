#!/bin/sh
# Cria o commit da branch demo, que o site de demonstração publica (ADR-017):
# os arquivos da versão, com demo/ e sem o que não vai para a hospedagem. Escreve
# o hash do commit na saída e não envia nada. Usado pelo release.yml.
#
#   sh scripts/demo-branch.sh <ref>
#
# O .github fica de fora porque o GITHUB_TOKEN não pode enviar workflows, e o .gitattributes
# porque um pacote baixado do GitHub respeita o export-ignore e viria sem demo/. O commit
# continua o anterior da branch (origin/demo), para a hospedagem só avançar.
set -eu

ref="${1:?informe a ref, por exemplo v0.5.0}"

# Índice próprio: o do repositório não muda.
dir=$(mktemp -d)
trap 'rm -r -f -- "${dir:?}"' EXIT
GIT_INDEX_FILE="$dir/index"
export GIT_INDEX_FILE

git read-tree "$ref^{commit}"
git rm -r --quiet --cached --ignore-unmatch -- .github .gitattributes wizard site
if [ -z "$(git ls-files demo/data.json)" ]; then
  echo "A versão $ref não tem a pasta demo/." >&2
  exit 1
fi
tree=$(git write-tree)

parent=$(git rev-parse --verify --quiet refs/remotes/origin/demo || true)
git -c user.name="github-actions[bot]" \
  -c user.email="41898282+github-actions[bot]@users.noreply.github.com" \
  commit-tree "$tree" ${parent:+-p "$parent"} -m "chore(demo): site de demonstração na $ref"
