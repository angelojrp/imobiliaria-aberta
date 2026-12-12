# UFs e municípios do IBGE

Lista oficial das Unidades da Federação e dos municípios brasileiros, usada no cadastro do imóvel ([#163](https://github.com/angelojrp/imobiliaria-aberta/issues/163), [ADR-006](../../docs/adr/adr-006-modelo-do-catalogo.md#atualização--ufs-e-municípios-do-ibge-163)).

| Arquivo | Colunas | Linhas |
| --- | --- | --- |
| `ufs.csv` | `codigo_ibge` (2 dígitos), `sigla`, `nome` | 27 |
| `municipios.csv` | `codigo_ibge` (7 dígitos), `nome`, `uf` (sigla) | 5.571 |

## Fonte, data de referência e licença

- **Fonte:** IBGE — Instituto Brasileiro de Geografia e Estatística, API de localidades (`https://servicodados.ibge.gov.br/api/v1/localidades`), endpoints `/estados` e `/municipios`.
- **Data de referência:** 2026-12-02, dia em que a lista foi baixada.
- **Licença:** os dados que o IBGE publica são de domínio público, e o uso pede a citação da fonte ("Fonte: IBGE"). Os nomes e os códigos são informação oficial, que a Lei 9.610/1998 (art. 8º) não protege por direito autoral. A citação da fonte está no [`NOTICE`](../../NOTICE).

O site no ar nunca consulta o IBGE. Os arquivos entram no banco pelas migrações:

- `drizzle/0011_ufs_e_municipios.sql` cria as tabelas `states` e `cities`.
- `drizzle/0012_carga_ibge_2026_12.sql` carrega as listas. Ela é gerada destes arquivos: não a edite à mão.

## Atualizar quando o IBGE publicar mudanças

Quando o IBGE criar ou renomear um município:

1. Baixe a lista e reescreva os CSV: `npm run ibge -- baixar`. O script confere o formato (27 UFs, códigos do IBGE, nomes) antes de gravar.
2. Atualize a data de referência acima e confira a diferença com `git diff data/ibge/`.
3. Crie uma migração vazia: `docker compose -f compose.dev.yaml run --rm app npm run db:generate -- --custom --name carga_ibge_AAAA_MM`.
4. Escreva nela a carga: `docker compose -f compose.dev.yaml run --rm app npm run ibge -- sql drizzle/<número>_carga_ibge_AAAA_MM.sql`.
5. Rode `make migrate test`. O `test/places.test.ts` confere se a última migração `carga_ibge` é a gerada dos CSV e se o banco tem todos os municípios deles.

A carga usa o código do IBGE como chave: o município que já existe só recebe o nome novo, e os imóveis ligados a ele passam a mostrar esse nome. Nunca edite uma migração já publicada.
