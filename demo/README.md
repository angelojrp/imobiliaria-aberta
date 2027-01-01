# Dados do site de demonstração

Imobiliária, pessoas, cidade e imóveis fictícios, carregados pelo [site de demonstração](../architecture/handbook/handbook-infra.md#8-site-de-demonstração). As regras e o motivo de cada uma estão no [ADR-017](../docs/adr/adr-017-site-de-demonstracao.md).

A pasta é um pacote de [exportação](../docs/adr/adr-012-exportacao-e-importacao-dos-dados.md) descompactado:

- `manifest.json`: formato, contagens e `exportedAt`, a data de referência das outras;
- `data.json`: identidade, equipe, bairros e imóveis;
- `media/`: as fotos dos imóveis.

Ela fica fora do ZIP da versão e só vai para a branch `demo`.

Os contatos, as tarefas, a seleção e o resto do movimento do painel não vêm daqui: nascem em [`src/demo/sample.ts`](../src/demo/sample.ts) a cada restauração.

Nenhuma oferta do pacote é marcada para marketplaces. A [instalação de teste com marketplace](../architecture/handbook/handbook-infra.md#instalação-de-teste-com-marketplace-296) usa o mesmo pacote e marca três ofertas na carga (`src/demo/pilot.ts`); se trocar um desses ids aqui, ajuste lá.

## Fotos

As 60 fotos (4 para cada um de 15 dos 16 imóveis) foram geradas por IA em 5 e 8 de dezembro de 2026, com o ChatGPT Imagens, e revisadas uma a uma: sem pessoas, textos, marcas, placas nem metadados. Nenhuma mostra um imóvel real.

A capa do "Apartamento garden com pátio privativo" foi recortada em pé (800 × 1067) de propósito: ela mostra no site que o cartão corta a foto em 4:3, em vez de esticar (#609).

Dois anúncios mostram o que acontece fora do caso ideal (#617):

- o "Terreno plano de 360 m²" está publicado sem nenhuma foto;
- o sobrado do Centro tem um título longo, como um corretor escreveria.

Use-as só como exemplo, com a indicação "Imóvel fictício · imagens geradas por IA". Nunca as use no anúncio de um imóvel de verdade.
