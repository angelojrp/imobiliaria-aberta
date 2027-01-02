import { OFFER_PURPOSE_LABELS, type OfferPurpose } from "../catalog/model.js";
import { CONTACT_ALERT_SECTION } from "../contacts/model.js";
import { DEFAULT_STALLED_DAYS, MAX_STALLED_DAYS, MIN_STALLED_DAYS } from "../contacts/stalled.js";
import { CRECI_FIELD_PATH } from "../pending/creci.js";
import { MAX_STALE_DAYS, MIN_STALE_DAYS, plural } from "../pending/model.js";
import type { PendingGroup, PendingItem } from "../pending/pending.js";
import { TASK_REMINDER_SECTION } from "../service-tasks/model.js";
import { CsrfField, Section } from "./forms.js";
import { Icon } from "./icons.js";
import { Chip, PUSH_PATH } from "./panel.js";

/**
 * Pendências do Início do painel e preferências ligadas a elas (#156, #254). Cada grupo tem um título, a contagem e as linhas com a ação que
 * resolve; a ação funciona por form POST, sem JavaScript.
 */

/** Textos da confirmação "Não está mais disponível", no diálogo e na página sem JavaScript. */
export const UNAVAILABLE_TITLE = "Não está mais disponível?";
export const UNAVAILABLE_CONFIRM = "Tirar do site";
export const unavailableText = (title: string, purpose: OfferPurpose) =>
  purpose === "seasonal"
    ? `A oferta de temporada de “${title}” sai do site. Use só quando o imóvel deixar de ser anunciado para temporada: datas ocupadas não tiram o anúncio do ar. Se ele voltar, é só marcar como disponível na página do imóvel.`
    : `A oferta de ${OFFER_PURPOSE_LABELS[purpose].toLocaleLowerCase("pt-BR")} de “${title}” sai do site. Se ela voltar, é só marcar como disponível na página do imóvel.`;

/**
 * Textos da marca de disponibilidade por finalidade. Na temporada (#241), a
 * marca diz se o imóvel ainda é anunciado, não se há datas livres: o site não
 * controla calendário nem reservas.
 */
export function availabilityTexts(purpose: OfferPurpose): {
  title: string;
  keep: string;
  drop: string;
} {
  return purpose === "seasonal"
    ? {
        title: "Não anuncia mais para temporada?",
        keep: "Continua anunciado",
        drop: "Não anuncia mais",
      }
    : { title: UNAVAILABLE_TITLE, keep: "Continua disponível", drop: "Não está mais disponível" };
}

/** Quantos itens cada pendência mostra; os outros abrem pelo link "e mais N". */
export const PENDING_LIMIT = 5;

/** "e mais 3": sempre um link para a lista toda (#274). */
export function MoreLink({
  href,
  count,
  label,
}: {
  href: string;
  count: number;
  /** O que a lista traz, para o leitor de tela. */
  label: string;
}): JSX.Element {
  return (
    <a class="small pending-more" href={href}>
      <span safe>{`e mais ${count}`}</span>
      <span class="sr-only" safe>{` ${label}`}</span>
      <Icon name="chevron-right" size={16} />
    </a>
  );
}

/** Site no ar sem CRECI (#576), só para o dono. */
export function CreciPending({ show, csrf }: { show: boolean; csrf: string }): JSX.Element {
  if (!show) return "";
  return (
    <section class="box pending" data-pending="creci" aria-labelledby="p-creci">
      <div class="pending-h">
        <h2 id="p-creci">CRECI</h2>
        <Chip tone="warn" icon="alert">
          <span>1</span>
        </Chip>
      </div>
      <ul class="pending-list">
        <li class="pending-item">
          <span class="stack pending-text">
            <b>Seu site está sem CRECI</b>
            <span class="small t2">
              Todo anúncio deve trazer o número de inscrição. Se não for o seu caso, por exemplo
              quando você anuncia imóveis próprios, marque “Não se aplica”.
            </span>
          </span>
          <div class="pending-acts">
            <a class="btn btn-secondary btn-sm" href={CRECI_FIELD_PATH}>
              Preencher o CRECI
            </a>
            <form method="post" action="/painel/pendencias/creci/dispensar" class="inline">
              <CsrfField token={csrf} />
              <button type="submit" class="btn btn-secondary btn-sm">
                Não se aplica
              </button>
            </form>
          </div>
        </li>
      </ul>
    </section>
  );
}

