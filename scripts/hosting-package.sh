#!/bin/sh
# Pacote de mudança de hospedagem (#459, ADR-027). Um comando para conferir um
# pacote com a imagem oficial, e outro para gerar o pacote de uma instalação
# oficial por Docker Compose. Especificação: docs/api/hosting-package/README.md.
#
#   sh hosting-package.sh verify <pacote.tar.gz ou pasta> [opções]
#   sh hosting-package.sh compare <retrato-a.json> <retrato-b.json>
#   sh hosting-package.sh create <saída.tar.gz> [--fingerprint <retrato.json>]
#
# verify carrega o pacote num banco vazio, confere manifesto, somas, estrutura,
# migrações, quantidades e mídias, sobe a imagem oficial com ele e confere se o
# site inicia, aplica as migrações e mostra os imóveis e as fotos. Tudo roda em
# contêineres numa rede interna, sem saída para a internet: nenhum e-mail, aviso
# ou estatística sai do site de teste. O relatório (report.md e report.json) e o
# retrato do banco (fingerprint.json) ficam em --report, sem valores dos registros.
#
#   --image IMAGEM      versão oficial em que o site sobe (padrão: a do verificador)
#   --verifier IMAGEM   imagem com o verificador (padrão: $HOSTING_PACKAGE_IMAGE
#                       ou ghcr.io/angelojrp/imobiliaria-aberta:latest)
#   --reference IMAGEM  imagem da versão de referência do manifesto
#                       (padrão: a imagem publicada com a versão do manifesto)
#   --db-image IMAGEM   banco da verificação (padrão: mysql:8.4 ou mariadb:11.4,
#                       conforme o manifesto)
#   --origin RETRATO    fingerprint.json da origem, para comparar registro a registro
#   --report PASTA      onde gravar o relatório (padrão: ./relatorio-pacote)
#
# compare lista o que faltou, sobrou ou mudou entre dois retratos.
#
# create roda na pasta do docker-compose.yml de uma instalação oficial: para a
# aplicação durante a cópia (o site fica fora do ar por alguns segundos), copia
# o banco e as mídias e gera o manifesto e as instruções. --fingerprint grava
# também o retrato da origem, para comparar depois.
#
# Precisa de docker (com Compose v2 para o create), tar e sort -V. Saída 0:
# aprovado; 1: reprovado; 2: uso errado ou ambiente sem o que precisa.
set -eu

registry="ghcr.io/angelojrp/imobiliaria-aberta"
verifier="${HOSTING_PACKAGE_IMAGE:-$registry:latest}"
cli="dist/hosting-package/cli.js"
uidgid="$(id -u):$(id -g)"

usage() {
  # O comentário do começo do arquivo, sem o #.
  awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0" >&2
  exit 2
}

need() {
  command -v "$1" >/dev/null 2>&1 || {
    echo "Este comando precisa de $1." >&2
    exit 2
  }
}

random_hex() {
  od -An -tx1 -N"$1" /dev/urandom | tr -d ' \n'
}

absolute() {
  (cd "$(dirname "$1")" && printf '%s/%s\n' "$(pwd -P)" "$(basename "$1")")
}

# Grava o resultado de uma etapa que o shell decide sozinho (mensagem fixa, sem
# dados do pacote além de versões já conferidas pelo schema do manifesto).
shell_check() {
  printf '{"id":"%s","title":"%s","status":"failed","findings":[{"level":"error","message":"%s"}]}\n' \
    "$1" "$2" "$3" >"$out/check-$1.json"
}

