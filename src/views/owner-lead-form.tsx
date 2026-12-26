import { COUNT_MAX } from "../catalog/forms.js";
import { PROPERTY_TYPE_LABELS, PROPERTY_TYPES } from "../catalog/model.js";
import type { City, State } from "../catalog/places.js";
import { HONEYPOT_FIELD } from "../contacts/form-guard.js";
import { FREE_TEXT_GUIDANCE, MESSAGE_MAX, NAME_MAX } from "../contacts/model.js";
import {
  OWNER_LEAD_NEIGHBORHOOD_MAX,
  OWNER_LEAD_PATH,
  OWNER_LEAD_PURPOSE_LABELS,
  OWNER_LEAD_PURPOSE_VALUES,
  OWNER_LEAD_PURPOSES,
  type OwnerLeadFormErrors,
  type OwnerLeadFormInput,
} from "../contacts/owner-lead.js";
import type { ShownConsent } from "../terms/terms.js";
import { WhatsappLink } from "./contact-form.js";
import { CsrfField, FieldError } from "./forms.js";
import { Icon } from "./icons.js";

/** Lista de municípios da UF para assets/municipios.js (GET) e sem JavaScript (POST). */
export const OWNER_LEAD_CITIES_PATH = `${OWNER_LEAD_PATH}/municipios`;

/** Estado da página "Anuncie seu imóvel". */
export type OwnerLeadState =
  | {
      mode: "form";
      csrf: string;
      /** Carimbo de horário assinado (src/contacts/form-guard.ts). */
      stamp: string;
      /** Texto da caixa de aceite, em vigor (src/terms/terms.ts). */
      consent: ShownConsent;
      values: OwnerLeadFormInput;
      errors: OwnerLeadFormErrors;
      states: State[];
      /** Municípios da UF de `values.state`. */
      cities: City[];
    }
  /** Pedido recebido (ou isca preenchida: a mesma resposta). */
  | { mode: "sent"; emailed: boolean }
  /** Teto global da hora atingido: o formulário dá lugar ao WhatsApp. */
  | { mode: "capped" };

/** Campo de texto com rótulo, dica e erro. */
function TextField({
  name,
  field,
  label,
  hint,
  values,
  errors,
  ...input
}: {
  name: string;
  field: "neighborhood" | "area" | "bedrooms" | "name" | "phone" | "email";
  label: string;
  hint?: string;
  values: OwnerLeadFormInput;
  errors: OwnerLeadFormErrors;
  type?: string;
  inputmode?: string;
  autocomplete?: string;
  maxlength: string;
  placeholder?: string;
  required?: boolean;
}): JSX.Element {
  const id = `anuncie-${name}`;
  const error = errors[field];
  const describedBy = [hint ? `${id}-dica` : "", error ? `${id}-erro` : ""]
    .filter(Boolean)
    .join(" ");
  return (
    <div class="field">
      <label class="label" for={id} safe>
        {label}
      </label>
      <input
        class="input"
        id={id}
        name={name}
        type="text"
        {...input}
        value={values[field]}
        aria-invalid={error ? "true" : undefined}
        aria-describedby={describedBy || undefined}
      />
      {hint ? (
        <span class="hint" id={`${id}-dica`} safe>
          {hint}
        </span>
      ) : (
        ""
      )}
      <FieldError id={`${id}-erro`} message={error} />
    </div>
  );
}

/**
 * Formulário "Anuncie seu imóvel" (#210). Funciona sem JavaScript: a UF troca
 * a lista de municípios pelo botão "Atualizar municípios", que só remonta a
 * página. Mesma proteção do pedido do anúncio (ADR-011 §7).
 */
