#!/bin/sh
# Teste de fumaça da instalação por Docker Compose (ADR-020). Sobe o
# docker-compose.yml de produção numa pasta vazia, só com ele e as variáveis,
# como num servidor limpo, e confere:
#
#   - o arquivo recusa subir sem os segredos e só publica as portas 80 e 443;
#   - a aplicação fica saudável e responde pelo HTTPS do proxy (/healthz e /instalar);
#   - o docker-compose.yml sem o volume dos temas, como o das versões anteriores,
#     sobe com a imagem nova, e o arquivo novo entra sem apagar nada;
#   - a aplicação aceita a pasta dos temas (THEMES_DIR) da imagem;
#   - banco, fotos e temas continuam depois de recriar os contêineres com outra imagem;
#   - o disparo das tarefas responde 404 sem chave e roda com ela, pelo HTTPS e
#     pelo serviço scheduler (perfil tarefas).
#
#   sh scripts/docker-smoke.sh <imagem>    ex.: sh scripts/docker-smoke.sh imobiliaria-aberta:local
#
# A imagem precisa existir localmente (docker build -t <imagem> .). O domínio é
# localhost, com o certificado da CA interna do proxy; o HTTPS fica em
# 127.0.0.1:${SMOKE_HTTPS_PORT:-8443}. Precisa de docker com Compose v2.24 ou superior,
# curl e openssl. Usado pelo ci.yml e pelo release.yml (make docker-smoke).
set -eu

image="${1:?informe a imagem, por exemplo imobiliaria-aberta:local}"
root=$(cd "$(dirname "$0")/.." && pwd -P)
port="${SMOKE_HTTPS_PORT:-8443}"
project="imobiliaria-aberta-smoke-$$"
# A mesma imagem com um rótulo a mais, para recriar os contêineres "com outra versão".
other_image="$project:outra"

work=$(mktemp -d)
compose() {
  docker compose --project-name "$project" --project-directory "$work" \
    -f "$work/docker-compose.yml" -f "$work/compose.smoke.yaml" "$@"
}
cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then
    echo "Falhou. Log dos contêineres:" >&2
    compose logs --no-color --tail=80 >&2 || true
  fi
  compose down --volumes --remove-orphans >/dev/null 2>&1 || true
  docker image rm "$other_image" >/dev/null 2>&1 || true
  rm -r -f -- "${work:?}"
  exit "$status"
}
trap cleanup EXIT

# Só o arquivo de produção, sem o resto do repositório nem o .env local.
cp "$root/docker-compose.yml" "$work/docker-compose.yml"
cp "$root/docker/compose.smoke.yaml" "$work/compose.smoke.yaml"

fail() {
  echo "::error::$*" >&2
  exit 1
}

# 1. Sem as variáveis, o Compose recusa subir: nenhum segredo tem valor padrão.
secrets="DOMAIN AUTH_SECRET INSTALL_CODE DB_PASSWORD"
for name in $secrets; do
  others=""
  for other in $secrets; do
    [ "$other" = "$name" ] || others="$others $other=x"
  done
  # shellcheck disable=SC2086 # $others são atribuições NOME=x separadas por espaço.
  if (cd "$work" && env -u "$name" $others \
    docker compose -f docker-compose.yml config --quiet) 2>/dev/null; then
    fail "docker-compose.yml aceitou subir sem $name."
  fi
done
echo "Segredos: o Compose recusa subir sem DOMAIN, AUTH_SECRET, INSTALL_CODE e DB_PASSWORD."

