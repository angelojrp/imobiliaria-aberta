#!/bin/sh
# Teste do pacote de mudança (#459, ADR-027) com a imagem oficial. Sobe o
# docker-compose.yml de produção com os dados fictícios do site de demonstração,
# mais um proprietário e um alerta, e confere:
#
#   - o pacote gerado por "hosting-package.sh create" passa no verificador, e o
#     banco carregado é igual ao de origem, registro a registro;
#   - um pacote com uma foto, um registro ou uma tabela a menos é reprovado, com
#     a indicação do que faltou.
#
#   sh scripts/hosting-package-smoke.sh <imagem> [banco]
#   ex.: sh scripts/hosting-package-smoke.sh imobiliaria-aberta:local mariadb:11.4
#
# A imagem precisa existir localmente. O banco padrão é o mysql:8.4. Usado pelo
# ci.yml e pelo release.yml (make hosting-package-smoke). Com PACKAGE_OUT, o
# pacote aprovado e o relatório ficam nessa pasta (o release.yml os anexa).
set -eu

image="${1:?informe a imagem, por exemplo imobiliaria-aberta:local}"
db_image="${2:-mysql:8.4}"
root=$(cd "$(dirname "$0")/.." && pwd -P)
project="imobiliaria-aberta-pacote-$$"
work=$(mktemp -d)
tool="$root/scripts/hosting-package.sh"

export COMPOSE_PROJECT_NAME="$project"
export COMPOSE_FILE="docker-compose.yml:compose.package.yaml"
export HOSTING_PACKAGE_IMAGE="$image"

cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then
    echo "Falhou. Log dos contêineres:" >&2
    (cd "$work" && docker compose logs --no-color --tail=60 >&2) || true
  fi
  (cd "$work" && docker compose down --volumes --remove-orphans >/dev/null 2>&1) || true
  rm -r -f -- "${work:?}"
  exit "$status"
}
trap cleanup EXIT

fail() {
  echo "::error::$*" >&2
  exit 1
}

cp "$root/docker-compose.yml" "$work/docker-compose.yml"
cp "$root/docker/compose.package.yaml" "$work/compose.package.yaml"
cp -R "$root/demo" "$work/demo"
cat >"$work/.env" <<EOF
DOMAIN=localhost
AUTH_SECRET=$(od -An -tx1 -N32 /dev/urandom | tr -d ' \n')
INSTALL_CODE=$(od -An -tx1 -N8 /dev/urandom | tr -d ' \n')
DB_PASSWORD=$(od -An -tx1 -N24 /dev/urandom | tr -d ' \n')
SMOKE_IMAGE=$image
SMOKE_DB_IMAGE=$db_image
EOF
cd "$work"

sql() {
  docker compose exec -T db sh -c \
    'MYSQL_PWD="$MYSQL_PASSWORD" exec "$(command -v mysql || command -v mariadb)" -N -u"$MYSQL_USER" "$MYSQL_DATABASE"'
}

# 1. Uma instalação oficial com a imobiliária fictícia da demonstração.
docker compose up --detach --wait --wait-timeout 300 db app
i=0
until [ "$(echo 'SELECT COUNT(*) FROM properties' | sql 2>/dev/null || echo 0)" -gt 0 ]; do
  i=$((i + 1))
  [ "$i" -lt 60 ] || fail "os dados fictícios da demonstração não foram carregados."
  sleep 2
done
docker compose stop app >/dev/null
# Proprietário, parceiro e alerta, que a demonstração não tem: o pacote leva os dados de terceiros.
sql <<'SQL'
INSERT INTO property_owners (property_id, name, phone, email, notify_before_expiry, created_at, updated_at)
  SELECT p.id, 'Proprietária Fictícia', '5571999990000', 'proprietaria@exemplo.com.br', 1, NOW(3), NOW(3)
  FROM properties p LEFT JOIN property_owners o ON o.property_id = p.id
  WHERE o.property_id IS NULL ORDER BY p.id LIMIT 1;
INSERT INTO partnerships (id, property_id, name, phone, share_bp, created_at, updated_at)
  SELECT '00000000-0000-4000-8000-000000000528', p.id, 'Parceiro Fictício', '5571999990001', 5000, NOW(3), NOW(3)
  FROM properties p LEFT JOIN partnerships s ON s.property_id = p.id
  WHERE s.property_id IS NULL ORDER BY p.id LIMIT 1;
INSERT INTO search_alerts (id, email, consent_version, consent_at, created_at)
  VALUES ('00000000-0000-4000-8000-000000000459', 'alerta@exemplo.com.br', 'alert-v1', NOW(3), NOW(3));
