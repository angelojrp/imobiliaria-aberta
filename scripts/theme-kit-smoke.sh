#!/bin/sh
# Teste de fumaça do fluxo de quem cria um tema (docs/guides/criar-um-tema.md), só com
# a imagem, como no guia, sem o resto do repositório:
#
#   - copia o kit de dentro da imagem para uma pasta vazia;
#   - confere o tema modelo e gera o ZIP dele;
#   - sobe o compose.yaml do kit e vê o site usar o tema, com os dados fictícios;
#   - muda o theme.css e vê a mudança na página seguinte;
#   - quebra o tema e vê o site no Reto, e o comando apontar o motivo.
#
#   sh scripts/theme-kit-smoke.sh <imagem>    ex.: sh scripts/theme-kit-smoke.sh imobiliaria-aberta:local
#
# A imagem precisa existir localmente. O site fica em 127.0.0.1:${SMOKE_THEME_PORT:-3180}.
# Precisa de docker com Compose v2 e curl. Usado pelo ci.yml e pelo release.yml
# (make docker-smoke).
set -eu

image="${1:?informe a imagem, por exemplo imobiliaria-aberta:local}"
port="${SMOKE_THEME_PORT:-3180}"
project="imobiliaria-aberta-tema-smoke-$$"
work=$(mktemp -d)

compose() {
  THEME_IMAGE="$image" THEME_PORT="$port" docker compose --project-name "$project" \
    --project-directory "$work" -f "$work/compose.yaml" "$@"
}
cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then
    echo "Falhou. Log dos contêineres:" >&2
    compose logs --no-color --tail=80 >&2 || true
  fi
  compose down --volumes --remove-orphans >/dev/null 2>&1 || true
  rm -r -f -- "${work:?}"
  exit "$status"
}
trap cleanup EXIT

fail() {
  echo "::error::$*" >&2
  exit 1
}
user="$(id -u):$(id -g)"
check() {
  docker run --rm -v "$work/meu-tema:/tema:ro" "$image" node dist/themes/cli.js check /tema
}

docker run --rm --user "$user" -v "$work:/kit" "$image" cp -r /app/theme-kit/. /kit/
[ -f "$work/compose.yaml" ] && [ -f "$work/meu-tema/theme.json" ] || fail "o kit não veio completo."
check || fail "o tema modelo não passou na conferência."
docker run --rm --user "$user" -v "$work:/kit" "$image" \
  node dist/themes/cli.js zip /kit/meu-tema /kit
ls "$work"/meu-tema-*.zip >/dev/null || fail "o ZIP do tema não foi gerado."
echo "Kit: copiado da imagem; o tema modelo passa na conferência e vira ZIP."

compose up --detach --wait --wait-timeout 300
# A folha do tema ligada na página inicial; vazia quando o site está no Reto.
stylesheet() {
  curl -fsS "http://localhost:$port/" >"$work/inicio.html" || fail "a página inicial não respondeu."
  grep -o '/temas/meu-tema/[^"]*' "$work/inicio.html" | head -n 1
}
theme_css() {
  url=$(stylesheet)
  [ -n "$url" ] || fail "a página inicial não usa o tema."
  curl -fsS "http://localhost:$port$url"
}

theme_css | grep -q '\.hdr-bar' || fail "a folha do tema não traz o theme.css."
grep -q 'Cidade Exemplo' "$work/inicio.html" || fail "o site não tem os dados fictícios."
echo "Prévia: o site subiu com os dados fictícios e o tema da pasta."

# Entrar no painel pelo link de acesso, como no guia.
link=$(compose exec -T app node dist/auth/owner-link.js tema@exemplo.test | grep '^http') ||
  fail "o link de acesso do dono não foi gerado."
curl -fsS -c "$work/jar" -b "$work/jar" "$link" -o "$work/confirmar.html"
token=$(sed -n 's/.*name="token" value="\([^"]*\)".*/\1/p' "$work/confirmar.html" | head -n 1)
curl -sS -c "$work/jar" -b "$work/jar" -G "http://localhost:$port/api/auth/magic-link/verify" \
  --data-urlencode "token=$token" --data-urlencode callbackURL=/painel/seguranca -o /dev/null
curl -fsS -b "$work/jar" "http://localhost:$port/painel/site" | grep -q 'value="meu-tema" checked' ||
  fail "Identidade não mostrou o tema da pasta como escolhido."
echo "Painel: o link de acesso entra, e Identidade mostra o tema escolhido."

printf '\n.lead { letter-spacing: 0.02em; }\n' >>"$work/meu-tema/theme.css"
theme_css | grep -q 'letter-spacing: 0.02em' || fail "a mudança no theme.css não apareceu."
echo "Prévia: a mudança no theme.css aparece ao recarregar."

printf '@import "x.css";\n' >>"$work/meu-tema/theme.css"
[ -z "$(stylesheet)" ] || fail "o site usou um tema que não passa na conferência."
check >"$work/recusado" 2>&1 && fail "a conferência aprovou um tema com @import."
grep -q 'theme.css: .*@import' "$work/recusado" || fail "o motivo não veio: $(cat "$work/recusado")"
echo "Prévia: com um tema recusado, o site fica no Reto e o comando diz o motivo."

# Subir de novo, com o tema corrigido, não recarrega os dados nem é recusado.
sed -i.bak '/^@import/d' "$work/meu-tema/theme.css" && rm "$work/meu-tema/theme.css.bak"
compose restart app >/dev/null
compose up --detach --wait --wait-timeout 300
[ -n "$(stylesheet)" ] || fail "o tema corrigido não voltou."
loads=$(compose logs app | grep -c 'Dados fictícios carregados')
[ "$loads" = 1 ] || fail "os dados fictícios foram carregados $loads vezes."
echo "Prévia: o tema corrigido volta, e reiniciar mantém os dados."
