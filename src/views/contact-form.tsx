import { dateToBrasilia, dayTimeText } from "../agenda/time.js";
import { HONEYPOT_FIELD } from "../contacts/form-guard.js";
import {
  CONTACT_FORM_MESSAGES,
  CONTACT_PERIOD_LABELS,
  CONTACT_PERIODS,
  type ContactFormErrors,
  type ContactFormInput,
  FREE_TEXT_GUIDANCE,
  MESSAGE_MAX,
  NAME_MAX,
  PERIOD_FORM_VALUES,
  slotValue,
} from "../contacts/model.js";
import type { ShownConsent } from "../terms/terms.js";
import { CsrfField, FieldError } from "./forms.js";
import { Icon } from "./icons.js";

/** Âncora do bloco do pedido no anúncio. */
export const CONTACT_FORM_ID = "pedido";

/** Estado do bloco do pedido no anúncio. */
export type ContactFormState =
  | {
      mode: "form";
      csrf: string;
      /** Carimbo de horário assinado (src/contacts/form-guard.ts). */
      stamp: string;
      /** Texto da caixa de aceite, em vigor (src/terms/terms.ts). */
      consent: ShownConsent;
      offerId: string;
      origin: string;
      /** Horários livres para a visita (#495); vazio: o formulário pede só o período. */
      slots: Date[];
      values?: ContactFormInput;
      errors?: ContactFormErrors;
    }
  /**
   * Pedido recebido (ou isca preenchida: a mesma resposta). `emailed`: a
   * confirmação saiu para o e-mail informado (#167). `slot`: o pedido foi com
   * horário, que ainda depende do corretor (#495).
   */
  | { mode: "sent"; emailed?: boolean; slot?: boolean }
  /** Teto global da hora atingido: o formulário dá lugar ao WhatsApp. */
  | { mode: "capped" };

export function WhatsappLink({ chatUrl }: { chatUrl: string | undefined }): JSX.Element {
  if (!chatUrl) return "";
  return (
    <a class="btn btn-secondary btn-block" href={chatUrl} rel="noopener noreferrer">
      <Icon name="chat" />
      Prefiro chamar no WhatsApp
    </a>
  );
}

/**
 * Textos do bloco por finalidade da oferta em destaque. Na temporada (#241), o
 * pedido é para consultar datas e valores: o formulário é o mesmo, sem campos
 * de data, porque o site não controla calendário nem reservas.
 */
const REQUEST_TEXTS = {
  default: {
    open: "Marcar uma visita",
    title: "Quero visitar este imóvel",
    intro: "O corretor responsável retorna pelo telefone ou WhatsApp.",
    info: "Mais informações",
    kind: "visita",
  },
  seasonal: {
    open: "Consultar datas",
    title: "Quero alugar para temporada",
    intro:
      "Conte na mensagem as datas e quantas pessoas vão. O corretor responsável retorna com a disponibilidade e os valores, pelo telefone ou WhatsApp.",
    info: "Consultar datas e valores",
    kind: "informacao",
  },
} as const;

/** Texto do botão que abre o bloco, também usado no atalho do celular. */
export function requestOpenLabel(seasonal: boolean): string {
  return REQUEST_TEXTS[seasonal ? "seasonal" : "default"].open;
}

/** "Quinta, 03/12 às 10:00". */
function slotLabel(startsAt: Date): string {
  const text = dayTimeText(startsAt);
  return text.charAt(0).toLocaleUpperCase("pt-BR") + text.slice(1);
}

/**
 * Horários livres num campo de lista, agrupados por dia: funciona sem
 * JavaScript e cabe no celular. A lista não diz por que um horário falta.
 */
