# Entrar na lista de hospedagens do assistente

Esta página é para empresas de hospedagem que querem aparecer no [assistente de instalação](https://angelojrp.github.io/imobiliaria-aberta/wizard/) da Imobiliária Aberta. O assistente é uma página que leva o corretor, etapa por etapa, até o site no ar na conta de hospedagem dele.

**A lista não é paga e não é recomendação.** Nenhuma hospedagem paga para entrar, para ficar ou para aparecer antes. Os requisitos são os mesmos para todas, e a ordem é alfabética. O projeto tem um link de afiliado na página de apresentação e no README, identificado como tal ([ADR-016](../adr/adr-016-link-de-afiliado.md)). Ele não aparece no assistente e não conta para entrar na lista nem para ficar nela.

Quem não está na lista também é atendido: o corretor escolhe "Outro provedor" e segue as mesmas etapas, com instruções genéricas.

**[Incluir minha hospedagem](https://github.com/angelojrp/imobiliaria-aberta/issues/new?template=hospedagem.yml)** abre o formulário. Ele pede uma conta gratuita no GitHub, e tudo o que você escrever nele é público.

## Os dois modos

| Modo | Como funciona | O que exige a mais |
| --- | --- | --- |
| **Automático** | O corretor cola uma chave de acesso temporária, e o assistente cria tudo pela API da hospedagem. | Uma [API que o navegador possa chamar](#requisitos-do-modo-automático) |
| **Guiado** | O corretor faz cada etapa no painel da hospedagem, com instruções e imagens das telas. | [Painel com todas as etapas](#requisitos-do-modo-guiado) |

Quem entra no automático oferece também o guiado, para o corretor que não quer criar uma chave. Sem API, comece pelo guiado e passe para o automático depois.

## Requisitos dos dois modos

São os [requisitos de hospedagem](../../README.md#requisitos-de-hospedagem) do projeto, num plano que o corretor consiga contratar:

- **Node.js gerenciado** (22.12 ou superior), com deploy a partir de um repositório Git ou de um arquivo ZIP e build automático (instalação de dependências e `npm run build`).
- **Variáveis de ambiente** definidas pelo painel da hospedagem ou, no automático, pela API.
- Banco **MySQL 8.4** ou **MariaDB 11.4** ou superior, no mesmo servidor da aplicação.
- Um **diretório gravável fora da pasta de deploy**, para as fotos sobreviverem às atualizações.
- HTTPS fornecido pela hospedagem, no domínio do corretor.
- Pelo menos **1 GB de RAM** e **10 GB de disco**, com **backup diário** do banco e dos arquivos.
- Recomendado: **SMTP autenticado** nas portas 465 ou 587, da própria hospedagem ou de um serviço externo. Sem ele, o site funciona e o dono entra só com passkey.

Não é requisito, mas ajuda: um **agendador** no painel que rode um comando com `curl` a cada 5 minutos, para as [tarefas agendadas](scheduled-tasks.md). Sem ele, as tarefas rodam quando alguém acessa o site.

O corretor instala sem conta no GitHub. Por isso, conectar uma conta do GitHub ao painel não pode ser o único jeito de publicar.

## Requisitos do modo guiado

- O corretor consegue criar no painel, sem abrir chamado, o banco, a pasta das fotos, a aplicação Node.js e as variáveis de ambiente.
- O painel aceita o envio do ZIP da versão publicada.
- O painel mostra o log do build e da aplicação, para o corretor descobrir o que falhou.

## Requisitos do modo automático

O assistente roda só no navegador do corretor e fala direto com a hospedagem. O projeto não tem servidor no meio e não recebe chaves nem senhas ([ADR-009](../adr/adr-009-wizard-de-instalacao.md)). Por isso, a API precisa de:

- **Acesso pelo navegador:** HTTPS e CORS liberado para `https://angelojrp.github.io`, inclusive com o cabeçalho `Authorization`.
- **Chave criada pelo corretor**, no painel dele, com revogação a qualquer momento. Quanto menores a permissão e a validade que ela aceitar, melhor.
- **Leitura da conta:** planos, domínios, sites e bancos que já existem. O assistente lê antes de criar e nunca substitui nem apaga o que já estava lá.
- **Criação** da aplicação Node.js, do banco com o usuário dele, das variáveis de ambiente e do HTTPS no domínio.
- **Publicação sem envio pelo navegador:** a hospedagem busca a versão sozinha, por exemplo clonando por HTTPS a branch pública `dist` deste repositório, que guarda o ZIP da versão mais recente, e faz o build a partir dele.
- **Acompanhamento:** situação de cada operação demorada, do build e o log da aplicação.
- **Remoção** do que o assistente criou, um item por vez, para o "Desfazer".

Se a API cria o e-mail de envio, o assistente pode usá-la também. É opcional.

## Evidência da instalação

A evidência mostra que uma instalação completa funciona no plano indicado. Use a versão publicada mais recente e dados fictícios. **Não publique chaves, senhas nem dados pessoais**, e cubra-os nas imagens e nos vídeos.

- Plano usado, data do teste e versões da aplicação, do Node.js e do banco.
- No automático, instalação feita só pela API, com a lista das chamadas na ordem. No guiado, instalação feita só pelo painel, com a imagem de cada tela.
- Domínio próprio com HTTPS e o `/instalar` concluído com passkey.
- Um imóvel publicado com fotos, visível no site.
- Fotos e dados mantidos depois de reiniciar a aplicação e depois de atualizar para outra versão.
- Backup do banco e das fotos restaurado numa instalação nova.
- Vídeo ou capturas do processo e o endereço do site de teste.

Para instalar, siga o [roteiro de instalação](installation.md); para atualizar, o [roteiro de atualização](updating.md).

## Pacote de mudança

O corretor precisa poder sair da hospedagem com os dados completos, sem contratar ninguém. A empresa que entrega o site pronto oferece, no painel do cliente, o [pacote de mudança](../api/hosting-package/README.md) e passa pela [homologação](hosting-package.md) com o verificador do projeto antes de entrar na lista e a cada 12 meses.

## Etapas até entrar na lista

1. **Candidatura.** A hospedagem preenche o [formulário](https://github.com/angelojrp/imobiliaria-aberta/issues/new?template=hospedagem.yml), que vira uma issue pública. Toda a conversa fica nela.
2. **Conferência dos requisitos.** O projeto compara as respostas com esta página e pergunta o que faltar.
3. **Evidência.** A hospedagem publica a [evidência da instalação](#evidência-da-instalação) na issue. Pode vir já no formulário.
4. **Repetição.** O projeto repete a instalação numa conta de teste no mesmo plano. O acesso a essa conta é combinado com o contato técnico, nunca pela issue.
5. **Adaptador.** A hospedagem ou o projeto envia um PR com o adaptador, conforme o [contrato](../../wizard/providers/contract.js) e o [README do assistente](../../wizard/README.md#acrescentar-um-provedor), com as imagens das telas (guiado) ou os testes contra respostas gravadas da API, sem dados reais (automático).
6. **Publicação.** Com o PR aprovado, a hospedagem aparece no assistente a partir da versão seguinte, com a data da conferência registrada no adaptador.

O projeto é mantido por voluntários: **não há prazo** de resposta, e atender aos requisitos não garante uma data de entrada.

## Permanência na lista

As regras valem para todas as hospedagens da lista, inclusive as que entraram antes desta página.

### Quando a hospedagem é conferida de novo

- **A cada 12 meses**, contados da última conferência. Passado esse prazo, o assistente avisa o corretor de que as telas podem ter mudado.
- Quando a hospedagem avisa que vai mudar a API, o painel, o plano ou as versões oferecidas. O aviso é feito na issue da candidatura, de preferência antes da mudança.
- Quando um corretor relata uma falha que o projeto consegue repetir.
- Quando os requisitos do projeto mudam.

A nova conferência repete a instalação até o `/instalar` e atualiza a data no adaptador.

### Quando a hospedagem sai da lista

O projeto avisa o contato técnico na issue da candidatura e espera **30 dias** pela correção. Sem correção nem prazo combinado na issue, a hospedagem sai quando:

- deixa de atender a um requisito desta página;
- a instalação para de funcionar;
- a conferência de 12 meses venceu e não dá para refazê-la, por exemplo por falta de conta de teste;
- não há mais contato técnico que responda.

Se só a API falhar, o modo automático sai e o guiado continua, desde que funcione.

A saída é **imediata**, sem os 30 dias, quando há risco para a conta, as chaves ou os dados do corretor, ou quando a própria hospedagem pede para sair.

Sair da lista não afeta os sites já instalados, e o corretor continua podendo usar "Outro provedor". Para voltar, basta uma nova candidatura, com evidência nova.
