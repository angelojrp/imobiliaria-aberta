# Pacote de mudança e homologação

Esta página é para empresas que entregam o site da Imobiliária Aberta pronto ao corretor. O corretor precisa poder sair delas **com os dados completos**, sem contratar ninguém para tratá-los. Quem entrega esses dados é a empresa, no painel do cliente: ela já guarda o banco e as fotos. O projeto diz como é o pacote e confere se ele funciona ([ADR-027](../adr/adr-027-pacote-de-mudanca-de-hospedagem.md)).

- **Formato do pacote:** [especificação](../api/hosting-package/README.md), com o [exemplo fictício](../api/hosting-package/examples/manifest.json).
- **Verificador:** um comando, com Docker, para a empresa testar sozinha antes de se candidatar ([como usar](../api/hosting-package/README.md#verificador)).

A exportação do painel do site ([ADR-012](../adr/adr-012-exportacao-e-importacao-dos-dados.md)) continua como está e não substitui o pacote: ela deixa de fora contatos, visitas, proprietários e alertas.

## O que a empresa oferece

- **Exportação no painel do cliente**, a qualquer momento, sem chamado e sem custo, com uma nova autenticação antes do download e um link que expira.
- **O pacote completo**, no [formato publicado](../api/hosting-package/README.md), que sobe na versão oficial sem conversão nem edição de dados. Com versão modificada, converter para a estrutura oficial é obrigação da empresa.
- **A chave do site** (`AUTH_SECRET`) à parte, na mesma tela, para o corretor que quiser manter o e-mail de envio, os avisos no celular e os endereços dos feeds dos portais. Ela nunca vai dentro do pacote.
- **A importação** de um pacote tirado de uma instalação oficial, para quem chega de outra hospedagem.
- **O pacote depois do cancelamento**, por um prazo publicado.
- **Os temas de fora do projeto**, à parte, quando o corretor tem algum na pasta de `THEMES_DIR` ([ADR-030](../adr/adr-030-temas-do-site.md)): eles não fazem parte do pacote.

## A homologação

A empresa faz as etapas sozinha e publica o resultado na issue da [candidatura](hosting-providers.md#etapas-até-entrar-na-lista). O projeto repete as etapas numa conta de teste, como na conferência da instalação. Use só dados fictícios.

1. **Carga.** Uma imobiliária de exemplo, fictícia, é criada num site contratado como um corretor faria, com imóveis, fotos e a identidade do site.
2. **Uso.** Registros são criados e alterados pelo painel do site, inclusive contatos, visitas, proprietários e alertas.
3. **Exportação.** O pacote é baixado no painel do cliente da empresa, sem ajuda dela.
4. **Importação.** O pacote sobe numa instalação nova da imagem oficial, seguindo só o `README.md` do pacote. O dono entra no site novo e vê os registros da etapa 2.
5. **Comparação.** O verificador confere o pacote e o site no ar com ele:

   ```sh
   sh hosting-package.sh verify pacote-da-empresa.tar.gz --report etapa-5
   ```

6. **Caminho inverso.** O [pacote de exemplo](#o-pacote-de-exemplo) da versão oficial é importado na empresa, na mesma versão. Logo depois, sem usar nem visitar o site, a empresa exporta de novo, e o verificador compara o pacote exportado com o retrato do original, registro a registro:

   ```sh
   sh hosting-package.sh verify pacote-exportado-de-volta.tar.gz \
     --origin fingerprint-do-exemplo.json --report etapa-6
   ```

   Só os dados de funcionamento da instalação podem mudar (sessões, códigos de acesso e o resultado da busca de versão nova): a comparação os mostra como nota, sem reprovar.

7. **Saída.** A conta de teste é cancelada, e a exportação é repetida dentro do prazo publicado. O pacote passa no verificador como na etapa 5.

**Aprovada** é a empresa cujos pacotes das etapas 5, 6 e 7 passam no verificador, sem nenhuma edição de dados, e cujo site novo da etapa 4 abre com o dono entrando.

## O pacote de exemplo

Cada versão publicada leva anexados o `pacote-de-exemplo-vX.Y.Z.tar.gz`, tirado da imagem oficial com os dados fictícios do site de demonstração, e o relatório dele. O retrato do banco (`fingerprint.json`) sai do verificador:

```sh
sh hosting-package.sh verify pacote-de-exemplo-vX.Y.Z.tar.gz --report exemplo
# o retrato fica em exemplo/fingerprint.json
```

## O resultado publicado

Na issue da candidatura, a empresa publica, para cada etapa com verificador, o `report.md`. Ele mostra a data, a versão do verificador, a versão oficial de referência, o banco de origem, a versão em que o site subiu e o resultado de cada conferência. **O relatório não leva o valor de nenhum registro**: só nomes de tabelas e colunas, quantidades, chaves primárias que são identificadores e chaves das mídias. Não publique o pacote, que tem dados de clientes, mesmo fictícios, nem a chave do site.

O projeto registra na lista a data da última homologação e a versão usada.

## Quando repetir

- Antes de entrar na lista e a cada 12 meses.
- Quando a empresa mudar a própria versão do site ou a exportação.
- Quando um corretor relatar que não conseguiu migrar, e o projeto conseguir repetir a falha.

**Reprovou:** a empresa tem 30 dias para corrigir, como nas outras [regras de permanência](hosting-providers.md#permanência-na-lista). Se o corretor não consegue sair de jeito nenhum, porque a exportação não existe ou não entrega um pacote que suba, a empresa sai da lista na hora.
