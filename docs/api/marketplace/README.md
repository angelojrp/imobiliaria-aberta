# Protocolo de conexão a marketplaces · versão 1

Esta especificação descreve como um **marketplace** se conecta a uma instalação da Imobiliária Aberta para ler o feed de ofertas. Ela basta para implementar o lado do marketplace sem ler o código da instalação. As decisões e os motivos estão no [ADR-019](../../adr/adr-019-conexao-a-marketplaces-por-oauth.md).

> **Situação.** Versão 1, proposta na #329. A instalação guarda várias conexões, cada uma com a própria chave (#331), e é servidor de autorização: metadados, consentimento, token e revogação (#323). A instalação consulta o [status](#status-da-conexão) da aprovação (#332) e o dono pode começar a conexão pelo painel, pela [descoberta](#descoberta-do-marketplace) do marketplace (#333). A conexão por redirecionamento da #206 foi removida; além do OAuth, a instalação oferece só a conexão manual, descrita no [guia do feed](../README.md#conectar).

Neste documento, **precisa** indica obrigação, **recomenda-se** indica uma prática que só deve ser diferente com motivo, e **pode** indica uma opção.

## Sumário

- [Visão geral](#visão-geral)
- [O que o marketplace publica](#o-que-o-marketplace-publica)
- [O que a instalação publica](#o-que-a-instalação-publica)
- [Fluxo da conexão](#fluxo-da-conexão)
- [Status da conexão](#status-da-conexão)
- [Revogação](#revogação)
- [Com uma biblioteca de cliente OAuth 2.0](#com-uma-biblioteca-de-cliente-oauth-20)
- [Conexão manual](#conexão-manual)
- [Limites e erros](#limites-e-erros)
- [Segurança: o que o marketplace precisa fazer](#segurança-o-que-o-marketplace-precisa-fazer)
- [Esquemas e exemplos](#esquemas-e-exemplos)
- [Versões](#versões)
- [Implementações conhecidas](#implementações-conhecidas)
- [Referências](#referências)

## Visão geral

Um **marketplace** é um portal ou hub que usa os padrões da Imobiliária Aberta para receber as ofertas das instalações. Não são marketplaces, e não usam este protocolo: os portais que leem formatos de terceiros, como o [VRSync](../vrsync/README.md); os agentes de IA que consultam o [MCP público](../agents/README.md); e o provedor de identidade que permite entrar no painel com Google ([ADR-003](../../adr/adr-003-autenticacao-do-painel.md)). O marketplace **não fornece login** ao painel.

A conexão segue o **OAuth 2.0** ([RFC 6749](https://www.rfc-editor.org/rfc/rfc6749)) com código de autorização e PKCE:

| Papel OAuth | Quem | O que faz |
| --- | --- | --- |
| Dono do recurso | O dono da instalação (corretor ou imobiliária) | Consente na tela da instalação. |
| Servidor de autorização | A instalação | Mostra o consentimento, emite o código e a chave do feed, revoga. |
| Servidor do recurso | A instalação | Serve o [feed v1](../README.md) com a chave. |
| Cliente público | O marketplace | Pede a autorização, troca o código pela chave e lê o feed. |

O marketplace é identificado por um **documento de metadados do cliente**: o `client_id` é o endereço `https` desse documento. Não há cadastro prévio do marketplace na instalação nem segredo de cliente.

**Consentimento e aprovação são separados.** O dono consente na instalação, e a chave vale desde esse momento. O marketplace aprova do lado dele e decide se e como exibe as ofertas: um marketplace aberto aprova na hora; um com moderação pode deixar a conexão pendente. A instalação consulta essa aprovação no [endpoint de status](#status-da-conexão) do marketplace.

A instalação guarda **uma conexão por origem** do `client_id`, até 10 ao mesmo tempo. Autorizar de novo o mesmo marketplace troca a chave da conexão existente.

```mermaid
sequenceDiagram
  autonumber
  actor Dono
  participant M as Marketplace (cliente)
  participant I as Instalação (servidor de autorização e do feed)
  Dono->>M: Conectar meu site (endereço digitado ou vindo de connect_uri?site=)
  M->>I: GET /.well-known/oauth-authorization-server
  M->>Dono: redireciona para /oauth/authorize (state, PKCE S256)
  Dono->>I: abre a autorização
  I->>M: GET client_id (documento de metadados do cliente)
  I->>Dono: tela de consentimento
  Dono->>I: Autorizar
  I->>Dono: redireciona para redirect_uri (code, state, iss)
  Dono->>M: retorno
  M->>I: POST /oauth/token (code, code_verifier, connection_token)
  I->>M: access_token (chave do feed)
  M->>I: GET feed v1 (Bearer access_token), periodicamente
  I->>M: GET connection_status_endpoint (Bearer connection_token)
```

## O que o marketplace publica

Um marketplace compatível precisa:

1. publicar o [documento de metadados do cliente](#documento-de-metadados-do-cliente) no endereço do `client_id`;
2. receber o retorno da autorização num dos `redirect_uris`;
3. responder no [endpoint de status](#status-da-conexão);
4. publicar a [descoberta](#descoberta-do-marketplace), se quiser que o dono comece a conexão pelo painel da instalação (recomendado).

### Documento de metadados do cliente

Publicado no endereço exato do `client_id`, com `Content-Type: application/json`, sem redirecionamento e com até 16 KiB. Esquema: [`client-metadata-v1.schema.json`](client-metadata-v1.schema.json).

```json
{
  "client_id": "https://marketplace.exemplo.test/oauth/client.json",
  "client_name": "Marketplace Exemplo",
  "client_uri": "https://marketplace.exemplo.test",
  "policy_uri": "https://marketplace.exemplo.test/privacidade",
  "logo_uri": "https://marketplace.exemplo.test/logo.png",
  "redirect_uris": ["https://marketplace.exemplo.test/conexoes/retorno"],
  "scope": "feed.read",
  "grant_types": ["authorization_code"],
  "response_types": ["code"],
  "token_endpoint_auth_method": "none",
  "imobiliaria_aberta": {
    "protocol_versions": ["1"],
    "capabilities": ["feed.read"],
    "connection_status_endpoint": "https://marketplace.exemplo.test/api/conexoes/status",
    "region": {
      "states": ["BA"],
      "cities": [2927408]
    }
  }
}
```

| Campo | Regra |
| --- | --- |
| `client_id` | Obrigatório. Endereço `https` deste documento, idêntico ao usado para buscá-lo. Recomenda-se um caminho próprio (por exemplo, `/oauth/client.json`). A **origem** do `client_id` identifica o marketplace na instalação. |
| `client_name` | Obrigatório. Até 100 caracteres. A instalação o mostra como "informado pelo marketplace", ao lado da origem em destaque. |
| `client_uri` | Obrigatório. Página inicial, na origem do `client_id`. |
| `policy_uri` | Obrigatório. Política de privacidade, em `https` (pode estar em outra origem). A tela de consentimento leva a ela. |
| `logo_uri` | Opcional. Na origem do `client_id`. A instalação pode não mostrar. |
| `redirect_uris` | Obrigatório. De 1 a 10 endereços `https` na origem do `client_id`. O `redirect_uri` do pedido precisa ser **idêntico** a um deles. |
| `scope` | Obrigatório. Escopos separados por espaço; precisa conter `feed.read`. |
| `grant_types`, `response_types` | Opcionais. Se presentes, contêm `authorization_code` e `code`. |
| `token_endpoint_auth_method` | Opcional. Se presente, `none`. O documento não pode ter `client_secret` nem `jwks`. |
| `imobiliaria_aberta.protocol_versions` | Obrigatório. Versões do protocolo implementadas; precisa conter `"1"`. |
| `imobiliaria_aberta.capabilities` | Obrigatório. O que o marketplace implementa; precisa conter `feed.read`. A instalação ignora capacidades que não conhece. |
| `imobiliaria_aberta.connection_status_endpoint` | Obrigatório. Endpoint de [status](#status-da-conexão), na origem do `client_id`. |
| `imobiliaria_aberta.region` | Opcional. Região de atuação, só informativa, mostrada no consentimento: `states` (siglas das UFs) e `cities` (códigos IBGE de 7 dígitos). Sem o campo, a região não foi informada. |

A instalação ignora os campos que não conhece. Ela busca o documento a cada pedido de autorização e guarda na conexão o nome, a política, a região, as capacidades e o endpoint de status do último consentimento. Recomenda-se servir o documento com `Cache-Control` curto: uma mudança vale a partir da próxima autorização.

### Descoberta do marketplace

Para o dono começar a conexão pelo painel da instalação, informando só o endereço do marketplace, o marketplace publica em `/.well-known/imobiliaria-aberta` da sua origem. Esquema: [`marketplace-discovery-v1.schema.json`](marketplace-discovery-v1.schema.json).

```json
{
  "client_id": "https://marketplace.exemplo.test/oauth/client.json",
  "connect_uri": "https://marketplace.exemplo.test/conectar",
  "protocol_versions": ["1"]
}
```

- `client_id` e `connect_uri` precisam estar na mesma origem deste documento.
- A instalação leva o navegador do dono a `connect_uri` com o parâmetro `site`, a origem da instalação: `https://marketplace.exemplo.test/conectar?site=https%3A%2F%2Fimobiliaria-exemplo.test`. Se `connect_uri` já tiver querystring, `site` é acrescentado a ela.
- Em `connect_uri`, o marketplace identifica o próprio usuário (com a conta dele, do jeito que quiser), confere `site` como em [Início](#1-início) e segue o fluxo.

## O que a instalação publica

### Metadados da instalação

Em `/.well-known/oauth-authorization-server` ([RFC 8414](https://www.rfc-editor.org/rfc/rfc8414)), na origem do site. Esquema: [`installation-metadata-v1.schema.json`](installation-metadata-v1.schema.json).

```json
{
  "issuer": "https://imobiliaria-exemplo.test",
  "authorization_endpoint": "https://imobiliaria-exemplo.test/oauth/authorize",
  "token_endpoint": "https://imobiliaria-exemplo.test/oauth/token",
  "revocation_endpoint": "https://imobiliaria-exemplo.test/oauth/revoke",
  "response_types_supported": ["code"],
  "grant_types_supported": ["authorization_code"],
  "scopes_supported": ["feed.read"],
  "code_challenge_methods_supported": ["S256"],
  "token_endpoint_auth_methods_supported": ["none"],
  "revocation_endpoint_auth_methods_supported": ["none"],
  "authorization_response_iss_parameter_supported": true,
  "client_id_metadata_document_supported": true,
  "service_documentation": "https://github.com/angelojrp/imobiliaria-aberta/blob/main/docs/api/marketplace/README.md",
  "imobiliaria_aberta": {
    "protocol_versions": ["1"],
    "feed_endpoint": "https://imobiliaria-exemplo.test/api/marketplace/v1/offers"
  }
}
```

- O `issuer` é a origem do site, sem caminho e sem barra no fim. O marketplace precisa conferir que ele é **idêntico** à origem usada para buscar o documento ([RFC 8414 §3.3](https://www.rfc-editor.org/rfc/rfc8414#section-3.3)).
- `client_id_metadata_document_supported: true` diz que o `client_id` é o endereço do documento de metadados do cliente, sem registro prévio.
- O objeto `imobiliaria_aberta` identifica uma instalação da Imobiliária Aberta: `protocol_versions` traz as versões deste protocolo que ela aceita, e `feed_endpoint` o endereço do [feed v1](../README.md).
- Os endpoints não mudam de caminho entre instalações, mas o marketplace precisa lê-los daqui, nunca montá-los.

### Metadados do recurso (opcional)

A instalação pode publicar em `/.well-known/oauth-protected-resource` ([RFC 9728](https://www.rfc-editor.org/rfc/rfc9728)). O marketplace não depende deste documento: o feed está em `imobiliaria_aberta.feed_endpoint`. Esquema: [`protected-resource-v1.schema.json`](protected-resource-v1.schema.json).

```json
{
  "resource": "https://imobiliaria-exemplo.test",
  "authorization_servers": ["https://imobiliaria-exemplo.test"],
  "scopes_supported": ["feed.read"],
  "bearer_methods_supported": ["header"],
  "resource_documentation": "https://github.com/angelojrp/imobiliaria-aberta/blob/main/docs/api/marketplace/README.md"
}
```

## Fluxo da conexão

### 1. Início

A conexão começa de um de dois jeitos:

- **No marketplace:** o usuário do marketplace informa o endereço do site.
- **No painel da instalação:** o dono informa o endereço do marketplace; a instalação lê a [descoberta](#descoberta-do-marketplace) e leva o navegador a `connect_uri?site=<origem do site>`.

Nos dois casos, o marketplace:

1. reduz o endereço à origem (`https://` + host + porta, se houver) e recusa o que não for `https`;
2. busca `<origem>/.well-known/oauth-authorization-server`, com as [proteções de rede](#segurança-o-que-o-marketplace-precisa-fazer);
3. confere que o documento segue o esquema, que o `issuer` é idêntico à origem e que `imobiliaria_aberta.protocol_versions` contém `"1"`. Se não, informa ao usuário que o endereço não é de uma instalação compatível;
4. recomenda-se confirmar com o usuário ("Conectar o site imobiliaria-exemplo.test à sua conta?") antes de seguir, sobretudo quando o início veio de `connect_uri`.

### 2. Pedido de autorização

O marketplace gera um `state` e um `code_verifier` aleatórios (ao menos 128 bits cada), guarda os dois na sessão do usuário junto com a origem do site, e leva o navegador ao `authorization_endpoint`:

```http
GET /oauth/authorize?response_type=code
  &client_id=https%3A%2F%2Fmarketplace.exemplo.test%2Foauth%2Fclient.json
  &redirect_uri=https%3A%2F%2Fmarketplace.exemplo.test%2Fconexoes%2Fretorno
  &scope=feed.read
  &state=Q2hhdmUtZGUtZXhlbXBsby1kby1lc3RhZG8
  &code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM
  &code_challenge_method=S256 HTTP/1.1
Host: imobiliaria-exemplo.test
```

Todos os parâmetros são obrigatórios. `code_challenge` é o SHA-256 do `code_verifier`, em base64url sem preenchimento ([RFC 7636](https://www.rfc-editor.org/rfc/rfc7636)); só `S256` é aceito.

### 3. Consentimento na instalação

A instalação:

1. exige o **dono** logado. Quem não está logado entra (passkey, link por e-mail ou Google) e volta ao pedido. Outra pessoa da equipe vê uma recusa, e o navegador não volta ao marketplace;
2. busca o documento do `client_id` e o confere: esquema, `client_id` idêntico ao endereço, origens, versão do protocolo, `redirect_uri` idêntico a um dos `redirect_uris` e `scope` contido no do documento;
3. mostra a tela de consentimento: o nome (marcado como informado pelo marketplace), a **origem em destaque**, a região, a política de privacidade, o que será lido (as ofertas marcadas para divulgação, com a quantidade) e a regra de exibição: quando e como as ofertas aparecem é decisão do marketplace;
4. se já há conexão com a mesma origem, avisa que autorizar troca a chave dela;
5. se a origem é nova e o site já tem 10 conexões, explica o limite e só deixa recusar.

Se o `client_id` ou o `redirect_uri` não passam na conferência, a instalação mostra o erro ao dono e **não** redireciona ao marketplace ([RFC 6749 §4.1.2.1](https://www.rfc-editor.org/rfc/rfc6749#section-4.1.2.1)). O mesmo vale quando o documento não pode ser lido: sem `https`, em endereço privado ou local, com redirecionamento, fora do prazo ou do tamanho, ou fora do esquema.

O pedido aberto fica guardado na instalação, com o documento lido naquele momento, e o dono tem **10 minutos** para decidir. Ele conta como autorização pendente até o código ser trocado ou vencer. Abrir de novo o mesmo pedido (mesmos parâmetros) não conta outra vez.

### 4. Resposta da autorização

Quando o dono autoriza, a instalação emite um código e leva o navegador ao `redirect_uri`, que recebe um `GET` comum:

```http
GET /conexoes/retorno?code=c0d1g0-de-exemplo-uso-unico&state=Q2hhdmUtZGUtZXhlbXBsby1kby1lc3RhZG8&iss=https%3A%2F%2Fimobiliaria-exemplo.test HTTP/1.1
Host: marketplace.exemplo.test
```

A instalação chega ao `redirect_uri` por uma página de passagem (cabeçalho `Refresh` e um link), e não por um `303`. A política de conteúdo dela só aceita envio de formulário para o próprio site (`form-action 'self'`), e o navegador aplica essa regra a toda a cadeia de redirecionamentos de um formulário, inclusive aos saltos que o marketplace fizer depois do retorno. Para o marketplace, nada muda: o retorno é um `GET` no `redirect_uri`, com os parâmetros abaixo. A página não envia `Referer`.

O código vale por **até 1 minuto**, é de **uso único** e fica ligado ao `client_id`, ao `redirect_uri`, ao `code_challenge` e ao dono que consentiu.

No retorno, o marketplace precisa conferir que o `state` é o da sessão (e descartá-lo) e que `iss` é idêntico ao `issuer` da instalação ([RFC 9207](https://www.rfc-editor.org/rfc/rfc9207)).

Se o dono recusar, ou se o pedido tiver erro depois de conferidos o `client_id` e o `redirect_uri`, o retorno traz `error`, `state` (se o pedido trouxe um) e `iss`. Alguns erros trazem também `error_description`, em português, para o marketplace mostrar ao dono:

```http
GET /conexoes/retorno?error=access_denied&state=Q2hhdmUtZGUtZXhlbXBsby1kby1lc3RhZG8&iss=https%3A%2F%2Fimobiliaria-exemplo.test HTTP/1.1
Host: marketplace.exemplo.test
```

| `error` | Quando |
| --- | --- |
| `access_denied` | O dono recusou, ou desistiu ao ver que o limite de conexões foi atingido. |
| `invalid_request` | Falta parâmetro ou ele veio repetido, `code_challenge` fora do formato S256 (43 caracteres base64url), ou `code_challenge_method` não é `S256`. |
| `unsupported_response_type` | `response_type` não é `code`. |
| `invalid_scope` | Escopo sem `feed.read`, desconhecido ou fora do `scope` do documento. |
| `temporarily_unavailable` | O dono tem 3 autorizações pendentes; tente de novo em alguns minutos. Vem com `error_description`. |
| `server_error` | Erro interno da instalação. |

### 5. Token

O marketplace troca o código pela chave do feed numa chamada direta ao `token_endpoint`, sem autenticação de cliente, com o corpo em `application/x-www-form-urlencoded`:

```http
POST /oauth/token HTTP/1.1
Host: imobiliaria-exemplo.test
Content-Type: application/x-www-form-urlencoded
Accept: application/json

grant_type=authorization_code
&code=c0d1g0-de-exemplo-uso-unico
&redirect_uri=https%3A%2F%2Fmarketplace.exemplo.test%2Fconexoes%2Fretorno
&client_id=https%3A%2F%2Fmarketplace.exemplo.test%2Foauth%2Fclient.json
&code_verifier=dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk
&connection_token=mkt_conexao_3f9a7c1e5b2d4f6a8c0e9b7d5f3a1c2e
```

`connection_token` é um **parâmetro de extensão**: a credencial que a instalação vai usar no [endpoint de status](#status-da-conexão) do marketplace. Ele é obrigatório na versão 1 e precisa:

- ter de 32 a 512 caracteres do conjunto `A-Z a-z 0-9 - . _ ~ + /`, com `=` só no fim (o `b64token` da [RFC 6750](https://www.rfc-editor.org/rfc/rfc6750#section-2.1));
- ser aleatório (recomenda-se ao menos 128 bits) e exclusivo desta conexão. Uma nova autorização pode trazer outro, que substitui o anterior.

Resposta de sucesso, com `Cache-Control: no-store`. Esquema: [`token-response-v1.schema.json`](token-response-v1.schema.json).

```json
{
  "access_token": "imobiliaria_aberta_feed_q5Hn0wF3c1mR8yTzKp2LxVb7sJdA9eGu4oNiWkY6hQZ",
  "token_type": "Bearer",
  "scope": "feed.read"
}
```

- O `access_token` é a **chave do feed**. Ela **não expira** e não há `refresh_token`: vale até ser revogada pelo dono, pelo marketplace ou por um status `rejected` ou `ended`.
- O token é **opaco** para o marketplace: não confira prefixo nem formato. Ele tem até 255 caracteres.
- Ao emitir a chave, a instalação cria a conexão da origem do `client_id` ou, se ela já existe, troca a chave: a anterior deixa de valer na mesma hora.

Erros, com status `400` e corpo JSON (`error` e, às vezes, `error_description`):

```http
HTTP/1.1 400 Bad Request
Content-Type: application/json
Cache-Control: no-store

{"error": "invalid_grant", "error_description": "Código vencido ou já usado."}
```

| `error` | Quando |
| --- | --- |
| `invalid_request` | Corpo que não é `application/x-www-form-urlencoded`, falta parâmetro, parâmetro repetido, `code_verifier` fora do formato da RFC 7636, ou `connection_token` ausente ou fora do formato. |
| `invalid_grant` | Código desconhecido, vencido ou já usado; `code_verifier`, `client_id` ou `redirect_uri` que não conferem. Um código usado duas vezes também **revoga a chave** emitida com ele (se ela ainda for a da conexão). Também quando outra conexão ocupou a última das 10 vagas entre o consentimento e a troca: o dono precisa desligar uma e autorizar de novo. |
| `unsupported_grant_type` | `grant_type` não é `authorization_code`. |

Acima de 10 pedidos por minuto do mesmo IP, a resposta é `429` com `Retry-After` (em segundos) e o mesmo formato de erro:

```http
HTTP/1.1 429 Too Many Requests
Content-Type: application/json
Cache-Control: no-store
Retry-After: 42

{"error": "temporarily_unavailable", "error_description": "Muitos pedidos seguidos deste endereço IP. Tente de novo em 42 segundos."}
```

### 6. Leitura do feed

Com a chave, o marketplace lê o `imobiliaria_aberta.feed_endpoint`:

```http
GET /api/marketplace/v1/offers HTTP/1.1
Host: imobiliaria-exemplo.test
Authorization: Bearer imobiliaria_aberta_feed_q5Hn0wF3c1mR8yTzKp2LxVb7sJdA9eGu4oNiWkY6hQZ
```

O contrato do feed não muda com este protocolo: o [guia do feed](../README.md) e o [OpenAPI](../marketplace-feed-v1.openapi.json) são a referência. Em resumo: `200` traz o feed completo, `401` diz que a chave não vale mais (retire as ofertas do site e encerre a conexão do seu lado) e `429` pede para esperar `Retry-After`. O limite é de 60 leituras por minuto por chave.

A chave vale desde o consentimento, também enquanto a conexão estiver `pending`: o marketplace pode ler o feed para moderar antes de aprovar.

### 7. Reconectar e trocar a chave

Para trocar a chave, o marketplace (ou o dono, pelo painel) faz uma nova autorização. A chave nova substitui a antiga quando o marketplace a recebe no `/oauth/token`; a conexão, o histórico e a escolha das ofertas continuam os mesmos. O marketplace precisa passar a usar a chave nova na hora.

## Status da conexão

O marketplace informa em que pé está a aprovação no `connection_status_endpoint` do documento do cliente. A instalação consulta:

```http
GET /api/conexoes/status HTTP/1.1
Host: marketplace.exemplo.test
Authorization: Bearer mkt_conexao_3f9a7c1e5b2d4f6a8c0e9b7d5f3a1c2e
Accept: application/json
```

O `connection_token` identifica a conexão. A instalação não manda cookie, não segue redirecionamento, espera no máximo 5 segundos e lê até 16 KiB. Como não há tarefa em segundo plano, ela consulta quando o dono abre a tela do marketplace no painel (no máximo a cada 5 minutos por conexão), quando ele volta do marketplace e quando ele pede "Verificar agora". Não há frequência garantida.

Para a volta do marketplace, o marketplace pode levar o dono ao painel da instalação em `<site>/painel/marketplace?voltou=1` (por exemplo, no "Voltar ao site" depois de concluir o cadastro). A instalação consulta o status na hora, no máximo uma vez a cada 30 segundos por conexão. O dono precisa estar logado no painel; sem sessão, ele entra e volta.

Resposta `200` com `Content-Type: application/json`. Esquema: [`connection-status-v1.schema.json`](connection-status-v1.schema.json).

```json
{
  "status": "pending",
  "updated_at": "2026-12-09T14:00:00Z",
  "message": "Conexão recebida. Conclua o cadastro do anunciante para as ofertas aparecerem.",
  "action_url": "https://marketplace.exemplo.test/conexoes/c-1029/concluir"
}
```

```json
{
  "status": "approved",
  "updated_at": "2026-12-09T15:30:00Z",
  "message": "Ofertas aprovadas. Elas aparecem até 1 hora depois de cada leitura do feed."
}
```

| Campo | Regra |
| --- | --- |
| `status` | Obrigatório. Um dos valores da tabela abaixo. |
| `updated_at` | Obrigatório. Quando o status mudou pela última vez ([RFC 3339](https://www.rfc-editor.org/rfc/rfc3339)). |
| `message` | Opcional. Texto livre do marketplace, até 500 caracteres, por exemplo as condições do período de teste ou do plano. A instalação o mostra como **texto simples**: HTML e Markdown aparecem como escritos. |
| `action_url` | Opcional. Página onde o dono conclui ou resolve algo, em `https` e na origem do `client_id`. Fora disso, a instalação descarta **só o link**, antes de conferir o resto da resposta pelo esquema: o `status` e a mensagem continuam valendo, inclusive `rejected` e `ended`. |

| `status` | Significado | O que a instalação faz |
| --- | --- | --- |
| `pending` | Recebida; falta a aprovação ou algo do dono. | Mostra "Aguardando aprovação", a mensagem e o link. A chave continua valendo. |
| `approved` | Aprovada; o marketplace exibe as ofertas conforme as regras dele. | Mostra "Aprovado" e a mensagem. A chave continua valendo. |
| `suspended` | Exibição suspensa pelo marketplace, de forma temporária. | Mostra "Suspenso pelo marketplace", a mensagem e o link. A chave continua valendo. |
| `rejected` | O marketplace recusou a conexão. | Mostra "Recusado" e a mensagem, e **revoga a chave**. |
| `ended` | O marketplace encerrou a conexão. | Mostra "Encerrado" e a mensagem, e **revoga a chave**. |

Qualquer outra resposta (`401`, `404`, erro, prazo vencido, redirecionamento, corpo fora do esquema depois de descartado um `action_url` inválido, ou `status` desconhecido) é uma **falha da verificação**: a instalação mostra "Não foi possível verificar", com a data da última verificação, e não muda a conexão. Os valores de `status` são fechados na versão 1. A instalação ignora os campos que não conhece.

Depois de `rejected` ou `ended`, uma nova conexão com o mesmo marketplace precisa de uma nova autorização.

**O que o dono vê.** Cada conexão por OAuth mostra o status da última consulta e há quanto tempo foi lida ("Aprovado · lido há 3 h"), a `message` como texto e, em `pending` e `suspended`, o `action_url` como link ("Concluir no marketplace"). Uma conexão recusada ou encerrada sai da lista de ativas, mas continua visível, com a `message`, na seção das recusadas ou encerradas até o dono retirá-la da lista. Se a última consulta falhar, a tela diz "Não foi possível verificar" e mostra a data da última leitura bem-sucedida; a chave não muda. Depois de uma falha, a próxima consulta automática espera o intervalo normal de 5 minutos. Uma nova autorização do mesmo marketplace (a [troca da chave](#7-reconectar-e-trocar-a-chave)) apaga o status guardado até a consulta seguinte, que usa o `connection_token` novo.

## Revogação

O marketplace encerra a conexão do lado dele revogando a chave no `revocation_endpoint` ([RFC 7009](https://www.rfc-editor.org/rfc/rfc7009)):

```http
POST /oauth/revoke HTTP/1.1
Host: imobiliaria-exemplo.test
Content-Type: application/x-www-form-urlencoded

token=imobiliaria_aberta_feed_q5Hn0wF3c1mR8yTzKp2LxVb7sJdA9eGu4oNiWkY6hQZ
&token_type_hint=access_token
&client_id=https%3A%2F%2Fmarketplace.exemplo.test%2Foauth%2Fclient.json
```

- A resposta é `200` sem corpo, também para chave desconhecida ou já revogada. A leitura seguinte do feed recebe `401`.
- O `client_id` precisa ser da mesma origem da conexão da chave; se não for, ou se faltar, a resposta é `400` com `{"error": "unauthorized_client"}`. A chave de uma [conexão manual](#conexão-manual) ou migrada é revogada sem conferir o `client_id`.
- Sem `token`, ou com o corpo fora de `application/x-www-form-urlencoded`, a resposta é `400` com `{"error": "invalid_request"}`.
- A instalação marca a conexão como encerrada pelo marketplace e para de consultar o status dela.
- Mesmo limite do `/oauth/token`: 10 pedidos por minuto por IP, com a mesma resposta `429`.

Quando o **dono** desliga a conexão no painel, a instalação revoga a chave, e o marketplace descobre na leitura seguinte, que recebe `401`. A versão 1 não avisa o marketplace de outro jeito.

## Com uma biblioteca de cliente OAuth 2.0

O marketplace não precisa de código próprio de autorização. Qualquer biblioteca de cliente OAuth 2.0 que leia os metadados da RFC 8414, use PKCE S256 e aceite parâmetros extras no pedido de token serve. Esboço com [openid-client](https://github.com/panva/openid-client) 6, em Node.js:

```js
import * as client from "openid-client";

const CLIENT_ID = "https://marketplace.exemplo.test/oauth/client.json";
const REDIRECT_URI = "https://marketplace.exemplo.test/conexoes/retorno";

// Início: site é a origem da instalação (digitada ou vinda de ?site=).
// Lê /.well-known/oauth-authorization-server e confere o issuer.
const config = await client.discovery(new URL(site), CLIENT_ID, undefined, client.None(), {
  algorithm: "oauth2",
});
const extension = config.serverMetadata().imobiliaria_aberta;
if (!extension?.protocol_versions?.includes("1")) throw new Error("Instalação incompatível");

const codeVerifier = client.randomPKCECodeVerifier();
const state = client.randomState();
const authorizationUrl = client.buildAuthorizationUrl(config, {
  redirect_uri: REDIRECT_URI,
  scope: "feed.read",
  code_challenge: await client.calculatePKCECodeChallenge(codeVerifier),
  code_challenge_method: "S256",
  state,
});
// Guarde site, state e codeVerifier na sessão e redirecione para authorizationUrl.

// Retorno em REDIRECT_URI: confere state e iss, troca o código e manda o
// connection_token como parâmetro de extensão.
const tokens = await client.authorizationCodeGrant(
  config,
  new URL(requestUrl),
  { pkceCodeVerifier: codeVerifier, expectedState: state },
  { connection_token: connectionToken },
);
// tokens.access_token é a chave do feed; extension.feed_endpoint, o endereço.

// Encerrar a conexão do lado do marketplace:
await client.tokenRevocation(config, tokens.access_token);
```

Em outras linguagens, o caminho é o mesmo: descoberta pela RFC 8414 (ou leitura manual do documento), autorização com PKCE e `state`, e `connection_token` entre os parâmetros extras da troca do código.

## Conexão manual

Para quem não implementa o protocolo, o copiar e colar continua: o dono cria uma conexão manual no painel, dá um nome a ela, e a instalação mostra **uma vez** a chave e o endereço do feed. O dono informa os dois ao serviço, que lê o feed como na [leitura do feed](#6-leitura-do-feed). A conexão manual não tem `client_id`, consentimento pelo OAuth nem status, e conta no limite de 10 conexões.

## Limites e erros

| Limite | Valor | Ao passar |
| --- | --- | --- |
| Conexões ativas por instalação | 10 (OAuth e manuais) | A tela de consentimento de uma origem nova explica o limite e oferece desligar outra; desistir volta com `access_denied`. Reconectar uma origem existente não conta. |
| Autorizações pendentes por dono | 3, contando cada uma do consentimento (até 10 minutos) até a troca do código | `temporarily_unavailable` no retorno, com `error_description`. |
| Pedidos em `/oauth/authorize` | 30 por minuto por sessão do dono | `429` ao dono, sem voltar ao marketplace. |
| Validade do código | até 1 minuto, uso único | `invalid_grant` no `/oauth/token`. |
| Pedidos em `/oauth/token` e `/oauth/revoke` | 10 por minuto por IP | `429` com `Retry-After` e `{"error": "temporarily_unavailable", "error_description": ...}`. |
| Leituras do feed | 60 por minuto por chave | `429` com `Retry-After`. |
| `message` do status | 500 caracteres | Falha da verificação (corpo fora do esquema). |
| Documentos buscados pela instalação | 16 KiB, 5 s, sem redirecionamento | Recusa com mensagem ao dono (documento do cliente ou descoberta) ou falha da verificação (status). |

## Segurança: o que o marketplace precisa fazer

- **`state` e PKCE em toda autorização**, ligados à sessão do usuário e descartados no retorno. O `state` impede que alguém leve o usuário a concluir uma conexão iniciada por outra pessoa; o PKCE impede o uso de um código interceptado.
- **Conferir `iss`** no retorno e o `issuer` na descoberta. Isso impede que um site se passe por outro.
- **Proteger as buscas de rede.** Ao buscar os metadados de um site informado por usuário, só `https`, sem seguir redirecionamentos, com prazo e tamanho limitados, e recusando endereços privados ou locais depois de resolver o DNS. Um endereço de site é entrada de usuário.
- **Guardar a chave do feed cifrada**, nunca em log, URL ou tela. Ela dá acesso de leitura às ofertas que o site já mostra.
- **Guardar o `connection_token` como hash** e compará-lo em tempo constante. Ele só serve para a instalação consultar o status.
- **Tratar o que vem do feed como dado**: textos e endereços de foto são do anunciante.
- **Retirar as ofertas** quando o feed responder `401`.

Os mesmos cuidados valem na instalação, do lado dela: busca do documento do cliente com as mesmas proteções de rede, tela de consentimento com `frame-ancestors 'none'`, chave guardada só como SHA-256 e `connection_token` cifrado.

## Esquemas e exemplos

Os esquemas são JSON Schema 2020-12, gerados de [`src/marketplace/protocol.ts`](../../../src/marketplace/protocol.ts) por `npm run marketplace:schema`. Eles descrevem a forma dos documentos e servem para conferir o que um marketplace publica e responde. As regras entre campos (o `client_id` idêntico ao endereço, as origens, o `issuer`) estão neste guia e não cabem no esquema.

| Documento | Quem publica | Esquema | Exemplo |
| --- | --- | --- | --- |
| Metadados da instalação | Instalação | [`installation-metadata-v1.schema.json`](installation-metadata-v1.schema.json) | [`installation-metadata.json`](examples/installation-metadata.json) |
| Metadados do recurso (opcional) | Instalação | [`protected-resource-v1.schema.json`](protected-resource-v1.schema.json) | [`protected-resource.json`](examples/protected-resource.json) |
| Resposta do token | Instalação | [`token-response-v1.schema.json`](token-response-v1.schema.json) | [`token-response.json`](examples/token-response.json) |
| Documento de metadados do cliente | Marketplace | [`client-metadata-v1.schema.json`](client-metadata-v1.schema.json) | [`client-metadata.json`](examples/client-metadata.json) |
| Descoberta do marketplace | Marketplace | [`marketplace-discovery-v1.schema.json`](marketplace-discovery-v1.schema.json) | [`marketplace-discovery.json`](examples/marketplace-discovery.json) |
| Status da conexão | Marketplace | [`connection-status-v1.schema.json`](connection-status-v1.schema.json) | [`connection-status-pending.json`](examples/connection-status-pending.json), [`connection-status-approved.json`](examples/connection-status-approved.json) |

Para conferir o documento do seu marketplace, use qualquer validador de JSON Schema 2020-12. Por exemplo, com o [Ajv](https://ajv.js.org/):

```sh
npx ajv-cli validate --spec=draft2020 -c ajv-formats \
  -s client-metadata-v1.schema.json -d meu-client.json
```

O teste [`test/marketplace-protocol.test.ts`](../../../test/marketplace-protocol.test.ts) falha se um esquema ficar diferente do código, se um exemplo sair do esquema ou das regras de origem, ou se um bloco JSON deste guia não for um dos exemplos.

## Versões

| Mudança | Versão |
| --- | --- |
| Campo novo e opcional, capacidade nova | Não muda a versão do protocolo. Quem lê ignora o que não conhece. |
| Campo obrigatório novo, campo removido, tipo ou sentido alterado, valor novo de `status` | Abre a versão `"2"`. Instalações e marketplaces anunciam as versões em `protocol_versions` e usam a maior em comum, enquanto houver quem só fale a anterior. |

| Versão | Mudança |
| --- | --- |
| 1 | Primeira versão (#329). |

O feed tem versão própria (`/v1` no caminho e `version` no corpo), descrita no [guia do feed](../README.md#versões).

## Implementações conhecidas

| Projeto | Lado | Observação |
| --- | --- | --- |
| [Imobiliária Aberta](../../../README.md) | Instalação | Implementação de referência do servidor de autorização e do feed (#323, #331, #332, #333). |
| [vitrine-imobiliaria-aberta](https://github.com/angelojrp/vitrine-imobiliaria-aberta) | Marketplace | Implementação de exemplo de um marketplace. |

Para incluir a sua, abra uma issue no repositório do projeto.

## Referências

- [RFC 6749](https://www.rfc-editor.org/rfc/rfc6749): OAuth 2.0.
- [RFC 6750](https://www.rfc-editor.org/rfc/rfc6750): uso do token Bearer.
- [RFC 7636](https://www.rfc-editor.org/rfc/rfc7636): PKCE.
- [RFC 7009](https://www.rfc-editor.org/rfc/rfc7009): revogação de token.
- [RFC 8414](https://www.rfc-editor.org/rfc/rfc8414): metadados do servidor de autorização.
- [RFC 9207](https://www.rfc-editor.org/rfc/rfc9207): parâmetro `iss` na resposta da autorização.
- [RFC 9728](https://www.rfc-editor.org/rfc/rfc9728): metadados do recurso protegido.
- [OAuth Client ID Metadata Document](https://datatracker.ietf.org/doc/draft-ietf-oauth-client-id-metadata-document/): `client_id` como endereço do documento de metadados do cliente (rascunho do IETF).
- [RFC 9700](https://www.rfc-editor.org/rfc/rfc9700): boas práticas de segurança do OAuth 2.0.
