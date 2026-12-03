import type { FieldErrors, FormValues } from "../catalog/forms.js";
import { FREE_TEXT_GUIDANCE } from "../contacts/model.js";
import {
  AUTHORIZATION_TYPE_LABELS,
  AUTHORIZATION_TYPES,
  commissionText,
  daysUntil,
  EXPIRY_NOTICE_DAYS,
  expiryBadge,
  OWNER_NAME_MAX,
  OWNER_NOTES_MAX,
} from "../owners/model.js";
import type { ExpiringAuthorization, OwnerRecord } from "../owners/owners.js";
import { formatWhatsapp } from "../site/settings.js";
import { CsrfField, Section } from "./forms.js";
import { Icon } from "./icons.js";
import { Chip, ConfirmLink } from "./panel.js";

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

export interface OwnerSectionProps {
  propertyId: string;
  /** O que está gravado; null sem proprietário. */
  owner: OwnerRecord | null;
  values: FormValues;
  errors?: FieldErrors | undefined;
  csrf: string;
  /** Dia de hoje em Brasília ("2026-12-03"), para o selo da validade. */
  today: string;
  /** Aviso da última ação (salvo, apagado) ou do erro de formulário, dentro da aba. */
  notice?: { text: string; tone: "ok" | "err" } | undefined;
}

/**
 * Aba "Proprietário" do imóvel (#171, protótipo P13): o aviso de que a seção é
 * privada, o proprietário, a autorização de venda com o selo dos dias que
 * faltam e o "Apagar dados do proprietário". Não há contrato nem assinatura
 * (fora do MVP). O botão "Enviar relatório ao proprietário" entra com a #177.
 */
export function OwnerSection({
  propertyId,
  owner,
  values,
  errors = {},
  csrf,
  today,
  notice,
}: OwnerSectionProps): JSX.Element {
  const action = `/painel/imoveis/${propertyId}/proprietario`;
  const hasAuthorization = owner?.authType && owner.expiresOn;
  return (
    <Section title="Proprietário" id="proprietario">
      {notice?.tone === "ok" ? (
        <div class="alert alert-ok" role="status">
          <Icon name="check-circle" />
          <span safe>{notice.text}</span>
        </div>
      ) : notice ? (
        <div class="alert alert-err" role="alert">
          <Icon name="x-circle" />
          <span safe>{notice.text}</span>
        </div>
      ) : (
        ""
      )}
      <div class="alert alert-info" role="note" data-owner-private>
        <Icon name="shield" />
        <span>
          <b>Seção privada.</b> Estes dados ficam só no painel: nunca aparecem no site, no feed nem
          em exportações públicas. Quem vê é o dono, o assistente e os corretores que mantêm este
          imóvel.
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
      <form method="post" action={action} class="pn-form" novalidate>
        <CsrfField token={csrf} />
        <fieldset>
          <legend>Dados do proprietário</legend>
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
          <legend>Autorização de venda</legend>
          <p class="small t2">
            Deixe o tipo em branco se ainda não há autorização. Não guardamos contrato nem
            assinatura.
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
          <OwnerInput name="startsOn" label="Início" values={values} errors={errors} type="date" />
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
      {owner ? (
        <p>
          <ConfirmLink
            href={`${action}/apagar`}
            action={`${action}/apagar`}
            csrf={csrf}
            message="Apagar o nome, o telefone, o e-mail, as observações e a autorização deste proprietário? Os dados somem agora e não voltam."
            label="Apagar dados do proprietário"
            confirmLabel="Apagar agora"
          />
        </p>
      ) : (
        ""
      )}
    </Section>
  );
}

/** Quantas autorizações a pendência lista; o resto vira só a contagem. */
const PENDING_LIMIT = 5;

/**
 * Pendência "Autorizações perto de vencer" do início do painel (#171): o imóvel,
 * o tipo e o selo da validade, com o botão para abrir a aba do proprietário.
 * Só o título do imóvel aparece, nunca o proprietário. Some sem autorização
 * dentro do aviso.
 */
export function ExpiringAuthorizationsPending({
  items,
}: {
  items: ExpiringAuthorization[];
}): JSX.Element {
  if (items.length === 0) return "";
  const shown = items.slice(0, PENDING_LIMIT);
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
              href={`/painel/imoveis/${item.propertyId}#proprietario`}
            >
              Abrir
            </a>
          </li>
        ))}
      </ul>
      {items.length > shown.length ? (
        <p class="small t2" safe>
          {`e mais ${items.length - shown.length} no painel de cada imóvel`}
        </p>
      ) : (
        ""
      )}
    </section>
  );
}