# 2. Só o proxy publica portas, e só a 80 e a 443.
published=$(cd "$work" && DOMAIN=localhost AUTH_SECRET=x INSTALL_CODE=x DB_PASSWORD=x \
  docker compose -f docker-compose.yml config --format json |
  docker run --rm -i --entrypoint node "$image" -e '
    let raw = ""; process.stdin.on("data", (d) => (raw += d)).on("end", () => {
      const { services } = JSON.parse(raw);
      for (const [name, s] of Object.entries(services))
        for (const p of s.ports ?? []) console.log(`${name}:${p.published}:${p.target}`);
    });')
expected=$(printf 'proxy:443:443\nproxy:80:80')
if [ "$(printf '%s\n' "$published" | sort)" != "$expected" ]; then
  fail "portas publicadas diferentes de 80 e 443 no proxy: $published"
fi
echo "Portas: só 80 e 443, no proxy."

# 3. Sobe com segredos novos, como numa instalação de verdade.
cat > "$work/.env" <<EOF
DOMAIN=localhost
AUTH_SECRET=$(openssl rand -hex 32)
INSTALL_CODE=$(openssl rand -hex 8)
DB_PASSWORD=$(openssl rand -hex 24)
SMOKE_IMAGE=$image
SMOKE_HTTPS_PORT=$port
EOF

wait_https() {
  # O proxy pode levar alguns segundos para emitir o certificado local.
  i=0
  until curl -fsS --insecure "https://localhost:$port/healthz" >"$work/healthz" 2>/dev/null; do
    i=$((i + 1))
    [ "$i" -lt 60 ] || fail "/healthz não respondeu pelo HTTPS do proxy."
    sleep 2
  done
  grep -q '"status":"ok"' "$work/healthz" || fail "/healthz respondeu $(cat "$work/healthz")"
}

# Primeiro, como quem só trocou a imagem e ficou com o arquivo antigo, sem o volume
# dos temas.
sed '/themes/d' "$root/docker-compose.yml" >"$work/docker-compose.yml"
grep -q '/data/themes' "$work/docker-compose.yml" && fail "o arquivo antigo do teste ainda tem o volume dos temas."
compose up --detach --wait --wait-timeout 300
wait_https
echo "Compose antigo: sem o volume dos temas, a imagem nova sobe sem erro."
cp "$root/docker-compose.yml" "$work/docker-compose.yml"
compose up --detach --wait --wait-timeout 300
wait_https
echo "Saúde: /healthz respondeu ok pelo HTTPS do proxy."

code=$(curl -sS --insecure -o "$work/instalar" -w '%{http_code}' "https://localhost:$port/instalar")
[ "$code" = 200 ] || fail "/instalar respondeu $code."
grep -qi 'código de instalação' "$work/instalar" || fail "/instalar não pediu o código de instalação."
echo "Instalador: /instalar abriu e pede o código."

# 4. Pasta dos temas: a da imagem é aceita pela aplicação e é de quem a roda.
compose exec -T app node --input-type=module -e '
  import { readThemes } from "/app/dist/themes/reader.js";
  const { THEMES_DIR: themesDir, MEDIA_DIR: mediaDir } = process.env;
  const { external, themes, refused } = await readThemes({ themesDir, mediaDir, production: true });
  if (themesDir !== "/data/themes" || external.status !== "ready") {
    console.error(JSON.stringify({ themesDir, external }));
    process.exit(1);
  }
  if (themes.length === 0 || refused.length > 0) {
    console.error(JSON.stringify({ themes: themes.length, refused }));
    process.exit(1);
  }' || fail "a aplicação não aceitou os temas do projeto ou a pasta dos temas da imagem."
echo "Temas: a imagem traz os do projeto, e a aplicação aceita a pasta /data/themes."

# 5. Banco, fotos e temas sobrevivem à recriação dos contêineres com outra imagem.
compose exec -T app sh -c 'echo smoke > /data/media/.smoke'
compose exec -T app sh -c 'mkdir /data/themes/smoke-tema && echo smoke > /data/themes/smoke-tema/theme.css' ||
  fail "a aplicação não consegue gravar na pasta dos temas."
compose exec -T db sh -c \
  'mysql -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" "$MYSQL_DATABASE" -e "CREATE TABLE smoke_marker (id INT)"' 2>/dev/null
printf 'FROM %s\nLABEL smoke=outra\n' "$image" | docker build --quiet --tag "$other_image" - >/dev/null
sed "s|^SMOKE_IMAGE=.*|SMOKE_IMAGE=$other_image|" "$work/.env" >"$work/.env.new"
mv "$work/.env.new" "$work/.env"
compose up --detach --wait --wait-timeout 300 --force-recreate
wait_https
compose exec -T app test -f /data/media/.smoke || fail "a foto de teste sumiu ao recriar os contêineres."
compose exec -T app test -f /data/themes/smoke-tema/theme.css ||
  fail "o tema de teste sumiu ao recriar os contêineres."
compose exec -T db sh -c \
  'mysql -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" "$MYSQL_DATABASE" -e "SELECT 1 FROM smoke_marker LIMIT 1"' \
  >/dev/null 2>&1 || fail "a tabela de teste sumiu ao recriar os contêineres."
echo "Volumes: banco, fotos e temas continuam depois de recriar com outra imagem."

# 6. Backup e restauração com os comandos do guia (docs/guides/docker.md), numa
#    instalação zerada: os volumes são apagados antes de restaurar.
compose exec -T db sh -c \
  'exec mysqldump -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" --single-transaction --no-tablespaces "$MYSQL_DATABASE"' \
  >"$work/banco.sql" 2>/dev/null
compose exec -T app tar czf - -C /data/media . >"$work/fotos.tar.gz"
compose exec -T app tar czf - -C /data/themes . >"$work/temas.tar.gz"
compose down --volumes
compose up --detach --wait --wait-timeout 300 db
compose exec -T db sh -c 'exec mysql -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" "$MYSQL_DATABASE"' \
  <"$work/banco.sql" 2>/dev/null
compose up --detach --wait --wait-timeout 300
compose exec -T app tar xzf - -C /data/media <"$work/fotos.tar.gz"
compose exec -T app tar xzf - -C /data/themes <"$work/temas.tar.gz"
wait_https
compose exec -T app test -f /data/media/.smoke || fail "a foto de teste não voltou com a restauração."
compose exec -T app test -f /data/themes/smoke-tema/theme.css ||
  fail "o tema de teste não voltou com a restauração."
compose exec -T db sh -c \
  'mysql -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" "$MYSQL_DATABASE" -e "SELECT 1 FROM smoke_marker LIMIT 1"' \
  >/dev/null 2>&1 || fail "a tabela de teste não voltou com a restauração."
echo "Backup: banco, fotos e temas restaurados numa instalação zerada."

# 7. Disparo das tarefas com hora marcada (#502): 404 sem chave; com ela, o site e o
#    serviço opcional do Compose executam as tarefas.
run_tasks() {
  curl -sS --insecure -o "$work/tarefas" -w '%{http_code}' -X POST "$@" \
    "https://localhost:$port/tarefas/executar"
}
code=$(run_tasks)
[ "$code" = 404 ] || fail "/tarefas/executar sem chave respondeu $code."
compose ps --services | grep -qx scheduler && fail "o scheduler subiu sem o perfil tarefas."
key=$(compose exec -T app node --input-type=module -e '
  import { createDb } from "/app/dist/db/client.js";
  import { generateTriggerKey } from "/app/dist/tasks/trigger-key.js";
  const { db, close } = createDb(process.env.DATABASE_URL);
  process.stdout.write((await generateTriggerKey(db, null)) ?? "");
  await close();')
[ -n "$key" ] || fail "a chave do disparo não foi gerada."
code=$(run_tasks -H "Authorization: Bearer $key")
[ "$code" = 200 ] || fail "/tarefas/executar com a chave respondeu $code."
grep -qx '{"ran":true}' "$work/tarefas" || fail "/tarefas/executar respondeu $(cat "$work/tarefas")"
printf 'COMPOSE_PROFILES=tarefas\nTASKS_KEY=%s\n' "$key" >>"$work/.env"
compose up --detach
i=0
until compose logs --no-color scheduler 2>/dev/null | grep -q 'disparo aceito'; do
  i=$((i + 1))
  [ "$i" -lt 30 ] || fail "o scheduler não executou as tarefas."
  sleep 2
done
compose logs --no-color | grep -q "$key" && fail "a chave do disparo apareceu no log."
echo "Tarefas: 404 sem chave; executadas com ela pelo HTTPS e pelo scheduler."

echo "Teste de fumaça do Docker Compose concluído com $image."
