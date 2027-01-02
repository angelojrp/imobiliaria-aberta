# Como participar

A Imobiliária Aberta é um software livre, e quem usa também ajuda a melhorá-lo. Os avisos de erro, as sugestões e as contribuições passam pelo [GitHub](https://github.com/angelojrp/imobiliaria-aberta), o site onde o projeto é desenvolvido.

- [Para quem usa o sistema](#para-quem-usa-o-sistema): avisar, sugerir e acompanhar. Não precisa saber programar.
- [Para quem desenvolve](#para-quem-desenvolve): ambiente, verificações e envio de código.

**Encontrou uma falha de segurança?** Não publique: siga a [política de segurança](SECURITY.md).

## Para quem usa o sistema

### Antes de escrever: as páginas são públicas

Qualquer pessoa na internet pode ler o que você publicar e ver as imagens. **Não inclua senhas, chaves nem dados de clientes**, como nome, telefone, e-mail, documento ou endereço. Antes de anexar uma imagem da tela, cubra o que não puder aparecer.

### 1. Crie a sua conta no GitHub

A conta é gratuita. Os botões do GitHub estão em inglês.

1. Abra a [página de cadastro](https://github.com/signup).
2. Informe um e-mail, crie uma senha e escolha um nome de usuário. O nome de usuário aparece em tudo o que você publicar.
3. Confirme o e-mail com o código que o GitHub enviar.

### 2. Avise de um erro ou sugira uma melhoria

1. Veja se alguém já falou do assunto na [lista de pedidos](https://github.com/angelojrp/imobiliaria-aberta/issues) (o GitHub chama cada pedido de *issue*). Se sim, comente nele em vez de abrir outro.
2. Abra a [página de novo pedido](https://github.com/angelojrp/imobiliaria-aberta/issues/new/choose) e escolha **Avisar sobre um erro** ou **Sugerir uma melhoria**.
3. Preencha o formulário em português e envie no botão **Create**.

Trabalha numa empresa de hospedagem e quer que ela apareça no assistente de instalação? Veja [como entrar na lista](docs/guides/hosting-providers.md) e use o formulário **Incluir minha hospedagem**.

### 3. Acompanhe

O GitHub avisa por e-mail quando alguém responde ou quando o pedido é encerrado. Os seus pedidos também ficam na [lista dos que você abriu](https://github.com/angelojrp/imobiliaria-aberta/issues?q=is%3Aissue%20author%3A%40me).

Uma melhoria aceita ou um erro corrigido chega ao seu site numa versão nova: o painel avisa, e o [roteiro de atualização](docs/guides/updating.md) mostra como aplicar.

### O que esperar

- O atendimento é **voluntário** e **sem prazo** de resposta ou de correção.
- **Nem toda sugestão entra.** O sistema precisa continuar simples e servir a muitas imobiliárias.
- O projeto não administra o seu site. Problemas da hospedagem ou do domínio são tratados com quem você contratou. Se precisar de ajuda com urgência, contrate um profissional da sua confiança.

## Para quem desenvolve

### Antes de começar

- Leia o [AGENTS.md](AGENTS.md): idioma, padrões do repositório e o que ler antes de codificar. Vale para pessoas e para agentes de IA.
- Leia o [handbook](architecture/handbook/README.md) do que você vai mexer: [backend](architecture/handbook/handbook-backend.md) ou [infra](architecture/handbook/handbook-infra.md).
- Para uma mudança grande ou que altere o escopo, abra antes uma sugestão para combinar o caminho. A [visão](docs/product/vision.md) e o [MVP](docs/product/mvp.md) dizem o que o projeto pretende ser.

Quer adaptar o sistema só para o seu negócio, sem enviar a mudança ao projeto? Veja [Manter uma versão própria](docs/guides/versao-propria.md).

### Do ambiente ao pull request

1. Faça um *fork* do repositório e crie a sua branch a partir da `develop`.
2. Monte o [ambiente local](README.md#desenvolvimento-local); os detalhes estão no [handbook de infra](architecture/handbook/handbook-infra.md#2-ambiente-local).
3. Escreva os commits no [padrão do projeto](docs/guides/releasing.md#padrão-dos-commits), porque o número da versão sai deles.
4. Criou ou mudou uma variável de ambiente? Explique-a por completo em [`config/variables.json`](config/variables.json), como pede o [handbook](architecture/handbook/handbook-backend.md#2-configuração). Sem a explicação, o CI falha.
5. Rode `make verify` e `make commit-check`.
6. Abra o *pull request* para a branch **`develop`**, com título no mesmo padrão dos commits.

Use só dados fictícios no código, nos testes, nos exemplos e nas imagens.

### Licença das contribuições

O projeto é distribuído sob a [Apache License 2.0](LICENSE). Ao enviar uma contribuição, você concorda que ela seja distribuída sob a mesma licença. Não há acordo de contribuidor (CLA) a assinar. Dependências novas precisam de licença compatível. As razões estão no [ADR-005](docs/adr/adr-005-licenca-do-projeto.md).