/** Lembrete junto do aviso de oferta publicada (#576). Só o dono preenche o CRECI. */
export function CreciReminder({ show, owner }: { show: boolean; owner: boolean }): JSX.Element {
  if (!show) return "";
  return (
    <div class="alert alert-warn" role="status" data-creci-reminder>
      <Icon name="alert" />
      <span>
        Seu site está sem CRECI, e todo anúncio deve trazer o número de inscrição.{" "}
        {owner ? (
          <a href={CRECI_FIELD_PATH}>Preencher o CRECI</a>
        ) : (
          "Peça ao dono do site para preencher o CRECI."
        )}
      </span>
    </div>
  );
}

function ItemAction({
  group,
  item,
  csrf,
}: {
  group: PendingGroup;
  item: PendingItem;
  csrf: string;
}) {
  if (group.kind === "stale-offer") {
    const offer = `/painel/imoveis/${item.propertyId}/ofertas/${item.offerId}`;
    const name = `${item.title}, ${OFFER_PURPOSE_LABELS[item.purpose]}`;
    const texts = availabilityTexts(item.purpose);
    return (
      <div class="pending-acts">
        <form method="post" action={`${offer}/disponivel`} class="inline">
          <CsrfField token={csrf} />
          <input type="hidden" name="voltar" value="inicio" />
          <button
            type="submit"
            class="btn btn-secondary btn-sm"
            aria-label={`${texts.keep}: ${name}`}
          >
            <Icon name="check" size={16} />
            <span safe>{texts.keep}</span>
          </button>
        </form>
        <a
          class="btn btn-secondary btn-sm"
          href={`${offer}/indisponivel?voltar=inicio`}
          aria-label={`${texts.drop}: ${name}`}
          data-confirm={texts.title}
          data-confirm-text={unavailableText(item.title, item.purpose)}
          data-confirm-action={`${offer}/indisponivel?voltar=inicio`}
          data-confirm-label={UNAVAILABLE_CONFIRM}
          data-csrf={csrf}
          safe
        >
          {texts.drop}
        </a>
      </div>
    );
  }
  return (
    <a
      class="btn btn-secondary btn-sm"
      href="/painel/estatisticas"
      aria-label={`Ver as estatísticas: ${item.title}`}
    >
      <Icon name="chart" size={16} />
      Ver estatísticas
    </a>
  );
}

export function PendingList({
  groups,
  csrf,
  others = 0,
  open,
  nothingOnline = false,
}: {
  groups: PendingGroup[];
  csrf: string;
  /** Pendências mostradas por outros blocos (contatos sem resposta, autorizações). */
  others?: number;
  /** Grupo aberto por inteiro, pelo link "e mais N". */
  open?: string | undefined;
  /** Sem nenhuma oferta no ar, não há o que dizer sobre a disponibilidade. */
  nothingOnline?: boolean;
}): JSX.Element {
  const visible = groups.filter((group) => group.items.length > 0);
  if (visible.length === 0) {
    if (others > 0 || nothingOnline) return "";
    return (
      <div class="box empty-pending" data-pending-empty>
        <Icon name="check-circle" size={24} />
        <span>Nenhuma pendência. As ofertas no ar estão com a disponibilidade em dia.</span>
      </div>
    );
  }
  return (
    <>
      {visible.map((group) => {
        const shown = open === group.kind ? group.items : group.items.slice(0, PENDING_LIMIT);
        return (
          <section
            class="box pending"
            data-pending={group.kind}
            aria-labelledby={`p-${group.kind}`}
          >
            <div class="pending-h">
              <h2 id={`p-${group.kind}`} safe>
                {group.title}
              </h2>
              <Chip tone="warn" icon="alert">
                <span safe>{String(group.items.length)}</span>
              </Chip>
            </div>
            <ul class="pending-list">
              {shown.map((item) => (
                <li class="pending-item">
                  <span class="stack">
                    <a class="pending-title" href={`/painel/imoveis/${item.propertyId}`} safe>
                      {item.title}
                    </a>
                    <span class="small t2" safe>
                      {`${OFFER_PURPOSE_LABELS[item.purpose]} · ${item.detail}`}
                    </span>
                  </span>
                  <ItemAction group={group} item={item} csrf={csrf} />
                </li>
              ))}
            </ul>
            {shown.length < group.items.length ? (
              <MoreLink
                href={`/painel?ver=${group.kind}#p-${group.kind}`}
                count={group.items.length - shown.length}
                label={`em ${group.title}`}
              />
            ) : (
              ""
            )}
          </section>
        );
      })}
    </>
  );
}

