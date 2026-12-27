import type { FieldErrors, FormValues } from "../catalog/forms.js";
import type { NeighborhoodWithCity } from "../catalog/neighborhoods.js";
import { cityLabel } from "../catalog/places.js";
import {
  leadPurposeText,
  leadSizeText,
  leadTypeName,
  type OwnerLead,
} from "../contacts/owner-lead.js";
import { NeighborhoodSelect, PriceInput, PurposeRadios } from "./catalog.js";
import { CsrfField } from "./forms.js";

/**
 * Conferência do pedido do proprietário antes de criar o imóvel (#274):
 * finalidade, preço e bairro. O resto do pedido vai junto, sem perguntar.
 */
export function ConvertLeadForm({
  lead,
  url,
  csrf,
  values,
  errors,
  neighborhoods,
  createNeighborhoods,
}: {
  lead: OwnerLead;
  /** Endereço do contato. */
  url: string;
  csrf: string;
  values: FormValues;
  errors: FieldErrors;
  /** Bairros do município do pedido. */
  neighborhoods: readonly NeighborhoodWithCity[];
  createNeighborhoods: boolean;
}): JSX.Element {
  return (
    <form method="post" action={`${url}/converter`} class="box pn-form convert-lead">
      <CsrfField token={csrf} />
      <dl class="dl">
        <div>
          <dt>Pedido</dt>
          <dd safe>{leadPurposeText(lead.purpose)}</dd>
        </div>
        <div>
          <dt>Imóvel</dt>
          <dd safe>
            {[leadTypeName(lead.propertyType), leadSizeText(lead)].filter(Boolean).join(" · ")}
          </dd>
        </div>
        <div>
          <dt>Local informado</dt>
          <dd safe>{`${lead.neighborhood}, ${cityLabel(lead.city)}`}</dd>
        </div>
      </dl>
      <p class="small t2">
        O nome, o telefone, o e-mail e a mensagem vão para o cadastro do proprietário. O histórico
        do contato, com as notas e as tarefas, é apagado.
      </p>
      <PurposeRadios values={values} errors={errors} />
      <PriceInput
        values={values}
        errors={errors}
        label="Preço pretendido (R$)"
        hint="Por mês no aluguel; a menor diária na temporada. Em branco, você informa depois."
        required={false}
      />
      <NeighborhoodSelect
        values={values}
        errors={errors}
        places={{ neighborhoods, createNeighborhoods }}
      />
      {createNeighborhoods && values.newNeighborhood ? (
        <p class="small t2" safe>
          {`“${values.newNeighborhood}” ainda não está na lista de bairros. Se ficar no campo, será criado.`}
        </p>
      ) : (
        ""
      )}
      <p class="small t2">
        O nome, o telefone, o e-mail e a mensagem vão para a aba Proprietário, e o contato sai da
        lista.
      </p>
      <div class="row form-submit">
        <a class="btn btn-secondary" href={url}>
          Cancelar
        </a>
        <button type="submit" class="btn btn-primary">
          Criar rascunho
        </button>
      </div>
    </form>
  );
}