verify() {
  input=""
  target=""
  reference=""
  db_image=""
  origin=""
  report_dir="relatorio-pacote"
  while [ $# -gt 0 ]; do
    case "$1" in
    --image) target="${2:?}"; shift 2 ;;
    --verifier) verifier="${2:?}"; shift 2 ;;
    --reference) reference="${2:?}"; shift 2 ;;
    --db-image) db_image="${2:?}"; shift 2 ;;
    --origin) origin="$(absolute "${2:?}")"; shift 2 ;;
    --report) report_dir="${2:?}"; shift 2 ;;
    -*) usage ;;
    *) [ -z "$input" ] || usage; input="$1"; shift ;;
    esac
  done
  [ -n "$input" ] || usage
  [ -e "$input" ] || { echo "Pacote não encontrado: $input" >&2; exit 2; }
  need docker
  need sort
  target="${target:-$verifier}"

  prefix="pacote-$(random_hex 4)"
  net="$prefix-rede"
  work="$(mktemp -d)"
  pkg="$work/pkg"
  out="$work/out"
  mkdir -p "$pkg" "$out"
  cleanup() {
    status=$?
    docker rm -f "$prefix-app" "$prefix-db" >/dev/null 2>&1 || true
    docker network rm "$net" >/dev/null 2>&1 || true
    rm -r -f -- "${work:?}"
    exit "$status"
  }
  trap cleanup EXIT INT TERM

  run_cli() {
    docker run --rm --network "$net" --user "$uidgid" -v "$work:/work" \
      -e DATABASE_URL="${package_url:-}" -e REFERENCE_DATABASE_URL="${reference_url:-}" \
      "$verifier" node "$cli" "$@"
  }

  finish() {
    run_cli report /work/pkg /work/out "${target_version:-}" "${db_image:-}" && result=0 || result=1
    mkdir -p "$report_dir"
    for file in report.md report.json fingerprint.json; do
      [ ! -f "$out/$file" ] || cp "$out/$file" "$report_dir/$file"
    done
    echo "Relatório em $report_dir/report.md" >&2
    exit "$result"
  }

  # Rede interna: os contêineres se falam, mas não alcançam a internet.
  docker network create --internal "$net" >/dev/null

  # 1. Arquivos. O tar roda num contêiner sem rede e só escreve na pasta de trabalho.
  echo "Conferindo o manifesto e os arquivos..." >&2
  if [ -d "$input" ]; then
    cp -R "$input/." "$pkg/"
  else
    source_file="$(absolute "$input")"
    docker run --rm --network none --user "$uidgid" -v "$source_file:/pacote.tar:ro" \
      -v "$work:/work" --entrypoint tar "$verifier" \
      -xf /pacote.tar -C /work/pkg --no-same-owner --no-same-permissions ||
      { shell_check files "Manifesto e arquivos" "O pacote não é um arquivo .tar ou .tar.gz legível."; finish; }
  fi
  run_cli files /work/pkg /work/out || true
  info="$(run_cli manifest-info /work/pkg 2>/dev/null)" || finish
  engine="$(printf '%s\n' "$info" | sed -n 's/^engine=//p')"
  version="$(printf '%s\n' "$info" | sed -n 's/^version=//p')"
  reference="${reference:-$registry:$version}"
  if [ -z "$db_image" ]; then
    if [ "$engine" = mariadb ]; then db_image="mariadb:11.4"; else db_image="mysql:8.4"; fi
  fi

  target_version="$(docker run --rm --network none --entrypoint node "$target" \
    -p 'require("/app/package.json").version' 2>/dev/null)" ||
    { shell_check site "Site no ar com o pacote" "Não foi possível abrir a imagem em que o site sobe."; finish; }
  if [ "$(printf '%s\n%s\n' "$version" "$target_version" | sort -V | head -n 1)" != "$version" ]; then
    shell_check site "Site no ar com o pacote" \
      "A imagem em que o site sobe é a $target_version, mais antiga que a versão de referência do pacote ($version)."
    finish
  fi

  # 2. Banco vazio, com um usuário comum: o pacote não pode exigir privilégio de administrador.
  echo "Carregando o banco em $db_image..." >&2
  password="$(random_hex 16)"
  docker run -d --name "$prefix-db" --network "$net" \
    -e MYSQL_DATABASE=pacote -e MYSQL_USER=pacote -e MYSQL_PASSWORD="$password" \
    -e MYSQL_ROOT_PASSWORD="$(random_hex 16)" "$db_image" >/dev/null
  i=0
  until docker exec "$prefix-db" sh -c \
    '"$(command -v mysqladmin || command -v mariadb-admin)" ping -h 127.0.0.1 -uroot -p"$MYSQL_ROOT_PASSWORD" --silent' \
    >/dev/null 2>&1; do
    i=$((i + 1))
    [ "$i" -lt 90 ] || { echo "O banco não iniciou." >&2; exit 2; }
    sleep 2
  done
  # O entrypoint ainda pode estar criando o usuário: espera ele entrar.
  i=0
  until docker exec "$prefix-db" sh -c \
    '"$(command -v mysql || command -v mariadb)" -upacote -p"$MYSQL_PASSWORD" -h 127.0.0.1 pacote -e "SELECT 1"' \
    >/dev/null 2>&1; do
    i=$((i + 1))
    [ "$i" -lt 60 ] || { echo "O usuário do banco não ficou pronto." >&2; exit 2; }
    sleep 2
  done
  docker exec "$prefix-db" sh -c \
    '"$(command -v mysql || command -v mariadb)" -uroot -p"$MYSQL_ROOT_PASSWORD" -h 127.0.0.1 -e "CREATE DATABASE referencia; GRANT ALL ON referencia.* TO '"'"'pacote'"'"'@'"'"'%'"'"';"' \
    >/dev/null 2>&1
  package_url="mysql://pacote:$password@$prefix-db:3306/pacote"
  reference_url="mysql://pacote:$password@$prefix-db:3306/referencia"
  code=0
  docker exec -i "$prefix-db" sh -c \
    'exec "$(command -v mysql || command -v mariadb)" -upacote -p"$MYSQL_PASSWORD" -h 127.0.0.1 pacote' \
    <"$pkg/database.sql" 2>"$work/load.err" || code=$?
  run_cli load "$code" /work/load.err /work/out || finish

  # 3. Referência: a versão do manifesto aplica as próprias migrações num banco vazio.
  echo "Montando a estrutura da versão $version..." >&2
  site_env() {
    printf '%s\n' -e "DATABASE_URL=$1" -e BASE_URL=https://pacote.invalid \
      -e "AUTH_SECRET=$(random_hex 32)" -e STATS_URL= -e AGENCY_DIRECTORY_URL= \
      -e UPDATE_CHECK_URL= -e UPDATE_WIZARD_URL= -e NEWS_FEED_URL=
  }
  # shellcheck disable=SC2046 # site_env devolve uma opção por linha, sem espaços.
  docker run --rm --network "$net" $(site_env "$reference_url") "$reference" \
    node dist/db/migrate.js >/dev/null 2>"$work/reference.err" ||
    {
      shell_check structure "Estrutura do banco e migrações" \
        "Não foi possível montar a estrutura da versão de referência $version com a imagem $reference."
      finish
    }

  # 4. Estrutura, quantidades, mídias e o retrato, antes de o site iniciar.
  echo "Conferindo estrutura, quantidades e mídias..." >&2
  run_cli database /work/pkg /work/out || true
  if [ -n "$origin" ]; then
    cp "$origin" "$work/origin.json"
    run_cli compare /work/origin.json /work/out/fingerprint.json /work/out >/dev/null || true
    # Pedida e sem resultado (retrato ilegível ou fora do formato): reprova.
    [ -f "$out/check-comparison.json" ] ||
      shell_check comparison "Comparação com a origem" \
        "Não foi possível comparar com o retrato da origem: o arquivo não é um fingerprint.json do verificador."
  fi

  # 5. O site sobe com o pacote, com uma chave nova, e aplica as migrações que faltam.
  echo "Subindo o site com $target..." >&2
  mkdir -p "$pkg/media"
  chmod -R a+rwX "$pkg/media"
  docker run --rm --network none --entrypoint cat "$target" /app/drizzle/meta/_journal.json \
    >"$work/journal.json"
  # shellcheck disable=SC2046
  docker run -d --name "$prefix-app" --network "$net" $(site_env "$package_url") \
    -v "$pkg/media:/data/media" "$target" >/dev/null
  if ! run_cli site "http://$prefix-app:3000" /work/journal.json /work/out; then
    echo "Log do site (só nesta tela; não vai para o relatório):" >&2
    docker logs --tail 60 "$prefix-app" >&2 2>&1 || true
  fi
  finish
}

