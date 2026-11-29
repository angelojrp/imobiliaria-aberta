import type { FieldErrors, FormValues } from "../catalog/forms.js";
import { DESCRIPTION_MAX, TITLE_MAX } from "../catalog/forms.js";
import {
  OFFER_PURPOSE_LABELS,
  OFFER_PURPOSES,
  PROPERTY_TYPE_LABELS,
  PROPERTY_TYPES,
} from "../catalog/model.js";

/** Características que o imóvel pode ter; campos vazios ficam de fora. */
export interface CharacteristicsData {
  bedrooms: number | null;
  bathrooms: number | null;
  parkingSpaces: number | null;
  builtArea: number | null;
  landArea: number | null;
}

const integer = new Intl.NumberFormat("pt-BR");
const plural = (value: number, one: string, many: string) =>
  `${integer.format(value)} ${value === 1 ? one : many}`;

/** "3 quartos · 2 banheiros · 1 vaga · 120 m² de área útil". */
export function characteristicsText(item: CharacteristicsData): string {
  const parts: string[] = [];
  if (item.bedrooms !== null) parts.push(plural(item.bedrooms, "quarto", "quartos"));
  if (item.bathrooms !== null) parts.push(plural(item.bathrooms, "banheiro", "banheiros"));
  if (item.parkingSpaces !== null) parts.push(plural(item.parkingSpaces, "vaga", "vagas"));
  if (item.builtArea !== null) parts.push(`${integer.format(item.builtArea)} m² de área útil`);
  if (item.landArea !== null) parts.push(`${integer.format(item.landArea)} m² de terreno`);
  return parts.join(" · ");
}

/** Mensagem de erro de um campo, ligada a ele por aria-describedby. */
function FieldError({ name, errors }: { name: string; errors: FieldErrors }): JSX.Element {
  const message = errors[name];
  if (!message) return "";
  return (
    <span id={`erro-${name}`} class="field-error" safe>
      {message}
    </span>
  );
}

type InputProps = {
  name: string;
  label: string;
  values: FormValues;
  errors: FieldErrors;
  hint?: string;
  inputmode?: "numeric" | "decimal";
  required?: boolean;
  maxlength?: number;
};

function Input({
  name,
  label,
  values,
  errors,
  hint,
  inputmode,
  required,
  maxlength,
}: InputProps): JSX.Element {
  return (
    <p>
      <label>
        <span safe>{label}</span>{" "}
        <input
          name={name}
          value={values[name] ?? ""}
          inputmode={inputmode}
          required={required}
          maxlength={maxlength}
          aria-invalid={errors[name] ? "true" : undefined}
          aria-describedby={errors[name] ? `erro-${name}` : undefined}
        />
      </label>
      {hint ? <small safe> {hint}</small> : ""} <FieldError name={name} errors={errors} />
    </p>
  );
}

type Options = { value: string; label: string }[];

function Select({
  name,
  label,
  options,
  values,
  errors,
}: {
  name: string;
  label: string;
  options: Options;
  values: FormValues;
  errors: FieldErrors;
}): JSX.Element {
  return (
    <p>
      <label>
        <span safe>{label}</span>{" "}
        <select
          name={name}
          required
          aria-invalid={errors[name] ? "true" : undefined}
          aria-describedby={errors[name] ? `erro-${name}` : undefined}
        >
          <option value="">Escolha…</option>
          {options.map((option) => (
            <option value={option.value} selected={values[name] === option.value} safe>
              {option.label}
            </option>
          ))}
        </select>
      </label>{" "}
      <FieldError name={name} errors={errors} />
    </p>
  );
}

const TYPE_OPTIONS: Options = PROPERTY_TYPES.map((value) => ({
  value,
  label: PROPERTY_TYPE_LABELS[value],
}));

/** Campos do imóvel, comuns ao cadastro e à edição. */
export function PropertyFields({
  values,
  errors,
}: {
  values: FormValues;
  errors: FieldErrors;
}): JSX.Element {
  const count = { values, errors, inputmode: "numeric" as const, maxlength: 2 };
  const area = { values, errors, inputmode: "numeric" as const, maxlength: 11, hint: "em m²" };
  return (
    <>
      <Select name="type" label="Tipo" options={TYPE_OPTIONS} values={values} errors={errors} />
      <Input
        name="title"
        label="Título do anúncio"
        values={values}
        errors={errors}
        required
        maxlength={TITLE_MAX}
        hint="Ex.: Casa com 3 quartos perto da praia"
      />
      <p>
        <label>
          Descrição{" "}
          <textarea
            name="description"
            rows="6"
            maxlength={DESCRIPTION_MAX}
            aria-invalid={errors.description ? "true" : undefined}
            aria-describedby={errors.description ? "erro-description" : undefined}
            safe
          >
            {values.description ?? ""}
          </textarea>
        </label>{" "}
        <FieldError name="description" errors={errors} />
      </p>
      <fieldset>
        <legend>Características (deixe em branco o que não se aplica)</legend>
        <Input name="bedrooms" label="Quartos" {...count} />
        <Input name="bathrooms" label="Banheiros" {...count} />
        <Input name="parkingSpaces" label="Vagas de garagem" {...count} />
        <Input name="builtArea" label="Área útil" {...area} />
        <Input name="landArea" label="Área do terreno" {...area} />
      </fieldset>
    </>
  );
}

/** Finalidade e preço de uma oferta nova. */
export function OfferFields({
  values,
  errors,
  purposes = OFFER_PURPOSES,
}: {
  values: FormValues;
  errors: FieldErrors;
  purposes?: readonly (typeof OFFER_PURPOSES)[number][];
}): JSX.Element {
  const options = purposes.map((value) => ({ value, label: OFFER_PURPOSE_LABELS[value] }));
  return (
    <>
      <Select name="purpose" label="Finalidade" options={options} values={values} errors={errors} />
      <PriceInput values={values} errors={errors} />
    </>
  );
}

export function PriceInput({
  values,
  errors,
}: {
  values: FormValues;
  errors: FieldErrors;
}): JSX.Element {
  return (
    <Input
      name="price"
      label="Preço (R$)"
      values={values}
      errors={errors}
      required
      inputmode="decimal"
      maxlength={30}
      hint="Valor total na venda; valor mensal no aluguel"
    />
  );
}
