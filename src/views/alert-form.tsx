import { type AlertFormErrors, unsavedFilterLabels } from "../alerts/model.js";
import { HONEYPOT_FIELD } from "../contacts/form-guard.js";
import type { ShownConsent } from "../terms/terms.js";
import { CsrfField } from "./forms.js";
import { Icon } from "./icons.js";

/** Âncora do bloco do alerta na busca sem resultado. */
export const ALERT_FORM_ID = "alerta";

/** Critérios da busca que o formulário leva de volta, com os nomes da querystring. */
export interface AlertSearchFields {
  finalidade: string;
  tipo: string;
  local: string;
  bairro: string;
  preco: string;
}

/** Estado do bloco "Me avise quando aparecer um imóvel assim". */
export type AlertFormState =
  | {
      mode: "form";
      csrf: string;
      /** Carimbo de horário assinado (src/contacts/form-guard.ts). */
      stamp: string;
      /** Texto da caixa de aceite, em vigor (src/terms/terms.ts). */
      consent: ShownConsent;
      search: AlertSearchFields;
      /** Critérios em palavras (criteriaLabels). */
      criteria: string[];
      /** Volta à busca, para ajustar os critérios. */
      adjustUrl: string;
      /**
       * Filtros da busca que o alerta não guarda (#235), na querystring de
       * parseAlertCarry: o bloco avisa quais são e os devolve ao servidor.
       */
      carry: string;
      values?: { email: string; consent: boolean };
      errors?: AlertFormErrors;
    }
  /** Inscrição recebida (ou isca preenchida: a mesma resposta). */
  | { mode: "sent" }
  /** Teto global da hora atingido: o bloco dá lugar ao WhatsApp. */
  | { mode: "capped" };

function FieldError({ id, message }: { id: string; message: string | undefined }): JSX.Element {
  if (!message) return "";
  return (
    <span class="err-msg" id={id}>
      <Icon name="alert" size={18} />
      <span safe>{message}</span>
    </span>
  );
}

/**
 * Bloco do alerta de imóvel novo (#175, protótipo P07): os critérios da busca,
 * o e-mail, o consentimento e "Criar alerta". Funciona sem JavaScript: POST
 * normal, com CSRF, campo isca e carimbo de horário (ADR-011 §7). Sem
 * confirmação por e-mail, nada é enviado.
 */
export function AlertBlock({
  state,
  chatUrl,
}: {
  state: AlertFormState;
  chatUrl: string | undefined;
}): JSX.Element {
  if (state.mode === "sent") {
    return (
      <section class="box stack alert-req" id={ALERT_FORM_ID} aria-labelledby="alerta-h">
        <h2 id="alerta-h">Confira seu e-mail</h2>
        <div class="alert alert-ok" role="status">
          <Icon name="check-circle" />
          <span>
            Enviamos um e-mail para confirmar o alerta. Sem a confirmação, nada é enviado. Se não
            chegar, confira a caixa de spam.
          </span>
        </div>
      </section>
    );
  }
  if (state.mode === "capped") {
    return (
      <section class="box stack alert-req" id={ALERT_FORM_ID} aria-labelledby="alerta-h">
        <h2 id="alerta-h">Me avise quando aparecer um imóvel assim</h2>
        <p>Recebemos muitos pedidos agora. Fale direto com a gente para procurar o seu imóvel.</p>
        {chatUrl ? (
          <a class="btn btn-secondary" href={chatUrl} rel="noopener noreferrer">
            <Icon name="chat" />
            Chamar no WhatsApp
          </a>
        ) : (
          ""
        )}
      </section>
    );
  }
  const { search, values, errors = {} } = state;
  const hasErrors = Object.keys(errors).length > 0;
  const unsaved = unsavedFilterLabels(state.carry);
  const invalid = (field: keyof AlertFormErrors) => (errors[field] ? "true" : undefined);
  return (
    <section class="box stack alert-req" id={ALERT_FORM_ID} aria-labelledby="alerta-h">
      <form class="stack" method="post" action={`/alertas#${ALERT_FORM_ID}`} novalidate>
        <div class="alert-req-h">
          <span class="alert-req-icon" aria-hidden="true">
            <Icon name="mail" />
          </span>
          <h2 id="alerta-h">Me avise quando aparecer um imóvel assim</h2>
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
        <input type="hidden" name="t" value={state.stamp} />
        <input type="hidden" name="termo" value={state.consent.token} />
        <input type="hidden" name="finalidade" value={search.finalidade} />
        <input type="hidden" name="tipo" value={search.tipo} />
        <input type="hidden" name="local" value={search.local} />
        <input type="hidden" name="bairro" value={search.bairro} />
        <input type="hidden" name="preco" value={search.preco} />
        {state.carry ? <input type="hidden" name="busca" value={state.carry} /> : ""}
        <div class="hp" aria-hidden="true">
          <label>
            Deixe este campo em branco
            <input type="text" name={HONEYPOT_FIELD} value="" tabindex="-1" autocomplete="off" />
          </label>
        </div>
        <div class="stack alert-req-criteria">
          <span class="label">Critérios da busca</span>
          <ul class="filter-chips" aria-label="Critérios da busca">
            {state.criteria.map((label) => (
              <li class="chip" safe>
                {label}
              </li>
            ))}
          </ul>
          {unsaved.length > 0 ? (
            <p class="alert alert-info small" role="note">
              <Icon name="info" />
              <span safe>
                {`O alerta ainda não guarda: ${unsaved.join(", ")}. Você será avisado dos imóveis novos que combinarem com os outros critérios.`}
              </span>
            </p>
          ) : (
            ""
          )}
          <a class="small" href={state.adjustUrl}>
            Ajustar critérios
          </a>
        </div>
        <div class="field">
          <label class="label" for="alerta-email">
            Seu e-mail
          </label>
          <input
            class="input"
            id="alerta-email"
            name="email"
            type="email"
            inputmode="email"
            autocomplete="email"
            maxlength="254"
            required
            value={values?.email ?? ""}
            aria-invalid={invalid("email")}
            aria-describedby={errors.email ? "alerta-email-erro" : undefined}
          />
          <FieldError id="alerta-email-erro" message={errors.email} />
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
              aria-describedby={errors.consent ? "alerta-consent-erro" : undefined}
            />
            <span>
              <span safe>{state.consent.text}</span> <a href="/privacidade#alerta">Privacidade</a>
            </span>
          </label>
          <FieldError id="alerta-consent-erro" message={errors.consent} />
        </div>
        <button class="btn btn-primary btn-lg btn-block" type="submit">
          Criar alerta
        </button>
        <p class="small t2">
          Depois de enviar, mandamos um e-mail para confirmar o alerta. Sem a confirmação, nada é
          enviado.
        </p>
      </form>
    </section>
  );
}
