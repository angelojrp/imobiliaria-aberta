#!/bin/sh
# Extrai do git, no host, os dados que os scripts de versão leem pela entrada
# padrão. O contêiner da aplicação não tem git. Formato: registros separados
# por \036 e campos por \037 (ver parseGitInput em scripts/release/conventional.ts).
#
#   sh scripts/git-input.sh commits <intervalo>   commits sem merge do intervalo
#   sh scripts/git-input.sh notes <tag>           dados das seções das notas da versão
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
  notes)
    # Dados para as seções das notas da versão <tag>: commits, arquivos e
    # .env.example desde a versão anterior, a maior tag vX.Y.Z abaixo dela.
    # A busca é pelas tags, não pelo histórico: a tag fica no commit da main.
    tag="${2:?informe a tag da versão, por exemplo v0.2.0}"
    previous=$(git tag --list 'v*' --sort=-v:refname |
      grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' |
      awk -v tag="$tag" 'found { print; exit } $0 == tag { found = 1 }')
    printf 'tag%s%s%s' "$US" "$previous" "$RS"
    if [ -n "$previous" ]; then
      commits "$previous..$tag"
      git diff --name-status --no-renames "$previous" "$tag" |
        while IFS="$(printf '\t')" read -r status path; do
          printf 'file%s%s%s%s%s' "$US" "$status" "$US" "$path" "$RS"
        done
      printf 'env%s' "$US"
      git show "$previous:.env.example" 2>/dev/null || true
      printf '%s' "$RS"
      printf 'contract%s' "$US"
      git show "$previous:config/theme-contract.json" 2>/dev/null || true
      printf '%s' "$RS"
    else
      commits "$tag"
    fi
    ;;
  *)
    echo "uso: $0 commits <intervalo> | notes <tag>" >&2
    exit 2
    ;;
esac
