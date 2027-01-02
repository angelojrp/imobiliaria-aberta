# MVP

O MVP deve permitir que um corretor instale o site numa hospedagem compartilhada, configure sua identidade, anuncie imóveis e receba contatos por WhatsApp, sem ajuda técnica. A jornada abaixo orienta a primeira implementação e o piloto com corretores.

## Funcionalidades e critérios de aceite propostos

| Funcionalidade | Critério de aceite |
| --- | --- |
| Instalação guiada | O corretor segue o [roteiro de instalação](../guides/installation.md), abre o site, vê o resultado da verificação do ambiente com o que corrigir, informa o código de instalação e cria o acesso de dono com o nome comercial, a cidade e a cor do site. Sem o código, ninguém assume a instalação. |
| Acesso seguro ao painel | O dono entra com passkey ou com link enviado por e-mail, convida assistentes e corretores (estes mantêm só os próprios imóveis) e consegue encerrar sessões e remover dispositivos ([ADR-003](../adr/adr-003-autenticacao-do-painel.md)). |
| Identidade visual | O corretor edita nome comercial, cores, logotipo, foto profissional e contatos. O site exibe as alterações. |
| Cadastro simplificado | O corretor cria, edita, publica e retira uma oferta de venda, aluguel ou temporada (#241). Na temporada, o anúncio mostra a diária "a partir de", o máximo de hóspedes e o aviso para consultar datas e valores com o corretor; o site não controla calendário, reservas nem pagamento. |
| Fotografias | O corretor adiciona fotos pelo celular, escolhe a principal e as vê no anúncio. As fotos publicadas não carregam a localização gravada pela câmera. |
| Localização | O corretor registra município, bairro ou localidade (da lista que o dono mantém, #176) e, quando quiser, um ponto no mapa. A página pública mostra só a localização autorizada. |
| Busca simples | O visitante filtra ofertas publicadas e disponíveis por finalidade, tipo, localidade (município, bairro ou a referência, quando o corretor a torna pública) e preço máximo (#175); em "Mais filtros", por quartos, vagas, preço mínimo e mais de um bairro, e ordena por menor ou maior preço (#235). Na temporada (#241), o preço máximo vale para a diária e há o filtro de hóspedes. |
| Contato por WhatsApp | O visitante abre uma conversa com o número configurado a partir do anúncio. |
| Confirmação de disponibilidade | Publicar uma oferta disponível já registra a confirmação com a data; depois, o corretor confirma de novo a disponibilidade, com a data registrada, ou marca a oferta como indisponível. A oferta indisponível sai da busca. O início do painel lista as ofertas no ar sem confirmação há mais de 30 dias (prazo ajustável pelo dono em Configurações › E-mails e avisos), com o botão "Continua disponível", e o resumo semanal por e-mail, que cada pessoa liga ou desliga em Minha conta, lembra as mesmas pendências (#156). |
| Aviso de site sem CRECI | Com o CRECI do site vazio e oferta no ar, o dono vê a pendência no Início e uma linha no resumo semanal. Ao publicar, o aviso lembra do número, e o corretor e o assistente leem que devem pedir ao dono. O dono pode marcar "Não se aplica" e voltar atrás em Identidade do site › Sobre. Nada disso impede publicar nem muda o site público; o número não é conferido no conselho (#576). |
| Aviso de anúncio sem autorização | O imóvel com oferta no ar e sem autorização do proprietário anotada, ou com ela vencida, aparece no Início e no Resumo do imóvel para quem o mantém; o resumo semanal traz só a contagem. Registrar a autorização, retirar a oferta ou marcar "Tenho a autorização fora do sistema" ou "Imóvel próprio" tira o aviso, e a marca pode ser desfeita. Nada disso impede publicar nem aparece no site público (#577). |
| Campo adicional por tipo | O corretor configura e preenche um atributo adicional por tipo de imóvel sem alterar o cadastro comum. |
| Atualização | O painel mostra a versão instalada e avisa quando há uma versão nova, destacando correções de segurança, e o [roteiro de atualização](../guides/updating.md) preserva os dados. |

## Próximas etapas

| Etapa | Entrega |
| --- | --- |
| P1 · Marketplace e portabilidade | Conexão autorizada com o marketplace ([ADR-004](../adr/adr-004-conexao-com-o-marketplace.md)), exportação e importação dos dados, login com Google pelo marketplace, cadastro de demandas de compra ou aluguel ([ADR-013](../adr/adr-013-demandas-de-compra-ou-aluguel.md)). |
| P2 · Outras interfaces | Interface para agentes de IA (MCP, [ADR-018](../adr/adr-018-consultas-de-agentes-de-ia.md)) e casos de inteligência imobiliária, com permissões do corretor. |
| P3 · Gestão ampliada | Avaliar um CRM, se o uso indicar necessidade recorrente. |

Domínio próprio é responsabilidade da hospedagem contratada. Gestão financeira, contratos, assinatura digital e administração de aluguéis ficam fora.

## Validação proposta

Pedir a corretores do piloto que instalem o site, publiquem a primeira oferta, confirmem a disponibilidade e simulem um contato. Observar o tempo até a publicação, as etapas em que precisaram de ajuda e se conseguem repetir a atualização sozinhos. Reunir exemplos de termos e referências de localização usados pelos participantes.
