import { UNCONFIRMED_DAYS } from "../alerts/model.js";
import { RETENTION } from "../retention/model.js";
import type { RetentionNotice, RetentionOverview } from "../retention/overview.js";
import { monthsLabel } from "../terms/model.js";
import { Section } from "./forms.js";
import { Icon } from "./icons.js";
import { Chip } from "./panel.js";
import { TERMS_PATH } from "./terms.js";

/** Prazos de guarda (#483): pendências do dono e a tela só para leitura em Configurações. */

export const RETENTION_PATH = "/painel/configuracoes/prazos";

/** Pendências dos prazos no Início, só para o dono. */
export function RetentionPending({ items }: { items: readonly RetentionNotice[] }): JSX.Element {
  if (items.length === 0) return "";
  return (
    <section class="box pending" data-pending="prazos" aria-labelledby="p-prazos">
      <div class="pending-h">
        <h2 id="p-prazos">Prazos de guarda</h2>
        <Chip tone="warn" icon="alert">
          <span safe>{String(items.length)}</span>
        </Chip>
      </div>
      <ul class="pending-list">
        {items.map((item) => (
          <li class="pending-item">
            <span class="stack">
              <b safe>{item.title}</b>
              <span class="small t2" safe>
                {item.text}
              </span>
            </span>
            <a class="btn btn-secondary btn-sm" href={RETENTION_PATH}>
              Ver prazos
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Conteúdo da tela "Prazos de guarda": os prazos em vigor, sem nada para editar. */
export function RetentionSettings({
  overview,
  notices,
}: {
  overview: readonly RetentionOverview[];
  notices: readonly RetentionNotice[];
}): JSX.Element {
  return (
    <>
      {notices.map((item) => (
        <div class="alert alert-warn" role="status">
          <Icon name="alert" />
          <span>
            <b safe>{item.title}</b>
            <br />
            <span safe>{item.text}</span>
          </span>
        </div>
      ))}
      <Section title="Prazos em vigor">
        <dl class="dl">
          {overview.map(({ kind, months }) => (
            <div>
              <dt>{RETENTION[kind].label}</dt>
              <dd safe>
                {`${monthsLabel(months)} depois do fim do atendimento, da visita ou da última alteração`}
              </dd>
            </div>
          ))}
          <div>
            <dt>Alertas de imóvel novo</dt>
            <dd>
              {`Sem confirmação, ${UNCONFIRMED_DAYS} dias. Confirmados, até a pessoa cancelar`}
            </dd>
          </div>
          <div>
            <dt>Proprietários dos imóveis do painel</dt>
            <dd>Enquanto o imóvel existir, ou até você apagar os dados</dd>
          </div>
        </dl>
      </Section>
      <Section title="Como mudar um prazo">
        {overview.map(({ kind }) => (
          <p safe>
            {`${RETENTION[kind].label}: crie a variável ${RETENTION[kind].variable} na hospedagem, com um número de ${RETENTION[kind].min} a ${RETENTION[kind].max} (meses), e reinicie o site. Os outros prazos são fixos.`}
          </p>
        ))}
        <p>
          <b>Aumento:</b> vale só para os registros novos. Quem já deixou os dados continua com o
          prazo que o texto prometeu.
        </p>
        <p>
          <b>Redução:</b> vale na hora para os registros novos e, para os antigos, depois de 30
          dias. O Início avisa quantos registros vão ser apagados.
        </p>
        <p>
          O prazo aparece nos <a href={TERMS_PATH}>textos de autorização</a> e na{" "}
          <a href="/privacidade">página de privacidade</a>.
        </p>
      </Section>
    </>
  );
}
