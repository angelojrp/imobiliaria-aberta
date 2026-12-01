# Wizard de instalação

Página estática que leva o corretor, etapa por etapa, até o `/instalar` do site ([ADR-009](../docs/adr/adr-009-wizard-de-instalacao.md)). Roda só no navegador: não há servidor do projeto, e senhas e chaves não saem da página a não ser para a própria hospedagem, copiadas pelo corretor (caminho guiado) ou enviadas à API do provedor (caminho automático).

- Endereço: <https://angelojrp.github.io/open-real-estate/wizard/>, publicado pelo [`wizard.yml`](../.github/workflows/wizard.yml) a partir da `main`.
- Fica fora do ZIP da release (`export-ignore` no [`.gitattributes`](../.gitattributes)).
- Sem build e sem dependências: HTML, CSS e módulos JavaScript servidos como estão.

## Arquivos

| Arquivo | O que faz |
| --- | --- |
| `index.html` | As telas: escolha do provedor, as etapas G1 a G6 do guiado e as telas A1 a A7 do automático. CSP estrita em `<meta>`. |
| `styles.css` | Estilo próprio, sem fontes nem estilos de terceiros. |
| `main.js` e `app.js` | Navegação, validação na tela, cópia e download do `.env`. |
| `auto.js` | Telas do caminho automático: conectar, onde instalar, revisar, instalando (com falha, tentar de novo e desfazer) e pronto (com os avisos `notes` do adaptador, como o do e-mail de envio). |
| `lib/config.js` | Validação dos campos e geração das variáveis (`DATABASE_URL` com escape, `AUTH_SECRET`, `INSTALL_CODE` e as senhas do banco e da caixa de e-mail com `crypto.getRandomValues`, formato `.env`). |
| `lib/progress.js` | Progresso salvo no navegador, só com os campos não secretos de `SAVED_FIELDS` (guiado) e `AUTO_SAVED_FIELDS` (automático). |
| `lib/api.js` | Cliente da API dos adaptadores automáticos: só a `apiOrigin` do adaptador, token só no cabeçalho `Authorization`. |
| `lib/automatic.js` | Execução das etapas automáticas, retomada a partir da que falhou e desfazer na ordem inversa. |
| `providers/contract.js` | Contrato dos adaptadores (guiado e automático), requisitos mínimos e ordem da tela inicial. |
| `providers/index.js` | Lista dos adaptadores disponíveis. |
| `providers/hostinger/` | Provedor do [plano de referência](../docs/adr/adr-002-stack-da-aplicacao.md#plano-de-referência): automático pela API pública (`automatic.js`) e guiado pelo painel (`index.js`). |
| `providers/other/` | "Outro provedor": o caminho guiado genérico, sem imagens. |

Na publicação, o workflow acrescenta o `release.json` com a versão mais recente e a branch com o ZIP dela (`{"repository": "...", "tag": "vX.Y.Z", "dist": "dist", "releases": [...]}`). `releases` lista as versões publicadas, sem rascunhos nem pré-releases, da mais nova para a mais antiga, cada uma como `{"tag": "vX.Y.Z", "migrations": false, "config": true, "security": false}`: as marcas dizem se as notas têm a seção **Migrações**, **Configuração** ou **Segurança** (título exato, lido por `scripts/release/marks.ts`), e uma versão sem as seções sai com as três falsas. O wizard continua buscando só o `release.json`. Sem a versão, a etapa 6 do guiado aponta para a página de versões. Sem `dist`, o caminho automático fica indisponível e o wizard oferece o guiado.

## Caminho automático

Com uma chave de acesso temporária da API do provedor, o wizard cria tudo na conta do corretor. Cada etapa (`AutomaticStep`) lê o estado da conta antes de criar, marca no progresso o que pediu para criar e roda de novo sem duplicar nada. Por isso a página pode fechar no meio: ao reabrir, o wizard pede a chave de novo e continua de onde parou.

No adaptador de `providers/hostinger/`, as etapas são:

1. **Criar o site:** pedido de criação (`onboardings`) no plano escolhido, acompanhado até `completed`. Para o endereço temporário, o domínio é gerado antes (`free-subdomains`), para a retomada não criar um segundo site. Se o domínio já tem site, a instalação para.
2. **Criar o banco:** `<conta>_ore` mais 5 letras, com usuário de mesmo nome e senha gerada no navegador.
3. **Criar o e-mail de envio** (opcional, #120): com domínio ou subdomínio próprio, procura nos pedidos de e-mail da conta (`/api/mail/v1/orders`) o do domínio do site ou, num subdomínio, o do domínio pai. Com o pedido `active`, cria a caixa `painel@<domínio>` ou, se ela já existir, `painel-<4 letras>@<domínio>`, com senha gerada no navegador (maiúscula, minúscula, número e caractere especial, como a API exige), e lê o limite de envio do plano (`rate_limit_outbound`) para a tela final. A marca `mailRequested` vai para o progresso antes do pedido; se a resposta se perder, a nova tentativa acha a caixa pelo endereço. No endereço temporário, sem pedido de e-mail, com pedido `pending_setup` ou `suspended`, ou se a API recusar (sem permissão, limite de caixas), a etapa é pulada sem falhar e o motivo (`mailSkip`) vira uma orientação na tela "Pronto". Numa página nova, troca a senha da caixa (`PATCH /mailboxes/{id}/password`).
4. **Gravar as configurações:** todas as variáveis numa troca só (a API substitui o conjunto inteiro e devolve os valores mascarados), com `DATABASE_URL` em `127.0.0.1`, `SITE_NAME` e, com a caixa criada, `SMTP_HOST` e `SMTP_PORT` (`465`), `SMTP_USER` e `SMTP_FROM` (o endereço da caixa) e `SMTP_PASSWORD`. A API de e-mail não informa servidor nem porta: ficam em `MAIL_SMTP`, em `providers/hostinger/automatic.js`. Numa página nova, a etapa roda de novo: troca a senha do banco e grava `AUTH_SECRET` e `INSTALL_CODE` novos.
5. **Enviar a versão e montar:** a hospedagem clona a branch `dist` (o navegador não consegue enviar o ZIP, por CORS) e faz o build do ZIP clonado com Node.js 22, `build` e `dist/server.js`. Cada clone vai para uma pasta nova (`ore-release-<tag>-<6 letras>`): numa pasta já clonada, a hospedagem faz `git pull`, que falha depois que o `release.yml` regrava a branch. O log do build e a análise da hospedagem (convertida de HTML em texto) vão para o registro técnico. A branch guarda o ZIP da versão mais recente e o da anterior. Uma instalação retomada sem build começado passa para a versão publicada no momento; com build começado, acompanha esse build com a versão dele. Um build que falha é esquecido, e a nova tentativa clona e monta de novo.
6. **Ativar o https:** pedido e acompanhado num domínio próprio; o endereço temporário já vem com certificado.
7. **Conferir:** lê o log da aplicação depois do deploy e acusa erro registrado. O alerta da hospedagem para inicialização lenta (`did not call listen() within 3 seconds`), comum na primeira inicialização, vai para o registro como aviso e não reprova. Numa nova tentativa, só contam os erros registrados depois dos já mostrados (`checkAfter` no progresso). A CSP não deixa a página chamar o site; o diagnóstico completo fica no `/instalar`.

"Desfazer" percorre as etapas ao contrário e remove só o que tem a marca de criado pelo wizard: as variáveis, a caixa de e-mail (só a de id igual ao que a API devolveu na criação; a remoção deixa a caixa recuperável no painel por um tempo), o banco e o site, **só se o site não for o principal da conta** (`vhost_type` diferente de `addon` nunca é apagado). A remoção do site não apaga o banco nessa hospedagem (observado na #105), por isso o banco é removido à parte.

Os planos com Node.js são reconhecidos pelo nome (`NODE_PLANS` em `providers/hostinger/automatic.js`): a API não informa se o plano tem Node.js.

## Rodar localmente

Os módulos JavaScript não carregam por `file://`. Sirva a pasta com qualquer servidor estático, por exemplo:

```sh
docker run --rm -p 127.0.0.1:8080:80 -v "$PWD/wizard:/usr/share/nginx/html:ro" nginx:alpine
```

e abra <http://localhost:8080/>. Sem o `release.json`, a etapa 6 aponta para a página de versões.

Os testes ficam em `test/wizard-config.test.ts` (variáveis contra o `ConfigSchema` e o mysql2, formato `.env`), `test/wizard-ui.test.ts` (as seis etapas com happy-dom, armazenamento e rede, CSP) e `test/wizard-automatic.test.ts` (o caminho automático contra a API simulada de `test/fixtures/fake-hosting-api.ts`, com dados fictícios) e rodam no `make test`.

Para testar o caminho automático localmente, sirva a pasta com um `release.json` de teste, com a `tag` e a `dist` de uma versão publicada.

## Acrescentar um provedor

1. Abra uma issue com o plano usado no teste e a data ([ADR-009](../docs/adr/adr-009-wizard-de-instalacao.md#2-adaptadores-por-provedor)).
2. Crie `providers/<id>/index.js` exportando um `Adapter` (veja `providers/contract.js`): as seis etapas na ordem de `STEP_IDS`, com as instruções do painel daquele provedor, `checkedAt` com a data da conferência e, no guiado, as capturas de tela em `providers/<id>/` (com `alt`). Imagens externas não carregam: a CSP só aceita arquivos da própria página.
3. Registre o adaptador em `providers/index.js`. A tela inicial ordena por nome, com "Outro provedor" por último.
4. Um adaptador automático (API do provedor) declara `automatic` (`AutomaticAdapter` em `providers/contract.js`): a `apiOrigin`, que entra no `connect-src` da CSP do `index.html`, as instruções da chave de acesso, a leitura da conta, a conferência do endereço e as etapas com plano, execução e desfazer. Os testes usam uma API simulada com as respostas gravadas, sem dados reais.
5. No PR, a evidência de uma instalação completa até o `/instalar`.

Antes de mexer no wizard, passe pelo [checklist do handbook de infra](../architecture/handbook/handbook-infra.md#checklist-antes-de-mexer-no-wizard).
