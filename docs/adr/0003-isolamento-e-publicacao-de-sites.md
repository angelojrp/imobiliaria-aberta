# 0003 · Isolamento e publicação de sites

**Status** · Proposta para validação na fundação do MVP.

## Contexto

O corretor deve poder publicar em subdomínio gerenciado ao concluir a configuração. A mesma instalação atenderá diversos sites, cada um com catálogo, identidade e configurações próprias. O site da imobiliária lista suas próprias ofertas. O site da plataforma reúne as ofertas públicas elegíveis da hospedagem gerenciada. O painel protege a edição, e as duas consultas públicas respeitam a visibilidade de ofertas, imagens e localização.

## Proposta

### Identidade e autorização

- Usar o site como unidade de isolamento no MVP. Cada site tem um identificador estável. A conta autenticada só administra os sites aos quais tem acesso.
- Resolver o site administrativo pelo vínculo entre conta e site. Resolver o site público pelo host normalizado, registrado e ativo. Responder com 404 para hosts desconhecidos ou sites inativos. Manter os cookies de sessão restritos ao host do painel na hospedagem gerenciada.
- Passar o contexto do site explicitamente às operações de domínio e aplicar [Row-Level Security no PostgreSQL](../architecture/tenant-isolation.md). As operações do painel e do site da imobiliária ficam limitadas ao site autorizado. Restrições compostas impedem relações entre registros de sites diferentes.
- Reservar o acesso global de somente leitura para o catálogo da plataforma. Uma rota do backend habilitada no host configurado da plataforma usa uma conexão específica que lê somente a projeção pública do catálogo.
- Centralizar a regra de exposição pública usada pela busca, pelos detalhes e pela mídia. Uma oferta em rascunho ou retirada fica restrita ao painel. A oferta indisponível sai da busca pública. A visibilidade da página direta de uma oferta indisponível deve seguir uma regra explícita e testada na entrega do catálogo.
- Guardar a mídia em backend privado. No piloto, servir imagens publicadas pela aplicação após a checagem de visibilidade. Validar e reprocessar imagens antes de expor suas versões públicas, sem geocoordenadas de metadados.

### Publicação e endereçamento

Na hospedagem gerenciada, reservar um subdomínio de primeiro nível sob um domínio dedicado aos sites. Provisionar um registro DNS curinga e um certificado curinga antes de admitir tráfego de usuários. A borda recebe o tráfego e encaminha à aplicação o host validado. A emissão de certificado curinga via ACME requer validação DNS. [HTTPS automático do Caddy](https://caddyserver.com/docs/automatic-https)

Ao concluir a configuração, uma transação registra ou ativa o site e seu endereço. A restrição de unicidade do host decide colisões concorrentes. Uma tentativa repetida para o mesmo site reutiliza o endereço já registrado. A aplicação informa sucesso após a confirmação da transação e apresenta a URL canônica.

Na implantação independente, o operador informa o domínio da instalação e configura seu HTTPS. A aplicação usa as mesmas regras de autorização e visibilidade. A oferta de domínio próprio dentro da hospedagem gerenciada será decidida na [issue #14](https://github.com/angelojrp/open-real-estate/issues/14).

## Verificações e consequências

- Usar dois sites de teste para confirmar permissões de edição, isolamento de consultas e acesso à mídia. Validar o comportamento sem contexto e o alcance da conexão global conforme a [matriz de testes](../architecture/tenant-isolation.md#verificações-de-aceite) e a [issue #10](https://github.com/angelojrp/open-real-estate/issues/10).
- Testar colisão simultânea de nomes, repetição após falha e resolução de host desconhecido na [issue #12](https://github.com/angelojrp/open-real-estate/issues/12). Validar DNS e HTTPS em um ambiente de teste antes do piloto.
- Banco e execução compartilhados reduzem o trabalho de provisionamento por site. As revisões do código e os testes de isolamento fazem parte das entregas que adicionarem acesso a dados de sites.
- Servir fotos pela aplicação simplifica a checagem de visibilidade no piloto. Medir tráfego antes de escolher cache ou CDN e definir o comportamento da retirada de conteúdo antes de introduzi-los.
