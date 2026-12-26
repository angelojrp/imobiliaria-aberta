# Integrador de redes sociais · contrato 1

Contrato entre a instalação e um **integrador**: um serviço que tem o aplicativo aprovado pela rede social e publica o que o site envia ([ADR-028](../../adr/adr-028-postagem-nas-redes-por-integrador.md), #466). Qualquer empresa pode oferecer o seu. O dono do site escolhe **Outro serviço compatível** no painel, informa o endereço e autoriza.

Este guia basta para implementar o serviço, sem ler o código da instalação. O [verificador](#verificador) confere se ele segue o contrato.

Neste documento, **precisa** indica obrigação, **recomenda-se** indica uma prática que só deve ser diferente com motivo, e **pode** indica uma opção.

## Sumário

- [Visão geral](#visão-geral)
- [Regras comuns](#regras-comuns)
- [Apresentação do serviço](#apresentação-do-serviço)
- [Contas](#contas)
- [Fotos](#fotos)
- [Postagem](#postagem)
- [Sem duplicar](#sem-duplicar)
- [Respostas de erro](#respostas-de-erro)
- [O que o serviço precisa cumprir](#o-que-o-serviço-precisa-cumprir)
- [Verificador](#verificador)
- [Esquemas e exemplos](#esquemas-e-exemplos)
- [Versões](#versões)

## Visão geral

1. O dono contrata o serviço, liga nele a conta do Instagram e cria uma **chave**.
2. No painel do site, ele informa o endereço do serviço. O site lê a [apresentação](#apresentação-do-serviço) e mostra o endereço, o que será enviado e a política de privacidade.
3. O dono cola a chave. O site confere a ligação lendo as [contas](#contas), e o dono escolhe uma.
4. Para cada imóvel, o dono **aprova a postagem no painel do site**. Só então o site envia as [fotos](#fotos) e pede a [publicação](#postagem).
5. O site consulta a situação até a postagem sair ou falhar. O serviço nunca chama o site.

```mermaid
sequenceDiagram
  autonumber
  actor Dono
  participant I as Instalação
  participant S as Integrador
  Dono->>I: informa o endereço do serviço
  I->>S: GET /.well-known/imobiliaria-aberta-social-integrator
  S-->>I: nome, API, termos e privacidade
  Dono->>I: confere e cola a chave
  I->>S: GET <api>/accounts
  S-->>I: contas ligadas
  Dono->>I: aprova a postagem de um imóvel
  loop cada foto
    I->>S: POST <api>/photos (Idempotency-Key)
    S-->>I: id da foto
  end
  I->>S: POST <api>/posts (Idempotency-Key)
  S-->>I: id da postagem
  Note over S: publica na hora
  loop até sair ou falhar
    I->>S: GET <api>/posts/<id>
    S-->>I: situação e link
  end
```

A versão 1 publica **uma ou mais fotos com legenda** no feed do Instagram. Story, vídeo, agendamento e edição não fazem parte dela.

## Regras comuns

- **Endereço:** `https`, com certificado válido e endereço IP público. O site não segue redirecionamento: uma resposta `3xx` conta como falha.
- **Respostas:** JSON em UTF-8, com `Content-Type: application/json`, até 256 KiB. Campos que este guia não cita são ignorados.
- **Tempo:** até 5 segundos para responder a um `GET` e até 30 segundos para um `POST`. Se publicar leva mais tempo, responda logo com `publishing`.
- **Chave:** todo pedido à API leva `Authorization: Bearer <chave>`. A chave tem de 16 a 300 caracteres visíveis do ASCII, sem espaço. A apresentação do serviço é lida **sem** chave.
- **Identificação:** o site manda `User-Agent: imobiliaria-aberta`, sem a versão. Não manda cookie, `Referer` nem o endereço da instalação.
- **Identificadores** de conta, foto e postagem: até 100 letras, números, `.`, `_`, `~` ou `-`, começando por letra ou número.

## Apresentação do serviço

`GET https://<endereço>/.well-known/imobiliaria-aberta-social-integrator`, sem autenticação. O endereço é a origem (domínio e porta) que o dono digitou: o documento fica sempre na raiz dela.

```json
{
  "version": "1",
  "name": "Integrador Exemplo",
  "api": "https://integrador.exemplo.test/api/v1",
  "links": {
    "service": "https://integrador.exemplo.test/precos",
    "accounts": "https://integrador.exemplo.test/contas",
    "keys": "https://integrador.exemplo.test/chaves",
    "terms": "https://integrador.exemplo.test/termos",
    "privacy": "https://integrador.exemplo.test/privacidade"
  }
}
```

| Campo | Valor |
| --- | --- |
| `version` | Versão do contrato: `"1"`. |
| `name` | Nome do serviço, até 60 caracteres, em texto simples, sem caracteres invisíveis. O painel o mostra junto do endereço. |
| `api` | Endereço base da API, sem barra no fim. Precisa estar na **mesma origem** do documento: a chave só vai para o endereço que o dono viu. |
| `links.service` | Página do serviço, com o preço. |
| `links.accounts` | Onde o dono liga a conta do Instagram. |
| `links.keys` | Onde o dono cria e revoga as chaves. |
| `links.terms` | Termos de serviço. |
| `links.privacy` | Política de privacidade. |

Todos são obrigatórios. Os links são páginas públicas `https` e podem ficar em outro domínio.

O site guarda a apresentação quando o dono autoriza e não a relê sozinho. Se `api` mudar, o dono precisa ligar de novo: mantenha o endereço anterior no ar durante a troca.

## Contas

`GET <api>/accounts` responde `200` com as contas em que a chave pode publicar:

```json
{
  "version": "1",
  "accounts": [
    {
      "id": "conta-88104",
      "network": "instagram",
      "name": "imobiliariaexemplo",
      "active": true,
      "group": "Imobiliária Exemplo",
      "limits": {
        "captionMax": 2200,
        "photosMax": 10,
        "photoMaxBytes": 8388608,
        "minRatio": 0.8,
        "maxRatio": 1.91
      }
    },
    {
      "id": "conta-88105",
      "network": "instagram",
      "name": "aluguel.exemplo",
      "active": false
    }
  ]
}
```

| Campo | Valor |
| --- | --- |
| `id` | Identificador da conta. Não muda enquanto ela existir no serviço. |
| `network` | `instagram`. O site ignora contas de outras redes. |
| `name` | Nome do perfil, sem `@`, até 100 caracteres. |
| `active` | `false` quando a rede social não aceita mais a autorização. A conta continua na lista, e o painel pede ao dono que a ligue de novo. |
| `group` | Opcional. Projeto ou espaço de trabalho, para o dono distinguir contas parecidas. |
| `limits` | Opcional. O que a conta aceita: caracteres da legenda (contados como code points do Unicode), fotos por postagem, bytes por foto (pelo menos 1 MiB) e a menor e a maior proporção (largura dividida pela altura; a faixa precisa incluir `1`). Sem ele, valem os números do exemplo. |

A lista vem inteira numa resposta, com até 200 contas. Sem nenhuma conta, `accounts` é vazia.

**Esta chamada também confere a ligação.** O site a faz quando o dono salva a chave, abre a tela ou toca em **Verificar agora**, e uma vez por dia. Por isso ela precisa responder `401` a uma chave que não vale e `403` a uma chave sem permissão de enviar fotos **ou** de publicar.

## Fotos

`POST <api>/photos?account=<id da conta>`, com `Content-Type: image/jpeg`, `Idempotency-Key` e os bytes do JPEG no corpo, sem formulário. O id da conta vai codificado para URL, e o arquivo tem até `photoMaxBytes`. A resposta é `201` (ou `200`):

```json
{
  "id": "foto-1001",
  "state": "ready"
}
```

| `state` | Significado |
| --- | --- |
| `ready` | Pode entrar numa postagem. |
| `processing` | Ainda não. O site consulta de novo mais tarde. |
| `failed` | Não pode ser usada. A postagem falha antes de sair. Um arquivo inválido também pode ser recusado no envio, com `422`. |

`GET <api>/photos/<id>` responde `200` com o mesmo documento, ou `404` se a foto não existe.

As fotos chegam prontas para a rede: 1080 px de largura, ou menos se a original for menor, todas na mesma proporção, dentro dos limites da conta. O serviço não precisa conferir as medidas. A foto fica disponível por pelo menos **48 horas** depois do envio, porque o pedido de publicação pode vir bem depois dela, e só vale para a conta em que foi enviada. **Enviar uma foto não publica nada.**

## Postagem

`POST <api>/posts`, com `Content-Type: application/json` e `Idempotency-Key`:

```json
{
  "version": "1",
  "account": "conta-88104",
  "caption": "Casa com quintal em Porto Seguro\n\nR$ 480.000\n\nhttps://www.imobiliaria.exemplo.test/i/abc123?o=ig",
  "photos": ["foto-1001", "foto-1002"]
}
```

O dono já aprovou exatamente este conteúdo: o serviço **publica na hora**, sem pedir outra aprovação e sem mudar a legenda, as fotos ou a ordem delas. `photos` tem de 1 a 10 fotos, da mesma conta. O corpo tem até 64 KiB e só estes campos: o serviço pode recusar outros.

A resposta é `201` (ou `200`), assim que o pedido estiver guardado:

```json
{
  "id": "postagem-501",
  "state": "publishing"
}
```

`GET <api>/posts/<id>` responde `200` com a situação atual, ou `404` se a postagem não existe:

```json
{
  "id": "postagem-501",
  "state": "published",
  "url": "https://www.instagram.com/p/Exemplo123/"
}
```

| `state` | Quando |
| --- | --- |
| `publishing` | Aceita e a caminho. |
| `published` | A rede social publicou. `url` traz o link da postagem, em `instagram.com`. Se ele ainda não existe, mande `null` ou omita o campo: o site consulta de novo algumas vezes. |
| `failed` | **É certo** que não saiu e que não vai sair. Na dúvida, continue em `publishing`. |

O site consulta depois de 10, 25 e 55 segundos e, daí em diante, com intervalos maiores, por cerca de quatro horas. Sem `published` nem `failed` nesse prazo, o painel pede ao dono que confira o Instagram. A situação fica disponível por pelo menos 30 dias.

## Sem duplicar

Uma resposta pode se perder no caminho. O site então repete o **mesmo pedido**, com a mesma `Idempotency-Key` e o mesmo corpo, byte a byte, por até 20 horas contadas do primeiro envio daquele pedido. Vale para `POST /photos` e `POST /posts`. O serviço precisa guardar cada identificador por **pelo menos 24 horas** desde o primeiro pedido e responder assim:

| Pedido | Resposta |
| --- | --- |
| Identificador novo | Atende e guarda o resultado. |
| Mesmo identificador, mesmo corpo | `200` ou `201`, com o **mesmo `id`**, sem criar outra foto nem outra postagem. `state` pode ser o atual. Vale mesmo que a conta tenha perdido a autorização depois. |
| Mesmo identificador, corpo ou conta diferente | `422`, sem criar nada. |
| Mesmo identificador, com o primeiro pedido ainda em andamento | `409`, ou espera e devolve a mesma resposta. |

O identificador tem até 100 letras, números ou hífens e vale por **cliente do serviço** e por recurso (fotos ou postagens), **nunca por chave**: o dono pode trocar a chave entre um envio e a repetição, e o pedido repetido com a chave nova não pode publicar de novo. Pelo mesmo motivo, qualquer chave do mesmo cliente que alcance a conta consulta as fotos e as postagens dela.

Guarde o identificador **antes** de chamar a rede social: se o serviço reiniciar no meio, o pedido repetido não pode publicar de novo. Um pedido recusado (`4xx`) pode ser esquecido.

Quando o dono decide tentar de novo depois de uma falha, o site manda outro identificador: é uma postagem nova.

## Respostas de erro

O site decide só pelo status. O corpo é opcional e nunca aparece no painel.

| Status | Significado | O que o site faz |
| --- | --- | --- |
| `401` | Chave ausente, errada, vencida ou revogada. | Para e pede outra chave ao dono. |
| `402` | A conta no serviço está sem plano ativo. | Para e leva o dono ao serviço. |
| `403` | A chave não tem a permissão, em qualquer recurso. | Para e pede outra chave ao dono. |
| `404` | Só em `GET`: a foto ou a postagem pedida não existe. | Não usa a foto; consulta a postagem de novo. |
| `409`, `429`, `5xx` | Não deu para atender agora. | Repete o mesmo pedido depois de 1, 5, 15 e 60 minutos e, daí em diante, a cada 3 horas. |
| Outro `4xx` | O pedido foi lido e recusado: corpo fora do formato, `Idempotency-Key` ausente, conta que não é da chave ou que perdeu a autorização, foto que não existe, é de outra conta ou não está pronta. Prefira `422`. | Diz ao dono que o serviço recusou. |

Uma recusa (`4xx`) a `POST /posts` afirma que **nada foi nem será publicado** por aquele pedido. Se não há certeza, responda `5xx`.

## O que o serviço precisa cumprir

- Ter o aplicativo aprovado pela rede social e publicar pela API oficial dela.
- Deixar o dono criar e revogar a chave sozinho. Uma chave revogada responde `401` na hora.
- Dar à chave só o que este contrato usa: ler as contas, enviar fotos, publicar e consultar a situação.
- Publicar só o que chega em `POST /posts`, uma vez, na conta indicada.
- Manter públicos o preço, os termos e a política de privacidade, que diz onde os dados ficam, por quanto tempo e como pedir a exclusão.
- Não gravar a chave em log e guardá-la só como resumo criptográfico ou cifrada.

O projeto não avalia, não recomenda e não cobra dos serviços. O contrato e a responsabilidade são entre o dono do site e o serviço.

## Verificador

Um comando faz ao serviço os mesmos pedidos que o site faria, com duas fotos geradas na hora, e diz o que não segue o contrato. Precisa de Docker e de uma chave de teste, que vai pelo ambiente e nunca aparece no resultado:

```sh
export INTEGRATOR_KEY='<chave de teste>'
docker run --rm -e INTEGRATOR_KEY ghcr.io/angelojrp/imobiliaria-aberta:latest \
  node dist/social/integrators/compatible/cli.js https://integrador.exemplo.test
```

| Etapa | O que confere |
| --- | --- |
| Apresentação do serviço | Documento no lugar e no formato, com a API na mesma origem. |
| Chave exigida | `401` sem chave e com uma chave errada. |
| Contas | Lista no formato, com uma conta ativa do Instagram. |
| Fotos | Envio, repetição sem criar outra, `422` para outro corpo e consulta até `ready`. |
| Recusas | `404` para o que não existe e recusa do pedido inválido. |
| Postagem | Só com `--publish`: dois pedidos iguais ao mesmo tempo e um repetido dão uma postagem só, e a situação chega a `published`. |

| Opção | Uso |
| --- | --- |
| `--publish` | **Publica uma postagem de verdade** na conta. Use uma conta de teste e apague a postagem depois. Sem ela, o resultado é "incompleto". |
| `--account <id>` | Conta a usar. Por padrão, a primeira ativa do Instagram. |
| `--local` | Aceita `http` e endereço interno, para testar no próprio computador. O site nunca aceita. Com Docker em Linux, acrescente `--network host` ao `docker run`. |
| `--json` | Relatório em JSON. |

A saída é `0` quando nada foi reprovado, inclusive no resultado incompleto, `1` quando algo foi reprovado e `2` quando faltou o endereço ou a chave.

O verificador não confere o que só o tempo mostra: a guarda dos identificadores por 24 horas, a repetição depois de reiniciar o serviço e a revogação da chave. Teste esses casos à parte.

## Esquemas e exemplos

Os JSON Schema são gerados de [`src/social/integrators/compatible/contract.ts`](../../../src/social/integrators/compatible/contract.ts) por `npm run social-integrator:schema`. Um teste falha se o arquivo publicado divergir do código ou se um exemplo não seguir o schema. Todos os exemplos são fictícios.

| Documento | Schema | Exemplos |
| --- | --- | --- |
| Apresentação do serviço | [`service-v1.schema.json`](service-v1.schema.json) | [`service.json`](examples/service.json) |
| Contas | [`accounts-v1.schema.json`](accounts-v1.schema.json) | [`accounts.json`](examples/accounts.json) |
| Foto | [`photo-v1.schema.json`](photo-v1.schema.json) | [`photo.json`](examples/photo.json) |
| Pedido de publicação | [`post-request-v1.schema.json`](post-request-v1.schema.json) | [`post-request.json`](examples/post-request.json) |
| Situação da postagem | [`post-v1.schema.json`](post-v1.schema.json) | [a caminho](examples/post-publishing.json), [publicada](examples/post-published.json), [falhou](examples/post-failed.json) |

O [`service.mjs`](examples/service.mjs) é um serviço de teste completo, num arquivo só e sem dependências, com a rede social simulada. Ele foi escrito só a partir deste guia, e os testes do projeto o ligam ao site e ao verificador:

```sh
SERVICE_KEY=chave-ficticia-de-teste node service.mjs
```

O schema confere a forma. A API na mesma origem, os prazos e as regras de repetição são deste guia e precisam ser conferidos à parte.

## Versões

A versão é um número inteiro. Um campo novo e opcional nas respostas não muda a versão: quem não o conhece o ignora. Mudar o que é obrigatório ou o pedido de publicação abre a versão seguinte, e o site continua aceitando a anterior enquanto houver serviços que a usem.

| Versão | Mudança |
| --- | --- |
| 1 | Primeira versão (#466). |
