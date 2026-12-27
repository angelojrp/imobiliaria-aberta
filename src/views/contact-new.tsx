import { OFFER_PURPOSE_LABELS } from "../catalog/model.js";
import type { ContactOfferChoice, ContactSummary } from "../contacts/contacts.js";
import {
  CONTACT_CHANNEL_LABELS,
  KIND_FORM_VALUES,
  MANUAL_CHANNELS,
  type ManualContactErrors,
  type ManualContactInput,
  NAME_MAX,
  OTHER_PORTAL,
} from "../contacts/model.js";
import type { DestinationName } from "../destinations/names.js";
import { shortCode } from "../share/texts.js";
import { contactTitle } from "./contacts.js";
import { CsrfField, FieldError, invalidAttrs } from "./forms.js";
import { Icon } from "./icons.js";

/** "Casa com quintal · Venda · cód. 1a2b3c4d", e "fora do site" se a oferta não está no ar. */
function offerLabel(offer: ContactOfferChoice): string {
  return [
    offer.title,
    OFFER_PURPOSE_LABELS[offer.purpose],
    `cód. ${shortCode(offer.propertyId)}`,
    offer.published ? "" : "fora do site",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Aviso de telefone repetido: os contatos abertos que a pessoa vê, com o link de cada um. */
function SamePhone({ contacts }: { contacts: ContactSummary[] }): JSX.Element {
  return (
    <div class="alert alert-warn" role="alert">
      <Icon name="alert" />
      <div class="stack">
        <span>Já há contato aberto com este telefone. Nada foi salvo ainda.</span>
        <ul>
          {contacts.map((contact) => (
            <li>
              <a href={`/painel/contatos/${contact.id}`} safe>
                {`${contactTitle(contact)} · ${contact.propertyTitle}`}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export interface NewContactFormProps {
  csrf: string;
  values: ManualContactInput;
  errors: ManualContactErrors;
  /** Contatos abertos com o mesmo telefone; vazio: sem aviso. */
  samePhone: ContactSummary[];
  offers: ContactOfferChoice[];
  destinations: DestinationName[];
  /** O site tem e-mail de envio: oferece a confirmação. */
  canConfirm: boolean;
  /** A pessoa pode criar ficha de cliente: oferece o passo seguinte (#487). */
  canCreateCustomer: boolean;
  /** "6 meses": o prazo em vigor. */
  retention: string;
}

/**
 * "Novo contato" (#488): quem ligou, chamou no WhatsApp ou veio de um portal.
 * POST normal, sem JavaScript: o campo do portal só vale com "Portal" escolhido,
 * e o CSS o esconde nos outros casos.
 */
export function NewContactForm(props: NewContactFormProps): JSX.Element {
  const { values, errors } = props;
  return (
    <form
      class="stack visit-form new-contact"
      method="post"
      action="/painel/contatos/novo"
      novalidate
    >
      <CsrfField token={props.csrf} />
      {props.samePhone.length > 0 ? <SamePhone contacts={props.samePhone} /> : ""}
      <div class="field">
        <label class="label" for="novo-imovel">
          Imóvel
        </label>
        <select
          class="select"
          id="novo-imovel"
          name="oferta"
          required
          {...invalidAttrs("novo-imovel-erro", errors.offer)}
        >
          <option value="">Escolha o imóvel</option>
          {props.offers.map((offer) => (
            <option value={offer.id} selected={offer.id === values.offerId} safe>
              {offerLabel(offer)}
            </option>
          ))}
        </select>
        <FieldError id="novo-imovel-erro" message={errors.offer} />
      </div>
      <div class="field">
        <label class="label" for="novo-nome">
          Nome
        </label>
        <input
          class="input"
          id="novo-nome"
          name="nome"
          autocomplete="off"
          maxlength={String(NAME_MAX)}
          required
          value={values.name}
          {...invalidAttrs("novo-nome-erro", errors.name)}
        />
        <FieldError id="novo-nome-erro" message={errors.name} />
      </div>
      <div class="field">
        <label class="label" for="novo-telefone">
          Telefone com DDD
        </label>
        <input
          class="input"
          id="novo-telefone"
          name="telefone"
          type="tel"
          inputmode="tel"
          autocomplete="off"
          maxlength="20"
          placeholder="(11) 90000-0000"
          required
          value={values.phone}
          {...invalidAttrs("novo-telefone-erro", errors.phone)}
        />
        <FieldError id="novo-telefone-erro" message={errors.phone} />
      </div>
      <fieldset
        class="field contact-req-set"
        aria-describedby={errors.kind ? "novo-tipo-erro" : undefined}
      >
        <legend class="label">O que a pessoa quer?</legend>
        <div class="seg">
          <label class="seg-opt">
            <input
              type="radio"
              name="tipo"
              value={KIND_FORM_VALUES.visit}
              checked={values.kind === KIND_FORM_VALUES.visit}
            />
            <span>Visita</span>
          </label>
          <label class="seg-opt">
            <input
              type="radio"
              name="tipo"
              value={KIND_FORM_VALUES.info}
              checked={values.kind === KIND_FORM_VALUES.info}
            />
            <span>Informação</span>
          </label>
        </div>
        <FieldError id="novo-tipo-erro" message={errors.kind} />
      </fieldset>
      <div class="field">
        <label class="label" for="novo-canal">
          Como chegou
        </label>
        <select
          class="select"
          id="novo-canal"
          name="canal"
          required
          {...invalidAttrs("novo-canal-erro", errors.channel)}
        >
          <option value="">Escolha</option>
          {MANUAL_CHANNELS.map((channel) => (
            <option value={channel} selected={channel === values.channel} safe>
              {CONTACT_CHANNEL_LABELS[channel]}
            </option>
          ))}
        </select>
        <FieldError id="novo-canal-erro" message={errors.channel} />
      </div>
      <div class="field new-contact-portal">
        <label class="label" for="novo-portal">
          Qual portal
        </label>
        <select
          class="select"
          id="novo-portal"
          name="portal"
          aria-invalid={errors.destination ? "true" : undefined}
          aria-describedby={`novo-portal-dica${errors.destination ? " novo-portal-erro" : ""}`}
        >
          <option value="">Escolha</option>
          {props.destinations.map((destination) => (
            <option value={destination.id} selected={destination.id === values.destination} safe>
              {destination.name}
            </option>
          ))}
          <option value={OTHER_PORTAL} selected={values.destination === OTHER_PORTAL}>
            Outro portal
          </option>
        </select>
        <span class="hint" id="novo-portal-dica">
          Só para quem veio de um portal.
        </span>
        <FieldError id="novo-portal-erro" message={errors.destination} />
      </div>
      <div class="field">
        <label class="label" for="novo-email">
          E-mail (opcional)
        </label>
        <input
          class="input"
          id="novo-email"
          name="email"
          type="email"
          inputmode="email"
          autocomplete="off"
          maxlength="254"
          value={values.email}
          {...invalidAttrs("novo-email-erro", errors.email)}
        />
        <FieldError id="novo-email-erro" message={errors.email} />
      </div>
      {props.canConfirm ? (
        <label class="check">
          <input
            type="checkbox"
            name="confirmacao"
            value="1"
            checked={values.sendConfirmation}
            aria-describedby="novo-confirmacao-dica"
          />
          <span>
            Enviar a confirmação por e-mail
            <span class="hint" id="novo-confirmacao-dica">
              Marque só se a pessoa informou o e-mail para receber a confirmação.
            </span>
          </span>
        </label>
      ) : (
        ""
      )}
      <p class="small t2" safe>
        {`Registre só quem pediu o contato. Os dados são apagados ${props.retention} depois do encerramento, como nos pedidos do site.`}
      </p>
      <div class="row">
        <button class="btn btn-primary" type="submit">
          Salvar contato
        </button>
        {props.canCreateCustomer ? (
          <button class="btn btn-secondary" type="submit" name="ficha" value="1">
            Salvar e criar ficha
          </button>
        ) : (
          ""
        )}
        {props.samePhone.length > 0 ? (
          <button class="btn btn-secondary" type="submit" name="mesmo_assim" value="1">
            Registrar mesmo assim
          </button>
        ) : (
          ""
        )}
      </div>
    </form>
  );
}