SQL
for table in contacts customers service_history service_tasks visits property_owners partnerships search_alerts property_photos terms; do
  [ "$(echo "SELECT COUNT(*) FROM $table" | sql)" -gt 0 ] || fail "a origem não tem registros em $table."
done
echo "Origem: instalação com dados fictícios, inclusive contatos, fichas de cliente, visitas, proprietários e alertas."

# 2. O pacote da própria imagem oficial passa no verificador, igual à origem.
sh "$tool" create pacote.tar.gz --fingerprint origem.json
sh "$tool" verify pacote.tar.gz --image "$image" --reference "$image" --origin origem.json --report ok >/dev/null ||
  { cat ok/report.md >&2; fail "o pacote da imagem oficial foi reprovado."; }
grep -q '^\*\*Resultado: aprovado\*\*' ok/report.md || fail "o relatório não diz aprovado."
grep -q 'registros iguais aos da origem' ok/report.md || fail "a comparação com a origem não rodou."
echo "Aprovado: o pacote da imagem oficial ($db_image) sobe e é igual à origem."
if [ -n "${PACKAGE_OUT:-}" ]; then
  mkdir -p "$PACKAGE_OUT"
  cp pacote.tar.gz "$PACKAGE_OUT/"
  cp ok/report.md "$PACKAGE_OUT/relatorio.md"
fi

# Reprovado, com o texto esperado no relatório.
rejected() {
  name="$1"
  expected="$2"
  if sh "$tool" verify "$name" --image "$image" --reference "$image" --origin origem.json --report "r-$name" >/dev/null; then
    fail "o pacote $name foi aprovado."
  fi
  grep -qF -- "$expected" "r-$name/report.md" ||
    { cat "r-$name/report.md" >&2; fail "o relatório do pacote $name não diz: $expected"; }
  echo "Reprovado como esperado: $name ($expected)."
}

# Cópia do pacote, com o banco tirado de novo da origem alterada e as quantidades originais.
mutated() {
  rm -r -f "$1"
  mkdir "$1"
  tar -xzf pacote.tar.gz -C "$1"
}
redump() {
  docker compose exec -T db sh -c '
    if command -v mysqldump >/dev/null 2>&1; then
      MYSQL_PWD="$MYSQL_PASSWORD" exec mysqldump -u"$MYSQL_USER" --single-transaction \
        --no-tablespaces --set-gtid-purged=OFF --skip-triggers --hex-blob "$MYSQL_DATABASE"
    fi
    MYSQL_PWD="$MYSQL_PASSWORD" exec mariadb-dump -u"$MYSQL_USER" --single-transaction \
      --no-tablespaces --skip-triggers --hex-blob "$MYSQL_DATABASE"' >"$1/database.sql"
}
rehash() {
  docker run --rm --network none --user "$(id -u):$(id -g)" -v "$work/$1:/pkg" "$image" \
    node dist/hosting-package/cli.js rehash /pkg
}

# A comparação pedida com um retrato ilegível reprova, em vez de sumir do relatório.
printf '{"engine":' >retrato-cortado.json
if sh "$tool" verify pacote.tar.gz --image "$image" --reference "$image" --origin retrato-cortado.json \
  --report r-retrato >/dev/null; then
  fail "o pacote foi aprovado com um retrato da origem ilegível."
fi
grep -qF "Não foi possível comparar com o retrato da origem" r-retrato/report.md ||
  fail "o relatório não diz que a comparação não rodou."
echo "Reprovado como esperado: retrato da origem ilegível."

# 3. Uma foto a menos.
mutated sem-foto
photo=$(echo 'SELECT storage_key FROM property_photos ORDER BY storage_key LIMIT 1' | sql)
rm "sem-foto/media/$photo"
rehash sem-foto
rejected sem-foto "$photo (property_photos.storage_key)"

# 4. Um registro a menos.
mutated sem-registro
alert="00000000-0000-4000-8000-000000000459"
echo "DELETE FROM search_alerts WHERE id = '$alert'" | sql
redump sem-registro
rehash sem-registro
rejected sem-registro "search_alerts: o manifesto diz"
grep -qF "search_alerts: faltam 1 registros: $alert" r-sem-registro/report.md ||
  fail "a comparação não apontou o registro que faltou."

# 5. Uma tabela a menos.
mutated sem-tabela
echo 'SET FOREIGN_KEY_CHECKS = 0; DROP TABLE property_owners' | sql
redump sem-tabela
rehash sem-tabela
rejected sem-tabela "falta a tabela property_owners"

echo "Teste do pacote de mudança concluído com $image e $db_image."
