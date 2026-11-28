# Arquitetura inicial do MVP

O produto tem um painel de administração e um site público por corretor ou imobiliária. A proposta é atender os dois com uma aplicação Django que compartilha o núcleo de cadastro, publicação e busca. As escolhas abaixo estão em avaliação nos registros de [tecnologia e implantação](../adr/adr-002-base-tecnica-do-mvp.md) e [isolamento e publicação](../adr/adr-003-isolamento-e-publicacao-de-sites.md). As regras normativas por escopo ficam nos [blueprints](../../architecture/blueprint-django-modular-monolith.yaml), e os guias de codificação, nos [handbooks](../../architecture/handbook/README.md).

## Componentes

```mermaid
flowchart LR
    Corretor --> Borda["Borda HTTPS"]
    Visitante --> Borda
    Borda --> Django["Django · painel e sites públicos"]
    Django --> Banco["PostgreSQL / PostGIS"]
    Django --> Midia["Armazenamento privado de mídia"]
```

| Componente | Responsabilidade |
| --- | --- |
| Contas e sites | Autenticar o corretor, verificar acesso ao site, editar identidade e contatos e publicar no endereço reservado. |
| Catálogo | Manter imóveis, ofertas, localização, disponibilidade e definições de atributos adicionais por site e tipo de imóvel. |
| Mídia | Validar imagens, remover metadados das versões entregues ao navegador e manter a associação entre arquivo e registro. |
| Sites públicos | Resolver o catálogo pelo domínio e pela rota do backend. O catálogo da imobiliária consulta seu próprio site. O catálogo da plataforma consulta uma projeção pública global de somente leitura. |
| Infraestrutura | Receber tráfego HTTPS, executar a aplicação e suas migrações e manter banco, mídia e backups. |

## Fluxo principal

1. O corretor abre o painel, inicia a configuração e confere a prévia em uma rota autenticada.
2. Ao publicar, a aplicação reserva o nome do subdomínio e ativa o site em uma transação. O DNS e o certificado curinga da hospedagem já estarão configurados.
3. O corretor publica ofertas e atualiza a disponibilidade pelo painel. Cada alteração usa o contexto do site autorizado.
4. O visitante abre o subdomínio. A aplicação consulta as ofertas públicas daquele site e mostra apenas os campos autorizados. O contato abre o WhatsApp configurado pelo corretor.
5. No domínio da plataforma, a rota de catálogo global lista as ofertas públicas elegíveis dos sites gerenciados. O backend seleciona a conexão global de somente leitura.

## Dados e implantação

PostgreSQL guarda identidade dos sites, catálogo, configurações e referências dos arquivos. PostGIS representa coordenadas opcionais em WGS 84. A busca inicial usa finalidade, tipo de imóvel e localidade, inclusive quando o imóvel não tem coordenadas. A publicação usa os campos de localização aprovados pelo corretor.

As [políticas de RLS e os privilégios do catálogo global](tenant-isolation.md) definem o acesso às tabelas e às consultas públicas. O escopo é resolvido pelo backend para cada operação.

| Ambiente | Topologia proposta |
| --- | --- |
| Desenvolvimento | Docker Compose com aplicação, PostgreSQL/PostGIS e volume de mídia local. Dois sites fictícios permitem exercitar o isolamento. |
| Hospedagem gerenciada (P0) | Proxy ou serviço de borda com HTTPS, aplicação com múltiplos sites, banco compartilhado e armazenamento de objetos privado compatível com S3. |
| Implantação independente (P1) | Mesmo artefato da aplicação em infraestrutura do operador, com PostgreSQL/PostGIS e mídia em volume persistente ou armazenamento de objetos privado. O operador configura domínio, certificados, atualizações e backups. |

A primeira implantação deve acompanhar falhas e tempo de publicação, armazenamento e tráfego de fotos. Antes do piloto, a equipe deve restaurar banco e mídia em ambiente separado e verificar que ofertas e fotos continuam associadas. Fornecedor, topologia final de produção e metas de recuperação serão definidos com base nesse ensaio.

## Primeiras verificações

| Verificação | Resultado esperado |
| --- | --- |
| Ambiente local ([#9](https://github.com/angelojrp/open-real-estate/issues/9)) | Uma cópia limpa sobe com `make verify`, aplica migrações e executa a verificação do Django e uma consulta ao PostGIS. Validado em AMD64; ARM64 validado pelo CI. Ver o [handbook de infra](../../architecture/handbook/handbook-infra.md#2-ambiente-local). |
| Isolamento ([#10](https://github.com/angelojrp/open-real-estate/issues/10)) | Contas e sites fictícios exercitam permissões de leitura e escrita, isolamento de conexões e restrições da leitura global. |
| Publicação ([#12](https://github.com/angelojrp/open-real-estate/issues/12)) | Um site novo fica acessível em HTTPS sem ação manual de DNS. Repetir a solicitação de publicação retorna o mesmo site ou informa uma colisão de nome de forma clara. |
| Recuperação ([#22](https://github.com/angelojrp/open-real-estate/issues/22)) | Restaurar uma captura compatível de banco e mídia recupera um site fictício com ofertas e fotos verificadas. |

A [decisão sobre domínio próprio](https://github.com/angelojrp/open-real-estate/issues/14) tem trilha própria. A rede, a troca de dados e o acesso por agentes seguem o [roadmap do produto](../product/roadmap.md).