compare() {
  [ $# -eq 2 ] || usage
  need docker
  first="$(absolute "$1")"
  second="$(absolute "$2")"
  docker run --rm --network none -v "$first:/a.json:ro" -v "$second:/b.json:ro" \
    "$verifier" node "$cli" compare /a.json /b.json
}

create() {
  output=""
  print=""
  while [ $# -gt 0 ]; do
    case "$1" in
    --fingerprint) print="${2:?}"; shift 2 ;;
    -*) usage ;;
    *) [ -z "$output" ] || usage; output="$1"; shift ;;
    esac
  done
  [ -n "$output" ] || usage
  need docker
  docker compose version >/dev/null 2>&1 || { echo "Este comando precisa do Docker Compose v2." >&2; exit 2; }
  work="$(mktemp -d)"
  mkdir -p "$work/pkg"
  running="$(docker compose ps --status running --services 2>/dev/null | grep -x app || true)"
  cleanup() {
    status=$?
    [ -z "$running" ] || docker compose start app >/dev/null 2>&1 || true
    rm -r -f -- "${work:?}"
    exit "$status"
  }
  trap cleanup EXIT INT TERM

  # Sem a aplicação no ar, banco e mídias ficam parados durante a cópia.
  [ -z "$running" ] || { echo "Parando a aplicação durante a cópia..." >&2; docker compose stop app >/dev/null; }
  echo "Copiando o banco..." >&2
  docker compose exec -T db sh -c '
    export MYSQL_PWD="$MYSQL_PASSWORD"
    if command -v mysqldump >/dev/null 2>&1; then
      exec mysqldump -u"$MYSQL_USER" --single-transaction --no-tablespaces --set-gtid-purged=OFF \
        --skip-triggers --hex-blob --default-character-set=utf8mb4 "$MYSQL_DATABASE"
    fi
    exec mariadb-dump -u"$MYSQL_USER" --single-transaction --no-tablespaces \
      --skip-triggers --hex-blob --default-character-set=utf8mb4 "$MYSQL_DATABASE"' \
    >"$work/pkg/database.sql" 2>"$work/dump.err" || { cat "$work/dump.err" >&2; exit 1; }
  echo "Copiando as mídias e gerando o manifesto..." >&2
  want_print=0
  [ -z "$print" ] || want_print=1
  # Como root: as mídias são do usuário da aplicação, só com leitura para ele
  # (0640). No fim, a pasta de trabalho passa para quem rodou o comando.
  docker compose run --rm --no-deps -T --user 0:0 -v "$work:/work" -e WANT_PRINT="$want_print" \
    -e OWNER="$uidgid" app sh -c "
    node $cli snapshot /work/snapshot.json &&
    node $cli copy-media /work/pkg &&
    node $cli manifest /work/pkg /work/snapshot.json &&
    if [ \"\$WANT_PRINT\" = 1 ]; then node $cli fingerprint /work/fingerprint.json; fi &&
    chown -R \"\$OWNER\" /work"
  umask 077
  tar -C "$work/pkg" -czf "$output" manifest.json database.sql README.md media
  [ -z "$print" ] || cp "$work/fingerprint.json" "$print"
  echo "Pacote gerado em $output. Ele tem dados de clientes: guarde-o com cuidado." >&2
}

[ $# -gt 0 ] || usage
command="$1"
shift
case "$command" in
verify) verify "$@" ;;
compare) compare "$@" ;;
create) create "$@" ;;
*) usage ;;
esac
