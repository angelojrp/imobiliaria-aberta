# Exemplo de pacote

[`minimal/`](minimal/data.json) é o conteúdo de um pacote pequeno e completo, montado como se os dados viessem de outro sistema: um bairro, um imóvel, uma oferta em rascunho e uma foto. Tudo é fictício. As regras estão em [Montar o pacote a partir de outro sistema](../README.md#montar-o-pacote-a-partir-de-outro-sistema).

| Arquivo | O que mostra |
| --- | --- |
| [`manifest.json`](minimal/manifest.json) | Formato, versão e contagens. |
| [`data.json`](minimal/data.json) | Sem identidade (`site: null`) nem equipe; o imóvel tem só o que a origem sabia, e o resto vai com `null` ou vazio. |
| `media/<uuid>.png` | A foto citada em `photos`. |

Os identificadores saem do código `CA-102` e do endereço `https://sistema-antigo.example`, como explica [Identificadores sempre iguais](../README.md#identificadores-sempre-iguais).

Para gerar o ZIP e importar num site de teste, compacte o **conteúdo** da pasta, e não a pasta:

```sh
cd docs/api/site-export/examples/minimal
zip -r /tmp/exemplo.zip manifest.json data.json media
```

O `test/site-export-contract.test.ts` importa este exemplo e compara as tabelas do guia com o código.
