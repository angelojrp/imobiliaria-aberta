# Lista pública de imobiliárias · contrato 1

Contrato entre a instalação e o serviço que mantém a **lista pública de imobiliárias e corretores** que usam a Imobiliária Aberta ([ADR-025](../../adr/adr-025-lista-publica-de-imobiliarias.md), #416). Este guia basta para implementar o serviço, o do projeto ou o de um fork, sem ler o código da instalação.

> **Situação.** Contrato publicado na #416 e implementado na instalação: o [endereço do site](#dados-do-site) na #417; a tela do aceite, o [aviso](#aviso) e a consulta da [situação](#situação) na #418. Desde a #434, `AGENCY_DIRECTORY_URL` aponta por padrão, em produção, para o serviço do projeto: `https://rede.imobiliariaaberta.com.br/v1/agency-directory`.

Neste documento, **precisa** indica obrigação, **recomenda-se** indica uma prática que só deve ser diferente com motivo, e **pode** indica uma opção.

## Sumário

- [Visão geral](#visão-geral)
- [Dados do site](#dados-do-site)
- [Aviso](#aviso)
- [Situação](#situação)
- [Como o serviço lê o site](#como-o-serviço-lê-o-site)
- [O que o serviço precisa cumprir](#o-que-o-serviço-precisa-cumprir)
- [Esquemas e exemplos](#esquemas-e-exemplos)
- [Versões](#versões)

## Visão geral

1. O dono liga a opção no painel, depois de ver o que será publicado. Só então o site passa a responder no endereço da lista.
2. A instalação **avisa** o serviço, só com o endereço do site.
3. O serviço **lê os dados no próprio site**. A leitura prova que o site existe e aceitou participar.
4. O site fica **em análise** até o operador do serviço aprovar.
5. O serviço relê cada site todo dia. Quando o site responde `404`, ele sai da lista e os dados são apagados.

```mermaid
sequenceDiagram
  autonumber
  actor Dono
  participant I as Instalação
  participant S as Serviço da lista
  Dono->>I: aceita aparecer na lista
  I->>S: POST AGENCY_DIRECTORY_URL (endereço do site)
  S->>I: GET /.well-known/imobiliaria-aberta-directory
  I->>S: 200 com os dados do site
  Note over S: em análise até a aprovação
  loop pelo menos uma vez por dia
    S->>I: GET /.well-known/imobiliaria-aberta-directory
  end
  Dono->>I: desliga a opção
  I->>S: POST AGENCY_DIRECTORY_URL (o mesmo aviso)
  S->>I: GET /.well-known/imobiliaria-aberta-directory
  I->>S: 404
  Note over S: sai da lista e apaga os dados, em até 24 horas
```

`AGENCY_DIRECTORY_URL` é o endereço do serviço, `https`, sem querystring nem fragmento. Vazia, a opção não existe na instalação.

## Dados do site

`GET <site>/.well-known/imobiliaria-aberta-directory`, sem autenticação.

Com o aceite do dono, a resposta é `200`, com `Content-Type: application/json`, `Cache-Control: no-store` e `X-Robots-Tag: noindex`:

```json
{
  "version": "1",
  "site": "https://www.imobiliaria.exemplo.test",
  "name": "Imobiliária Exemplo",
  "creci": "J-00000/BA",
  "cities": [
    { "ibgeCode": 2925303, "name": "Porto Seguro", "state": "BA" },
    { "ibgeCode": 2927705, "name": "Santa Cruz Cabrália", "state": "BA" }
  ]
}
```

| Campo | Valor |
| --- | --- |
| `version` | Versão do contrato: `"1"`. |
| `site` | Endereço do site: a origem `https`, em minúsculas, sem porta e sem barra no fim. Precisa ser a origem de onde o documento foi lido. |
| `name` | Nome comercial, até 120 caracteres. Texto simples. |
| `creci` | CRECI mostrado no site, da empresa ou do corretor, até 30 caracteres. |
| `cities` | De 1 a 10 municípios de atuação, na ordem definida pelo dono. |
| `cities[].ibgeCode` | Código do município no IBGE, com 7 dígitos. |
| `cities[].name` | Nome do município na lista do IBGE. |
| `cities[].state` | Sigla da UF. |

Todos os campos são obrigatórios, e a lista é **fechada** (`additionalProperties: false`). Os dados saem da identidade do site no momento da consulta: o que o dono muda aparece na leitura seguinte.

**Nunca aparecem:** WhatsApp, telefone, e-mail, endereço do escritório, redes sociais, imagens, pessoas da equipe, versão do sistema, quantidade de ofertas, dados de imóveis e o id das [estatísticas anônimas](../install-stats/README.md).

A resposta é `404` sem o aceite, depois de desligar, com um dado obrigatório faltando, com `AGENCY_DIRECTORY_URL` vazia e no site de demonstração. O `404` não diz o motivo.

## Aviso

`POST <AGENCY_DIRECTORY_URL>`, com `Content-Type: application/json` e `User-Agent: imobiliaria-aberta`, sem a versão do sistema. Sem cookie, `Authorization`, `Referer` nem querystring.

```json
{
  "version": "1",
  "site": "https://www.imobiliaria.exemplo.test"
}
```

- Sai quando o dono liga e quando desliga a opção, **com o mesmo corpo**. É só uma pista: o serviço lê o [endereço do site](#dados-do-site) e decide pela resposta. Também sai se a [situação](#situação) voltar `not_listed` com a opção ligada, no máximo uma vez por dia.
- O serviço responde `202` a todo aviso bem formado, conheça ou não o site, e lê o site depois. Corpo fora do schema responde `400`; excesso de pedidos, `429`.
- A instalação olha só o status. Um `2xx` conta como entregue; o resto, inclusive redirecionamento e mais de 5 segundos de espera, é falha. A nova tentativa sai uma hora depois, no acesso seguinte ao site. Depois de desligar, as tentativas param em 24 horas.
- O aviso e a consulta da situação saem com pelo menos uma hora de distância do envio das estatísticas anônimas.

## Situação

`GET <AGENCY_DIRECTORY_URL>?site=<endereço do site>`, com o endereço codificado para URL e o mesmo `User-Agent` do aviso, sem corpo, cookie, `Authorization` nem `Referer`. A resposta é `200`, com `Cache-Control: no-store`:

```json
{
  "version": "1",
  "site": "https://www.imobiliaria.exemplo.test",
  "status": "under_review"
}
```

| `status` | No painel | Quando |
| --- | --- | --- |
| `under_review` | Em análise | Espera a aprovação: site novo, ou nome ou CRECI alterado. Na segunda situação, os dados aprovados antes podem continuar na lista. |
| `listed` | Na lista | Aprovado e visível. |
| `refused` | Recusado | O operador recusou ou retirou o site. |
| `not_listed` | Fora da lista | O serviço não tem esse site: nunca entrou ou já saiu. |

- Um site desconhecido responde `200` com `not_listed`, não `404`. Endereço fora do formato responde `400`.
- A resposta não traz motivo, data nem outro dado. A consulta não tem senha, então qualquer pessoa que saiba o endereço do site pode fazê-la.
- A instalação consulta só com a opção ligada, quando o dono abre a tela, no máximo uma vez por hora e a partir de uma hora depois do último aviso entregue. Ela lê até 4 KiB da resposta e confere se `site` é o próprio endereço. Situação desconhecida ou resposta fora do schema conta como falha, e a tela mantém a última situação lida.

## Como o serviço lê o site

O endereço vem de um aviso que qualquer um pode mandar. O serviço **precisa**:

- aceitar só `https`, na porta padrão, com domínio público, e conferir o certificado;
- recusar IP privado, local ou reservado, conferido **na conexão**, depois do DNS;
- não seguir redirecionamento;
- limitar o tempo (5 segundos) e o tamanho (64 KiB) e exigir JSON;
- conferir o documento pelo [schema](agency-profile-v1.schema.json) e `site` igual à origem lida;
- não mandar cookie nem credencial.

| Resposta do site | O que o serviço faz |
| --- | --- |
| `200` com documento válido | Site novo: em análise. Site conhecido: atualiza as cidades; nome ou CRECI diferente volta para análise antes de ser publicado. |
| `404` | **Saída.** Tira da lista e apaga os dados, em até 24 horas depois de o dono desligar. |
| Qualquer outra coisa (erro, tempo-limite, redirecionamento, documento inválido, `site` diferente) | Site novo: não entra. Site conhecido: mantém e tenta de novo; com **7 dias** sem leitura válida, tira da lista e apaga os dados. |

O site recusado também é relido e tem os dados apagados com o `404`.

## O que o serviço precisa cumprir

**Publicação**

- Cada site novo espera a aprovação do operador. Em análise ou recusado, não aparece para o público.
- Publica só nome, cidades e UF, CRECI e o link para o site. Não acrescenta contato, mesmo que o encontre no site.
- Mostra todo texto escapado. O link usa só o campo `site`, com `https`.
- A página diz o que é a lista, como entrar, como sair, quem responde por ela e que cada imobiliária responde pelo próprio site.

**Saída**

- Relê cada site pelo menos uma vez por dia e ao receber um aviso, com limite de leituras por site.
- No `404`, **apaga** a linha e tudo o que veio do site. Não guarda histórico de quem saiu.
- Mantém um canal público para denúncia e para o pedido de retirada de quem não tem acesso ao site, com o mesmo prazo de 24 horas.
- Documenta o prazo de rotação das cópias de segurança. Ao restaurar uma cópia, relê os sites antes de publicar a lista.

**Dados**

- Guarda só os campos do documento, a situação e as datas de que precisa para os prazos. Não guarda a versão do sistema nem a quantidade de ofertas, mesmo que as descubra por outro caminho.
- Não grava o IP nem os cabeçalhos dos avisos e das consultas. O limite de pedidos contra abuso fica só na memória.
- Usa os dados só para a lista. Estar nela **não autoriza** ler os imóveis, o feed ou o restante do site, nem inicia uma [conexão a marketplace](../marketplace/README.md).

**Separação das [estatísticas anônimas](../install-stats/README.md)**, quando o mesmo serviço recebe as duas

- Endereços de recebimento diferentes, tabelas separadas, nenhuma chave em comum e nenhuma consulta que junte as duas, com teste.
- Não guarda a hora exata do recebimento das estatísticas: só a semana, que já vem no envio.
- Recomenda-se não mostrar total por UF com menos de 5 instalações.

## Esquemas e exemplos

Os JSON Schema são gerados de [`src/agency-directory/contract.ts`](../../../src/agency-directory/contract.ts) por `npm run agency-directory:schema`. Um teste falha se o arquivo publicado divergir do código ou se um exemplo não seguir o schema. Todos os exemplos são fictícios.

| Documento | Schema | Exemplos |
| --- | --- | --- |
| Dados do site | [`agency-profile-v1.schema.json`](agency-profile-v1.schema.json) | [`agency-profile.json`](examples/agency-profile.json) |
| Aviso | [`directory-notice-v1.schema.json`](directory-notice-v1.schema.json) | [`directory-notice.json`](examples/directory-notice.json) |
| Situação | [`directory-status-v1.schema.json`](directory-status-v1.schema.json) | [em análise](examples/directory-status-under-review.json), [na lista](examples/directory-status-listed.json), [recusado](examples/directory-status-refused.json), [fora da lista](examples/directory-status-not-listed.json) |

O schema confere a forma. A igualdade entre `site` e a origem lida é regra deste guia e precisa ser conferida à parte.

## Versões

A versão é um número inteiro. Como a lista de campos é fechada, qualquer mudança nela emenda o [ADR-025](../../adr/adr-025-lista-publica-de-imobiliarias.md), abre a versão seguinte e pede o aceite do dono de novo. O serviço aceita a versão anterior enquanto houver instalações que a usem.

| Versão | Mudança |
| --- | --- |
| 1 | Primeira versão (#416). |