/** Frase do topo do Início: quantas pendências há hoje. */
export function pendingSummary(count: number): string {
  if (count === 0) return "Nenhuma pendência hoje.";
  return `${plural(count, "pendência", "pendências")} hoje. Resolver leva poucos minutos.`;
}

/** Escolha de cada pessoa sobre o resumo semanal, em Minha conta (#254). */
export function DigestSection({
  enabled,
  emailConfigured,
  isOwner,
  csrf,
}: {
  enabled: boolean;
  emailConfigured: boolean;
  isOwner: boolean;
  csrf: string;
}): JSX.Element {
  return (
    <Section title="Resumo semanal por e-mail" id="resumo-semanal">
      <p class="small t2">
        Toda segunda-feira: visualizações e cliques no WhatsApp da semana e as pendências
        {isOwner ? "." : " dos imóveis que você mantém."}
      </p>
      {/* O dono já vê o aviso fixo do painel (shell.emailMissing). */}
      {emailConfigured || isOwner ? (
        ""
      ) : (
        <div class="alert alert-warn" role="status" data-digest-no-email>
          <Icon name="alert" />
          <span>Sem o e-mail de envio, o resumo não sai. As pendências continuam no Início.</span>
        </div>
      )}
      <form method="post" action="/painel/resumo-semanal" class="pn-form">
        <CsrfField token={csrf} />
        <label class="check">
          <input type="checkbox" name="receber" value="1" checked={enabled} />
          <span>Receber o resumo semanal</span>
        </label>
        <button type="submit" class="btn btn-secondary btn-sm">
          Salvar
        </button>
      </form>
    </Section>
  );
}

const devicesText = (total: number) =>
  total === 0
    ? "Nenhum aparelho ativado."
    : total === 1
      ? "1 aparelho ativado."
      : `${total} aparelhos ativados.`;

/** Atalho para a tela dos aparelhos, com quantos a pessoa ativou. */
function PushShortcut({ devices }: { devices: number }): JSX.Element {
  return (
    <div class="row" data-push-shortcut>
      <a class="btn btn-secondary btn-sm" href={PUSH_PATH}>
        <Icon name="phone" />
        Avisos no celular
      </a>
      <span class="small t2" safe>
        {devicesText(devices)}
      </span>
    </div>
  );
}

/** Lembrete das tarefas (#499) por e-mail e no celular, em Minha conta, para todos os papéis. */
export function TaskReminderSection({
  enabled,
  emailConfigured,
  isOwner,
  pushDevices,
  csrf,
}: {
  enabled: boolean;
  emailConfigured: boolean;
  isOwner: boolean;
  /** Aparelhos em que a pessoa ativou a notificação. */
  pushDevices: number;
  csrf: string;
}): JSX.Element {
  return (
    <Section title="Lembretes de tarefas" id={TASK_REMINDER_SECTION}>
      <p class="small t2">
        Um lembrete de cada tarefa sua, por e-mail e no celular, no primeiro acesso ao site depois
        da hora marcada. Ele diz o horário e o imóvel; o que fazer e os dados do cliente ficam só no
        painel.
      </p>
      <PushShortcut devices={pushDevices} />
      {emailConfigured || isOwner ? (
        ""
      ) : (
        <div class="alert alert-warn" role="status">
          <Icon name="alert" />
          <span>
            Sem o e-mail de envio, o lembrete por e-mail não sai. As tarefas continuam no Início.
          </span>
        </div>
      )}
      <form method="post" action="/painel/lembretes-de-tarefas" class="pn-form">
        <CsrfField token={csrf} />
        <label class="check">
          <input type="checkbox" name="email" value="1" checked={enabled} />
          <span>Receber por e-mail</span>
        </label>
        <button type="submit" class="btn btn-secondary btn-sm">
          Salvar
        </button>
      </form>
    </Section>
  );
}

