# Arquitetura conceitual

O produto tem um painel de administração e um site público por corretor ou imobiliária. Ambos usam o mesmo núcleo de cadastro, publicação e busca. A configuração de cada site reúne identidade visual, endereço, contatos e preferências de exposição.

| Modalidade | Experiência esperada |
| --- | --- |
| Hospedagem gerenciada | Provisionamento automático com subdomínio e HTTPS. Atualizações e backups ficam a cargo do serviço. |
| Implantação independente | O operador usa seu domínio e sua infraestrutura, com controle sobre o banco, os backups e as atualizações. O mesmo produto pode operar com um único site. |

## Proposta técnica em avaliação

Na hospedagem gerenciada, uma aplicação multi-tenant pode provisionar um novo site criando seu tenant e suas configurações. Cada tenant deve ter acesso apenas a seus próprios dados administrativos. As páginas públicas consultam apenas as ofertas publicadas para o site correspondente.

PostgreSQL com PostGIS foi sugerido para persistência e consultas geográficas. A escolha depende de validar isolamento, operação, backups e necessidades reais de busca. Armazenamento de fotos, estratégia de implantação independente e provisionamento de domínio próprio também precisam de definição.

A rede compartilhada é um componente futuro. A jornada de publicação e consulta do site funciona em cada instalação sem depender da rede.
