# Wizard de instalação

Página estática que leva o corretor, etapa por etapa, até o `/instalar` do site ([ADR-009](../docs/adr/adr-009-wizard-de-instalacao.md)). Roda só no navegador: não há servidor do projeto, e senhas e chaves não saem da página a não ser copiadas pelo corretor para a própria hospedagem.

- Endereço: <https://angelojrp.github.io/open-real-estate/wizard/>, publicado pelo [`wizard.yml`](../.github/workflows/wizard.yml) a partir da `main`.
- Fica fora do ZIP da release (`export-ignore` no [`.gitattributes`](../.gitattributes)).
- Sem build e sem dependências: HTML, CSS e módulos JavaScript servidos como estão.

## Arquivos

| Arquivo | O que faz |
| --- | --- |
| `index.html` | As telas: escolha do provedor e as etapas G1 a G6. CSP estrita em `<meta>`. |
| `styles.css` | Estilo próprio, sem fontes nem estilos de terceiros. |
| `main.js` e `app.js` | Navegação, validação na tela, cópia e download do `.env`. |
| `lib/config.js` | Validação dos campos e geração das variáveis (`DATABASE_URL` com escape, `AUTH_SECRET` e `INSTALL_CODE` com `crypto.getRandomValues`, formato `.env`). |
| `lib/progress.js` | Progresso salvo no navegador, só com os campos não secretos de `SAVED_FIELDS`. |
| `providers/contract.js` | Contrato dos adaptadores, requisitos mínimos e ordem da tela inicial. |
| `providers/index.js` | Lista dos adaptadores disponíveis. |
| `providers/other/` | "Outro provedor": o caminho guiado genérico, sem imagens. |

Na publicação, o workflow acrescenta o `release.json` com a versão mais recente (`{"repository": "...", "tag": "vX.Y.Z"}`). Sem ele, a etapa 6 aponta para a página de versões.

## Rodar localmente

Os módulos JavaScript não carregam por `file://`. Sirva a pasta com qualquer servidor estático, por exemplo:

```sh
docker run --rm -p 127.0.0.1:8080:80 -v "$PWD/wizard:/usr/share/nginx/html:ro" nginx:alpine
```

e abra <http://localhost:8080/>. Sem o `release.json`, a etapa 6 aponta para a página de versões.

Os testes ficam em `test/wizard-config.test.ts` (variáveis contra o `ConfigSchema` e o mysql2, formato `.env`) e `test/wizard-ui.test.ts` (as seis etapas com happy-dom, armazenamento e rede, CSP) e rodam no `make test`.

## Acrescentar um provedor

1. Abra uma issue com o plano usado no teste e a data ([ADR-009](../docs/adr/adr-009-wizard-de-instalacao.md#2-adaptadores-por-provedor)).
2. Crie `providers/<id>/index.js` exportando um `Adapter` (veja `providers/contract.js`): as seis etapas na ordem de `STEP_IDS`, com as instruções do painel daquele provedor, `checkedAt` com a data da conferência e, no guiado, as capturas de tela em `providers/<id>/` (com `alt`). Imagens externas não carregam: a CSP só aceita arquivos da própria página.
3. Registre o adaptador em `providers/index.js`. A tela inicial ordena por nome, com "Outro provedor" por último.
4. Um adaptador automático (API do provedor) também precisa de leitura do estado, plano, execução e desfazer por etapa, e do domínio da API no `connect-src` da CSP. Esse contrato chega com o primeiro adaptador automático.
5. No PR, a evidência de uma instalação completa até o `/instalar`.

Antes de mexer no wizard, passe pelo [checklist do handbook de infra](../architecture/handbook/handbook-infra.md#checklist-antes-de-mexer-no-wizard).
