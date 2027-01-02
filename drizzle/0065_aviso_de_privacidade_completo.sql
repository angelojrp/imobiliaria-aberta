-- O aviso de privacidade ganha o proprietário cadastrado pela equipe, os dados fora do Brasil e os
-- direitos que faltavam (#575), a partir da privacy-v7. Quem editou a página recebe as duas seções
-- novas no fim dela, pelas âncoras, e a pendência para comparar. Pode rodar de novo.
INSERT INTO `terms` (`kind`, `version`, `origin`, `body`, `published_at`)
SELECT `kind`, 'privacy-v8', `origin`,
	REPLACE(REPLACE(REPLACE(REPLACE(`body`,
		'## Pedido de visita ou de informação {#pedido}',
		'## Dados fora do Brasil {#fora-do-brasil}

A hospedagem do site e o serviço de e-mail que contratamos podem guardar os dados, ou fazer com que passem, em servidores fora do Brasil. Para saber onde eles ficam, fale com a gente pelos canais do fim desta página.

## Pedido de visita ou de informação {#pedido}'),
		'## Visita marcada {#visita-marcada}',
		'## Proprietário cadastrado pela equipe {#proprietario-cadastrado}

Se você é o proprietário de um imóvel que anunciamos, quem atende pode fazer o seu cadastro direto no painel, ou a partir do pedido que você fez. Guardamos:

- seu nome e, se informados, seu telefone, seu e-mail e as observações de quem atende;
- a autorização para vender, alugar ou anunciar por temporada, se houver: se é exclusiva, o início, a validade, a comissão combinada e se a equipe deve ser avisada antes do vencimento;
- quando o cadastro foi feito e alterado pela última vez.

**Para quê:** só para captar e anunciar o imóvel e cumprir o que você autorizou. **Base legal:** o contrato com você, ou os passos que você pediu antes dele (art. 7º, V).

Os dados ficam enquanto o imóvel estiver no painel do site, ou até você pedir a exclusão pelos canais do fim desta página.

**Quem vê:** as pessoas da equipe que usam o painel do site, e o corretor só os proprietários dos imóveis que ele atende. Esses dados nunca aparecem no site nem são enviados a portais.

## Visita marcada {#visita-marcada}'),
		'O pedido ligado a uma [ficha de cliente](#cliente) segue o prazo dela.',
		'O pedido ligado a uma [ficha de cliente](#cliente) segue o prazo dela. O [cadastro do proprietário](#proprietario-cadastrado) de um imóvel tem prazo próprio.'),
		'Você pode pedir a qualquer momento para ver, corrigir ou apagar seus dados, ou retirar a autorização (art. 18 da LGPD). O pedido é atendido sem custo. Fale com a gente:',
		'Você pode pedir a qualquer momento para saber se guardamos dados seus, ver, corrigir ou apagar esses dados, ou retirar a autorização (art. 18 da LGPD). O pedido é atendido sem custo. Se ele não for resolvido, você pode reclamar à Autoridade Nacional de Proteção de Dados (ANPD). Fale com a gente:'),
	'2027-01-02 18:00:00.000'
FROM `terms` `initial` WHERE `initial`.`kind` = 'privacy' AND `initial`.`version` = 'privacy-v7'
ON DUPLICATE KEY UPDATE `version` = `terms`.`version`;
