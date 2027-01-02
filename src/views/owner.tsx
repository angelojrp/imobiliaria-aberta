import { dateToBrasilia } from "../agenda/model.js";
import type { FieldErrors, FormValues } from "../catalog/forms.js";
import { FREE_TEXT_GUIDANCE } from "../contacts/model.js";
import {
  AUTHORIZATION_TYPE_LABELS,
  AUTHORIZATION_TYPES,
  AUTHORIZATION_WAIVER_LABELS,
  AUTHORIZATION_WAIVERS,
  type AuthorizationWaiver,
  commissionText,
  daysUntil,
  EXPIRY_NOTICE_DAYS,
  expiryBadge,
  OWNER_NAME_MAX,
  OWNER_NOTES_MAX,
} from "../owners/model.js";
import type { ExpiringAuthorization, OwnerRecord, UnauthorizedListing } from "../owners/owners.js";
import { REPORT_LINK_DAYS, type ReportLinkState } from "../owners/report.js";
import { formatWhatsapp, whatsappUrl } from "../site/settings.js";
import { CsrfField, Section } from "./forms.js";
import { Icon } from "./icons.js";
import { Chip, type Confirmation, ConfirmLink } from "./panel.js";
import { MoreLink, PENDING_LIMIT } from "./pending.js";
import { propertyTabUrl } from "./property-tabs.js";

/** Confirmações da aba Proprietário. */
export const REVOKE_REPORT: Confirmation = {
  title: "Revogar o link do relatório?",
  text: "Quem tem o link deixa de abrir o relatório agora. Você pode gerar um link novo depois.",
  confirmLabel: "Revogar link",
  icon: "x-circle",
};
export const ERASE_OWNER: Confirmation = {
  title: "Apagar os dados do proprietário?",
  text: "O nome, o telefone, o e-mail, as observações e a autorização somem agora e não voltam. O imóvel, o anúncio e a parceria não mudam.",
  confirmLabel: "Apagar agora",
};

/** Campos do formulário "Proprietário", preenchidos com o que está gravado. */
export function ownerFormValues(owner: OwnerRecord | null): FormValues {
  if (!owner) return { notify: "1" };
  return {
    name: owner.name,
    phone: owner.phone ? formatWhatsapp(owner.phone) : "",
    email: owner.email ?? "",
    notes: owner.notes ?? "",
    authType: owner.authType ?? "",
    startsOn: owner.startsOn ?? "",
    expiresOn: owner.expiresOn ?? "",
    commission: owner.commissionBp === null ? "" : commissionText(owner.commissionBp),
    notify: owner.notifyBeforeExpiry ? "1" : "",
  };
}

/** "2026-12-03" → "03/12/2026". */
export function dayText(day: string): string {
  const [year, month, date] = day.split("-");
  return `${date}/${month}/${year}`;
}

/** Selo "Vence em 12 dias" (a cor nunca é o único sinal: vai com ícone e texto). */
export function ExpiryChip({ daysLeft }: { daysLeft: number }): JSX.Element {
  const badge = expiryBadge(daysLeft);
  return (
    <Chip tone={badge.tone} icon={badge.tone === "ok" ? "check-circle" : "clock"}>
      <span safe>{badge.text}</span>
    </Chip>
  );
}

function FieldError({ name, errors }: { name: string; errors: FieldErrors }): JSX.Element {
  const message = errors[name];
  if (!message) return "";
  return (
    <span id={`erro-owner-${name}`} class="field-error" safe>
      {message}
    </span>
  );
}

function OwnerInput({
  name,
  label,
  values,
  errors,
  type,
  inputmode,
  maxlength,
  hint,
  required,
}: {
  name: string;
  label: string;
  values: FormValues;
  errors: FieldErrors;
  type?: "text" | "tel" | "email" | "date";
  inputmode?: "decimal" | "tel" | "email";
  maxlength?: number;
  hint?: string;
  required?: boolean;
}): JSX.Element {
  const invalid = errors[name] ? "true" : undefined;
  return (
    <p>
      <label>
        <span safe>{label}</span>{" "}
        <input
          name={name}
          type={type ?? "text"}
          value={values[name] ?? ""}
          inputmode={inputmode}
          maxlength={maxlength}
          required={required}
          autocomplete="off"
          aria-invalid={invalid}
          aria-describedby={invalid ? `erro-owner-${name}` : undefined}
        />
      </label>
      {hint ? <small safe> {hint}</small> : ""} <FieldError name={name} errors={errors} />
    </p>
  );
}

