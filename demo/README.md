# Dados do site de demonstração

Imobiliária, pessoas, cidade e imóveis fictícios, carregados pelo [site de demonstração](../architecture/handbook/handbook-infra.md#8-site-de-demonstração). As regras e o motivo de cada uma estão no [ADR-017](../docs/adr/adr-017-site-de-demonstracao.md).

A pasta é um pacote de [exportação](../docs/adr/adr-012-exportacao-e-importacao-dos-dados.md) descompactado:

- `manifest.json`: formato, contagens e `exportedAt`, a data de referência das outras;
- `data.json`: identidade, equipe, bairros e imóveis;
- `media/`: as fotos dos imóveis.

Ela fica fora do ZIP da versão e só vai para a branch `demo`.

## Fotos

As 64 fotos (16 imóveis, 4 de cada) foram geradas por IA em 5 e 8 de dezembro de 2026, com o ChatGPT Imagens, e revisadas uma a uma: sem pessoas, textos, marcas, placas nem metadados. Nenhuma mostra um imóvel real.

Use-as só como exemplo, com a indicação "Imóvel fictício · imagens geradas por IA". Nunca as use no anúncio de um imóvel de verdade.
