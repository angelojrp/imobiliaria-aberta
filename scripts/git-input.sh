#!/bin/sh
# Extrai do git, no host, os dados que os scripts de versão leem pela entrada
# padrão. O contêiner da aplicação não tem git. Formato: registros separados
# por \036 e campos por \037 (ver parseGitInput em scripts/release/conventional.ts).
#
#   sh scripts/git-input.sh commits <intervalo>   commits sem merge do intervalo
#   sh scripts/git-input.sh release               dados para preparar a próxima versão
set -eu

RS=$(printf '\036')
US=$(printf '\037')

commits() {
  git log --no-merges --format="commit${US}%H${US}%B${RS}" "$1"
}

case "${1:-}" in
  commits)
    commits "${2:?informe o intervalo, por exemplo origin/develop..HEAD}"
    ;;
  release)
    # Última versão publicada: a maior tag vX.Y.Z, sem pré-versões. A tag fica no
    # merge commit da main, que não é ancestral da develop; por isso a busca não
    # depende do histórico do HEAD (git describe não a encontraria).
    git fetch --quiet --tags origin 2>/dev/null ||
      echo "Aviso: não foi possível buscar as tags do origin; usando as tags locais." >&2
    tag=$(git tag --list 'v*' --sort=-v:refname | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | head -n 1 || true)
    printf 'tag%s%s%s' "$US" "$tag" "$RS"
    if [ -n "$tag" ]; then
      commits "$tag..HEAD"
      git diff --name-status --no-renames "$tag" HEAD |
        while IFS="$(printf '\t')" read -r status path; do
          printf 'file%s%s%s%s%s' "$US" "$status" "$US" "$path" "$RS"
        done
      printf 'env%s' "$US"
      git show "$tag:.env.example" 2>/dev/null || true
      printf '%s' "$RS"
    else
      commits HEAD
    fi
    ;;
  *)
    echo "uso: $0 commits <intervalo> | release" >&2
    exit 2
    ;;
esac
