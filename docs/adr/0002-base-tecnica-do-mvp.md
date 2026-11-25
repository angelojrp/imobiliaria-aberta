# 0002 · Base técnica do MVP

**Status** · Proposta para validação no ambiente local.

## Contexto

O [MVP](../product/mvp.md) combina um painel autenticado, um site público e um catálogo com fotos, localização e busca simples. A [direção do produto](0001-modalidades-de-implantacao.md) exige que a hospedagem gerenciada e a futura instalação independente usem o mesmo núcleo.

## Proposta

- **Aplicação.** Usar Python 3.13, Django 5.2 LTS e HTML renderizado no servidor, com JavaScript pontual para prévia, filtros e edição de fotos. Os módulos de contas e sites, catálogo, mídia e páginas públicas ficam no mesmo processo de implantação. O Django oferece autenticação, formulários, templates, migrações e interface de armazenamento. [Notas do Django 5.2](https://docs.djangoproject.com/en/5.2/releases/5.2/) · [API de armazenamento](https://docs.djangoproject.com/en/5.2/ref/files/storage/)
- **Persistência.** Usar PostgreSQL 17 com PostGIS e GeoDjango. Validar PostGIS 3.5 como referência inicial e fixar versões de manutenção na primeira configuração reproduzível. Representar coordenadas opcionais como ponto com SRID 4326. A busca por localidade usa os dados de cadastro e funciona para imóveis sem ponto. [Compatibilidade do PostGIS 3.5](https://postgis.net/docs/manual-3.5/postgis_installation.html) · [Instalação do GeoDjango](https://docs.djangoproject.com/en/5.2/ref/contrib/gis/install/)
- **Fotos.** Guardar metadados e chaves no banco. A aplicação usa o contrato de armazenamento do Django para conectar volume persistente local ou serviço privado compatível com S3. Chaves incluem o identificador do site e um identificador opaco do arquivo. A autorização para leitura vem da aplicação.
- **Hospedagem.** Empacotar a aplicação em uma imagem OCI. Usar Docker Compose no desenvolvimento. Na hospedagem gerenciada, o serviço de borda termina o HTTPS e encaminha somente hosts esperados. O artefato da aplicação permite configurar banco, mídia, domínio e segredos por instalação. [Docker Compose](https://docs.docker.com/compose/)

## Consequências

- Um deploy atualiza painel e site público juntos. As fronteiras entre módulos ficam no código, com testes das regras compartilhadas.
- GeoDjango exige bibliotecas nativas na imagem da aplicação. A imagem oficial Docker-PostGIS declara suporte a AMD64. A configuração local deve verificar uma opção reproduzível para ARM64, registrando se usa imagem equivalente ou emulação. [Docker-PostGIS](https://github.com/postgis/docker-postgis)
- O backup precisa cobrir banco e mídia com um ponto de recuperação compatível. A restauração deve ser verificada antes do piloto, incluindo vínculos entre ofertas e fotos.
- Django e PostgreSQL devem acompanhar as atualizações de manutenção das séries escolhidas. [Suporte do Django](https://www.djangoproject.com/download/) · [Política de versões do PostgreSQL](https://www.postgresql.org/support/versioning/)

## Validação inicial

A [issue #9](https://github.com/angelojrp/open-real-estate/issues/9) deve validar uma inicialização limpa com Docker Compose, configuração sem segredos versionados, migrações, verificação da aplicação e uma consulta espacial simples. Registrar versões, arquitetura de execução e resultados na documentação de desenvolvimento.
