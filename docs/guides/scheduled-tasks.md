# Tarefas agendadas

O site faz algumas tarefas sozinho: manda o resumo semanal, avisa quem pediu alerta de imóvel novo, lembra cada pessoa das tarefas do atendimento, apaga os dados com prazo vencido. Sem ajuda, elas esperam alguém acessar o site. Para saírem na hora certa mesmo num dia sem visitas, um **agendador** precisa chamar o site a cada 5 minutos.

É **opcional**. Sem agendador, o site funciona como sempre: as tarefas rodam quando alguém acessa.

## 1. Gere a chave

1. Entre no painel como dono e abra **Configurações → Tarefas agendadas**.
2. Toque em **Gerar a chave**.
3. Copie o comando pronto. A chave aparece **uma única vez**: se perder, troque por outra na mesma tela.

A chave só serve para mandar o site executar as tarefas. Ela não abre o painel e não lê nenhum dado. Ainda assim, não a publique nem a mande por mensagem.

## 2. Escolha quem chama o site

Use **um** destes caminhos.

### O agendador da hospedagem

Muitas hospedagens têm no painel uma tela de tarefas agendadas, também chamada de *cron*.

1. Crie uma tarefa do tipo comando livre.
2. No horário, escolha **a cada 5 minutos** (`*/5 * * * *`).
3. No comando, cole o que o painel do site mostrou:

   ```sh
   curl -fsS -m 60 -o /dev/null -X POST -H "Authorization: Bearer SUA-CHAVE" https://imoveis.exemplo.com.br/tarefas/executar
   ```

O comando não escreve nada quando dá certo. Se a hospedagem só permite intervalos maiores, use até 30 minutos: com mais que isso, a tela do painel pode avisar que o disparo parou.

### O agendador do Docker Compose

Para quem [instalou com Docker num servidor próprio](docker.md). O `docker-compose.yml` já traz o serviço `scheduler`, desligado. Acrescente ao `.env`:

```sh
COMPOSE_PROFILES=tarefas
TASKS_KEY=SUA-CHAVE
```

E suba de novo:

```sh
docker compose up -d
docker compose logs scheduler
```

O log mostra `Tarefas agendadas: disparo aceito.` Ele chama o site a cada 5 minutos pela rede interna do Docker e só escreve de novo quando a situação muda. Se o seu `docker-compose.yml` é de uma versão sem o `scheduler`, [baixe o arquivo novo](docker.md#atualizar) antes.

### Um serviço externo de chamadas periódicas

Serve qualquer serviço que faça uma chamada HTTP com cabeçalho próprio. Configure:

| Campo | Valor |
| --- | --- |
| Endereço | `https://imoveis.exemplo.com.br/tarefas/executar`, com o domínio do seu site |
| Método | `POST` |
| Cabeçalho | `Authorization`, com o valor `Bearer SUA-CHAVE` |
| Intervalo | 5 minutos |
| Tempo-limite | 30 segundos ou mais |

O serviço vai guardar a sua chave. Se ele só aceita a chave no endereço (URL), escolha outro: o site recusa, porque endereços ficam em registros e históricos.

## 3. Confira

Volte a **Configurações → Tarefas agendadas** depois de alguns minutos. A tela mostra:

- **Funcionando**, com a data do último disparo;
- **Parou de chegar**, quando passa mais de 1 hora sem disparo;
- o resultado da última vez de cada tarefa e, se houve, a última falha.

## Problemas comuns

| Resposta ou sintoma | O que fazer |
| --- | --- |
| `404` | A chave está errada, foi trocada ou ainda não foi gerada. O site não diz qual dos três. Troque a chave na tela e atualize o agendador. |
| `429` | Houve muitas tentativas em 1 minuto. Espere e confira se há um só agendamento, a cada 5 minutos. |
| `503` | O site está em manutenção. Abra `/instalar` para ver o diagnóstico. |
| `{"ran":false}` | O disparo anterior ainda estava em andamento. Não é erro: o próximo continua. |
| Uma tarefa aparece como **Falhou** | As outras continuam, e o site tenta de novo sozinho. O código `EAUTH`, por exemplo, é senha recusada pelo servidor de e-mail: confira **Configurações → E-mails e avisos**. A exceção são as postagens nas redes: a que não saiu espera uma decisão sua, no **Início** do painel. |

## Desligar

Em **Tarefas agendadas**, toque em **Desligar** e apague o agendamento na hospedagem, no servidor (tire as duas linhas do `.env` e rode `docker compose up -d --remove-orphans`) ou no serviço externo. As tarefas voltam a rodar só quando alguém acessa o site.