function SlotField({
  slots,
  value,
  error,
}: {
  slots: Date[];
  value: string;
  error: string | undefined;
}): JSX.Element {
  const days = new Map<string, Date[]>();
  for (const slot of slots) {
    const { day } = dateToBrasilia(slot);
    days.set(day, [...(days.get(day) ?? []), slot]);
  }
  return (
    <div class="field contact-req-slot">
      <label class="label" for="pedido-horario">
        Horário da visita
      </label>
      <select
        class="select"
        id="pedido-horario"
        name="horario"
        aria-invalid={error ? "true" : undefined}
        aria-describedby={`pedido-horario-dica${error ? " pedido-slot-erro" : ""}`}
      >
        <option value="">Combinar com o corretor</option>
        {[...days.values()].map((times) => (
          <optgroup label={slotLabel(times[0] as Date).split(" às ")[0] ?? ""}>
            {times.map((slot) => (
              <option value={slotValue(slot)} selected={slotValue(slot) === value} safe>
                {slotLabel(slot)}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <span class="hint" id="pedido-horario-dica">
        Horário de Brasília. A visita só vale depois que o corretor confirmar.
      </span>
      <FieldError id="pedido-slot-erro" message={error} />
    </div>
  );
}

/**
 * Bloco "Quero visitar este imóvel" (#166, protótipo P06): nome, telefone,
 * visita ou informação, melhor período, mensagem opcional e o consentimento.
 * Funciona sem JavaScript: POST normal, com CSRF, campo isca e carimbo de
 * horário (ADR-011 §7). O formulário começa recolhido e abre em "Marcar uma
 * visita" (#257, no celular desde a #614); volta aberto quando o envio tem erro.
 * Ele vem depois do <details>, e não dentro dele, para o CSS o mostrar também
 * quando o link leva a #pedido, sem JavaScript.
 */
export function ContactRequestBlock({
  listingId,
  state,
  chatUrl,
  seasonal = false,
}: {
  listingId: string;
  state: ContactFormState;
  chatUrl: string | undefined;
  /** A oferta em destaque é de temporada (#241): os textos falam de datas. */
  seasonal?: boolean;
}): JSX.Element {
  const texts = REQUEST_TEXTS[seasonal ? "seasonal" : "default"];
  if (state.mode === "sent") {
    return (
      <section class="box stack contact-req" id={CONTACT_FORM_ID} aria-labelledby="pedido-h">
        <h2 id="pedido-h">Pedido enviado</h2>
        <div class="alert alert-ok" role="status">
          <Icon name="check-circle" />
          <span>
            {state.slot
              ? "Recebemos seu pedido. O horário ainda não está confirmado: o corretor responsável confirma ou propõe outro."
              : "Recebemos seu pedido. O corretor responsável retorna pelo telefone ou WhatsApp."}
          </span>
        </div>
        {state.emailed ? (
          <p class="small t2">
            Enviamos uma confirmação para o seu e-mail. Se não chegar em alguns minutos, olhe a
            caixa de spam.
          </p>
        ) : (
          ""
        )}
        <WhatsappLink chatUrl={chatUrl} />
      </section>
    );
  }
  if (state.mode === "capped") {
    return (
      <section class="box stack contact-req" id={CONTACT_FORM_ID} aria-labelledby="pedido-h">
        <h2 id="pedido-h">{texts.title}</h2>
        <p class="small t2">
          Recebemos muitos pedidos pelo site nesta hora. Fale com a gente pelo WhatsApp ou tente de
          novo mais tarde.
        </p>
        <WhatsappLink chatUrl={chatUrl} />
      </section>
    );
  }
  const values = state.values;
  const errors = state.errors ?? {};
  const kind = values?.kind ?? texts.kind;
  const invalid = (field: keyof ContactFormErrors) => (errors[field] ? "true" : undefined);
  const describedBy = (field: keyof ContactFormErrors) =>
    errors[field] ? `pedido-${field}-erro` : undefined;
  // Recusado sem outro horário livre (#495): o campo sumiu, e o motivo vai para o período.
  const slotGone = errors.slot !== undefined && state.slots.length === 0;
  const hasErrors = Object.keys(errors).length > 0;
  return (
    <>
      <details class="visit" open={hasErrors}>
        <summary class="btn btn-secondary btn-block">
          <Icon name="clock" size={18} />
          <span>{texts.open}</span>
          <Icon name="chevron-down" size={18} />
        </summary>
      </details>
      <section class="box contact-req" id={CONTACT_FORM_ID} aria-labelledby="pedido-h">
        <form
          class="stack"
          method="post"
          action={`/imoveis/${listingId}/pedido#${CONTACT_FORM_ID}`}
        >
          <div class="stack contact-req-head">
            <h2 id="pedido-h">{texts.title}</h2>
            <p class="small t2">{texts.intro}</p>
          </div>
          {hasErrors ? (
            <div class="alert alert-err" role="alert">
              <Icon name="alert" />
              <span safe>{errors.form ?? "Confira os campos destacados."}</span>
            </div>
          ) : (
            ""
          )}
          <CsrfField token={state.csrf} />
          <input type="hidden" name="oferta" value={state.offerId} />
          <input type="hidden" name="origem" value={state.origin} />
          <input type="hidden" name="t" value={state.stamp} />
          <input type="hidden" name="termo" value={state.consent.token} />
          <div class="hp" aria-hidden="true">
            <label>
              Deixe este campo em branco
              <input type="text" name={HONEYPOT_FIELD} value="" tabindex="-1" autocomplete="off" />
            </label>
          </div>
          <fieldset class="field contact-req-set" aria-describedby={describedBy("kind")}>
            <legend class="label">O que você quer?</legend>
            <div class="seg">
              <label>
                <input type="radio" name="tipo" value="visita" checked={kind === "visita"} />
                <span>Marcar uma visita</span>
              </label>
              <label>
                <input
                  type="radio"
                  name="tipo"
                  value="informacao"
                  checked={kind === "informacao"}
                />
                <span>{texts.info}</span>
              </label>
            </div>
            <FieldError id="pedido-kind-erro" message={errors.kind} />
          </fieldset>
          <div class="field">
            <label class="label" for="pedido-nome">
              Seu nome
            </label>
            <input
              class="input"
              id="pedido-nome"
              name="nome"
              type="text"
              autocomplete="name"
              maxlength={String(NAME_MAX)}
              required
              value={values?.name ?? ""}
              aria-invalid={invalid("name")}
              aria-describedby={describedBy("name")}
            />
            <FieldError id="pedido-name-erro" message={errors.name} />
          </div>
          <div class="field">
            <label class="label" for="pedido-telefone">
              Telefone com DDD
            </label>
            <input
              class="input"
              id="pedido-telefone"
              name="telefone"
              type="tel"
              inputmode="tel"
              autocomplete="tel-national"
              maxlength="20"
              placeholder="(11) 90000-0000"
              required
              value={values?.phone ?? ""}
              aria-invalid={invalid("phone")}
              aria-describedby={describedBy("phone")}
            />
            <FieldError id="pedido-phone-erro" message={errors.phone} />
          </div>
          <div class="field">
            <label class="label" for="pedido-email">
              E-mail (opcional)
            </label>
            <input
              class="input"
              id="pedido-email"
              name="email"
              type="email"
              inputmode="email"
              autocomplete="email"
              maxlength="254"
              value={values?.email ?? ""}
              aria-invalid={invalid("email")}
              aria-describedby={`pedido-email-dica${errors.email ? " pedido-email-erro" : ""}`}
            />
            <span class="hint" id="pedido-email-dica">
              Se informar, enviamos agora a confirmação do pedido.
            </span>
            <FieldError id="pedido-email-erro" message={errors.email} />
          </div>
          {state.slots.length > 0 ? (
            <SlotField slots={state.slots} value={values?.slot ?? ""} error={errors.slot} />
          ) : (
            ""
          )}
          <fieldset
            class="field contact-req-set"
            aria-describedby={slotGone ? "pedido-slot-erro" : describedBy("period")}
          >
            <legend class="label">
              {state.slots.length > 0
                ? "Melhor período, se não escolher o horário"
                : "Melhor período"}
            </legend>
            <div class="seg">
              {CONTACT_PERIODS.map((period) => (
                <label>
                  <input
                    type="radio"
                    name="periodo"
                    value={PERIOD_FORM_VALUES[period]}
                    checked={values?.period === PERIOD_FORM_VALUES[period]}
                  />
                  <span safe>{CONTACT_PERIOD_LABELS[period]}</span>
                </label>
              ))}
            </div>
            {slotGone ? (
              <FieldError id="pedido-slot-erro" message={CONTACT_FORM_MESSAGES.slotNone} />
            ) : (
              <FieldError id="pedido-period-erro" message={errors.period} />
            )}
          </fieldset>
          <div class="field">
            <label class="label" for="pedido-mensagem">
              Mensagem (opcional)
            </label>
            <textarea
              class="textarea"
              id="pedido-mensagem"
              name="mensagem"
              rows="3"
              maxlength={String(MESSAGE_MAX)}
              aria-invalid={invalid("message")}
              aria-describedby={`pedido-mensagem-dica${errors.message ? " pedido-message-erro" : ""}`}
              safe
            >
              {values?.message ?? ""}
            </textarea>
            <span class="hint" id="pedido-mensagem-dica">
              {FREE_TEXT_GUIDANCE}
            </span>
            <FieldError id="pedido-message-erro" message={errors.message} />
          </div>
          <div class="field">
            <label class="check small t2">
              <input
                type="checkbox"
                name="consentimento"
                value="sim"
                required
                checked={values?.consent ?? false}
                aria-invalid={invalid("consent")}
                aria-describedby={describedBy("consent")}
              />
              <span>
                <span safe>{state.consent.text}</span> <a href="/privacidade">Privacidade</a>
              </span>
            </label>
            <FieldError id="pedido-consent-erro" message={errors.consent} />
          </div>
          <button class="btn btn-primary btn-lg btn-block" type="submit">
            Enviar pedido
          </button>
          <WhatsappLink chatUrl={chatUrl} />
        </form>
      </section>
    </>
  );
}
