# ADR-017 — Site de demonstração com dados fictícios

- **Status:** Aceito · implementado na issue #58; publicação depois da próxima versão
- **Data:** 2026-12-07
- **Deciders:** mantenedor (angelojrp): hospedagem, endereço, frequência da restauração e painel fechado; detalhes técnicos (marcados com *detalhe a confirmar*) pelo agente, a confirmar na revisão do PR
- **Escopo:** transversal
- **Relacionado:** [ADR-002](adr-002-stack-da-aplicacao.md), [ADR-011](adr-011-dados-pessoais-de-terceiros.md), [ADR-012](adr-012-exportacao-e-importacao-dos-dados.md), [ADR-015](adr-015-identidade-do-projeto.md), épico [#94](https://github.com/angelojrp/imobiliaria-aberta/issues/94), issues [#58](https://github.com/angelojrp/imobiliaria-aberta/issues/58) e [#57](https://github.com/angelojrp/imobiliaria-aberta/issues/57), [blueprint-infra.yaml](../../architecture/blueprint/blueprint-infra.yaml)

---

## Contexto

O corretor quer ver o produto funcionando antes de contratar uma hospedagem e instalar. A landing page (#57) precisa apontar para um site real, atualizado a cada versão, sem dado real ou pessoal e sem que um visitante possa estragá-lo.

---

## Decisão

### 1. Hospedagem e endereço

O site fica na conta de hospedagem que o mantenedor já tem, sem custo extra, em `demo.imobiliariaaberta.com.br`. Tem site, banco e pasta de fotos próprios.

### 2. Painel fechado e nada gravado

Não existe conta no banco. Com `DEMO_MODE=true`:

- o painel, a entrada, o instalador e os endereços de autenticação levam a `/demonstracao`, que explica o que é o site;
- os formulários públicos aparecem, mas qualquer envio leva à mesma página, antes de o corpo do pedido ser lido. Assim, nenhum dado pessoal de visitante é guardado;
- os links de WhatsApp, telefone e e-mail também levam a ela, para ninguém chamar um número inventado (*detalhe a confirmar*);
- toda página mostra o aviso de dados fictícios e sai com `noindex`, para um imóvel inventado não aparecer nos buscadores (*detalhe a confirmar*).

### 3. Dados

A pasta `demo/` é um pacote de exportação (ADR-012) descompactado. A cidade é fictícia e entra na lista de municípios só nesse banco. Os telefones usam um DDD que não existe, e o e-mail, um domínio reservado. As fotos foram geradas por IA.

### 4. Restauração

Os dados voltam ao original **a cada versão**, na inicialização, e **a cada 2 horas**, no primeiro acesso depois do prazo. A hospedagem suspende o processo ocioso, então acordar dentro do prazo não restaura de novo (*detalhe a confirmar*).

A restauração apaga o conteúdo do banco. Por isso, ela só aceita um banco vazio ou já marcado como demonstração, e nunca um banco com alguma conta. Fora disso, a aplicação não inicia e nada é apagado.

### 5. Atualização

Ao publicar uma versão, o `release.yml` grava os arquivos dela, com `demo/`, na branch `demo`. A hospedagem acompanha essa branch e publica sozinha. Nenhuma credencial da hospedagem fica no GitHub.

### 6. Fora do caminho do corretor

`demo/` não vai no ZIP da versão. `DEMO_MODE` não entra no `.env.example`: uma variável nova ali cria a seção Configuração nas notas e tira todos os sites da atualização automática (*detalhe a confirmar*).

---

## Alternativas consideradas

| Alternativa | Por que não |
| --- | --- |
| Acesso de demonstração ao painel | Exige impedir cada gravação do painel e aumenta a superfície de ataque. Pode virar uma issue própria. |
| Publicar pela API da hospedagem a partir do GitHub Actions | O token dá acesso à conta inteira, inclusive aos outros sites. |
| Cron da hospedagem para restaurar | Nem todo plano oferece, e o projeto já faz as tarefas periódicas no acesso. |
| Cópia estática das páginas | A busca não funcionaria, e o corretor não veria o produto real. |

---

## Consequências

- O código da demonstração vai em todas as instalações, desligado. A recusa de banco com conta evita que ligá-lo por engano apague um site real.
- As fotos acrescentam cerca de 12 MB ao repositório.
- Toda tabela nova precisa entrar na restauração. Um teste acusa a que faltar.
- O domínio `imobiliariaaberta.com.br` passa a ser usado pela demonstração. A landing page e o assistente de instalação continuam no GitHub Pages.
- A primeira publicação depende de uma versão nova e de passos manuais na hospedagem e no DNS, descritos no [handbook de infra](../../architecture/handbook/handbook-infra.md#8-site-de-demonstração).
