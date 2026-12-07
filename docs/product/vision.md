# Visão do produto

Corretores independentes e pequenas imobiliárias precisam divulgar imóveis com identidade própria e manter os anúncios atualizados. A hipótese inicial é que parte das ofertas circula por placas, mensagens e contatos informais. O piloto deve verificar como esses canais são usados e em quais etapas um site próprio economiza trabalho.

A proposta é que o corretor contrate uma hospedagem compartilhada barata, instale a Imobiliária Aberta e resolva sozinho a presença on-line: identidade visual, cadastro de imóveis, fotos, busca e contato por WhatsApp. A instalação é dele, assim como a administração, os dados e a responsabilidade pelo site.

## Modelo do projeto

| Parte | O que é | Onde vive |
| --- | --- | --- |
| **Instalação individual** | Um site por instalação, administrado pelo próprio corretor ou imobiliária, em hospedagem compartilhada com Node.js e MySQL. | Este repositório, open source. |
| **Marketplace** | Portal que reúne imóveis de várias instalações. Só busca os imóveis de uma instalação depois que o corretor autoriza, e a autorização pode ser revogada. | Serviço separado. Este repositório define apenas o lado da instalação: o feed e a autorização ([ADR-004](../adr/adr-004-conexao-com-o-marketplace.md)). |
| **Versão cloud** | Oferta paga para quem não quer administrar hospedagem. | Projeto separado, focado em infraestrutura e ferramentas administrativas. |

O projeto aberto não depende do marketplace nem da versão cloud: uma instalação funciona completa sozinha.

## Princípios

- **O corretor instala e administra.** A instalação, a atualização e a segurança cabem a quem não é técnico, com telas guiadas e mensagens claras.
- **Hospedagem comum, sem provedor obrigatório.** O projeto descreve requisitos, e qualquer provedor que os atenda serve. A landing page pode trazer um link de afiliado de hospedagem, sempre identificado ([ADR-016](../adr/adr-016-link-de-afiliado.md)).
- **Dados de quem publica.** O compartilhamento com o marketplace ou com outros sistemas depende de autorização explícita e revogável. A exportação dos dados orienta a evolução.
- **Simples para manter.** Poucas dependências, contratos explícitos e verificação automática, para que pessoas e agentes de IA contribuam com segurança.
- **Mercado local.** Busca e cadastro acomodam a forma como moradores e corretores descrevem bairros, localidades e pontos de referência.
- **Disponibilidade atualizada.** Confirmar que um imóvel continua disponível deve ser fácil, e uma oferta indisponível sai da busca.

## Evolução

1. **Site próprio.** Publicar anúncios, ser encontrado e receber contatos diretos.
2. **Conexão com o marketplace.** Divulgar os imóveis autorizados num portal comum, sem perder o controle dos dados.
3. **Outras interfaces.** Disponibilizar dados para sistemas e agentes de IA, conforme as permissões do corretor.

O primeiro sinal de utilidade é o corretor conseguir instalar, publicar e atualizar o site no trabalho cotidiano.
