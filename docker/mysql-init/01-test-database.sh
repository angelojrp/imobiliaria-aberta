# Cria o banco de testes e dá acesso ao usuário da aplicação.
# Carregado (source) pelo entrypoint das imagens oficiais do MySQL e do MariaDB.
client="$(command -v mysql || command -v mariadb)"
"$client" --protocol=socket -uroot -p"${MYSQL_ROOT_PASSWORD}" <<SQL
CREATE DATABASE IF NOT EXISTS \`${MYSQL_DATABASE}_test\`;
GRANT ALL PRIVILEGES ON \`${MYSQL_DATABASE}_test\`.* TO '${MYSQL_USER}'@'%';
FLUSH PRIVILEGES;
SQL
