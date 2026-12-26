-- Termos em versões (#482, emenda da #481 ao ADR-011). Só acrescenta: contacts e
-- search_alerts não mudam, e toda versão que eles citam passa a ter o texto aqui.
-- Pode rodar de novo depois de uma falha no meio: a tabela que já existe fica, e
-- uma versão já gravada não é duplicada nem alterada.
CREATE TABLE IF NOT EXISTS `terms` (
	`kind` varchar(20) NOT NULL,
	`version` varchar(20) NOT NULL,
	`origin` varchar(10) NOT NULL,
	`body` text NOT NULL,
	`base_version` varchar(20),
	`published_at` datetime(3) NOT NULL,
	`published_by_user_id` varchar(36),
	CONSTRAINT `terms_kind_version_pk` PRIMARY KEY(`kind`,`version`),
	CONSTRAINT `terms_published_by_user_id_users_id_fk` FOREIGN KEY (`published_by_user_id`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action
);
--> statement-breakpoint
-- Os textos que estavam no código, com o prazo no campo {prazo}. A data é a de
-- quando cada texto entrou no projeto. A contact-v1 entra só como histórico.
INSERT INTO `terms` (`kind`, `version`, `origin`, `body`, `published_at`) VALUES
('contact', 'contact-v1', 'project', 'Autorizo o uso do meu nome e telefone só para o contato sobre este imóvel. Os dados são apagados {prazo} depois do atendimento.', '2026-12-02 23:19:02.000'),
('contact', 'contact-v2', 'project', 'Autorizo o uso do meu nome, telefone e e-mail (se informado) só para o contato sobre este imóvel. Os dados são apagados {prazo} depois do atendimento.', '2026-12-02 23:46:57.000'),
('alert', 'alert-v1', 'project', 'Quero receber por e-mail os imóveis novos com estes critérios. Posso cancelar a qualquer momento pelo link do próprio e-mail.', '2026-12-03 13:06:50.000'),
('owner-lead', 'owner-lead-v1', 'project', 'Autorizo o uso do meu nome, telefone e e-mail (se informado) só para o contato sobre este imóvel. Se ele não for cadastrado para anúncio, os dados são apagados {prazo} depois do atendimento.', '2026-12-07 20:02:42.000'),
('privacy', 'privacy-v1', 'project', '## Quem cuida dos dados {#quem}

{nome} decide o que é feito com os dados deixados neste site e responde por eles (controlador, na Lei Geral de Proteção de Dados, Lei 13.709/2018). {creci}

A hospedagem do site e o serviço de e-mail contratados guardam e transmitem os dados só para o site funcionar. Ninguém mais recebe esses dados.

## Pedido de visita ou de informação {#pedido}

Quando você pede uma visita ou mais informações no anúncio de um imóvel, guardamos:

- seu nome e telefone com DDD;
- seu e-mail, só se você informar (o campo é opcional);
- se o pedido é de visita ou de informação, o melhor período e a mensagem, se houver;
- o imóvel do anúncio e por onde você chegou a ele (busca, QR Code, link);
- a versão do texto de autorização que você marcou e o momento em que marcou.

**Para quê:** só para retornar o contato sobre aquele imóvel e acompanhar o atendimento. **Base legal:** o seu consentimento (art. 7º, I), dado na caixa do formulário. Sem ela marcada, o pedido não é gravado.

Se você informar o e-mail, enviamos na hora uma confirmação do pedido, com o nome e o telefone de quem vai retornar, o prazo, o imóvel e até três imóveis parecidos. É uma mensagem automática, fixa, que não foi escrita por uma pessoa. O e-mail só é usado para isso: não enviamos outras mensagens, e ele não entra em nenhuma lista. A mensagem traz o link "Apagar meus dados", que apaga o seu pedido sem pedir senha nem cadastro.

**Quem vê:** as pessoas da equipe que usam o painel do site, e o corretor só os pedidos dos imóveis que ele atende. Os pedidos nunca aparecem no site nem são enviados a portais.

## Pedido para anunciar ou avaliar um imóvel {#proprietario}

Quando você pede, em [Anuncie seu imóvel](/anuncie-seu-imovel), para vender, alugar ou avaliar o seu imóvel, guardamos:

- seu nome e telefone com DDD;
- seu e-mail, só se você informar (o campo é opcional);
- o que você quer fazer, o tipo do imóvel, o município, o bairro, a área aproximada e os quartos;
- a mensagem, se houver, e por onde você chegou ao site;
- a versão do texto de autorização que você marcou e o momento em que marcou.

Não pedimos o endereço completo, a matrícula nem documentos. **Para quê:** só para retornar o contato sobre esse imóvel. **Base legal:** o seu consentimento (art. 7º, I), dado na caixa do formulário. Sem ela marcada, o pedido não é gravado. Se você informar o e-mail, enviamos uma confirmação automática, com o link "Apagar meus dados".

Se o imóvel não for cadastrado, os dados são apagados {prazo} depois do encerramento do atendimento. Se for, seu nome, telefone, e-mail e a mensagem passam para o cadastro do proprietário, que só a equipe do site vê. Eles ficam lá para captar e anunciar o imóvel, a seu pedido (art. 7º, V), enquanto ele estiver no painel. Nesse caso o link do e-mail deixa de valer: peça a exclusão pelos canais do fim desta página.

**Quem vê:** as pessoas da equipe que usam o painel do site, e o corretor só os pedidos que ele atende. O pedido nunca aparece no site nem é enviado a portais.

## Visita marcada {#visita-marcada}

Quando a visita é marcada, guardamos o dia, a hora, o imóvel e quem acompanha. Se o pedido veio pelo site, a visita usa os dados dele e segue o mesmo prazo. Se você pediu a visita por outro canal (WhatsApp ou telefone), guardamos só o seu nome, a seu pedido, para marcar e fazer a visita (art. 7º, V).

Se você deixou o e-mail no pedido, pode receber o convite da visita, com o dia, a hora, o imóvel, a localização que o anúncio mostra e o arquivo para guardar no calendário, também com o link "Apagar meus dados". O calendário do celular de quem acompanha mostra só o seu primeiro nome. O nome de quem pediu por outro canal é apagado {prazo} depois da data da visita.

## Alerta de imóvel novo {#alerta}

Quando a busca não encontra nenhum imóvel, você pode pedir para ser avisado por e-mail quando aparecer um. Guardamos:

- o seu e-mail;
- os critérios da busca: tipo, finalidade, local ou bairro e preço máximo;
- a versão do texto de autorização que você marcou, o momento em que marcou e o da confirmação;
- os imóveis que já avisamos, para não repetir o aviso.

**Para quê:** só para avisar dos imóveis novos com esses critérios. **Base legal:** o seu consentimento (art. 7º, I), dado na caixa do formulário e confirmado pelo link do e-mail. Sem a confirmação, nada é enviado.

O pedido não confirmado é apagado {prazo-alerta} depois. O confirmado fica até você cancelar: todo e-mail do alerta traz o link "Cancelar alerta", que apaga o e-mail e os critérios na hora, sem senha nem cadastro. O alerta nunca aparece no site nem é enviado a portais.

## Por quanto tempo {#prazo}

Nome, telefone, e-mail e mensagem são apagados {prazo} depois do encerramento do atendimento. Um pedido sem nenhuma movimentação por {prazo} também é encerrado e apagado. Depois disso, fica só uma contagem sem identificação (por exemplo, quantos pedidos um imóvel recebeu no mês).

As cópias de segurança da hospedagem podem guardar o dado apagado até serem substituídas pelas seguintes.

## Quem só visita o site {#visita}

O site não guarda o endereço IP, o navegador nem um identificador de quem só olha os anúncios. O único cookie do formulário é o de segurança, que impede envios forjados por outros sites. O registro técnico da hospedagem anota os acessos pelo prazo dela, sem o conteúdo do formulário.

A conversa pelo WhatsApp fica no aplicativo, fora do site, e não segue este aviso.

## Como apagar e seus direitos {#direitos}

Você pode pedir a qualquer momento para ver, corrigir ou apagar seus dados, ou retirar a autorização (art. 18 da LGPD). O pedido é atendido sem custo. Fale com a gente:

{contatos}', '2026-12-26 00:00:00.000')
ON DUPLICATE KEY UPDATE `version` = `terms`.`version`;
