# Modelo conceitual de domínio

Os conceitos abaixo orientam o cadastro, a busca e o futuro intercâmbio de dados. Campos, tipos e regras de persistência serão definidos quando houver uma especificação versionada.

| Conceito | Papel no domínio |
| --- | --- |
| Site | Identidade pública, endereço e configuração do corretor ou imobiliária. |
| Imóvel | Bem físico com tipo, localização, características e fotos. |
| Oferta | Anúncio vinculado a um imóvel e ao site que o publicou. Contém finalidade de venda ou aluguel, preço, estado de publicação e disponibilidade. |
| Localização | Município, bairro ou localidade, referências e coordenadas quando disponíveis. A precisão exibida no site pode ser menor que a registrada. |
| Disponibilidade | Estado comercial da oferta e momento da última confirmação. A confirmação pertence à oferta, pois um imóvel pode ter anúncios com finalidades distintas. |
| Origem | Identidade de quem cadastrou ou publicou a informação. Integrações futuras devem preservar essa identificação quando disponível. |
| Demanda | Intenção de compra ou aluguel com critérios como região, faixa de preço e tipo. Seu cadastro está previsto em P1. |

O núcleo comum reúne conceitos que funcionam em diferentes mercados. Particularidades brasileiras, como CRECI, CEP, IPTU e códigos de município do IBGE, devem ser avaliadas como extensões conforme seu uso. Campos configuráveis, como uma característica de imóvel litorâneo, complementam o cadastro sem alterar o significado dos campos comuns.
