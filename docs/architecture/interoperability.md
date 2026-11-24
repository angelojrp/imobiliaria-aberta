# Interoperabilidade

O site é o primeiro consumidor dos dados. Importação, exportação e compartilhamento entram quando houver casos concretos de troca de dados entre sistemas ou instalações.

## Direção proposta

- Definir um núcleo pequeno de dados e documentar suas extensões.
- Priorizar o estudo do VRSync para integração com sistemas brasileiros e consultar o dicionário RESO como referência semântica.
- Mapear os campos externos para o núcleo por adaptadores. Registrar transformações, campos ausentes e perdas de informação.
- Avaliar JSON Schema para os dados, OpenAPI para interfaces HTTP, GeoJSON para geometrias e Schema.org para descoberta na web. Avaliar MCP na etapa de integração com agentes.
- Distinguir os campos publicados no próprio site, os autorizados para a rede e os disponibilizados para agentes. Cada finalidade de compartilhamento deve ter autorização explícita.

Quando houver rede compartilhada, documentar o efeito da revogação sobre novas sincronizações e cópias já recebidas. Identificadores, política de versões e tratamento de registros duplicados precisam de exemplos e critérios de aceite antes de uma implementação comum.
