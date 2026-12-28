import { FREE_TEXT_GUIDANCE } from "../contacts/model.js";
import {
  PARTNER_NAME_MAX,
  PARTNER_NOTES_MAX,
  type PartnerData,
  type PartnerErrors,
  type PartnerFields,
  type PartnerTarget,
  shareText,
} from "../partners/model.js";
import { CRECI_MAX, formatWhatsapp, phoneUrl } from "../site/settings.js";
import { CsrfField, FieldError, invalidAttrs } from "./forms.js";
import { Icon } from "./icons.js";
import type { Confirmation } from "./panel.js";

/** Bloco e formulário da parceria (#528). Só o painel usa: aqui há dados de terceiro. */

export const ERASE_PARTNER: Confirmation = {
  title: "Apagar a parceria?",
  text: "O nome, o CRECI, o telefone, o percentual e a observação do corretor parceiro somem agora e não voltam. O resto do registro não muda.",
  confirmLabel: "Apagar agora",
};

/** Quem vê a parceria, por registro. */
const AUDIENCE: Record<PartnerTarget["kind"], string> = {
  property: "Só vê quem pode ver os dados do proprietário deste imóvel.",
  contact: "Só vê quem pode ver este contato.",
  customer: "Só vê quem pode ver esta ficha.",
};

/** Bloco "Parceria" do imóvel, do contato e da ficha: o que está anotado e o botão de editar. */
export function PartnerSection({
  kind,
  url,
  partner,
}: {
  kind: PartnerTarget["kind"];
  /** Endereço do formulário. */
  url: string;
  partner: PartnerData | null;
}): JSX.Element {
  return (
    <section
      class={kind === "property" ? "box stack pn-sec" : "box stack lead-detail"}
      id="parceria"
      aria-labelledby="parceria-h"
    >
      <h2 id="parceria-h">Parceria</h2>
      {partner ? (
        <>
          <dl class="dl">
            <div>
              <dt>Corretor parceiro</dt>
              <dd safe>{partner.name}</dd>
            </div>
            {partner.creci ? (
              <div>
                <dt>CRECI</dt>
                <dd safe>{partner.creci}</dd>
              </div>
            ) : (
              ""
            )}
            {partner.phone ? (
              <div>
                <dt>Telefone</dt>
                <dd>
                  <a class="num" href={phoneUrl(partner.phone)} safe>
                    {formatWhatsapp(partner.phone)}
                  </a>
                </dd>
              </div>
            ) : (
              ""
            )}
            {partner.shareBp === null ? (
              ""
            ) : (
              <div>
                <dt>Parte do parceiro na comissão</dt>
                <dd class="num" safe>
                  {shareText(partner.shareBp)}
                </dd>
              </div>
            )}
          </dl>
          {partner.notes ? (
            <p class="pre" safe>
              {partner.notes}
            </p>
          ) : (
            ""
          )}
        </>
      ) : (
        <p class="t2">
          {kind === "property"
            ? "Vai dividir o negócio com outro corretor? Anote quem é e o que foi combinado."
            : "Outro corretor trouxe este cliente? Anote quem é e o que foi combinado."}
        </p>
      )}
      <p class="small t2" safe>
        {AUDIENCE[kind]}
      </p>
      <div class="row">
        <a class="btn btn-secondary btn-sm" href={url}>
          <Icon name={partner ? "edit" : "plus"} size={18} />
          {partner ? "Editar parceria" : "Anotar parceria"}
        </a>
      </div>
    </section>
  );
}

function PartnerInput({
  name,
  field,
  label,
  value,
  error,
  hint,
  ...input
}: {
  /** Nome do campo no envio. */
  name: string;
  field: keyof PartnerFields;
  label: string;
  value: string;
  error: string | undefined;
  hint?: string;
  type?: "text" | "tel";
  inputmode?: "tel" | "decimal";
  maxlength: number;
  required?: boolean;
}): JSX.Element {
  const id = `parceiro-${field}`;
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
        type={input.type ?? "text"}
        inputmode={input.inputmode}
        maxlength={String(input.maxlength)}
        required={input.required}
        autocomplete="off"
        value={value}
        {...invalidAttrs(`${id}-erro`, error)}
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

export function PartnerForm({
  action,
  csrf,
  values,
  errors,
}: {
  action: string;
  csrf: string;
  values: PartnerFields;
  errors: PartnerErrors;
}): JSX.Element {
  return (
    <section class="box visit-detail" aria-label="Parceria">
      <form class="stack visit-form" method="post" action={action} novalidate>
        <CsrfField token={csrf} />
        <PartnerInput
          name="nome"
          field="name"
          label="Nome do corretor parceiro"
          value={values.name}
          error={errors.name}
          maxlength={PARTNER_NAME_MAX}
          required
        />
        <PartnerInput
          name="creci"
          field="creci"
          label="CRECI (opcional)"
          value={values.creci}
          error={errors.creci}
          maxlength={CRECI_MAX}
        />
        <PartnerInput
          name="telefone"
          field="phone"
          label="Telefone com DDD (opcional)"
          value={values.phone}
          error={errors.phone}
          type="tel"
          inputmode="tel"
          maxlength={20}
        />
        <PartnerInput
          name="percentual"
          field="share"
          label="Percentual combinado (opcional)"
          value={values.share}
          error={errors.share}
          hint="A parte da comissão que fica com o parceiro, por exemplo 50 ou 33,5."
          inputmode="decimal"
          maxlength={7}
        />
        <div class="field">
          <label class="label" for="parceiro-notes">
            Observação (opcional)
          </label>
          <textarea
            class="textarea"
            id="parceiro-notes"
            name="observacao"
            rows="3"
            maxlength={String(PARTNER_NOTES_MAX)}
            aria-invalid={errors.notes ? "true" : undefined}
            aria-describedby={`parceiro-notes-dica${errors.notes ? " parceiro-notes-erro" : ""}`}
            safe
          >
            {values.notes}
          </textarea>
          <span class="hint" id="parceiro-notes-dica">
            {FREE_TEXT_GUIDANCE}
          </span>
          <FieldError id="parceiro-notes-erro" message={errors.notes} />
        </div>
        <button class="btn btn-primary" type="submit">
          Salvar parceria
        </button>
      </form>
    </section>
  );
}