export function OwnerLeadBlock({
  state,
  chatUrl,
}: {
  state: OwnerLeadState;
  chatUrl: string | undefined;
}): JSX.Element {
  if (state.mode === "sent") {
    return (
      <section class="box stack contact-req owner-lead" aria-labelledby="anuncie-h">
        <h2 id="anuncie-h">Pedido enviado</h2>
        <div class="alert alert-ok" role="status">
          <Icon name="check-circle" />
          <span>Recebemos seu pedido. Retornamos pelo telefone ou WhatsApp.</span>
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
      <section class="box stack contact-req owner-lead" aria-labelledby="anuncie-h">
        <h2 id="anuncie-h">Tente de novo mais tarde</h2>
        <p class="small t2">
          {chatUrl
            ? "Recebemos muitos pedidos pelo site nesta hora. Fale com a gente pelo WhatsApp ou tente de novo mais tarde."
            : "Recebemos muitos pedidos pelo site nesta hora. Tente de novo mais tarde."}
        </p>
        <WhatsappLink chatUrl={chatUrl} />
      </section>
    );
  }
  const { values, errors } = state;
  const invalid = (field: keyof OwnerLeadFormErrors) => (errors[field] ? "true" : undefined);
  const describedBy = (field: keyof OwnerLeadFormErrors) =>
    errors[field] ? `anuncie-${field}-erro` : undefined;
  return (
    <section class="box contact-req owner-lead" aria-label="Pedido para anunciar o imóvel">
      <form class="stack" method="post" action={OWNER_LEAD_PATH}>
        {Object.keys(errors).length > 0 ? (
          <div class="alert alert-err" role="alert">
            <Icon name="alert" />
            <span safe>{errors.form ?? "Confira os campos destacados."}</span>
          </div>
        ) : (
          ""
        )}
        {/* O Enter num campo aciona o primeiro botão de envio: não pode ser "Atualizar municípios". */}
        <button type="submit" class="sr-only" tabindex={-1}>
          Enviar pedido
        </button>
        <CsrfField token={state.csrf} />
        <input type="hidden" name="origem" value={values.origin} />
        <input type="hidden" name="t" value={state.stamp} />
        <input type="hidden" name="termo" value={state.consent.token} />
        <div class="hp" aria-hidden="true">
          <label>
            Deixe este campo em branco
            <input type="text" name={HONEYPOT_FIELD} value="" tabindex="-1" autocomplete="off" />
          </label>
        </div>
        <fieldset class="field contact-req-set" aria-describedby={describedBy("purpose")}>
          <legend class="label">O que você quer fazer?</legend>
          <div class="seg">
            {OWNER_LEAD_PURPOSES.map((purpose) => (
              <label>
                <input
                  type="radio"
                  name="finalidade"
                  value={OWNER_LEAD_PURPOSE_VALUES[purpose]}
                  required
                  checked={values.purpose === OWNER_LEAD_PURPOSE_VALUES[purpose]}
                />
                <span safe>{OWNER_LEAD_PURPOSE_LABELS[purpose]}</span>
              </label>
            ))}
          </div>
          <FieldError id="anuncie-purpose-erro" message={errors.purpose} />
        </fieldset>
        <div class="field">
          <label class="label" for="anuncie-tipo">
            Tipo do imóvel
          </label>
          <select
            class="select"
            id="anuncie-tipo"
            name="tipo"
            required
            aria-invalid={invalid("propertyType")}
            aria-describedby={describedBy("propertyType")}
          >
            <option value="">Escolha…</option>
            {PROPERTY_TYPES.map((type) => (
              <option value={type} selected={values.propertyType === type} safe>
                {PROPERTY_TYPE_LABELS[type]}
              </option>
            ))}
          </select>
          <FieldError id="anuncie-propertyType-erro" message={errors.propertyType} />
        </div>
        <div
          class="stack"
          data-city-picker
          data-cities-url={OWNER_LEAD_CITIES_PATH}
          data-empty-label="Escolha o estado primeiro"
        >
          <div class="field">
            <label class="label" for="anuncie-uf">
              Estado
            </label>
            <select
              class="select"
              id="anuncie-uf"
              name="uf"
              required
              data-city-state
              aria-invalid={invalid("state")}
              aria-describedby={describedBy("state")}
            >
              <option value="">Escolha…</option>
              {state.states.map((option) => (
                <option value={option.code} selected={values.state === option.code} safe>
                  {option.name}
                </option>
              ))}
            </select>
            <button
              type="submit"
              formaction={OWNER_LEAD_CITIES_PATH}
              formnovalidate
              class="btn btn-secondary btn-sm"
              data-city-refresh
            >
              Atualizar municípios
            </button>
            <span class="hint" data-city-hint>
              Trocou o estado? Toque em Atualizar municípios.
            </span>
            <FieldError id="anuncie-state-erro" message={errors.state} />
          </div>
          <p class="field">
            <label class="label" for="anuncie-municipio">
              Município
            </label>
            <select
              class="select"
              id="anuncie-municipio"
              name="municipio"
              required
              data-city-select
              aria-invalid={invalid("cityCode")}
              aria-describedby={describedBy("cityCode")}
            >
              <option value="">
                {state.cities.length > 0 ? "Escolha…" : "Escolha o estado primeiro"}
              </option>
              {state.cities.map((city) => (
                <option
                  value={String(city.ibgeCode)}
                  selected={values.cityCode === String(city.ibgeCode)}
                  safe
                >
                  {city.name}
                </option>
              ))}
            </select>
            <FieldError id="anuncie-cityCode-erro" message={errors.cityCode} />
          </p>
        </div>
        <TextField
          name="bairro"
          field="neighborhood"
          label="Bairro ou localidade"
          hint="Só o bairro. Não precisa do endereço completo."
          maxlength={String(OWNER_LEAD_NEIGHBORHOOD_MAX)}
          required
          values={values}
          errors={errors}
        />
        <div class="owner-lead-size">
          <TextField
            name="area"
            field="area"
            label="Área aproximada em m² (opcional)"
            inputmode="decimal"
            maxlength="12"
            values={values}
            errors={errors}
          />
          <TextField
            name="quartos"
            field="bedrooms"
            label="Quartos (opcional)"
            inputmode="numeric"
            maxlength={String(String(COUNT_MAX).length)}
            values={values}
            errors={errors}
          />
        </div>
        <TextField
          name="nome"
          field="name"
          label="Seu nome"
          autocomplete="name"
          maxlength={String(NAME_MAX)}
          required
          values={values}
          errors={errors}
        />
        <TextField
          name="telefone"
          field="phone"
          label="Telefone com DDD"
          type="tel"
          inputmode="tel"
          autocomplete="tel-national"
          maxlength="20"
          placeholder="(11) 90000-0000"
          required
          values={values}
          errors={errors}
        />
        <TextField
          name="email"
          field="email"
          label="E-mail (opcional)"
          hint="Se informar, enviamos agora a confirmação do pedido."
          type="email"
          inputmode="email"
          autocomplete="email"
          maxlength="254"
          values={values}
          errors={errors}
        />
        <div class="field">
          <label class="label" for="anuncie-mensagem">
            Mensagem (opcional)
          </label>
          <textarea
            class="textarea"
            id="anuncie-mensagem"
            name="mensagem"
            rows="3"
            maxlength={String(MESSAGE_MAX)}
            aria-invalid={invalid("message")}
            aria-describedby={`anuncie-mensagem-dica${errors.message ? " anuncie-message-erro" : ""}`}
            safe
          >
            {values.message}
          </textarea>
          <span class="hint" id="anuncie-mensagem-dica">
            {FREE_TEXT_GUIDANCE}
          </span>
          <FieldError id="anuncie-message-erro" message={errors.message} />
        </div>
        <div class="field">
          <label class="check small t2">
            <input
              type="checkbox"
              name="consentimento"
              value="sim"
              required
              checked={values.consent}
              aria-invalid={invalid("consent")}
              aria-describedby={describedBy("consent")}
            />
            <span>
              <span safe>{state.consent.text}</span> <a href="/privacidade">Privacidade</a>
            </span>
          </label>
          <FieldError id="anuncie-consent-erro" message={errors.consent} />
        </div>
        <button class="btn btn-primary btn-lg btn-block" type="submit">
          Enviar pedido
        </button>
        <WhatsappLink chatUrl={chatUrl} />
      </form>
    </section>
  );
}