/** Situação do link do relatório (#177), com o endereço pronto quando ele pode ser mostrado. */
export type ReportLinkView =
  | Exclude<ReportLinkState, { state: "ok" }>
  | (Extract<ReportLinkState, { state: "ok" }> & { url: string });

/** Instante → dia de Brasília "DD/MM/AAAA". */
function brasiliaDay(date: Date): string {
  return dayText(dateToBrasilia(date).day);
}

/**
 * "Relatório ao proprietário" (#177, protótipo P16): gera o link privado,
 * mostra o endereço com o botão de copiar e os atalhos para enviar pelo
 * WhatsApp ou por e-mail ao proprietário (quando há telefone ou e-mail), e
 * permite gerar outro ou revogar. O envio é pelo aparelho de quem está no
 * painel: o servidor não manda nada.
 */
function ReportLinkBlock({
  propertyId,
  propertyTitle,
  owner,
  report,
  csrf,
}: {
  propertyId: string;
  propertyTitle: string;
  owner: OwnerRecord | null;
  report: ReportLinkView;
  csrf: string;
}): JSX.Element {
  const action = `/painel/imoveis/${propertyId}/proprietario/relatorio`;
  const revoke = `${action}/revogar`;
  const message =
    report.state === "ok"
      ? `Olá! Segue o relatório do anúncio "${propertyTitle}" dos últimos 30 dias. O link vale até ${brasiliaDay(report.expiresAt)}: ${report.url}`
      : "";
  return (
    <div class="stack" data-owner-report>
      <h3>Relatório ao proprietário</h3>
      <p class="small t2">
        {`Um link privado com os números dos últimos 30 dias: visualizações, cliques no WhatsApp, pedidos de visita, visitas feitas, de onde vieram as visitas e as datas em que a disponibilidade foi confirmada. Não mostra nenhum dado de interessado. O link vale ${REPORT_LINK_DAYS} dias e pode ser revogado.`}
      </p>
      {report.state === "ok" ? (
        <>
          <p class="row" data-copy>
            <input
              class="input"
              readonly
              value={report.url}
              aria-label="Link do relatório ao proprietário"
              size="60"
              autocomplete="off"
              spellcheck="false"
            />
          </p>
          <p class="small t2" safe>
            {`Vale até ${brasiliaDay(report.expiresAt)}.`}
          </p>
          <p class="row">
            {owner?.phone ? (
              <a
                class="btn btn-primary btn-sm"
                href={`${whatsappUrl(owner.phone)}?text=${encodeURIComponent(message)}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Icon name="chat" size={18} />
                Enviar pelo WhatsApp
              </a>
            ) : (
              ""
            )}
            {owner?.email ? (
              <a
                class="btn btn-secondary btn-sm"
                href={`mailto:${owner.email}?subject=${encodeURIComponent(`Relatório do anúncio: ${propertyTitle}`)}&body=${encodeURIComponent(message)}`}
              >
                <Icon name="mail" size={18} />
                Enviar por e-mail
              </a>
            ) : (
              ""
            )}
            <a
              class="btn btn-secondary btn-sm"
              href={report.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              <Icon name="external" size={18} />
              Abrir relatório
            </a>
          </p>
        </>
      ) : report.state === "expired" ? (
        <p class="small t2" safe>
          {`O link anterior venceu em ${brasiliaDay(report.expiresAt)}.`}
        </p>
      ) : report.state === "unreadable" ? (
        <p class="small t2" safe>
          {`O link atual vale até ${brasiliaDay(report.expiresAt)}, mas não pode ser mostrado de novo. Gere um link novo para enviar.`}
        </p>
      ) : (
        ""
      )}
      <div class="row">
        <form method="post" action={action}>
          <CsrfField token={csrf} />
          <button
            type="submit"
            class={report.state === "ok" ? "btn btn-secondary btn-sm" : "btn btn-primary"}
          >
            {report.state === "ok" ? "Gerar link novo" : "Gerar link do relatório"}
          </button>
        </form>
        {report.state === "ok" || report.state === "unreadable" ? (
          <ConfirmLink
            {...REVOKE_REPORT}
            href={revoke}
            action={revoke}
            csrf={csrf}
            label="Revogar link"
          />
        ) : (
          ""
        )}
      </div>
      {report.state === "ok" ? (
        <p class="small t2">Gerar um link novo desliga o anterior na hora.</p>
      ) : (
        ""
      )}
    </div>
  );
}

export interface OwnerSectionProps {
  propertyId: string;
  /** Título do imóvel, para a mensagem do relatório (#177). */
  propertyTitle: string;
  /** Link do relatório ao proprietário (#177). */
  report: ReportLinkView;
  /** O que está gravado; null sem proprietário. */
  owner: OwnerRecord | null;
  values: FormValues;
  errors?: FieldErrors | undefined;
  csrf: string;
  /** Dia de hoje em Brasília ("2026-12-03"), para o selo da validade. */
  today: string;
  /** O formulário voltou com erro: sair sem salvar perde o que foi digitado. */
  unsaved?: boolean;
}

/**
 * Aba "Proprietário" do imóvel (#171, protótipo P13): o aviso de que a seção é
 * privada, o proprietário, a autorização dele com o selo dos dias que
 * faltam e o "Apagar dados do proprietário". Não há contrato nem assinatura
 * (fora do MVP). O botão "Gerar link do relatório" gera o link
 * privado do relatório (#177).
 */
export function OwnerSection({
  propertyId,
  propertyTitle,
  report,
  owner,
  values,
  errors = {},
  csrf,
  today,
  unsaved = false,
}: OwnerSectionProps): JSX.Element {
  const action = `/painel/imoveis/${propertyId}/proprietario`;
  const hasAuthorization = owner?.authType && owner.expiresOn;
  return (
    <Section title="Proprietário" id="proprietario">
      <div class="alert alert-info" role="note" data-owner-private>
        <Icon name="shield" />
        <span>
          <b>Seção privada.</b> Estes dados ficam só no painel: nunca aparecem no site, nos portais
          nem em exportações públicas. Quem vê é o dono, o assistente e os corretores que mantêm
          este imóvel.
        </span>
      </div>
      {hasAuthorization && owner?.expiresOn ? (
        <p class="row" data-owner-expiry>
          <ExpiryChip daysLeft={daysUntil(owner.expiresOn, today)} />
          <span class="small t2" safe>
            {`${owner.authType ? AUTHORIZATION_TYPE_LABELS[owner.authType] : ""} · vence em ${dayText(owner.expiresOn)}`}
          </span>
        </p>
      ) : (
        ""
      )}
      <form
        method="post"
        action={action}
        class="pn-form"
        novalidate
        data-unsaved={unsaved ? "1" : ""}
        data-step
      >
        <CsrfField token={csrf} />
        <fieldset>
          <legend>Dados do proprietário</legend>
          <div class="field-row field-row-wide">
            <OwnerInput
              name="name"
              label="Nome"
              values={values}
              errors={errors}
              maxlength={OWNER_NAME_MAX}
              required
            />
            <OwnerInput
              name="phone"
              label="Telefone"
              values={values}
              errors={errors}
              type="tel"
              inputmode="tel"
              maxlength={20}
              hint="com DDD, ex.: (11) 90000-0000"
            />
            <OwnerInput
              name="email"
              label="E-mail"
              values={values}
              errors={errors}
              type="email"
              inputmode="email"
              maxlength={254}
            />
          </div>
          <p>
            <label>
              Observações{" "}
              <textarea
                name="notes"
                rows="3"
                maxlength={OWNER_NOTES_MAX}
                aria-invalid={errors.notes ? "true" : undefined}
                aria-describedby={errors.notes ? "erro-owner-notes" : "owner-notes-dica"}
                safe
              >
                {values.notes ?? ""}
              </textarea>
            </label>{" "}
            <small id="owner-notes-dica">{FREE_TEXT_GUIDANCE}</small>{" "}
            <FieldError name="notes" errors={errors} />
          </p>
        </fieldset>
        <fieldset>
          <legend>Autorização do proprietário</legend>
          <p class="small t2">
            Vale para venda, aluguel e temporada. Deixe o tipo em branco se ainda não há
            autorização. Não guardamos contrato nem assinatura.
          </p>
          <p>
            <label>
              Tipo{" "}
              <select
                name="authType"
                aria-invalid={errors.authType ? "true" : undefined}
                aria-describedby={errors.authType ? "erro-owner-authType" : undefined}
              >
                <option value="" selected={!values.authType}>
                  Sem autorização
                </option>
                {AUTHORIZATION_TYPES.map((type) => (
                  <option value={type} selected={values.authType === type} safe>
                    {AUTHORIZATION_TYPE_LABELS[type]}
                  </option>
                ))}
              </select>
            </label>{" "}
            <FieldError name="authType" errors={errors} />
          </p>
          <div class="field-row field-row-wide">
            <OwnerInput
              name="startsOn"
              label="Início"
              values={values}
              errors={errors}
              type="date"
            />
            <OwnerInput
              name="expiresOn"
              label="Validade"
              values={values}
              errors={errors}
              type="date"
            />
            <OwnerInput
              name="commission"
              label="Comissão combinada (%)"
              values={values}
              errors={errors}
              inputmode="decimal"
              maxlength={7}
              hint="ex.: 6 ou 5,5"
            />
          </div>
          <p>
            <label>
              <input
                type="checkbox"
                name="notify"
                value="1"
                checked={values.notify === "1"}
                aria-describedby="owner-notify-dica"
              />{" "}
              <span>{`Avisar ${EXPIRY_NOTICE_DAYS} dias antes do vencimento`}</span>
            </label>{" "}
            <small id="owner-notify-dica">
              A autorização aparece nas pendências do início do painel.
            </small>
          </p>
        </fieldset>
        <button type="submit" class="btn btn-primary">
          Salvar proprietário
        </button>
      </form>
      <ReportLinkBlock
        propertyId={propertyId}
        propertyTitle={propertyTitle}
        owner={owner}
        report={report}
        csrf={csrf}
      />
      {owner ? (
        <p>
          <ConfirmLink
            {...ERASE_OWNER}
            href={`${action}/apagar`}
            action={`${action}/apagar`}
            csrf={csrf}
            label="Apagar dados do proprietário"
          />
        </p>
      ) : (
        ""
      )}
    </Section>
  );
}

/**
 * Pendência "Autorizações perto de vencer" do início do painel (#171): o imóvel,
 * o tipo e o selo da validade, com o botão para abrir a aba do proprietário.
 * Só o título do imóvel aparece, nunca o proprietário. Some sem autorização
 * dentro do aviso.
 */
export function ExpiringAuthorizationsPending({
  items,
  all = false,
}: {
  items: ExpiringAuthorization[];
  /** Mostra todas, sem o limite. */
  all?: boolean;
}): JSX.Element {
  if (items.length === 0) return "";
  const shown = all ? items : items.slice(0, PENDING_LIMIT);
  return (
    <section class="box stack pending" aria-labelledby="pendencia-autorizacoes">
      <div class="pending-h">
        <h2 id="pendencia-autorizacoes">Autorizações perto de vencer</h2>
        <span class="chip chip-warn" safe>
          {String(items.length)}
        </span>
      </div>
      <ul class="pending-list">
        {shown.map((item) => (
          <li class="pending-item">
            <span class="stack pending-text">
              <b safe>{item.propertyTitle}</b>
              <span class="row small t2">
                <ExpiryChip daysLeft={item.daysLeft} />
                <span
                  safe
                >{`${AUTHORIZATION_TYPE_LABELS[item.authType]} · ${dayText(item.expiresOn)}`}</span>
              </span>
            </span>
            <a
              class="btn btn-secondary btn-sm"
              href={propertyTabUrl(item.propertyId, "proprietario")}
            >
              Abrir
            </a>
          </li>
        ))}
      </ul>
      {items.length > shown.length ? (
        <MoreLink
          href="/painel?ver=autorizacoes#pendencia-autorizacoes"
          count={items.length - shown.length}
          label="autorizações perto de vencer"
        />
      ) : (
        ""
      )}
    </section>
  );
}

/** Valor de `?ver=` que abre o grupo inteiro. */
export const UNAUTHORIZED_PENDING = "sem-autorizacao";

/** "Registrar" e as duas marcas que tiram o aviso (#577), por form POST. */
function AuthorizationActions({
  item,
  csrf,
  home = false,
}: {
  item: UnauthorizedListing;
  csrf: string;
  /** Volta ao Início depois de marcar; sem ele, ao Resumo do imóvel. */
  home?: boolean;
}): JSX.Element {
  return (
    <div class="pending-acts authorization-acts">
      <a
        class="btn btn-secondary btn-sm"
        href={propertyTabUrl(item.propertyId, "proprietario")}
        aria-label={`Registrar autorização: ${item.propertyTitle}`}
      >
        Registrar autorização
      </a>
      <form method="post" action={`/painel/imoveis/${item.propertyId}/autorizacao`}>
        <CsrfField token={csrf} />
        {home ? <input type="hidden" name="voltar" value="inicio" /> : ""}
        {AUTHORIZATION_WAIVERS.map((waiver) => (
          <button
            type="submit"
            class="btn btn-secondary btn-sm"
            name="marca"
            value={waiver}
            aria-label={`${AUTHORIZATION_WAIVER_LABELS[waiver]}: ${item.propertyTitle}`}
            safe
          >
            {AUTHORIZATION_WAIVER_LABELS[waiver]}
          </button>
        ))}
      </form>
    </div>
  );
}

const unauthorizedText = (item: UnauthorizedListing) =>
  item.daysLeft === null
    ? "Nenhuma autorização registrada"
    : `Autorização ${expiryBadge(item.daysLeft).text.toLocaleLowerCase("pt-BR")}`;

/**
 * Pendência "Publicados sem autorização registrada" do Início (#577): a contagem
 * e os primeiros imóveis. Só o título do imóvel aparece, nunca o proprietário.
 */
export function UnauthorizedListingsPending({
  items,
  csrf,
  all = false,
}: {
  items: UnauthorizedListing[];
  csrf: string;
  /** Mostra todos, sem o limite. */
  all?: boolean;
}): JSX.Element {
  if (items.length === 0) return "";
  const shown = all ? items : items.slice(0, PENDING_LIMIT);
  return (
    <section
      class="box pending"
      data-pending={UNAUTHORIZED_PENDING}
      aria-labelledby="pendencia-sem-autorizacao"
    >
      <div class="pending-h">
        <h2 id="pendencia-sem-autorizacao">Publicados sem autorização registrada</h2>
        <Chip tone="warn" icon="alert">
          <span safe>{String(items.length)}</span>
        </Chip>
      </div>
      <p class="small t2">
        Para anunciar, é preciso ter contrato ou autorização escrita do proprietário.
      </p>
      <ul class="pending-list">
        {shown.map((item) => (
          <li class="pending-item">
            <span class="stack">
              <a class="pending-title" href={propertyTabUrl(item.propertyId)} safe>
                {item.propertyTitle}
              </a>
              <span class="small t2" safe>
                {unauthorizedText(item)}
              </span>
            </span>
            <AuthorizationActions item={item} csrf={csrf} home />
          </li>
        ))}
      </ul>
      {items.length > shown.length ? (
        <MoreLink
          href={`/painel?ver=${UNAUTHORIZED_PENDING}#pendencia-sem-autorizacao`}
          count={items.length - shown.length}
          label="publicados sem autorização registrada"
        />
      ) : (
        ""
      )}
    </section>
  );
}

/** O mesmo aviso no Resumo do imóvel (#577) ou, com a marca, o que foi marcado e "Desfazer". */
export function AuthorizationNotice({
  propertyId,
  item,
  waiver,
  csrf,
}: {
  propertyId: string;
  item: UnauthorizedListing | undefined;
  waiver: AuthorizationWaiver | null;
  csrf: string;
}): JSX.Element {
  if (waiver) {
    return (
      <div class="alert alert-info" role="note" data-authorization-waiver={waiver}>
        <Icon name="info" />
        <div class="stack">
          <p>
            <b>Autorização do proprietário:</b>{" "}
            <span safe>{`você marcou “${AUTHORIZATION_WAIVER_LABELS[waiver]}”.`}</span>
          </p>
          <form method="post" action={`/painel/imoveis/${propertyId}/autorizacao`}>
            <CsrfField token={csrf} />
            <button type="submit" class="btn btn-secondary btn-sm" name="marca" value="">
              Desfazer a marca
            </button>
          </form>
        </div>
      </div>
    );
  }
  if (!item) return "";
  return (
    <div class="alert alert-warn" role="status" data-authorization-missing>
      <Icon name="alert" />
      <div class="stack">
        <p>
          <b>
            {item.daysLeft === null
              ? "Publicado sem autorização registrada."
              : "Publicado com a autorização vencida."}
          </b>{" "}
          Para anunciar, é preciso ter contrato ou autorização escrita do proprietário. O anúncio
          continua no site.
        </p>
        <AuthorizationActions item={item} csrf={csrf} />
      </div>
    </div>
  );
}