/** Aviso de contato novo por e-mail (#232) e no celular (#234), em Minha conta. */
export function ContactAlertSection({
  enabled,
  emailConfigured,
  isOwner,
  pushDevices,
  csrf,
}: {
  enabled: boolean;
  emailConfigured: boolean;
  isOwner: boolean;
  /** Aparelhos em que a pessoa ativou a notificação. */
  pushDevices: number;
  csrf: string;
}): JSX.Element {
  return (
    <Section title="Avisos de contato novo" id={CONTACT_ALERT_SECTION}>
      <p class="small t2">
        {isOwner
          ? "Um aviso a cada pedido do site que não tem corretor com acesso ao painel, por e-mail e no celular."
          : "Um aviso a cada pedido do site atribuído a você, por e-mail e no celular."}{" "}
        O aviso diz o tipo do pedido e o imóvel; os dados de quem pediu ficam só no painel.
      </p>
      <PushShortcut devices={pushDevices} />
      {emailConfigured || isOwner ? (
        ""
      ) : (
        <div class="alert alert-warn" role="status" data-contact-alert-no-email>
          <Icon name="alert" />
          <span>
            Sem o e-mail de envio, o aviso por e-mail não sai. Os contatos continuam no painel.
          </span>
        </div>
      )}
      <form method="post" action="/painel/avisos-de-contato" class="pn-form">
        <CsrfField token={csrf} />
        <label class="check">
          <input type="checkbox" name="email" value="1" checked={enabled} />
          <span>Receber por e-mail</span>
        </label>
        <button type="submit" class="btn btn-secondary btn-sm">
          Salvar
        </button>
      </form>
    </Section>
  );
}

/** Prazo de reconfirmação, que é do dono, em E-mails e avisos (#254). */
export function StaleDaysSection({
  staleDays,
  invalid,
  csrf,
}: {
  staleDays: number;
  invalid: boolean;
  csrf: string;
}): JSX.Element {
  return (
    <Section title="Reconfirmação da disponibilidade" id="reconfirmacao">
      <p class="small t2">
        Passado o prazo, a oferta no ar entra nas pendências do Início e no resumo semanal.
      </p>
      <form method="post" action="/painel/pendencias/prazo" class="pn-form">
        <CsrfField token={csrf} />
        <label class="field">
          <span class="label">Pedir a reconfirmação depois de quantos dias</span>
          <input
            class="input"
            type="number"
            name="dias"
            inputmode="numeric"
            min={String(MIN_STALE_DAYS)}
            max={String(MAX_STALE_DAYS)}
            required
            value={String(staleDays)}
            aria-invalid={invalid ? "true" : undefined}
            aria-describedby={invalid ? "erro-prazo" : undefined}
          />
          <span class="hint">Vale para todos os imóveis. Padrão: 30 dias.</span>
        </label>
        {invalid ? (
          <p class="err-msg" id="erro-prazo" role="alert">
            {`Informe um prazo de ${MIN_STALE_DAYS} a ${MAX_STALE_DAYS} dias.`}
          </p>
        ) : (
          ""
        )}
        <button type="submit" class="btn btn-secondary btn-sm">
          Salvar o prazo
        </button>
      </form>
    </Section>
  );
}

/** Prazo do "Parado há N dias" (#490), do dono, em E-mails e avisos. */
export function StalledDaysSection({
  stalledDays,
  invalid,
  csrf,
}: {
  stalledDays: number;
  invalid: boolean;
  csrf: string;
}): JSX.Element {
  return (
    <Section title="Contatos parados" id="contatos-parados">
      <p class="small t2">
        Passado o prazo desde o último retorno registrado, o contato em atendimento ganha a marca
        "Parado há N dias". Sem nenhum retorno, vale a última alteração do contato. Ele também entra
        nas pendências do Início e no resumo semanal. Ninguém é redistribuído sozinho.
      </p>
      <form method="post" action="/painel/pendencias/contatos-parados" class="pn-form">
        <CsrfField token={csrf} />
        <label class="field">
          <span class="label">Marcar como parado depois de quantos dias</span>
          <input
            class="input"
            type="number"
            name="dias"
            inputmode="numeric"
            min={String(MIN_STALLED_DAYS)}
            max={String(MAX_STALLED_DAYS)}
            required
            value={String(stalledDays)}
            aria-invalid={invalid ? "true" : undefined}
            aria-describedby={invalid ? "erro-parados" : undefined}
          />
          <span class="hint">{`Vale para todos os contatos. Padrão: ${DEFAULT_STALLED_DAYS} dias.`}</span>
        </label>
        {invalid ? (
          <p class="err-msg" id="erro-parados" role="alert">
            {`Informe um prazo de ${MIN_STALLED_DAYS} a ${MAX_STALLED_DAYS} dias.`}
          </p>
        ) : (
          ""
        )}
        <button type="submit" class="btn btn-secondary btn-sm">
          Salvar o prazo
        </button>
      </form>
    </Section>
  );
}
