# Conectar uma ferramenta à Imobiliária Aberta

Para quem desenvolve um serviço e quer que ele funcione com os sites feitos com a Imobiliária Aberta. Cada site é uma instalação própria, com o seu endereço, e quem decide ligar um serviço é o dono dele. Não há cadastro nem chave do projeto: basta seguir o contrato.

## Sumário

- [O que dá para conectar hoje](#o-que-dá-para-conectar-hoje)
- [O que o sistema nunca envia](#o-que-o-sistema-nunca-envia)
- [Como testar](#como-testar)
- [Como entrar na lista de integrações](#como-entrar-na-lista-de-integrações)
- [Como a lista é mantida](#como-a-lista-é-mantida)

## O que dá para conectar hoje

### Receber as postagens aprovadas

O seu serviço recebe as fotos e a legenda que o dono aprovou no painel e publica no Instagram, usando o aplicativo que você tem aprovado na rede social. O site chama o serviço, e o serviço nunca chama o site. Contrato: [integrador de redes sociais](../social-integrator/README.md).

### Consultar os imóveis por um agente de IA

O seu assistente ou agente lê as ofertas que o site libera e responde com o link do anúncio. A consulta usa o MCP (Model Context Protocol), no endereço `/mcp` de cada site, sem autenticação, só de leitura e com o acesso ligado pelo dono. Contrato: [consultas de agentes de IA](../agents/README.md).

Portais e marketplaces têm contratos próprios, descritos no [índice de `docs/api/`](../README.md), e não entram na lista desta página.

## O que o sistema nunca envia

Nem a postagem nem a consulta levam dados de interessados, clientes ou proprietários, visitas, observações internas, endereço oculto, contas e usuários do painel ou estatísticas.

Da equipe, sai só a identificação profissional que o próprio anúncio mostra: o nome e o CRECI que assinam a legenda e, na consulta por agentes, o nome, o CRECI e o WhatsApp do corretor responsável, quando ele aparece no site. Os contatos públicos da imobiliária também saem na consulta.

## Como testar

O [site de demonstração](https://demo.imobiliariaaberta.com.br) não serve para isso: nele, a consulta por agentes e as redes sociais ficam desligadas. Os dois testes abaixo rodam no seu computador, com dados fictícios. Os comandos são para Linux ou macOS (no Windows, use o WSL).

### Teste do integrador de postagem

Precisa de Docker. Não precisa instalar o site: um [verificador](../social-integrator/README.md#verificador) faz ao serviço os mesmos pedidos que o site faria.

**1.** Suba o [serviço de exemplo](../social-integrator/examples/service.mjs), com a rede social simulada:

```sh
mkdir teste-integrador && cd teste-integrador
curl -fsSLO https://raw.githubusercontent.com/angelojrp/imobiliaria-aberta/main/docs/api/social-integrator/examples/service.mjs
export INTEGRATOR_KEY=chave-ficticia-de-exemplo
docker run -d --name integrador-exemplo -e PORT=4010 -e SERVICE_KEY="$INTEGRATOR_KEY" \
  -v "$PWD/service.mjs:/exemplo/service.mjs:ro" \
  ghcr.io/angelojrp/imobiliaria-aberta:latest node /exemplo/service.mjs
```

**2.** Rode o verificador contra ele:

```sh
docker run --rm --network container:integrador-exemplo -e INTEGRATOR_KEY \
  ghcr.io/angelojrp/imobiliaria-aberta:latest \
  node dist/social/integrators/compatible/cli.js http://127.0.0.1:4010 --local --publish
```

O resultado termina com `Aprovado: o serviço segue o contrato.`

**3.** Pare o exemplo com `docker rm -f integrador-exemplo`.

**Agora o seu serviço.** Com ele rodando no seu computador, troque o passo 2 por um destes, com uma chave de teste dele em `INTEGRATOR_KEY` e a porta no lugar de `4010`. O campo `api` da [apresentação do serviço](../social-integrator/README.md#apresentação-do-serviço) precisa ter a mesma origem do endereço que você passa.

```sh
# Linux
docker run --rm --network host -e INTEGRATOR_KEY ghcr.io/angelojrp/imobiliaria-aberta:latest \
  node dist/social/integrators/compatible/cli.js http://127.0.0.1:4010 --local
# Docker Desktop (macOS e Windows)
docker run --rm -e INTEGRATOR_KEY ghcr.io/angelojrp/imobiliaria-aberta:latest \
  node dist/social/integrators/compatible/cli.js http://host.docker.internal:4010 --local
```

Sem `--publish`, a postagem não é testada e o resultado sai como incompleto. Com `--publish`, a postagem **sai de verdade** se o seu serviço estiver ligado a uma conta real: use uma conta de teste.

O painel de um site só se liga a um serviço que esteja na internet, com `https://`. Para o teste completo, publique o serviço, abra **Redes sociais** no painel de um site de teste e escolha **Outro serviço compatível**.

### Teste da consulta por agentes de IA

Precisa de Git, `make`, Docker com Compose v2 e a porta 3000 livre.

**1.** Suba uma instalação local e deixe o último comando rodando:

```sh
git clone --branch main https://github.com/angelojrp/imobiliaria-aberta.git
cd imobiliaria-aberta
make env
make install
make up
```

**2.** Quando aparecer `Server listening`, abra <http://localhost:3000/instalar> no navegador. O código de instalação do ambiente local é `codigo-exemplo-1234`. Preencha o resto com dados fictícios e toque em **Criar o acesso de dono**. Na etapa da digital ou do rosto, pode escolher **Cadastrar depois e continuar**.

**3.** Em outro terminal, na mesma pasta, carregue os imóveis fictícios. Faça isso só depois do passo 2:

```sh
docker compose -f compose.dev.yaml exec app npm run demo:pilot -- --confirm
```

**4.** No painel (<http://localhost:3000/painel>), abra **Google e Agentes de IA**, toque em **Agentes de IA** e em **Ligar acesso**.

**5.** Faça a primeira consulta:

```sh
curl -s http://localhost:3000/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search_offers","arguments":{"purpose":"rent"}}}'
```

A resposta traz os imóveis fictícios para alugar, cada um com o link do anúncio. O cliente MCP que roda no seu computador usa o mesmo endereço, `http://localhost:3000/mcp`, sem autenticação. Um assistente que acessa o site pela internet não alcança o `localhost`: para ele, instale um site de teste com endereço público `https://`, pelo [roteiro de instalação](../../guides/installation.md) ou pelo [guia do servidor próprio](../../guides/docker.md), e siga o [guia para ligar um assistente](../../guides/assistentes-de-ia.md).

**6.** No fim, pare o `make up` e apague o ambiente, com o banco, usando `docker compose -f compose.dev.yaml down -v`.

## Como entrar na lista de integrações

A lista reúne os serviços que o site do projeto e os guias citam pelo nome. Ela tem duas categorias: **assistentes de IA** e **serviços de postagem e gestão de mídias sociais**. As regras estão no [ADR-029](../../adr/adr-029-citacao-de-servicos-de-terceiros.md). Outra categoria pede a revisão dele.

Para entrar, o serviço precisa:

- **funcionar com o que já existe:** o assistente consulta o site por `/mcp`, e o serviço de postagem segue o contrato público ou já tem adaptador na lista do painel;
- **ter preço, termos e política de privacidade públicos**;
- **passar na conferência do mantenedor**, num site de teste com imóveis fictícios.

Peça pelo formulário [Incluir meu serviço na lista de integrações](https://github.com/angelojrp/imobiliaria-aberta/issues/new?template=integracao.yml). Ele pede o que o serviço faz, o custo, o contato técnico e a **evidência do seu teste**, com a data e a versão do sistema:

| Categoria | Evidência |
| --- | --- |
| Serviço de postagem | O relatório do verificador, de preferência com `--publish` numa conta de teste e o resultado `Aprovado`. |
| Assistente de IA | Capturas ou o texto de uma conversa em que o assistente, ligado a um site de teste, responde com os imóveis fictícios e os links. |

Para saber a versão: no verificador, `docker run --rm ghcr.io/angelojrp/imobiliaria-aberta:latest node -p "require('./package.json').version"`; na instalação local, o campo `version` do `package.json`.

A página do formulário é pública, e abri-la pede uma conta gratuita no GitHub. Não escreva nela chaves, senhas, acessos a contas de teste nem dados pessoais.

Estar na lista de citações não põe o serviço na lista do painel, que exige um adaptador no código, com as [regras do ADR-028](../../adr/adr-028-postagem-nas-redes-por-integrador.md#2-regras-da-lista). Um serviço que só segue o contrato continua disponível ao dono em **Outro serviço compatível**, com ou sem a citação.

## Como a lista é mantida

- **Quem confere:** o mantenedor do projeto. A citação entra por um PR, com a data e a versão da conferência. Sem conferência, o serviço não aparece.
- **Ordem:** alfabética dentro de cada categoria, sem destaque nem recomendação. Ninguém paga para aparecer, e não há logotipo nem link de afiliado.
- **Custo:** quando o serviço pode cobrar, o texto diz que o valor é cobrado pelo serviço, não pelo projeto.
- **Validade:** a conferência vale 12 meses e é refeita antes disso se o contrato ou o adaptador mudar de forma incompatível.
- **Quando um serviço sai:** quando a conferência falha e não há correção, vence ou não é refeita; quando o serviço acaba, passa a não permitir o uso ou perde o adaptador; ou quando o próprio serviço pede. Sair da lista não desliga quem já usa o serviço.

O atendimento é voluntário: o projeto não promete suporte nem prazo para conferir um pedido, e a lista não é uma avaliação do serviço.
