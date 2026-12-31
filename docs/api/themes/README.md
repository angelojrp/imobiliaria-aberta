# Ficha de um tema

[`theme-v1.schema.json`](theme-v1.schema.json) é o JSON Schema do `theme.json` no contrato 1 ([ADR-030](../../adr/adr-030-temas-do-site.md)). Ele é gerado do mesmo schema com que o site confere a ficha ([`src/themes/model.ts`](../../../src/themes/model.ts)), com `npm run theme:docs`, e um teste falha se os dois divergirem.

O schema confere só o formato. O contraste das cores, os arquivos das fontes e o `theme.css` são conferidos pelo comando `check`, descrito em [Como criar um tema](../../guides/criar-um-tema.md#3-confira-o-tema).
