# Changelog

## [0.19.0](https://github.com/angelojrp/imobiliaria-aberta/compare/v0.18.1...v0.19.0) (2026-12-31)


### Novidades

* **site:** avisa nas notas da versão quando o contrato dos temas muda ([717b9a7](https://github.com/angelojrp/imobiliaria-aberta/commit/717b9a7e6738f9b637b594523fb7f64f7daf097b)), closes [#593](https://github.com/angelojrp/imobiliaria-aberta/issues/593)
* **site:** cria a pasta dos temas no Docker, no wizard e nos guias ([f0c7e09](https://github.com/angelojrp/imobiliaria-aberta/commit/f0c7e0912bbbaa4895c11e72d40e42316f791fbc)), closes [#596](https://github.com/angelojrp/imobiliaria-aberta/issues/596)
* **site:** dá guia, tema modelo e conferência a quem faz temas ([3c23d82](https://github.com/angelojrp/imobiliaria-aberta/commit/3c23d821e7a3c68890007c2af3660d35694d0802)), closes [#593](https://github.com/angelojrp/imobiliaria-aberta/issues/593)
* **site:** define o que um tema pode usar e tira os cantos fixos ([fb60355](https://github.com/angelojrp/imobiliaria-aberta/commit/fb6035553535b62473b84e420381a0ec21dace9b)), closes [#589](https://github.com/angelojrp/imobiliaria-aberta/issues/589)
* **site:** escolhe o tema do site em Identidade, com o tema Suave ([a3ba5bf](https://github.com/angelojrp/imobiliaria-aberta/commit/a3ba5bfbccd821f5c34b5ce4aa447df19895991b)), closes [#590](https://github.com/angelojrp/imobiliaria-aberta/issues/590)
* **site:** escolhe o tema do site, com temas de terceiros ([5c33284](https://github.com/angelojrp/imobiliaria-aberta/commit/5c33284a805a14080f620e07283ce485e71bcc28))
* **site:** instala, atualiza e remove temas por ZIP no painel ([2e87b39](https://github.com/angelojrp/imobiliaria-aberta/commit/2e87b39a145ce7c565ed0e72676c52b00a7bcb5e)), closes [#594](https://github.com/angelojrp/imobiliaria-aberta/issues/594)
* **site:** lê e confere temas de uma pasta, com THEMES_DIR ([c1a976c](https://github.com/angelojrp/imobiliaria-aberta/commit/c1a976c02c7ef30cfff4347cdb9a40f6b5661965)), closes [#595](https://github.com/angelojrp/imobiliaria-aberta/issues/595)


### Correções

* **site:** corrige a espera da troca de tema e os testes que falham conforme a data ([8ec9826](https://github.com/angelojrp/imobiliaria-aberta/commit/8ec9826e60bec58bdebabaadd75bff3de9873651))
* **site:** corrige a troca, a escolha e o contraste dos temas ([a5f0ea7](https://github.com/angelojrp/imobiliaria-aberta/commit/a5f0ea7e3d54e640e7d6a1b35643178a77fc1e97))
* **site:** dá folga à espera que desfaz a troca de tema interrompida ([8deaec3](https://github.com/angelojrp/imobiliaria-aberta/commit/8deaec358fc44255c3074b66087e69f37cd3482a)), closes [#605](https://github.com/angelojrp/imobiliaria-aberta/issues/605)
* **site:** não limpa a troca de tema que outro processo está fazendo ([ebc7088](https://github.com/angelojrp/imobiliaria-aberta/commit/ebc70886cd21b28f8541aad599035f2b70957d9f))
* **site:** tira a rolagem lateral da página de contato em telas de 320 px ([0d7e54a](https://github.com/angelojrp/imobiliaria-aberta/commit/0d7e54a0b5d917b6c82f5b7653635502970dc179))

## [0.18.1](https://github.com/angelojrp/imobiliaria-aberta/compare/v0.18.0...v0.18.1) (2026-12-30)


### Correções

* **security:** limita a memória usada na leitura de imagens JPEG ([ba04dab](https://github.com/angelojrp/imobiliaria-aberta/commit/ba04dab222ae712d275456c5baeb04440aa577cf))
* **security:** limita a memória usada na leitura de imagens JPEG ([1505624](https://github.com/angelojrp/imobiliaria-aberta/commit/1505624a3b9273cd7e68b99243c2b9c20d6507c9))

## [0.18.0](https://github.com/angelojrp/imobiliaria-aberta/compare/v0.17.0...v0.18.0) (2026-12-30)


### Novidades

* mostra com que serviços o sistema funciona e como ligar cada um ([318dd8f](https://github.com/angelojrp/imobiliaria-aberta/commit/318dd8faabe78297fa9b9054d2e99a9b613b202f))
* **panel:** explica como ligar um assistente de IA ao site ([0c7218f](https://github.com/angelojrp/imobiliaria-aberta/commit/0c7218f0f6d917decf211e1c493e781f93f62d83))
* **social:** cria os guias para postar nas redes e os liga à tela ([69fca28](https://github.com/angelojrp/imobiliaria-aberta/commit/69fca28aabbc6147e12704b0e3e797b7aca78c04)), closes [#550](https://github.com/angelojrp/imobiliaria-aberta/issues/550)


### Correções

* **security:** limita a memória usada na leitura de imagens PNG ([5e936b3](https://github.com/angelojrp/imobiliaria-aberta/commit/5e936b346b75198ef9cd2748373ca65a84a661bd))
* **security:** limita a memória usada na leitura de imagens PNG ([49dc953](https://github.com/angelojrp/imobiliaria-aberta/commit/49dc9534ddd7163be18b41c317095672869510c6))

## [0.17.0](https://github.com/angelojrp/imobiliaria-aberta/compare/v0.16.0...v0.17.0) (2026-12-28)


### Novidades

* **agenda:** deixa o visitante escolher o horário da visita no anúncio ([384e2aa](https://github.com/angelojrp/imobiliaria-aberta/commit/384e2aa9e6667f170a603ca99d8efe67345e7cb2))
* **auth:** pede uma segunda forma de entrada e orienta quem perdeu o celular ([4685a2d](https://github.com/angelojrp/imobiliaria-aberta/commit/4685a2d23128b2f8a332ed52fd7163efdcc3a6fd)), closes [#530](https://github.com/angelojrp/imobiliaria-aberta/issues/530)
* **catalog:** anuncia o imóvel com preço sob consulta ([c0fedeb](https://github.com/angelojrp/imobiliaria-aberta/commit/c0fedeb88c45502e7ffaa09b911722349c429fe7)), closes [#526](https://github.com/angelojrp/imobiliaria-aberta/issues/526)
* **catalog:** marca o ponto do imóvel sem digitar coordenadas ([4d0492d](https://github.com/angelojrp/imobiliaria-aberta/commit/4d0492dbdc0d978f7b2c54dbca534392c50228bf))
* **contacts:** atende sem perder o cliente (épico [#496](https://github.com/angelojrp/imobiliaria-aberta/issues/496)) ([1cbd555](https://github.com/angelojrp/imobiliaria-aberta/commit/1cbd555ba5533ddeea9f468761daaba3d316f825))
* **contacts:** cria a ficha de cliente e a liga a contatos, demandas e visitas ([488e112](https://github.com/angelojrp/imobiliaria-aberta/commit/488e11204fa263d75fe95fc0c71b0fc7008f593d)), closes [#487](https://github.com/angelojrp/imobiliaria-aberta/issues/487)
* **contacts:** cria tarefas do atendimento, com lembrete no celular e por e-mail ([4d502f0](https://github.com/angelojrp/imobiliaria-aberta/commit/4d502f0802f627292acb0f4202d6711a3c21313a))
* **contacts:** guarda o histórico do atendimento, com notas e retornos ([6dc6c12](https://github.com/angelojrp/imobiliaria-aberta/commit/6dc6c12a318eb2f53a27a02addea60a4e6061f96)), closes [#498](https://github.com/angelojrp/imobiliaria-aberta/issues/498)
* **contacts:** registra no painel o contato que chegou por outro canal ([abac40a](https://github.com/angelojrp/imobiliaria-aberta/commit/abac40a666563f43ef7b1166d59962960654b4d5))
* **contacts:** segue do contato registrado para a ficha e abre a seleção por ela ([c777ece](https://github.com/angelojrp/imobiliaria-aberta/commit/c777ecec803fb2884b62d0bac815cf27a64e090e))
* **contacts:** separa os funis e deixa o dono ajustar as etapas do atendimento ([f510925](https://github.com/angelojrp/imobiliaria-aberta/commit/f51092567ebc1ff22967e6d3546fee698422cd47)), closes [#491](https://github.com/angelojrp/imobiliaria-aberta/issues/491)
* **contacts:** troca o responsável por um contato e destaca os parados ([0c774bb](https://github.com/angelojrp/imobiliaria-aberta/commit/0c774bb16669efb04b754fdd0aa1308ffda1763f))
* **demands:** detalha a demanda e avisa quando entra um imóvel compatível ([4fc5a85](https://github.com/angelojrp/imobiliaria-aberta/commit/4fc5a856245570c840bf71776c967e4cbc7fde8c))
* **demo:** mostra a temporada e o atendimento na demonstração ([37e4c7d](https://github.com/angelojrp/imobiliaria-aberta/commit/37e4c7d3182384580047a52abf1e4095fa086637))
* facilita a entrada e a divulgação do corretor ([d99ca31](https://github.com/angelojrp/imobiliaria-aberta/commit/d99ca3122f8de54eb39413c01da63b868f869f77))
* **messages:** usa modelos de mensagem ao abrir o WhatsApp ([39e1e57](https://github.com/angelojrp/imobiliaria-aberta/commit/39e1e579d65c480bdf089ed56263bfcef86602fd))
* **panel:** troca os termos técnicos por palavras do corretor ([fc02f71](https://github.com/angelojrp/imobiliaria-aberta/commit/fc02f7177ec11733b9946bea237a70df7e9bccec))
* **partners:** anota o corretor parceiro e a divisão da comissão ([661fcae](https://github.com/angelojrp/imobiliaria-aberta/commit/661fcae1ab559e46093e1405222fe9150a3215b2))
* **portability:** diz o que vai na exportação e lembra da última cópia ([b183f61](https://github.com/angelojrp/imobiliaria-aberta/commit/b183f61f830b84bf90f857c0fa8a8125136b6ed0))
* **privacidade:** edita os termos no painel ([#484](https://github.com/angelojrp/imobiliaria-aberta/issues/484)) ([b4d550c](https://github.com/angelojrp/imobiliaria-aberta/commit/b4d550ce4c401a827338ef69fcee9e800d52b345))
* **privacidade:** guarda os termos em versões no banco ([#482](https://github.com/angelojrp/imobiliaria-aberta/issues/482)) ([8c24e74](https://github.com/angelojrp/imobiliaria-aberta/commit/8c24e74abe13344a637422bce1d281ae597d697a))
* **privacidade:** lê o prazo de guarda de variável de ambiente ([#483](https://github.com/angelojrp/imobiliaria-aberta/issues/483)) ([6715083](https://github.com/angelojrp/imobiliaria-aberta/commit/6715083ff9fae0f379331812f3641c598369c52f))
* **privacidade:** termos e prazos de guarda definidos por quem instala ([67d269b](https://github.com/angelojrp/imobiliaria-aberta/commit/67d269b3f54370534351a9fb396243bc54aa1737))
* **selections:** envia ao cliente uma seleção de imóveis por link ([02ed2a7](https://github.com/angelojrp/imobiliaria-aberta/commit/02ed2a73e23b7959767a8b9435a42502aa7ab09b))
* **share:** inclui o CRECI nos textos e nas imagens de divulgação ([597b74c](https://github.com/angelojrp/imobiliaria-aberta/commit/597b74cfab93ebbb2b274ab2522de37b5f6a2ef7))
* **social:** posta em duas etapas pelo segundo integrador, sem duplicar ([cbf5e61](https://github.com/angelojrp/imobiliaria-aberta/commit/cbf5e61fc7c76aa50d670dade0820411e0ac6e4f)), closes [#470](https://github.com/angelojrp/imobiliaria-aberta/issues/470)
* **social:** segundo integrador de redes sociais, com envio em duas etapas ([a76f575](https://github.com/angelojrp/imobiliaria-aberta/commit/a76f575f35ff266a5a2efada66a45fbac55c2382))
* **tarefas:** dispara as tarefas com hora marcada por um endereço com chave ([aa5c425](https://github.com/angelojrp/imobiliaria-aberta/commit/aa5c42592280d4f23a124b132e4824f7bfe5fcb1))


### Correções

* **agenda:** mantém o imóvel do anúncio e mostra o motivo sem horários ([c1726e7](https://github.com/angelojrp/imobiliaria-aberta/commit/c1726e782c8cf405373af01334ebae0fa88c704b))
* **agenda:** não perde o horário que o visitante troca nem marca dois no mesmo ([78c403c](https://github.com/angelojrp/imobiliaria-aberta/commit/78c403c0c878ba8f541170aa0c742ee1cff3a5ae))
* **auth:** não deixa o guia nem o aviso levarem quem só tem a sessão aberta a ficar de fora ([7905224](https://github.com/angelojrp/imobiliaria-aberta/commit/7905224a887c9f28ac1d2f96e319971d886f6008)), closes [#530](https://github.com/angelojrp/imobiliaria-aberta/issues/530)
* **catalog:** não toma a origem nem o centro da tela da rota como o imóvel ([a99b142](https://github.com/angelojrp/imobiliaria-aberta/commit/a99b142f1a2289b135b2be3cb1bf8da7096796f5))
* **catalog:** não toma o centro da tela como o imóvel em rotas e buscas de outros mapas ([eafa99b](https://github.com/angelojrp/imobiliaria-aberta/commit/eafa99b369df3b1fae6139d1b0be253e0f82e61d))
* **contacts:** cria a mesma tarefa para duas pessoas sem descartar a segunda ([5ef43a1](https://github.com/angelojrp/imobiliaria-aberta/commit/5ef43a176e0a716ef6d4ee59d03d7f55b2af527b))
* **contacts:** lembra a tarefa a quem a recebe de outra pessoa ([83ba9e9](https://github.com/angelojrp/imobiliaria-aberta/commit/83ba9e9325ffcc5caa7ed03e80206162e823b33f))
* **contacts:** só desfaz a resposta quem pode apagar o retorno ([9a4ae38](https://github.com/angelojrp/imobiliaria-aberta/commit/9a4ae38a19427bccdbb9c74a5fc3ae20477c1dd5))
* **messages:** mantém o primeiro retorno na passagem sem JavaScript ([a6f3b90](https://github.com/angelojrp/imobiliaria-aberta/commit/a6f3b90e0e136429f562e4956490170a96bdc2aa))
* **portability:** importa o imóvel mesmo com a parceria fora do formato ([fa36204](https://github.com/angelojrp/imobiliaria-aberta/commit/fa362040630e99a6c1887a950a2ac1f23cf4482f))
* **portability:** só conta a cópia quando o download termina ([ea456e7](https://github.com/angelojrp/imobiliaria-aberta/commit/ea456e77e691501e46d5b9b5b5604a07c59bfe5f))
* **privacidade:** mantém as seções novas ao editar a partir de uma versão antiga ([#485](https://github.com/angelojrp/imobiliaria-aberta/issues/485)) ([f72fd12](https://github.com/angelojrp/imobiliaria-aberta/commit/f72fd12453553d2f8f5f2addef9b322696943d90))
* **privacidade:** mantém o identificador do termo no tamanho da coluna ([c16d283](https://github.com/angelojrp/imobiliaria-aberta/commit/c16d283147fa4586c727c3abeb87d548765089a6))
* **privacidade:** mantém o texto inicial que o dono tinha à vista ([#484](https://github.com/angelojrp/imobiliaria-aberta/issues/484)) ([4b3a04f](https://github.com/angelojrp/imobiliaria-aberta/commit/4b3a04fb66f3659553485d257fdca7cfa9514513))
* **selections:** diz qual oferta saiu do ar na seleção que veio de uma demanda ([f153715](https://github.com/angelojrp/imobiliaria-aberta/commit/f153715c34b98f7d1469cf467de5b4e377f32f9b))
* **selections:** tira o atributo safe sem uso que a conferência de XSS recusa ([ecf7ed6](https://github.com/angelojrp/imobiliaria-aberta/commit/ecf7ed6d5afef9c4efb6903d23cc2fdcdcbd4c7b))
* **social:** guarda a confirmação lida depois de uma recusa de publicar ([5a96e70](https://github.com/angelojrp/imobiliaria-aberta/commit/5a96e708f7867591c23046335504cb0038dc1bdf)), closes [#470](https://github.com/angelojrp/imobiliaria-aberta/issues/470)
* **social:** não pede nova aprovação com um pedido de publicação sem resposta ([2f48abb](https://github.com/angelojrp/imobiliaria-aberta/commit/2f48abb0eda41f1e1afd77a45664d735404bea62)), closes [#471](https://github.com/angelojrp/imobiliaria-aberta/issues/471)
* **social:** tira a sigla do aviso sobre a chave vazada ([a992d62](https://github.com/angelojrp/imobiliaria-aberta/commit/a992d6266633a7b83f9ade767de5f6fed2b04e37)), closes [#471](https://github.com/angelojrp/imobiliaria-aberta/issues/471)

## [0.16.0](https://github.com/angelojrp/imobiliaria-aberta/compare/v0.15.0...v0.16.0) (2026-12-26)


### Novidades

* **hosting-package:** especificar o pacote de mudança e homologar as hospedagens ([0648cae](https://github.com/angelojrp/imobiliaria-aberta/commit/0648caec6d2c0d96fb4faccb1cac193c6f2f9f75))
* **hosting-package:** especificar o pacote de mudança e o verificador ([54951d1](https://github.com/angelojrp/imobiliaria-aberta/commit/54951d1c83acc723acd8b3747d829bb922d987ef)), closes [#459](https://github.com/angelojrp/imobiliaria-aberta/issues/459)
* **social:** aceita outro serviço compatível pelo contrato público de integradores ([86bddab](https://github.com/angelojrp/imobiliaria-aberta/commit/86bddab65e4a7492b54f8a9f6ef7ec5501bac9e0)), closes [#466](https://github.com/angelojrp/imobiliaria-aberta/issues/466)
* **social:** aprova no painel a postagem do imóvel publicado e acompanha o envio ([a38814a](https://github.com/angelojrp/imobiliaria-aberta/commit/a38814ad88c60a5368bc3a2b7c1ab0b4517c8791)), closes [#465](https://github.com/angelojrp/imobiliaria-aberta/issues/465)
* **social:** liga o site ao integrador de redes sociais do dono ([e75f570](https://github.com/angelojrp/imobiliaria-aberta/commit/e75f5706891e36d6a89105c537614e6c7e7476c3)), closes [#464](https://github.com/angelojrp/imobiliaria-aberta/issues/464)
* **social:** posta os imóveis nas redes sociais, com aprovação do dono ([35bf997](https://github.com/angelojrp/imobiliaria-aberta/commit/35bf997a547e1da21bd0b67bc0c02ff8e7958cc8))


### Correções

* **hosting-package:** copiar as mídias como root no exportador de referência ([01a7b3c](https://github.com/angelojrp/imobiliaria-aberta/commit/01a7b3cb946aff7f3c8ccf891bb387c130fb44dc))
* **hosting-package:** reprovar quando a comparação pedida não roda ([999bf86](https://github.com/angelojrp/imobiliaria-aberta/commit/999bf86e7f9f4487aadaa44f100a4066ce8b4a56))
* **social:** compara o preço com o que o dono disse ter corrigido na postagem ([0302ca7](https://github.com/angelojrp/imobiliaria-aberta/commit/0302ca7c1ced662460dcdf4d90faa50a06c1d103))
* **social:** confere a medida final das fotos e a mudança que o dono tratou ([827453e](https://github.com/angelojrp/imobiliaria-aberta/commit/827453e9cfa6662512221d1e994ece4d3108e065)), closes [#467](https://github.com/angelojrp/imobiliaria-aberta/issues/467)
* **social:** confere as permissões da chave em toda conferência da ligação ([364f221](https://github.com/angelojrp/imobiliaria-aberta/commit/364f2214dd46337ecbfe0f27e2052f0c51ac7c08)), closes [#464](https://github.com/angelojrp/imobiliaria-aberta/issues/464)
* **social:** guarda o endereço da API do serviço compatível sem barra no fim ([e4dba9a](https://github.com/angelojrp/imobiliaria-aberta/commit/e4dba9a29964d3866deaba35158a4e3915abbd45))
* **social:** prende a decisão do dono à tentativa mostrada e fecha lacunas da postagem ([2d9d5f4](https://github.com/angelojrp/imobiliaria-aberta/commit/2d9d5f4eeb8d72016970affe9ed8c0abe4ede790)), closes [#467](https://github.com/angelojrp/imobiliaria-aberta/issues/467)

## [0.15.0](https://github.com/angelojrp/imobiliaria-aberta/compare/v0.14.0...v0.15.0) (2026-12-18)


### Manutenção

* libera a versão 0.15.0 ([2871f8c](https://github.com/angelojrp/imobiliaria-aberta/commit/2871f8c14ef49b0b5ebf77eb8dc28ca3c1dc3e8b))

## [0.14.0](https://github.com/angelojrp/imobiliaria-aberta/compare/v0.13.0...v0.14.0) (2026-12-18)


### Novidades

* **auth:** permite entrar no painel só pelo provedor de identidade ([ed401ed](https://github.com/angelojrp/imobiliaria-aberta/commit/ed401ed03adc7964a25540c221ab1c499adde17f))
* **auth:** permite entrar no painel só pelo provedor de identidade ([87a8fad](https://github.com/angelojrp/imobiliaria-aberta/commit/87a8faddc1928ba64219e74dc972ad0f57072e0c)), closes [#414](https://github.com/angelojrp/imobiliaria-aberta/issues/414)
* **config:** liga por padrão a lista de imobiliárias e as estatísticas anônimas ([9a1bd04](https://github.com/angelojrp/imobiliaria-aberta/commit/9a1bd042898449787a9aed133d1034fcca531cb9))
* **config:** oferece a lista de imobiliárias e as estatísticas anônimas sem criar variáveis ([f6807a8](https://github.com/angelojrp/imobiliaria-aberta/commit/f6807a837aa2443edb5c13471aba96f1c251469d)), closes [#434](https://github.com/angelojrp/imobiliaria-aberta/issues/434)


### Correções

* **security:** diferencia maiúsculas no identificador da conta do provedor de identidade ([d0e0d7d](https://github.com/angelojrp/imobiliaria-aberta/commit/d0e0d7d44d391e341a0e9f84270b4a0350f7307b)), closes [#414](https://github.com/angelojrp/imobiliaria-aberta/issues/414)

## [0.13.0](https://github.com/angelojrp/imobiliaria-aberta/compare/v0.12.0...v0.13.0) (2026-12-13)


### Novidades

* **site:** selo com link para o projeto no rodapé público ([c10c7dc](https://github.com/angelojrp/imobiliaria-aberta/commit/c10c7dcb96995df0e5eda6c1d1795ec5759d8999))
* **site:** selo com link para o projeto no rodapé público ([77d8887](https://github.com/angelojrp/imobiliaria-aberta/commit/77d8887aa88f7958e96fafa9591e897eb26c356e)), closes [#397](https://github.com/angelojrp/imobiliaria-aberta/issues/397)
* **variaveis:** exige a explicação de cada variável e a mostra no assistente ([3804b5e](https://github.com/angelojrp/imobiliaria-aberta/commit/3804b5ebfbe4ff7fd7b1fd5cf9152cd7da84c958))
* **variaveis:** exige a explicação de cada variável e a mostra no assistente ([a38277b](https://github.com/angelojrp/imobiliaria-aberta/commit/a38277bf54cc799f35d92f470c204812d6a95d8c)), closes [#435](https://github.com/angelojrp/imobiliaria-aberta/issues/435)
* **wizard:** publica os requisitos e o formulário para hospedagens ([f0122de](https://github.com/angelojrp/imobiliaria-aberta/commit/f0122de0f0e56666da2357b00e5bc27b6fbdb049))
* **wizard:** publica os requisitos e o formulário para hospedagens ([16fb6d7](https://github.com/angelojrp/imobiliaria-aberta/commit/16fb6d70bb75e616615ba6eb9dd0cbfadb919c60)), closes [#441](https://github.com/angelojrp/imobiliaria-aberta/issues/441)


### Correções

* **inicializacao:** variável booleana vazia vale o padrão ([cb8adb9](https://github.com/angelojrp/imobiliaria-aberta/commit/cb8adb961924c82e9b132d87aa84b63ceb04557c)), closes [#435](https://github.com/angelojrp/imobiliaria-aberta/issues/435)

## [0.12.0](https://github.com/angelojrp/imobiliaria-aberta/compare/v0.11.0...v0.12.0) (2026-12-13)


### ⚠ BREAKING CHANGES

* **agents:** a busca sem finalidade, tipo ou localidade é recusada.

### Novidades

* **agents:** impede que o MCP público sirva para copiar o catálogo ([753b978](https://github.com/angelojrp/imobiliaria-aberta/commit/753b9780baff21195187e60c7ef631c86359fedc))
* **busca:** registra a busca pública como ferramenta WebMCP experimental ([0bdc1fe](https://github.com/angelojrp/imobiliaria-aberta/commit/0bdc1fe100c592a8371ce5b85172cccd762551c8))
* **lista:** aparecer na lista pública de imobiliárias ([ce397e3](https://github.com/angelojrp/imobiliaria-aberta/commit/ce397e3679de2489c7ddf5df3a367a792ee25334))
* **lista:** pede o aceite no painel e avisa a lista de imobiliárias ([2fc2961](https://github.com/angelojrp/imobiliaria-aberta/commit/2fc2961d9b4000c04cf8da29be6203302058527a)), closes [#418](https://github.com/angelojrp/imobiliaria-aberta/issues/418)
* **lista:** publica no site os dados para a lista de imobiliárias ([cd057e7](https://github.com/angelojrp/imobiliaria-aberta/commit/cd057e79b1d4047b5572ace4b4ae46f81b473e71)), closes [#417](https://github.com/angelojrp/imobiliaria-aberta/issues/417)
* **marketplace:** carrega a instalação de teste do piloto da busca por agentes ([002e122](https://github.com/angelojrp/imobiliaria-aberta/commit/002e122dd07f752ee8c3d4b3993415c8f0f729bd))
* **marketplace:** define como as ofertas chegam a agentes de IA por marketplaces ([71417c8](https://github.com/angelojrp/imobiliaria-aberta/commit/71417c80ee55644af04577e7c9952f69347ddb9c))
* **marketplace:** define o padrão para marketplaces exporem ofertas a agentes de IA ([49a2958](https://github.com/angelojrp/imobiliaria-aberta/commit/49a295870ca7dcc859f47b76666bde108d764065))
* **marketplace:** informa a marketplaces e ao dono a exposição das ofertas a agentes de IA ([92b107c](https://github.com/angelojrp/imobiliaria-aberta/commit/92b107c7e41c3837881c8695f8002978247ed4e6)), closes [#402](https://github.com/angelojrp/imobiliaria-aberta/issues/402)
* **marketplace:** mostra no site o link do assistente de busca do marketplace ([d06ac40](https://github.com/angelojrp/imobiliaria-aberta/commit/d06ac401266b9f28d0782471c3a093eb91ee0187)), closes [#302](https://github.com/angelojrp/imobiliaria-aberta/issues/302)
* **portais:** cria a tela Portais e marketplaces ([bb59c50](https://github.com/angelojrp/imobiliaria-aberta/commit/bb59c50cdb57c8719771353d56996ff504b0dc3e)), closes [#321](https://github.com/angelojrp/imobiliaria-aberta/issues/321)
* **portais:** divulga as ofertas em vários portais, com escolha por destino ([854d651](https://github.com/angelojrp/imobiliaria-aberta/commit/854d651ba5c7af6b3ddc97df7764b58aed15a369))
* **portais:** escolhe as ofertas e mostra as pendências na tela de cada destino ([ccbf9ea](https://github.com/angelojrp/imobiliaria-aberta/commit/ccbf9eadadff4b723cf66640e054fa312e1ec131))
* **portais:** guarda a seleção de ofertas por destino e a aplica nos feeds ([cfe6c7c](https://github.com/angelojrp/imobiliaria-aberta/commit/cfe6c7ce7f70c395dca4e64fe9e8b3af19641546)), closes [#398](https://github.com/angelojrp/imobiliaria-aberta/issues/398)
* **portais:** guarda vários portais, com um endereço por portal ([ebee92f](https://github.com/angelojrp/imobiliaria-aberta/commit/ebee92f8a28f2b13ee6743691fe53064386ec269)), closes [#320](https://github.com/angelojrp/imobiliaria-aberta/issues/320)
* **portais:** leva o ponto de partida na exportação e na importação ([7c735e0](https://github.com/angelojrp/imobiliaria-aberta/commit/7c735e0d49c6d43b4d234f6075b9f8e9a2147b93))


### Correções

* **busca:** aplica à ferramenta WebMCP os tetos contra a cópia do catálogo ([5b3a287](https://github.com/angelojrp/imobiliaria-aberta/commit/5b3a2879a08fdb4856e9c34c39a06beb54321280))
* **portais:** não envia oferta retirada ao destino desligado no meio da leitura ([d625614](https://github.com/angelojrp/imobiliaria-aberta/commit/d6256149bfbc82bb22b98312429e6bf4cf7200dc))

## [0.11.0](https://github.com/angelojrp/imobiliaria-aberta/compare/v0.10.0...v0.11.0) (2026-12-12)


### Novidades

* **agents:** reconhece a temporada nas consultas de agentes e na busca ([#364](https://github.com/angelojrp/imobiliaria-aberta/issues/364)) ([576e6ce](https://github.com/angelojrp/imobiliaria-aberta/commit/576e6ce0fa73ec2709b6d6d32fdda849acd8992c))
* **agents:** reconhece a temporada nas consultas de agentes e na busca ([#364](https://github.com/angelojrp/imobiliaria-aberta/issues/364)) ([035682a](https://github.com/angelojrp/imobiliaria-aberta/commit/035682aa1eddda9a4387870ee7dd580100cbad80))
* **fotos:** gera as versões reduzidas ao salvar, em segundo plano ([b67a294](https://github.com/angelojrp/imobiliaria-aberta/commit/b67a294e51890ee148eb58c5d2f9e0a36006c76c))
* **fotos:** gera as versões reduzidas ao salvar, em segundo plano ([01ca252](https://github.com/angelojrp/imobiliaria-aberta/commit/01ca252df649f887f94f279605f2c8183fb3032d)), closes [#388](https://github.com/angelojrp/imobiliaria-aberta/issues/388)
* **marketplace:** informa as versões reduzidas das fotos no feed (2.1) ([6eb8df2](https://github.com/angelojrp/imobiliaria-aberta/commit/6eb8df251dd5472166e93062fbf7a39d49778e24))
* **marketplace:** informa as versões reduzidas das fotos no feed (2.1) ([ed39565](https://github.com/angelojrp/imobiliaria-aberta/commit/ed39565208f05f0492d4101781fa6585bc808e62)), closes [#387](https://github.com/angelojrp/imobiliaria-aberta/issues/387)


### Correções

* **security:** apaga o connection_token das conexões encerradas pelo marketplace ([8e1f17e](https://github.com/angelojrp/imobiliaria-aberta/commit/8e1f17edb86799c284d044c39fdab28b7be4fb8e))
* **security:** apaga o connection_token das conexões encerradas pelo marketplace ([2daa31c](https://github.com/angelojrp/imobiliaria-aberta/commit/2daa31ce53797d23d9d4b918c174cd51a129c5ae)), closes [#383](https://github.com/angelojrp/imobiliaria-aberta/issues/383)

## [0.10.0](https://github.com/angelojrp/imobiliaria-aberta/compare/v0.9.0...v0.10.0) (2026-12-11)


### ⚠ BREAKING CHANGES

* **marketplace:** /api/marketplace/v1/offers deixa de existir; o marketplace lê o feed pelo /api/marketplace/v2/offers paginado.

### Novidades

* avisos de contato, painel no celular, filtros da busca e temporada ([16d1bcc](https://github.com/angelojrp/imobiliaria-aberta/commit/16d1bccbd7b8efcffa7587681d64dbec8bdf9fad))
* **catalog:** anuncia imóveis para temporada ([#241](https://github.com/angelojrp/imobiliaria-aberta/issues/241)) ([a9be2b7](https://github.com/angelojrp/imobiliaria-aberta/commit/a9be2b7cb9fb1e16344abeeb71f514ef46ef83f3))
* **catalog:** filtra a busca por quartos, vagas e faixa de preço e ordena os resultados ([#235](https://github.com/angelojrp/imobiliaria-aberta/issues/235)) ([d8a17a2](https://github.com/angelojrp/imobiliaria-aberta/commit/d8a17a23a6586c24814635805bd45cccbac5f35f))
* **contatos:** avisa no celular quando chega um contato ([ce65ab1](https://github.com/angelojrp/imobiliaria-aberta/commit/ce65ab19c71658c7237ff2bea79dc9a9b57c139e)), closes [#234](https://github.com/angelojrp/imobiliaria-aberta/issues/234)
* **contatos:** avisa quem atende por e-mail quando chega um contato ([#232](https://github.com/angelojrp/imobiliaria-aberta/issues/232)) ([65f8413](https://github.com/angelojrp/imobiliaria-aberta/commit/65f84134027251112d30ed4135bc8a646a99876b))
* **marketplace:** avisa o marketplace das mudanças em segundo plano ([e450330](https://github.com/angelojrp/imobiliaria-aberta/commit/e4503300bd23a8f7f653675d239c2e7b623683d2)), closes [#374](https://github.com/angelojrp/imobiliaria-aberta/issues/374)
* **marketplace:** avisa toda mudança do feed, inclusive fora do painel ([f8ff9ba](https://github.com/angelojrp/imobiliaria-aberta/commit/f8ff9ba01606fb87429fa924b469043d4fe1a613)), closes [#375](https://github.com/angelojrp/imobiliaria-aberta/issues/375)
* **marketplace:** mostra no painel o último aviso entregue a cada marketplace ([d0f70e7](https://github.com/angelojrp/imobiliaria-aberta/commit/d0f70e766572b49ebe6c7f8e790d5e22fc9f020a))
* **marketplace:** pagina o feed por cursor e busca ofertas por ids, retirando o v1 ([5be9f26](https://github.com/angelojrp/imobiliaria-aberta/commit/5be9f263f51b1d658e87ba0f41858196c887e8cc)), closes [#373](https://github.com/angelojrp/imobiliaria-aberta/issues/373)
* **painel:** instala o painel no celular como aplicativo ([bf08419](https://github.com/angelojrp/imobiliaria-aberta/commit/bf084193b574768270887c76549b05f822cb13fb)), closes [#233](https://github.com/angelojrp/imobiliaria-aberta/issues/233)


### Correções

* **catalog:** ordena a temporada depois de venda e aluguel na busca sem finalidade ([2d03d1b](https://github.com/angelojrp/imobiliaria-aberta/commit/2d03d1b062b37437b9234d548966471cdd3c8ffb))
* **marketplace:** limita a marca d'água do aviso ao momento da leitura ([72f2149](https://github.com/angelojrp/imobiliaria-aberta/commit/72f2149af8c2b252e3fc947ba0e30e84396177d4))
* **marketplace:** marca o texto do aviso como safe no painel ([a6be902](https://github.com/angelojrp/imobiliaria-aberta/commit/a6be90251f8adbf37d623a4a07657eb45882c2f9))
* **marketplace:** não repete o último aviso e reprograma a rodada que falha ([72c7945](https://github.com/angelojrp/imobiliaria-aberta/commit/72c79458c7024cbed4cc3e3270fd31ef7ac4e5d9))
* **marketplace:** revoga pelo marketplace só a chave enviada ([7b7215e](https://github.com/angelojrp/imobiliaria-aberta/commit/7b7215eebd01166c9454406352709a6679fba7a5))
* **marketplace:** revoga pelo marketplace só a chave enviada ([#360](https://github.com/angelojrp/imobiliaria-aberta/issues/360)) ([20d038a](https://github.com/angelojrp/imobiliaria-aberta/commit/20d038acfa08f815e5a16a803d609aa60270b9c0))

## [0.9.0](https://github.com/angelojrp/imobiliaria-aberta/compare/v0.8.0...v0.9.0) (2026-12-10)


### Novidades

* **docker:** aviso de versão nova leva ao guia do VPS e estatísticas aceitam docker ([59f1b8f](https://github.com/angelojrp/imobiliaria-aberta/commit/59f1b8f30f279cd7860b35e8ac60a809fcd16960)), closes [#242](https://github.com/angelojrp/imobiliaria-aberta/issues/242)
* **docker:** imagem de produção e docker-compose.yml para instalar num VPS ([09dd5db](https://github.com/angelojrp/imobiliaria-aberta/commit/09dd5db2802f529f0e814589c0be353f499ee385)), closes [#242](https://github.com/angelojrp/imobiliaria-aberta/issues/242)
* **docker:** instalar com Docker Compose num VPS ([bfad327](https://github.com/angelojrp/imobiliaria-aberta/commit/bfad327eac97b8c6de8d8672ade8a5f0a99e1fe3))
* tira o nome antigo open-real-estate e a sigla ORE dos identificadores ([8d6b55c](https://github.com/angelojrp/imobiliaria-aberta/commit/8d6b55c08b52e0676ec5981be6499f91fa17a1c7))
* tira o nome antigo open-real-estate e a sigla ORE dos identificadores ([5a43c36](https://github.com/angelojrp/imobiliaria-aberta/commit/5a43c36db276dad6032cbb67f789fd29796ce5b6)), closes [#327](https://github.com/angelojrp/imobiliaria-aberta/issues/327)

## [0.8.0](https://github.com/angelojrp/imobiliaria-aberta/compare/v0.7.0...v0.8.0) (2026-12-10)


### Novidades

* **agentes:** permite que agentes de IA consultem os imóveis por MCP ([759ebb7](https://github.com/angelojrp/imobiliaria-aberta/commit/759ebb754489aa881ef931ffbdb530477b31489d))
* **auth:** separa a entrada com Google do marketplace ([8e329c5](https://github.com/angelojrp/imobiliaria-aberta/commit/8e329c54f97a78bb1f0d60c3d0b1a8b2f24589ef)), closes [#330](https://github.com/angelojrp/imobiliaria-aberta/issues/330)
* **demo:** script do cron que restaura a demonstração pelo ambiente ([da5f47b](https://github.com/angelojrp/imobiliaria-aberta/commit/da5f47b5562c8db3e5b59b68d5938cc0b082d71c))
* **demo:** script do cron que restaura a demonstração pelo ambiente ([bb8877e](https://github.com/angelojrp/imobiliaria-aberta/commit/bb8877ec44e1aa2933b3c84209d09780a74e6bdd)), closes [#316](https://github.com/angelojrp/imobiliaria-aberta/issues/316)
* **marketplace:** autoriza marketplaces pelo OAuth 2.0 ([5161ccd](https://github.com/angelojrp/imobiliaria-aberta/commit/5161ccd6b3d396436c3fcbddb291c819a40002a4)), closes [#323](https://github.com/angelojrp/imobiliaria-aberta/issues/323)
* **marketplace:** conecta pelo painel e retira o fluxo da [#206](https://github.com/angelojrp/imobiliaria-aberta/issues/206) ([891be7e](https://github.com/angelojrp/imobiliaria-aberta/commit/891be7e9d6234001fbf00f79e7120576407ee17e)), closes [#333](https://github.com/angelojrp/imobiliaria-aberta/issues/333)
* **marketplace:** especificação OAuth, provedor de identidade e várias conexões ([#328](https://github.com/angelojrp/imobiliaria-aberta/issues/328)) ([5d56962](https://github.com/angelojrp/imobiliaria-aberta/commit/5d56962153b96290f577f6432507880f0bf7d52c))
* **marketplace:** guarda várias conexões, com uma chave por origem ([67fe1f3](https://github.com/angelojrp/imobiliaria-aberta/commit/67fe1f3364334f037775240dadf655baeebcd1e0)), closes [#331](https://github.com/angelojrp/imobiliaria-aberta/issues/331)
* **marketplace:** mostra o status da aprovação do marketplace ([ab572ce](https://github.com/angelojrp/imobiliaria-aberta/commit/ab572ceca0b178bf3079c1e53679756edc378578))
* **marketplace:** OAuth 2.0, status da aprovação e início pelo painel ([#328](https://github.com/angelojrp/imobiliaria-aberta/issues/328)) ([844b965](https://github.com/angelojrp/imobiliaria-aberta/commit/844b96501a47528ee770565a06f225d2bd5574e2))
* **net:** buscar documentos de marketplaces com proteção de rede ([dd5c338](https://github.com/angelojrp/imobiliaria-aberta/commit/dd5c3386616f98b920806006beea83ea3172a44c))
* **net:** buscar documentos de marketplaces com proteção de rede ([478bbbb](https://github.com/angelojrp/imobiliaria-aberta/commit/478bbbbacc15701b0c39402842e86d86a0f6337f))


### Correções

* **marketplace:** mantém o "Conectar de novo" no limite de conexões ([9cacd90](https://github.com/angelojrp/imobiliaria-aberta/commit/9cacd904e17b0a720f3243666b321459845894bc))
* **marketplace:** mantém o status quando só o action_url é inválido ([b9adefd](https://github.com/angelojrp/imobiliaria-aberta/commit/b9adefdedbdaf8bd7b46b406ce34bfebd94b3b3f)), closes [#329](https://github.com/angelojrp/imobiliaria-aberta/issues/329)
* **security:** corrige os achados da revisão das conexões a marketplaces ([99461d2](https://github.com/angelojrp/imobiliaria-aberta/commit/99461d2f3a5d36409d1337911e186d1cb4949952))
* **security:** corrige os achados da revisão das conexões a marketplaces ([6478687](https://github.com/angelojrp/imobiliaria-aberta/commit/64786877c639cbb32930191d17e297fc188a7901)), closes [#350](https://github.com/angelojrp/imobiliaria-aberta/issues/350)

## [0.7.0](https://github.com/angelojrp/imobiliaria-aberta/compare/v0.6.0...v0.7.0) (2026-12-09)


### Novidades

* **demo:** entra no painel da demonstração por perfil, sem senha ([ebd0e23](https://github.com/angelojrp/imobiliaria-aberta/commit/ebd0e23ea8b90d506d7465bb37dd151b7d9b4d95))
* **demo:** entra no painel da demonstração por perfil, sem senha ([618470e](https://github.com/angelojrp/imobiliaria-aberta/commit/618470e442de47b96884ef11d61eb1dd60873aba)), closes [#224](https://github.com/angelojrp/imobiliaria-aberta/issues/224)
* **demo:** restaura na hora por endpoint autenticado ([f4da8ee](https://github.com/angelojrp/imobiliaria-aberta/commit/f4da8ee9ee551aaa2996db750dc85eaaf2828368)), closes [#224](https://github.com/angelojrp/imobiliaria-aberta/issues/224)


### Correções

* **demo:** corrige o que a rodada no navegador encontrou ([ec9ccbe](https://github.com/angelojrp/imobiliaria-aberta/commit/ec9ccbef7b86d6fb102c7f13fc99e5dabd599085)), closes [#224](https://github.com/angelojrp/imobiliaria-aberta/issues/224)

## [0.6.0](https://github.com/angelojrp/imobiliaria-aberta/compare/v0.5.0...v0.6.0) (2026-12-08)


### Novidades

* **anuncio:** mostra preço e WhatsApp na primeira tela do computador ([571fdae](https://github.com/angelojrp/imobiliaria-aberta/commit/571fdaecfe0ede76e705796c8771f4ea92a753d2))
* **busca:** mostra a busca curta e os imóveis na primeira tela do celular ([28c826f](https://github.com/angelojrp/imobiliaria-aberta/commit/28c826fa3caaa37341a35f753284bcc719df742f))
* **contatos:** recebe no site o pedido do proprietário que quer anunciar ([1c95d01](https://github.com/angelojrp/imobiliaria-aberta/commit/1c95d01441f5ebe847823bfb806731e7bf6b2d1f))
* corrige os problemas de uso do painel e do site ([45a7f3c](https://github.com/angelojrp/imobiliaria-aberta/commit/45a7f3cafdba4eb1f29cbcd8f6b415228d55f24a))
* **demo:** acrescenta oito imóveis fictícios à demonstração ([b4a67cc](https://github.com/angelojrp/imobiliaria-aberta/commit/b4a67cc93856a20b58ddf87e06c7019286a1bab0))
* **painel:** agrupa o menu e cria Configurações e Minha conta ([97e23de](https://github.com/angelojrp/imobiliaria-aberta/commit/97e23ded00083922806c818c24a8993fa30954ba))
* **painel:** agrupa por situação as ofertas de Portais e Marketplace ([db41513](https://github.com/angelojrp/imobiliaria-aberta/commit/db415132e5ae12af189ae40e32d67309dfe996e5))
* **painel:** busca contatos por nome ou telefone e divide a lista em páginas ([75c2819](https://github.com/angelojrp/imobiliaria-aberta/commit/75c2819b5fa654532307e3bbe1946bd45970d80a))
* **painel:** busca imóveis na lista do painel ([989ff5b](https://github.com/angelojrp/imobiliaria-aberta/commit/989ff5be6e773e04ce39f88d1ac0e9eb7a1cc0d2))
* **painel:** cadastra o rascunho do imóvel com sete campos ([46179ef](https://github.com/angelojrp/imobiliaria-aberta/commit/46179ef47b0374f647f707cc617af9f941909415))
* **painel:** campos adicionais em lista, com uma página para cada campo ([b2bdf7d](https://github.com/angelojrp/imobiliaria-aberta/commit/b2bdf7da737830ccfea169db1562943eb2faeadd))
* **painel:** começa a agenda em hoje e dá à visita o que se usa na rua ([7f6edc1](https://github.com/angelojrp/imobiliaria-aberta/commit/7f6edc10e5d4e26ca2fcacd04eecc7e7dc784ece))
* **painel:** começa no município da pessoa e aceita escrever o bairro que falta ([855ed07](https://github.com/angelojrp/imobiliaria-aberta/commit/855ed07e60c318322683328c06cf0cf3cfb743be))
* **painel:** compacta o gerenciador de fotos do imóvel ([ec554e6](https://github.com/angelojrp/imobiliaria-aberta/commit/ec554e64c1010707666b1ebb59d14d8a7b2197b2))
* **painel:** confere o pedido do proprietário antes de criar o imóvel ([4ccb9ca](https://github.com/angelojrp/imobiliaria-aberta/commit/4ccb9cac516456267421a543192dfbc04c3a74e8))
* **painel:** configura o e-mail de envio só com e-mail e senha ([4241a91](https://github.com/angelojrp/imobiliaria-aberta/commit/4241a9170f9ec39bb75ff02eb722173e8f8674c7))
* **painel:** deixa o Início só com pendências e números ([0935e11](https://github.com/angelojrp/imobiliaria-aberta/commit/0935e11995b85aef36ba18ccca316d28f4cbadd9))
* **painel:** divide a edição do imóvel em abas ([d16fbb3](https://github.com/angelojrp/imobiliaria-aberta/commit/d16fbb3b6dc00ca8965f03bdcdc701bcbed279f3))
* **painel:** divide a Identidade do site em blocos curtos ([3ec9437](https://github.com/angelojrp/imobiliaria-aberta/commit/3ec94376a6d062587ccf99d6ba63f470b96307a9))
* **painel:** envia um convite próprio, sem prazo, com reenvio ([28eb0bd](https://github.com/angelojrp/imobiliaria-aberta/commit/28eb0bdd8d45f59b380b82e79d38fe89957660f2))
* **painel:** lista curta de bairros, com página própria, unir e endereço antigo ([77b8674](https://github.com/angelojrp/imobiliaria-aberta/commit/77b8674909e7ec832d02451eca278bb48a298600))
* **painel:** mostra as visitas de hoje e o que falta no Início ([fe209e3](https://github.com/angelojrp/imobiliaria-aberta/commit/fe209e327db7d25d5747c2de973a7dae6ab1d0ad))
* **painel:** mostra na demanda os imóveis no ar que combinam ([0f8dd9d](https://github.com/angelojrp/imobiliaria-aberta/commit/0f8dd9d8b982ff623d250efc741a1a7a975897e8))
* **painel:** passos na edição do imóvel e aviso de sucesso em toast ([32d664d](https://github.com/angelojrp/imobiliaria-aberta/commit/32d664d4eaf768c26c361c4184c0c33fe4dd5dfa))
* **painel:** registra a resposta ao abrir o WhatsApp do contato ([6d65d71](https://github.com/angelojrp/imobiliaria-aberta/commit/6d65d7108fba71a8884bcd98986ddbf0e98059c8))
* **painel:** troca a faixa do menu por uma barra inferior no celular ([efbc698](https://github.com/angelojrp/imobiliaria-aberta/commit/efbc698f5d1602978326bd39343f7b986c20eba2))
* **site:** divide a home e os resultados em páginas ([5980590](https://github.com/angelojrp/imobiliaria-aberta/commit/59805904fc1d186fa56e902f4c0511b0eee4b9e1))
* **site:** mostra página de erro em português e volta à página pedida no login ([384376b](https://github.com/angelojrp/imobiliaria-aberta/commit/384376b9588f42416a00011a59084de2303b7d0c))
* **visual:** corrige o seletor de opções e adota cantos retos sem sombra ([a389c0c](https://github.com/angelojrp/imobiliaria-aberta/commit/a389c0c1ca42038e347eeee8efc4d9a78a1de4ca))


### Correções

* **anuncio:** evita o corte da coluna de preço no Safari ([27302e5](https://github.com/angelojrp/imobiliaria-aberta/commit/27302e5f74cf71d191cb4cb9ef402a00ea4abc1f))
* **painel:** abre o anúncio a partir da edição do imóvel ([5db2c1e](https://github.com/angelojrp/imobiliaria-aberta/commit/5db2c1e5de7c22e78a6935211150cc3fcacbb7b8))
* **painel:** diz a consequência no diálogo de confirmação ([6e5d0a6](https://github.com/angelojrp/imobiliaria-aberta/commit/6e5d0a61be939ccb4ec0fef13251c30caae1a176))
* **painel:** diz na agenda quando não houve visita nos últimos 7 dias ([359cfcd](https://github.com/angelojrp/imobiliaria-aberta/commit/359cfcd3b16e5bf4c55c648ca483379f433a2bb7))
* **painel:** leva ao campo com erro depois de um envio recusado ([4c67ffa](https://github.com/angelojrp/imobiliaria-aberta/commit/4c67ffa4feedbf8a111846651b973ae5f4b4e92b))
* **painel:** mostra erro em vermelho e atenção em amarelo nos avisos ([50cc216](https://github.com/angelojrp/imobiliaria-aberta/commit/50cc216bad4d998127d60908d324c1cbf3156808))
* **painel:** não cobre a mensagem de erro com a lista do campo com busca ([862fe35](https://github.com/angelojrp/imobiliaria-aberta/commit/862fe35d1be27f92b0ad45d0eea19d67e0cbcc9d))
* **painel:** permite escolher as ofertas antes de conectar o marketplace ([b626fc8](https://github.com/angelojrp/imobiliaria-aberta/commit/b626fc824e04a7369ec41151f9f68fb0616b8b50))
* **painel:** tira a busca e os filtros sem uso da lista curta de bairros ([f64d488](https://github.com/angelojrp/imobiliaria-aberta/commit/f64d4883603a4a2534e2f360c7ed621e455c392a))
* **painel:** tira da lista de imóveis os links que foram para Configurações ([5bd8dbd](https://github.com/angelojrp/imobiliaria-aberta/commit/5bd8dbdddd5b421532e5a3eac33314db98e8ec88))
* **painel:** unifica o campo de município e corrige campos e menus no Safari ([fe6127b](https://github.com/angelojrp/imobiliaria-aberta/commit/fe6127ba4f3f39c3d4a16336392adeae46460b0d))

## [0.5.0](https://github.com/angelojrp/imobiliaria-aberta/compare/v0.4.0...v0.5.0) (2026-12-07)


### Novidades

* **demo:** cria o site de demonstração com dados fictícios ([2329f14](https://github.com/angelojrp/imobiliaria-aberta/commit/2329f14046b5c4fd197b817020360bde7511e7e3))
* integra o épico da Onda 4 · Divulgação ([3bce551](https://github.com/angelojrp/imobiliaria-aberta/commit/3bce55117415ff619f7b380dbe12dbc03e65677a))
* **landing:** cria a página do projeto para corretores ([a7e7adc](https://github.com/angelojrp/imobiliaria-aberta/commit/a7e7adc8d68075d36bed8579be0a9a516edf8b1a))
* troca o nome do projeto para Imobiliária Aberta ([b745dd5](https://github.com/angelojrp/imobiliaria-aberta/commit/b745dd5c8d137011cdf68769407f22cdab303edf))
* troca o nome do projeto para Imobiliária Aberta ([1c805f5](https://github.com/angelojrp/imobiliaria-aberta/commit/1c805f5ab9bba39d01cf81734c5bacc1b84ee31b)), closes [#220](https://github.com/angelojrp/imobiliaria-aberta/issues/220)


### Correções

* mantém src/site e src/demo no ZIP da release ([0ad2da9](https://github.com/angelojrp/imobiliaria-aberta/commit/0ad2da915e039d075cfaef5ccb6db6b40aadeb02)), closes [#227](https://github.com/angelojrp/imobiliaria-aberta/issues/227)

## [0.4.0](https://github.com/angelojrp/open-real-estate/compare/v0.3.0...v0.4.0) (2026-12-07)


### Novidades

* **agenda:** marca visitas na agenda do painel e assina a agenda no celular ([d8d4660](https://github.com/angelojrp/open-real-estate/commit/d8d46609e6f49fe451547f0d079abb9bc2316f7f)), closes [#169](https://github.com/angelojrp/open-real-estate/issues/169)
* **alertas:** avisa o visitante por e-mail quando surge um imóvel compatível ([6643a61](https://github.com/angelojrp/open-real-estate/commit/6643a612689824887c869df408b0c829cd9a17f8))
* **alertas:** avisa o visitante por e-mail quando surge um imóvel compatível ([a4607c2](https://github.com/angelojrp/open-real-estate/commit/a4607c20660759515755bb7c9c9d824d66a861d6))
* atende contatos, divulga nas redes e capta imóveis (épico [#164](https://github.com/angelojrp/open-real-estate/issues/164)) ([8bc747d](https://github.com/angelojrp/open-real-estate/commit/8bc747d884f585faaebbd8c0c185585daefcbbb1))
* **autenticacao:** permite entrar com Google pela conta do marketplace ([9cbb085](https://github.com/angelojrp/open-real-estate/commit/9cbb085a333f7f2a9f6c1f14d2f39e42db641490)), closes [#37](https://github.com/angelojrp/open-real-estate/issues/37)
* **catalogo:** cadastra custos e condições da oferta e filtra a busca por elas ([50f1775](https://github.com/angelojrp/open-real-estate/commit/50f1775a6059f28086d58f5ea31d0c8caf8b3da0))
* **catalogo:** carrega as UFs e os municípios do IBGE e usa no cadastro do imóvel ([88c2169](https://github.com/angelojrp/open-real-estate/commit/88c21695c1e8b64966e39544a6b919ee935ec8af)), closes [#163](https://github.com/angelojrp/open-real-estate/issues/163)
* **catalogo:** gera a ficha A4 para impressão e o QR Code da placa ([79279ae](https://github.com/angelojrp/open-real-estate/commit/79279aed994fc1211ac2d07152df4f6e623e6f1a))
* **catalogo:** padroniza o bairro e cria as páginas públicas por bairro ([106284b](https://github.com/angelojrp/open-real-estate/commit/106284b316eb20dc19cd47e938365804175fcece)), closes [#176](https://github.com/angelojrp/open-real-estate/issues/176)
* comunicação da instalação com o projeto (épico [#207](https://github.com/angelojrp/open-real-estate/issues/207)) ([bc6eba2](https://github.com/angelojrp/open-real-estate/commit/bc6eba2f7fe40d0761bf5c53811ac600f1106d6a))
* **contatos:** acompanha os contatos por etapa até o fechamento ([b78c9d1](https://github.com/angelojrp/open-real-estate/commit/b78c9d152ca816cde583e9ca6ffa8918ef101613))
* **contatos:** confirma na hora, por e-mail, o pedido do interessado ([68ed457](https://github.com/angelojrp/open-real-estate/commit/68ed45751af1ff529aae466dfb3ed800c78d3bc5)), closes [#167](https://github.com/angelojrp/open-real-estate/issues/167)
* **contatos:** escolhe quem recebe os contatos do site, com rodízio entre corretores ([ed28a50](https://github.com/angelojrp/open-real-estate/commit/ed28a50ca2c667a5fd4ac8fd3dc13ccf8e7d1771))
* **contatos:** registra os pedidos de visita e de informação do anúncio no painel ([a14fb59](https://github.com/angelojrp/open-real-estate/commit/a14fb597fe53034c101743ca4a2148a672c6e295)), closes [#166](https://github.com/angelojrp/open-real-estate/issues/166)
* **db:** registra o autor do imóvel e liga o acesso de corretor à pessoa da Equipe ([188d07f](https://github.com/angelojrp/open-real-estate/commit/188d07fae4fc51b07fa7591d133534e4a0269cd6)), closes [#139](https://github.com/angelojrp/open-real-estate/issues/139)
* **demandas:** cadastra demandas de compra ou aluguel ([3c81d0e](https://github.com/angelojrp/open-real-estate/commit/3c81d0e546a37e2679cea0f176d4fa4fd4e3e530)), closes [#28](https://github.com/angelojrp/open-real-estate/issues/28)
* **divulgar:** divulga o anúncio nas redes com texto e imagens prontos ([8469a50](https://github.com/angelojrp/open-real-estate/commit/8469a504088c1bc990a4ec22136c2229eefcfe2b)), closes [#172](https://github.com/angelojrp/open-real-estate/issues/172)
* **estatisticas:** conta visualizações e cliques no WhatsApp sem rastrear visitantes ([6dfe8e9](https://github.com/angelojrp/open-real-estate/commit/6dfe8e917888894a43770eb7e085d08b15dd4114)), closes [#154](https://github.com/angelojrp/open-real-estate/issues/154)
* **estatisticas:** pergunta no /instalar e envia estatísticas anônimas da instalação ([e8fac6f](https://github.com/angelojrp/open-real-estate/commit/e8fac6f2e2ee6cbe9be867993e01da5bd6632a6c)), closes [#205](https://github.com/angelojrp/open-real-estate/issues/205)
* integra o épico [#93](https://github.com/angelojrp/open-real-estate/issues/93) (onda 3 · portabilidade e marketplace) ([d056c10](https://github.com/angelojrp/open-real-estate/commit/d056c10d6734c575fa272cd1ef1350bb16e06a3c))
* **marketplace:** conecta ao marketplace por redirecionamento, sem copiar a chave ([306e56f](https://github.com/angelojrp/open-real-estate/commit/306e56fdcf9d910b287dfcc8a24a271493e90cdb)), closes [#206](https://github.com/angelojrp/open-real-estate/issues/206)
* **marketplace:** implementa o feed autenticado e a autorização do marketplace ([6842981](https://github.com/angelojrp/open-real-estate/commit/6842981b703f453b1ff1506f9cb21259946a9962)), closes [#27](https://github.com/angelojrp/open-real-estate/issues/27)
* **novidades:** mostra as Novidades do projeto no painel ([9add9fa](https://github.com/angelojrp/open-real-estate/commit/9add9fae529f398a4163c864de10d3be3aa14d49)), closes [#204](https://github.com/angelojrp/open-real-estate/issues/204)
* **painel:** cria o papel de corretor com acesso só aos próprios imóveis ([e62a23c](https://github.com/angelojrp/open-real-estate/commit/e62a23c0777500cf0969ce3ec3c8377d9d1e9bfe))
* **painel:** cria o papel de corretor com acesso só aos próprios imóveis ([3fd8935](https://github.com/angelojrp/open-real-estate/commit/3fd8935ae87f9fd10cf8dbe345378b6107885fd3)), closes [#139](https://github.com/angelojrp/open-real-estate/issues/139)
* **painel:** leva do aviso de versão nova ao assistente de atualização ([073cba0](https://github.com/angelojrp/open-real-estate/commit/073cba02ea5ff6c11d6cad38ed02777c74ff70c7))
* **painel:** mostra as pendências no início e envia o resumo semanal ([63ae7fd](https://github.com/angelojrp/open-real-estate/commit/63ae7fdb81e0f9e6dcc79d4f5c676a2ccab393f8)), closes [#156](https://github.com/angelojrp/open-real-estate/issues/156)
* **portabilidade:** exporta e importa os dados do site ([d60fe94](https://github.com/angelojrp/open-real-estate/commit/d60fe94bfbe96ffb7998fde0153aa88773895524)), closes [#25](https://github.com/angelojrp/open-real-estate/issues/25)
* **portais:** publica o feed VRSync das ofertas para os portais ([dd9d87c](https://github.com/angelojrp/open-real-estate/commit/dd9d87c86e4b420912062959ebfcb3911331cf84)), closes [#174](https://github.com/angelojrp/open-real-estate/issues/174)
* **proprietario:** envia ao proprietário um relatório do anúncio por link privado ([81952b1](https://github.com/angelojrp/open-real-estate/commit/81952b1d9103e7affb6f10d8d29fa865f78154ef)), closes [#177](https://github.com/angelojrp/open-real-estate/issues/177)
* **proprietario:** guarda os dados do proprietário e a autorização de venda no imóvel ([502e3a2](https://github.com/angelojrp/open-real-estate/commit/502e3a2711cfef83901d182b3262d66c5af72769))
* **seo:** gera o mapa do site, o robots.txt e os dados estruturados dos anúncios ([b1e1ccf](https://github.com/angelojrp/open-real-estate/commit/b1e1ccf02b24169a9bffff5eb33da3fd37023e55))
* ser encontrado e medir resultados (épico [#157](https://github.com/angelojrp/open-real-estate/issues/157)) ([97fc180](https://github.com/angelojrp/open-real-estate/commit/97fc180e57e4121e788c7c90eb07d1366103608b))
* **site:** mostra vídeo e tour 360° por link no anúncio ([5565a45](https://github.com/angelojrp/open-real-estate/commit/5565a45bd7a226a79b340945fa86a8a070f7e373))
* **wizard:** atualiza automaticamente as versões que não mudam o banco nem a configuração ([f8d1383](https://github.com/angelojrp/open-real-estate/commit/f8d13830fd91cb9498e2235112a5b43ed0040c8c)), closes [#133](https://github.com/angelojrp/open-real-estate/issues/133)
* **wizard:** atualizações assistidas ([6f96268](https://github.com/angelojrp/open-real-estate/commit/6f962683892443d8852602ae5dc226a2b00aa9c2))
* **wizard:** guia a atualização com backup quando a versão muda o banco ou a configuração ([934649e](https://github.com/angelojrp/open-real-estate/commit/934649e1e8e4eb7a978348c5a569002c3b57fac7)), closes [#136](https://github.com/angelojrp/open-real-estate/issues/136)
* **wizard:** publica as marcas de migração, configuração e segurança de cada versão ([4316ef0](https://github.com/angelojrp/open-real-estate/commit/4316ef0452e0aeed462f75519c650263a76a0184))
* **wizard:** volta à versão anterior pelo assistente quando a atualização não mudou o banco ([fcb2765](https://github.com/angelojrp/open-real-estate/commit/fcb27656c01165565365514de452964fb42ebcdf)), closes [#135](https://github.com/angelojrp/open-real-estate/issues/135)


### Correções

* **agenda:** esconde a visita alheia no aviso de horário e apaga o nome avulso na hora ([2b13e88](https://github.com/angelojrp/open-real-estate/commit/2b13e88ebcd2dad376a84519c147bcba3ecebb3d))
* **agenda:** sobe a versão do convite ao trocar quem acompanha a visita ([c92d578](https://github.com/angelojrp/open-real-estate/commit/c92d5785bb24464b1d4264aecc4ad16f540fa0cb))
* **alertas:** serializa a inscrição para não duplicar alerta nem confirmação ([f161bfe](https://github.com/angelojrp/open-real-estate/commit/f161bfe86ef527e74efc786bf5540469f3e8a103))
* **autenticacao:** abre a autorização do marketplace por página de passagem ([91c3fde](https://github.com/angelojrp/open-real-estate/commit/91c3fded57c718d1bcb067cebb4cb34d2e89261a))
* **contatos:** corrige o dia do contato apagado e a repetição por telefone ([33c37bf](https://github.com/angelojrp/open-real-estate/commit/33c37bf709987fae1490e061cfa8d531e9cce29c))
* **contatos:** firma o prazo nos meses curtos e avisa quando a lista corta contatos ([e21af41](https://github.com/angelojrp/open-real-estate/commit/e21af41b03db6c67b81854ef72c1e02453629f83))
* **contatos:** integra a origem e as pendências do épico às da [#154](https://github.com/angelojrp/open-real-estate/issues/154) e da [#156](https://github.com/angelojrp/open-real-estate/issues/156) ([d54cc7f](https://github.com/angelojrp/open-real-estate/commit/d54cc7fdaa9becf310968b105a50553a29f05b19))
* correções do cartão do corretor, do link de mapas e da retomada do dono (épico [#110](https://github.com/angelojrp/open-real-estate/issues/110)) ([b28ec20](https://github.com/angelojrp/open-real-estate/commit/b28ec20e999ceec3ea95d23e27363008aee29cac))
* corrige achados da revisão do épico de comunicação com o projeto ([4eb4238](https://github.com/angelojrp/open-real-estate/commit/4eb42388e122230f2e0bc9f456b11af15473a85f))
* **db:** guarda em MEDIUMTEXT os valores de app_settings, para o feed de Novidades caber ([9651223](https://github.com/angelojrp/open-real-estate/commit/9651223c77672c6f45d63b160607d117552bcae5))
* **divulgar:** descarta a montagem da foto anterior quando a escolha muda ([17a091e](https://github.com/angelojrp/open-real-estate/commit/17a091e9f03deb235b9606780523844707eb7071))
* **epico:** corrige achados da revisão da integração do épico 93 ([c67ffc8](https://github.com/angelojrp/open-real-estate/commit/c67ffc8be7479e9dab70c85ed7c78cf88746f9e1))
* **epico:** corrige os achados da revisão do conjunto do épico [#157](https://github.com/angelojrp/open-real-estate/issues/157) ([b219425](https://github.com/angelojrp/open-real-estate/commit/b219425a5161b0e3aedd7a07535d96aaef85463e))
* **installer:** retoma a sessão do dono gravado pelo instalador e corrige o aviso do INSTALL_CODE ([4b16462](https://github.com/angelojrp/open-real-estate/commit/4b164628d242ca5a3a02266cc0c1aa6cf24ade3b)), closes [#147](https://github.com/angelojrp/open-real-estate/issues/147)
* **listing:** usa a função cadastrada ou um rótulo neutro no cartão do corretor ([ca0c151](https://github.com/angelojrp/open-real-estate/commit/ca0c151e234fae3bf0de279ca362a6555d88e0f4))
* **portabilidade:** grava a confirmação importada no histórico do relatório ([fa4d96d](https://github.com/angelojrp/open-real-estate/commit/fa4d96d93d9daa94b63280577af084b5d8324085))
* **portabilidade:** leva os links de vídeo e tour na exportação ([88f299d](https://github.com/angelojrp/open-real-estate/commit/88f299dc09e9d5e8171e8cc2aa2759198d355069))
* **portabilidade:** nomeia o arquivo exportado com o dia de Brasília ([cd1ec1c](https://github.com/angelojrp/open-real-estate/commit/cd1ec1c53e0c4a4d54cd4b654e0c28f4e0af252e))
* **security:** atualiza o mysql2 para 3.26.0 (GHSA-f763, GHSA-mccj, GHSA-cc6q) ([e1264bc](https://github.com/angelojrp/open-real-estate/commit/e1264bc27bd0592286d33ccdd351ac949db2d59c))
* **security:** atualiza o mysql2 para 3.26.0 (GHSA-f763, GHSA-mccj, GHSA-cc6q) ([a34a08f](https://github.com/angelojrp/open-real-estate/commit/a34a08fa97575031c7b93606205b46c76494303b))
* **security:** recusa id de imóvel fora do formato na checagem do corretor ([78d54e7](https://github.com/angelojrp/open-real-estate/commit/78d54e796a19b2b6edb7f63ba5db4bfe4d0fd2fb)), closes [#139](https://github.com/angelojrp/open-real-estate/issues/139)
* **seo:** usa o endereço que destaca cada oferta no JSON-LD e firma o teste de coordenadas ([778575e](https://github.com/angelojrp/open-real-estate/commit/778575ef45b6d44f83ef84cac751475b411f2a45))
* **site:** adiciona link web de mapas ao lado do geo: para funcionar no computador ([97ba287](https://github.com/angelojrp/open-real-estate/commit/97ba287ec00ddec42da51fe03b81829edda7d31c)), closes [#126](https://github.com/angelojrp/open-real-estate/issues/126)
* **site:** não repete o prefixo CRECI na Equipe, no cartão do corretor e no rodapé ([b901ebc](https://github.com/angelojrp/open-real-estate/commit/b901ebc18567fc30f26165b99707a4502c5f91ac))
* **wizard:** gerar a senha do banco com maiúscula, minúscula e número ([1987720](https://github.com/angelojrp/open-real-estate/commit/1987720193c76a325a36e6146cc95d324803fae9))
* **wizard:** gerar a senha do banco com maiúscula, minúscula e número ([70e63f6](https://github.com/angelojrp/open-real-estate/commit/70e63f6ecadd8ec1f9e7901f69e19798c796989d)), closes [#131](https://github.com/angelojrp/open-real-estate/issues/131)
* **wizard:** protege a instalação em andamento e as variáveis nas notas das versões ([a0cb39e](https://github.com/angelojrp/open-real-estate/commit/a0cb39e89dd742d38f959ae480b6a0bb7131ca19))

## [0.3.0](https://github.com/angelojrp/open-real-estate/compare/v0.2.0...v0.3.0) (2026-12-01)


### Novidades

* **wizard:** cria o e-mail de envio no caminho automático ([64f347d](https://github.com/angelojrp/open-real-estate/commit/64f347d152997ff24dbdc620c48182fcb78d5933))
* **wizard:** cria o e-mail de envio no caminho automático ([fb49a51](https://github.com/angelojrp/open-real-estate/commit/fb49a51efcbc071140bfb9933b55ef0a8704a69e)), closes [#120](https://github.com/angelojrp/open-real-estate/issues/120)


### Correções

* **wizard:** tira a marca da caixa antes de qualquer chamada depois de uma recusa ([6600457](https://github.com/angelojrp/open-real-estate/commit/66004573db24435b87bc53df97b56b47c1a2ae06)), closes [#120](https://github.com/angelojrp/open-real-estate/issues/120)

## [0.2.0](https://github.com/angelojrp/open-real-estate/compare/v0.1.0...v0.2.0) (2026-12-01)


### Novidades

* **auth:** configura o e-mail de envio no /instalar e no painel ([f94eb56](https://github.com/angelojrp/open-real-estate/commit/f94eb56117811064b4eaece524a793730e21d891)), closes [#107](https://github.com/angelojrp/open-real-estate/issues/107)
* **auth:** cria o acesso do dono com passkey no /instalar e inicia sem SMTP ([0084fd6](https://github.com/angelojrp/open-real-estate/commit/0084fd63b53885caef96d28490106f238c92947e)), closes [#106](https://github.com/angelojrp/open-real-estate/issues/106)
* **wizard:** cria o wizard de instalação com a escolha do provedor e o caminho guiado ([ce5718e](https://github.com/angelojrp/open-real-estate/commit/ce5718eb467f3bb79af460bbd665c08caed198eb)), closes [#108](https://github.com/angelojrp/open-real-estate/issues/108)
* **wizard:** instala o site pela API da hospedagem, com retomada e desfazer ([0e495b0](https://github.com/angelojrp/open-real-estate/commit/0e495b00f5b01d820e75c87050c5f07ac83e2964)), closes [#109](https://github.com/angelojrp/open-real-estate/issues/109)
* **wizard:** instalação assistida por provedor ([b947327](https://github.com/angelojrp/open-real-estate/commit/b947327d6d84ec763a416266fe2cc4df12b7e81d))


### Correções

* **auth:** retoma o acesso do dono no /instalar antes da passkey ([4a035f5](https://github.com/angelojrp/open-real-estate/commit/4a035f52a1131d73d160e8c15a51efc6b6362567)), closes [#118](https://github.com/angelojrp/open-real-estate/issues/118)
* **release:** instala as dependências do build com NODE_ENV=production ([979d550](https://github.com/angelojrp/open-real-estate/commit/979d550c28688e93c43b949a954bb28c00a93dda)), closes [#118](https://github.com/angelojrp/open-real-estate/issues/118)
* **release:** passa ao docker o caminho absoluto da pasta de conferência ([f84f5cc](https://github.com/angelojrp/open-real-estate/commit/f84f5cc03b6c4eb20062e1d3ca7aaed75074290d))
* **security:** só reaproveita a senha do e-mail de envio no mesmo servidor e usuário ([11f793e](https://github.com/angelojrp/open-real-estate/commit/11f793ebbc15c3042d3c9f8af9043d6e945db4be))
* **wizard:** avisa que retomar uma instalação concluída troca as chaves do site ([4fa0102](https://github.com/angelojrp/open-real-estate/commit/4fa01023e226028b6954cd0c11249a972d1bb8a2))
* **wizard:** conclui a instalação automática depois de falha, retomada e nova versão ([814524d](https://github.com/angelojrp/open-real-estate/commit/814524d21efd4ef03fd89cebf4e8168c1234042e)), closes [#118](https://github.com/angelojrp/open-real-estate/issues/118)
* **wizard:** refaz a troca de senha que falhou e não perde o ZIP de uma instalação retomada ([a01ad7b](https://github.com/angelojrp/open-real-estate/commit/a01ad7bf1af4e8e63d14553502e7646d86aee318)), closes [#109](https://github.com/angelojrp/open-real-estate/issues/109)

## 0.1.0 (2026-11-30)


### Novidades

* ajusta cache, confirmações e menu do site ([61322f3](https://github.com/angelojrp/open-real-estate/commit/61322f3fad356f9913850ffa741be2ebffa539ab)), closes [#90](https://github.com/angelojrp/open-real-estate/issues/90)
* autenticação do painel com passkey, link por e-mail e papéis ([fde0770](https://github.com/angelojrp/open-real-estate/commit/fde077021bb3b295c2f27ad3b599f3ffe1ff1a53))
* cadastro e publicação de imóveis e ofertas ([c7d592b](https://github.com/angelojrp/open-real-estate/commit/c7d592b6d4b63b55bd5ea88e9e77259e6ae281ee))
* campos adicionais por tipo de imóvel ([8058d12](https://github.com/angelojrp/open-real-estate/commit/8058d129113346bf5cb2f62b9e72bdc10a8004e6)), closes [#18](https://github.com/angelojrp/open-real-estate/issues/18)
* **catalog:** aceita área decimal e neutraliza exemplos do painel ([7c3a41b](https://github.com/angelojrp/open-real-estate/commit/7c3a41b3c7555c1ecc85af9097d51164ab7e5a53)), closes [#73](https://github.com/angelojrp/open-real-estate/issues/73)
* catálogo público com busca por finalidade, tipo e localidade ([fb50005](https://github.com/angelojrp/open-real-estate/commit/fb5000576c6e0cb9d0cb23ade0b5be0965db564f))
* cria a página da equipe de corretores ([99f95c4](https://github.com/angelojrp/open-real-estate/commit/99f95c47228a33ee6160a377036d559894440d4f))
* cria a página da equipe de corretores ([6c7036b](https://github.com/angelojrp/open-real-estate/commit/6c7036b08385ad5a005028c16495236e76e465df)), closes [#67](https://github.com/angelojrp/open-real-estate/issues/67)
* cria a página de contato sem formulário ([d32e250](https://github.com/angelojrp/open-real-estate/commit/d32e2504a53698dd3395d060b130a9700a87361f))
* cria a página de contato sem formulário ([fded994](https://github.com/angelojrp/open-real-estate/commit/fded99404891ae06415d8f0b440cacb01189b9cb)), closes [#68](https://github.com/angelojrp/open-real-estate/issues/68)
* cria a página do imóvel com galeria e contato por WhatsApp ([cac3a71](https://github.com/angelojrp/open-real-estate/commit/cac3a71e2edc9a42aac5713f938e0ecabd46bf08)), closes [#21](https://github.com/angelojrp/open-real-estate/issues/21)
* cria a página do imóvel e mostra cada imóvel uma vez na busca ([b92b87f](https://github.com/angelojrp/open-real-estate/commit/b92b87f8f5b21f2c0a25ed2d7e67d0fc187950b8))
* cria a página Sobre com a história da imobiliária ([c6ad0b2](https://github.com/angelojrp/open-real-estate/commit/c6ad0b2fc65a850c66a3233344ff970620f8b426))
* cria a página Sobre com a história da imobiliária ([4d5823d](https://github.com/angelojrp/open-real-estate/commit/4d5823d8fe63b174e0903eb09218690ec8d4b4ca)), closes [#66](https://github.com/angelojrp/open-real-estate/issues/66)
* editar identidade visual e contatos do site no painel ([#13](https://github.com/angelojrp/open-real-estate/issues/13)) ([5c1cd5b](https://github.com/angelojrp/open-real-estate/commit/5c1cd5b8c2d1d0ec86a78319e4d35d6abbefb3fc))
* editar identidade visual e contatos do site no painel ([#13](https://github.com/angelojrp/open-real-estate/issues/13)) ([7e5ac96](https://github.com/angelojrp/open-real-estate/commit/7e5ac96e430c5a260d2d072790b6b00f2cc7433e))
* fotos do anúncio com ordem e foto principal ([d50fd55](https://github.com/angelojrp/open-real-estate/commit/d50fd55b4f606133c46a95ae286d027a2db873d0)), closes [#16](https://github.com/angelojrp/open-real-estate/issues/16)
* gera o tema a partir da cor principal com contraste garantido ([9ecd0f8](https://github.com/angelojrp/open-real-estate/commit/9ecd0f853376eac0b8838eb0e9c4346f5327b8ac))
* gera o tema a partir da cor principal com contraste garantido ([f536662](https://github.com/angelojrp/open-real-estate/commit/f536662ea67647a224ebe7c5ea76f5ee3fb833fd)), closes [#63](https://github.com/angelojrp/open-real-estate/issues/63)
* gera versões reduzidas das imagens e a imagem de compartilhamento ([070841d](https://github.com/angelojrp/open-real-estate/commit/070841d36c7966f2633c0a0754c8fe3da6c9f67d))
* gera versões reduzidas das imagens e a imagem de compartilhamento ([c001eff](https://github.com/angelojrp/open-real-estate/commit/c001eff55e8be4e28aa4751573b5704a7aa78671)), closes [#64](https://github.com/angelojrp/open-real-estate/issues/64)
* identidade visual e páginas institucionais ([39e3039](https://github.com/angelojrp/open-real-estate/commit/39e3039f449d87d3e86ebaa5b8dc30cad3c6941e))
* implementa a autenticação do painel com passkey, link por e-mail e papéis ([6809ffe](https://github.com/angelojrp/open-real-estate/commit/6809ffe99769e1bf5e6d5c447d93dbfec44f1142))
* inclui a referência pública na busca por localidade ([807f812](https://github.com/angelojrp/open-real-estate/commit/807f8129bca282a504af122ee40ce579fefecd24)), closes [#76](https://github.com/angelojrp/open-real-estate/issues/76)
* instalador guiado com verificação do ambiente e identidade inicial ([#11](https://github.com/angelojrp/open-real-estate/issues/11)) ([c3a74ee](https://github.com/angelojrp/open-real-estate/commit/c3a74ee9723b244523c4c2f1000c4ed475a98285))
* localização do imóvel com precisão exibida ([#17](https://github.com/angelojrp/open-real-estate/issues/17)) ([5f7ce65](https://github.com/angelojrp/open-real-estate/commit/5f7ce6519f8b5655a27c4d11a5ac4d3ac9b6d89b))
* mostra cada imóvel uma única vez na busca ([a758863](https://github.com/angelojrp/open-real-estate/commit/a75886356c851a2d8f2381fd16f1141759931c74)), closes [#74](https://github.com/angelojrp/open-real-estate/issues/74)
* oferece aparência clara, escura ou automática ([c3a2343](https://github.com/angelojrp/open-real-estate/commit/c3a2343c7b964ef7cd6ae282493965fbdc27f75d))
* oferece aparência clara, escura ou automática ([468068a](https://github.com/angelojrp/open-real-estate/commit/468068acbe846971e5ce74f1329952363dc949fb)), closes [#70](https://github.com/angelojrp/open-real-estate/issues/70)
* onda 1 · acabamento do MVP ([99a1847](https://github.com/angelojrp/open-real-estate/commit/99a1847b4ff8fe3c3ea5bd5ef64342a43ab465ad))
* permite indicar o corretor responsável pelo imóvel ([6da6d43](https://github.com/angelojrp/open-real-estate/commit/6da6d4374518b30bcea55304501b579ffc3d1abf))
* permite indicar o corretor responsável pelo imóvel ([bf61c1f](https://github.com/angelojrp/open-real-estate/commit/bf61c1fea1c9f1d1ed82c3de01a6e56167185d6c)), closes [#71](https://github.com/angelojrp/open-real-estate/issues/71)
* recomeça o projeto com Fastify, TypeScript e MySQL ([1e2a918](https://github.com/angelojrp/open-real-estate/commit/1e2a9181d30045dba22d159bcdab1d80cd7b635c)), closes [#9](https://github.com/angelojrp/open-real-estate/issues/9)
* redesenha a home, os resultados da busca e o rodapé ([4581bf6](https://github.com/angelojrp/open-real-estate/commit/4581bf61c68597651c8d1994e704c3c1f79b4d67))
* redesenha a home, os resultados da busca e o rodapé ([7a3dac6](https://github.com/angelojrp/open-real-estate/commit/7a3dac607cf7b8a90f927da3c31cc31a8d072b34)), closes [#65](https://github.com/angelojrp/open-real-estate/issues/65)
* redesenha o painel com o novo sistema visual ([c170236](https://github.com/angelojrp/open-real-estate/commit/c1702368a7a483867a3e54597b4869f05ea94e6e))
* redesenha o painel com o novo sistema visual ([1b1bbb3](https://github.com/angelojrp/open-real-estate/commit/1b1bbb36983fd2c61314a63b0992117040f15265)), closes [#69](https://github.com/angelojrp/open-real-estate/issues/69)
* registra a confirmação de disponibilidade ao publicar a oferta ([e675ceb](https://github.com/angelojrp/open-real-estate/commit/e675ceb73f62a489cc63822389d38935008b8d45))
* registra e confirma a disponibilidade das ofertas ([039968a](https://github.com/angelojrp/open-real-estate/commit/039968a95536c7d1d3c2334b0fa1d9866a17f157))
* roteiro de atualização e aviso de versão nova no painel ([#24](https://github.com/angelojrp/open-real-estate/issues/24)) ([27d82c1](https://github.com/angelojrp/open-real-estate/commit/27d82c1e1c097edd5f8944384ebe8b341110f1d6))
* roteiro de atualização e aviso de versão nova no painel ([#24](https://github.com/angelojrp/open-real-estate/issues/24)) ([3eaca27](https://github.com/angelojrp/open-real-estate/commit/3eaca271ea3f224c40d5be0412169c5b5f97d816))


### Correções

* acha a última versão fora do histórico da develop e mostra toda mudança incompatível ([1054ad7](https://github.com/angelojrp/open-real-estate/commit/1054ad785e6f21c89513ae8169b3124ce4f66c45))
* confere dist/server.js com require() real em processo filho ([f258247](https://github.com/angelojrp/open-real-estate/commit/f2582474702c03a852d969ac1616c3474bdecfb5))
* fecha conexões ociosas do pool antes do wait_timeout do banco ([bc5c5a7](https://github.com/angelojrp/open-real-estate/commit/bc5c5a70af4c40fd48901d02ead8144de24c0d73))
* formulário antigo não apaga campos adicionais ausentes do envio ([d1dceb8](https://github.com/angelojrp/open-real-estate/commit/d1dceb84df4e5c4f119230e820a0ba6274cd5909))
* garante 4,5:1 da cor do site sobre as abas e os contadores ([398538c](https://github.com/angelojrp/open-real-estate/commit/398538c1e0eee180ef23082238480ff4aa8f815f))
* garante um dono restante quando donos se removem ao mesmo tempo ([0de55b0](https://github.com/angelojrp/open-real-estate/commit/0de55b0e34eb635b5fa0279ce1371abed41b35c8))
* inicia o servidor sem top-level await para o carregador por require() ([2056570](https://github.com/angelojrp/open-real-estate/commit/205657025b1abae493146ed53ef4f3e6660f4fd5))
* não salva a edição da equipe enviada fora do formulário ([422f425](https://github.com/angelojrp/open-real-estate/commit/422f42534ec10c9f07aadaad8c76a9db2b51df0c))
* não salva a edição da equipe enviada fora do formulário ([2b5df98](https://github.com/angelojrp/open-real-estate/commit/2b5df98bb124d61daa26339040959cca47f09514))
* remove top-level await da migração e confere dist/ com require() ([82b77ae](https://github.com/angelojrp/open-real-estate/commit/82b77aebed84646ac961c15e9954361aa0e7e4b1))
