import type { PropsWithChildren } from "@kitajs/html";
import type { FieldErrors, FormValues } from "../catalog/forms.js";
import {
  ATTRIBUTE_LABEL_MAX,
  ATTRIBUTE_TEXT_MAX,
  ATTRIBUTE_UNIT_MAX,
  attributeFieldName,
  DESCRIPTION_MAX,
  NEIGHBORHOOD_NAMES_LENGTH,
  NEIGHBORHOOD_NAMES_MAX,
  REFERENCE_MAX,
  SEO_DESCRIPTION_MAX,
  SEO_TITLE_MAX,
  TITLE_MAX,
} from "../catalog/forms.js";
import { parseMapLink } from "../catalog/map-link.js";
import {
  ATTRIBUTE_VALUE_TYPE_LABELS,
  ATTRIBUTE_VALUE_TYPES,
  type AttributeValueType,
  COMMON_CONDITIONS,
  CONDITION_LABELS,
  IPTU_PERIOD_LABELS,
  IPTU_PERIODS,
  LOCATION_PRECISION_LABELS,
  LOCATION_PRECISIONS,
  MAX_GUESTS,
  MAX_MIN_NIGHTS,
  OFFER_PURPOSE_LABELS,
  OFFER_PURPOSES,
  type OfferCondition,
  type OfferPurpose,
  PRICE_ON_REQUEST,
  PROPERTY_SUBTYPE_LABELS,
  PROPERTY_SUBTYPES,
  PROPERTY_TYPE_LABELS,
  PROPERTY_TYPES,
  type PublicLocation,
  parseCoordinate,
  RENT_CONDITIONS,
  SALE_CONDITIONS,
  SEASONAL_CONDITIONS,
  SEASONAL_LEGAL_NOTE,
  SEASONAL_RULES_MAX,
} from "../catalog/model.js";
import {
  NEIGHBORHOOD_DESCRIPTION_MAX,
  NEIGHBORHOOD_NAME_MAX,
  type NeighborhoodWithCity,
} from "../catalog/neighborhoods.js";
import { type City, cityLabel, type State } from "../catalog/places.js";

/** Características que o imóvel pode ter; campos vazios ficam de fora. */
export interface CharacteristicsData {
  bedrooms: number | null;
  bathrooms: number | null;
  parkingSpaces: number | null;
  builtArea: number | null;
  landArea: number | null;
}

const integer = new Intl.NumberFormat("pt-BR");
/** Área com até uma casa decimal: "1.200", "120,5". */
const area = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });
const plural = (value: number, one: string, many: string) =>
  `${integer.format(value)} ${value === 1 ? one : many}`;

/** Características com o ícone de cada uma, para os cartões. */
export function characteristicItems(
  item: CharacteristicsData,
): { icon: "bed" | "bath" | "car" | "area" | "land"; text: string }[] {
  const items: { icon: "bed" | "bath" | "car" | "area" | "land"; text: string }[] = [];
  if (item.bedrooms !== null)
    items.push({ icon: "bed", text: plural(item.bedrooms, "quarto", "quartos") });
  if (item.bathrooms !== null) {
    items.push({ icon: "bath", text: plural(item.bathrooms, "banheiro", "banheiros") });
  }
  if (item.parkingSpaces !== null) {
    items.push({ icon: "car", text: plural(item.parkingSpaces, "vaga", "vagas") });
  }
  if (item.builtArea !== null)
    items.push({ icon: "area", text: `${area.format(item.builtArea)} m²` });
  if (item.landArea !== null) {
    items.push({ icon: "land", text: `${area.format(item.landArea)} m² de terreno` });
  }
  return items;
}

/** "3 quartos · 2 banheiros · 1 vaga · 120 m² de área útil". */
export function characteristicsText(item: CharacteristicsData): string {
  const parts: string[] = [];
  if (item.bedrooms !== null) parts.push(plural(item.bedrooms, "quarto", "quartos"));
  if (item.bathrooms !== null) parts.push(plural(item.bathrooms, "banheiro", "banheiros"));
  if (item.parkingSpaces !== null) parts.push(plural(item.parkingSpaces, "vaga", "vagas"));
  if (item.builtArea !== null) parts.push(`${area.format(item.builtArea)} m² de área útil`);
  if (item.landArea !== null) parts.push(`${area.format(item.landArea)} m² de terreno`);
  return parts.join(" · ");
}

/**
 * "Centro, Porto Seguro – BA · Referência: perto da escola · CEP 45810-000";
 * vazio sem município. Sem a UF (município antigo ainda por confirmar, #163),
 * só o nome. O CEP só vem a partir da precisão "reference" (publicLocation).
 */
export function locationText(location: PublicLocation): string {
  if (!location.city) return "";
  const city = location.state ? `${location.city} – ${location.state}` : location.city;
  const place = location.neighborhood ? `${location.neighborhood}, ${city}` : city;
  const parts = [place];
  if (location.reference) parts.push(`Referência: ${location.reference}`);
  if (location.postalCode) parts.push(`CEP ${location.postalCode}`);
  return parts.join(" · ");
}

const MAP_WEB = "https://www.openstreetmap.org";

type MapPoint = { latitude: number | string; longitude: number | string };

/** Link `geo:` do ponto: abre o aplicativo de mapas do celular. */
export function pointGeoUrl(point: MapPoint): string {
  return `geo:${point.latitude},${point.longitude}`;
}

/**
 * Link web do ponto (mapa aberto, sem chave de API): funciona no navegador do
 * computador. Recebe só o ponto já cortado por `publicLocation`.
 */
export function pointMapUrl(point: MapPoint): string {
  const { latitude: lat, longitude: lon } = point;
  return `${MAP_WEB}/?mlat=${lat}&mlon=${lon}#map=17/${lat}/${lon}`;
}

/**
 * Localização autorizada para o anúncio: o texto e, se o corretor autorizou o
 * ponto, as coordenadas com um link web de mapas (abre no computador e no celular).
 */
export function LocationLine({ location }: { location: PublicLocation }): JSX.Element {
  const text = locationText(location);
  if (!text) return "";
  const point = location.point;
  return (
    <p>
      <span safe>{text}</span>
      {point ? (
        <>
          {" · "}
          <a href={pointMapUrl(point)} target="_blank" rel="noopener noreferrer" safe>
            {`Ponto no mapa: ${point.latitude}, ${point.longitude}`}
          </a>
        </>
      ) : (
        ""
      )}
    </p>
  );
}

/** Campo adicional para exibição: só o formato e a unidade importam. */
export interface AttributeDisplay {
  valueType: AttributeValueType;
  unit: string;
  value: string | number;
}

/** "300 m" num campo de número com unidade; o texto como foi digitado. */
export function attributeValueText(attribute: AttributeDisplay): string {
  if (attribute.valueType === "number" && typeof attribute.value === "number") {
    const number = integer.format(attribute.value);
    return attribute.unit ? `${number} ${attribute.unit}` : number;
  }
  return String(attribute.value);
}

/** Mensagem de erro de um campo, ligada a ele por aria-describedby. */
export function FieldError({ name, errors }: { name: string; errors: FieldErrors }): JSX.Element {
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
  placeholder?: string;
  inputmode?: "numeric" | "decimal" | "url" | undefined;
  required?: boolean;
  maxlength?: number;
  type?: "url" | undefined;
};

function Input({
  name,
  label,
  values,
  errors,
  hint,
  placeholder,
  inputmode,
  required,
  maxlength,
  type,
}: InputProps): JSX.Element {
  return (
    <p>
      <label>
        <span safe>{label}</span>{" "}
        <input
          name={name}
          type={type}
          value={values[name] ?? ""}
          inputmode={inputmode}
          placeholder={placeholder}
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

const PRECISION_OPTIONS: Options = LOCATION_PRECISIONS.map((value) => ({
  value,
  label: LOCATION_PRECISION_LABELS[value],
}));

const TYPE_OPTIONS: Options = PROPERTY_TYPES.map((value) => ({
  value,
  label: PROPERTY_TYPE_LABELS[value],
}));

/**
 * Listas do formulário (#163): as UFs e os municípios da UF escolhida em
 * `values.state` (vazia sem UF). `neighborhoods` é a lista de bairros do dono
 * (#176), de todos os municípios; o formulário de bairro não a usa.
 */
export interface PlaceOptions {
  states: readonly State[];
  cities: readonly City[];
  neighborhoods?: readonly NeighborhoodWithCity[];
  /** A pessoa pode criar o bairro que falta (canCreateNeighborhoods)? Ausente: o campo não fala disso. */
  createNeighborhoods?: boolean;
}

/** Venda, aluguel ou temporada (#241), numa faixa de opções. */
export function PurposeRadios({
  values,
  errors,
  required = false,
}: {
  values: FormValues;
  errors: FieldErrors;
  required?: boolean;
}): JSX.Element {
  return (
    <>
      <div
        class="seg"
        role="radiogroup"
        aria-label="Finalidade"
        aria-describedby={errors.purpose ? "erro-purpose" : undefined}
      >
        {OFFER_PURPOSES.map((purpose) => (
          <label class="seg-opt">
            <input
              type="radio"
              name="purpose"
              value={purpose}
              required={required}
              checked={values.purpose === purpose}
            />
            <span safe>{OFFER_PURPOSE_LABELS[purpose]}</span>
          </label>
        ))}
      </div>
      <FieldError name="purpose" errors={errors} />
    </>
  );
}

/** Rascunho do imóvel (#253): os 7 campos do cadastro; o resto se completa nas abas. */
export function DraftFields({
  values,
  errors,
  places,
}: {
  values: FormValues;
  errors: FieldErrors;
  places: PlaceOptions;
}): JSX.Element {
  return (
    <>
      <PurposeRadios values={values} errors={errors} required />
      <div class="draft-row">
        <Select name="type" label="Tipo" options={TYPE_OPTIONS} values={values} errors={errors} />
        <Input
          name="price"
          label="Preço (R$)"
          values={values}
          errors={errors}
          required
          inputmode="decimal"
          maxlength={30}
          hint="Por mês no aluguel; a menor diária na temporada"
        />
      </div>
      <Input
        name="title"
        label="Título do anúncio"
        values={values}
        errors={errors}
        required
        maxlength={TITLE_MAX}
      />
      <div class="draft-row">
        <CityFields values={values} errors={errors} places={places} />
        <NeighborhoodSelect values={values} errors={errors} places={places} />
      </div>
    </>
  );
}

/** Algum dos campos voltou com erro ou tem valor? Decide se um bloco recolhido abre. */
const filled = (source: FormValues | FieldErrors, names: readonly string[]) =>
  names.some((name) => Boolean(source[name]));

/** Aba Dados: tipo, título, descrição, características e, recolhido, o texto para o Google. */
export function DetailsFields({
  values,
  errors,
  children,
}: PropsWithChildren<{ values: FormValues; errors: FieldErrors }>): JSX.Element {
  const count = { values, errors, inputmode: "numeric" as const, maxlength: 2 };
  const areaField = {
    values,
    errors,
    inputmode: "decimal" as const,
    maxlength: 13,
    hint: "em m², ex.: 120,5",
  };
  return (
    <>
      <div class="form-grid two">
        <Select name="type" label="Tipo" options={TYPE_OPTIONS} values={values} errors={errors} />
        <SubtypeSelect values={values} errors={errors} />
      </div>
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
        <div class="field-row">
          <Input name="bedrooms" label="Quartos" {...count} />
          <Input name="bathrooms" label="Banheiros" {...count} />
          <Input name="parkingSpaces" label="Vagas de garagem" {...count} />
          <Input name="builtArea" label="Área útil" {...areaField} />
          <Input name="landArea" label="Área do terreno" {...areaField} />
        </div>
      </fieldset>
      {children}
      <details class="fold" open={filled(errors, ["seoTitle", "seoDescription"])}>
        <summary>Aparecer no Google (opcional)</summary>
        <div class="stack">
          <Input
            name="seoTitle"
            label="Título nos resultados de busca"
            values={values}
            errors={errors}
            maxlength={SEO_TITLE_MAX}
            hint="Em branco: o site usa o título, o preço e o nome do site."
          />
          <Input
            name="seoDescription"
            label="Descrição nos resultados de busca"
            values={values}
            errors={errors}
            maxlength={SEO_DESCRIPTION_MAX}
            hint="Em branco: o site resume o tipo, o preço, as características e o local."
          />
        </div>
      </details>
    </>
  );
}

/** Links de vídeo e de tour 360° (#173): o corretor só cola o endereço. */
export function MediaFields({
  values,
  errors,
}: {
  values: FormValues;
  errors: FieldErrors;
}): JSX.Element {
  const link = { values, errors, type: "url" as const, inputmode: "url" as const, maxlength: 500 };
  return (
    <>
      <p class="small t2">
        Cole só o link: o vídeo fica no serviço de origem, não na hospedagem do site. YouTube e
        Vimeo (vídeo), Matterport e Kuula (tour) aparecem dentro do anúncio; qualquer outro link
        vira um botão que abre fora do site.
      </p>
      <Input
        name="videoUrl"
        label="Link do vídeo"
        {...link}
        hint="Ex.: https://www.youtube.com/watch?v=..."
      />
      <Input
        name="tourUrl"
        label="Link do tour 360°"
        {...link}
        hint="Ex.: https://my.matterport.com/show/?m=..."
      />
    </>
  );
}

/** O ponto que será salvo, em texto, para o corretor conferir antes e depois. */
function FormPoint({ values }: { values: FormValues }): JSX.Element {
  const link = values.mapLink?.trim() ? parseMapLink(values.mapLink) : undefined;
  const latitude = link?.ok ? link.latitude : parseCoordinate(values.latitude ?? "", 90);
  const longitude = link?.ok ? link.longitude : parseCoordinate(values.longitude ?? "", 180);
  const point = latitude !== null && longitude !== null ? { latitude, longitude } : undefined;
  return (
    <p data-map-point hidden={!point}>
      <span>{point ? `Ponto informado: ${latitude}, ${longitude}` : ""}</span>
      {" · "}
      <a href={point ? pointMapUrl(point) : MAP_WEB} target="_blank" rel="noopener noreferrer">
        Conferir no mapa
      </a>
    </p>
  );
}

/** Aba Localização: onde fica o imóvel e o que o anúncio pode mostrar. */
export function LocationFields({
  values,
  errors,
  places,
}: {
  values: FormValues;
  errors: FieldErrors;
  places: PlaceOptions;
}): JSX.Element {
  const coordinate = { values, errors, maxlength: 12 };
  return (
    <>
      <CityFields values={values} errors={errors} places={places} />
      <NeighborhoodSelect values={values} errors={errors} places={places} />
      <div class="form-grid two">
        <Input
          name="reference"
          label="Referência"
          values={values}
          errors={errors}
          maxlength={REFERENCE_MAX}
          hint="Opcional. Rua, número ou ponto conhecido"
        />
        <Input
          name="postalCode"
          label="CEP"
          values={values}
          errors={errors}
          inputmode="numeric"
          maxlength={10}
          hint="Opcional, exigido pelos portais. Eles mostram só o bairro; o site mostra o CEP a partir da referência."
        />
      </div>
      <Select
        name="locationPrecision"
        label="O anúncio mostra"
        options={PRECISION_OPTIONS}
        values={values}
        errors={errors}
      />
      <p>
        <small>
          O site mostra só o que você escolher aqui. Os demais dados ficam guardados no painel.
        </small>
      </p>
      <Input
        name="mapLink"
        label="Cole o link do mapa (opcional)"
        values={values}
        errors={errors}
        inputmode="url"
        hint="Marque o imóvel no seu aplicativo de mapas e cole aqui o link ou o endereço geo:"
      />
      <FormPoint values={values} />
      {/* assets/localizacao.js mostra o botão; sem ele, ficam o link e os campos. */}
      <p data-locate hidden>
        <button type="button" class="btn">
          Usar onde estou
        </button>{" "}
        <small role="status" />
      </p>
      <details class="fold" open={filled(errors, ["latitude", "longitude"])}>
        <summary>Digitar latitude e longitude</summary>
        <div class="form-grid two">
          <Input
            name="latitude"
            label="Latitude"
            {...coordinate}
            hint="Em graus decimais, como -12,3456"
          />
          <Input
            name="longitude"
            label="Longitude"
            {...coordinate}
            hint="Em graus decimais, como -45,6789"
          />
        </div>
      </details>
    </>
  );
}

/**
 * Subtipo (#174), agrupado por tipo, para funcionar sem JavaScript; o servidor
 * confere que o escolhido é do tipo do imóvel. Em branco vale o padrão do tipo.
 */
function SubtypeSelect({
  values,
  errors,
}: {
  values: FormValues;
  errors: FieldErrors;
}): JSX.Element {
  const selected = values.subtype ?? "";
  return (
    <p>
      <label>
        Subtipo{" "}
        <select
          name="subtype"
          aria-invalid={errors.subtype ? "true" : undefined}
          aria-describedby={errors.subtype ? "erro-subtype" : undefined}
        >
          <option value="">Não especificar</option>
          {PROPERTY_TYPES.map((type) => (
            <optgroup label={PROPERTY_TYPE_LABELS[type]}>
              {PROPERTY_SUBTYPES[type].map((subtype) => (
                <option value={subtype} selected={selected === subtype} safe>
                  {PROPERTY_SUBTYPE_LABELS[subtype]}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>{" "}
      <small>
        Opcional. Classifica o anúncio nos portais. Escolha um do tipo do imóvel; o tipo Comercial
        precisa de um para ir aos portais.
      </small>{" "}
      <FieldError name="subtype" errors={errors} />
    </p>
  );
}

/**
 * Bairro da lista do dono (#176), agrupado por município. A lista tem os
 * bairros de todos os municípios, para funcionar sem JavaScript; o servidor
 * confere que o escolhido é do município. Com assets/municipios.js, vira um
 * campo com busca, só com os do município, e quem pode criar bairros escreve
 * nele o que falta (#274). `values.legacyNeighborhood` traz o texto digitado
 * antes da lista, se o imóvel ainda o tiver.
 */
export function NeighborhoodSelect({
  values,
  errors,
  places,
  label = "Bairro (opcional)",
  empty = "Sem bairro",
  placeholder,
}: {
  values: FormValues;
  errors: FieldErrors;
  places: Pick<PlaceOptions, "neighborhoods" | "createNeighborhoods">;
  label?: string;
  /** Opção sem bairro. */
  empty?: string;
  /** Texto do campo vazio, com JavaScript. */
  placeholder?: string;
}): JSX.Element {
  const groups = new Map<string, NeighborhoodWithCity[]>();
  for (const item of places.neighborhoods ?? []) {
    const city = cityLabel(item.city);
    groups.set(city, [...(groups.get(city) ?? []), item]);
  }
  const selected = values.neighborhoodId ?? "";
  const create = places.createNeighborhoods;
  return (
    <div class="stack neighborhood-field">
      <label>
        <span safe>{label}</span>{" "}
        <select
          name="neighborhoodId"
          data-neighborhoods
          data-placeholder={placeholder ?? (create ? "Escolha ou escreva o nome" : undefined)}
          aria-invalid={errors.neighborhoodId ? "true" : undefined}
          aria-describedby={errors.neighborhoodId ? "erro-neighborhoodId" : undefined}
        >
          <option value="" safe>
            {empty}
          </option>
          {[...groups].map(([city, items]) => (
            <optgroup label={city}>
              {items.map((item) => (
                <option
                  value={item.id}
                  selected={selected === item.id}
                  data-city={String(item.cityCode)}
                  safe
                >
                  {item.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      {create ? (
        <details class="fold" data-no-script open={Boolean(values.newNeighborhood)}>
          <summary>Não está na lista? Escreva o bairro</summary>
          <input
            name="newNeighborhood"
            value={values.newNeighborhood ?? ""}
            maxlength={NEIGHBORHOOD_NAME_MAX}
            aria-label="Nome do bairro"
            data-new-neighborhood
          />
        </details>
      ) : create === false ? (
        <small>Não está na lista? Deixe em branco e avise o dono.</small>
      ) : (
        ""
      )}
      {values.legacyNeighborhood ? (
        <small safe>{`Bairro informado antes da lista: ${values.legacyNeighborhood}.`}</small>
      ) : (
        ""
      )}
      <FieldError name="neighborhoodId" errors={errors} />
    </div>
  );
}

/**
 * UF e município da lista do IBGE (#163). Sem JavaScript, o botão "Atualizar
 * municípios" envia o formulário só para trocar a lista pela da UF escolhida;
 * com assets/municipios.js, a lista muda ao escolher a UF, e o município vira um
 * campo que filtra a lista ao digitar. O valor gravado é sempre o código do município.
 */
export function CityFields({
  values,
  errors,
  places,
}: {
  values: FormValues;
  errors: FieldErrors;
  places: PlaceOptions;
}): JSX.Element {
  const state = values.state ?? "";
  const stateOptions = places.states.map((option) => ({
    value: option.code,
    label: `${option.name} (${option.code})`,
  }));
  return (
    <div class="city-picker" data-city-picker data-cities-url="/painel/imoveis/municipios">
      <p>
        {/* Botão padrão do formulário: o Enter num campo aciona o primeiro botão de
            envio, e esse não pode ser "Atualizar municípios" (não salvaria nada). */}
        <button type="submit" class="sr-only" tabindex={-1}>
          Salvar
        </button>
        <label>
          UF{" "}
          <select
            name="state"
            required
            data-city-state
            aria-invalid={errors.state ? "true" : undefined}
            aria-describedby={errors.state ? "erro-state" : undefined}
          >
            <option value="">Escolha…</option>
            {stateOptions.map((option) => (
              <option value={option.value} selected={state === option.value} safe>
                {option.label}
              </option>
            ))}
          </select>
        </label>{" "}
        <button
          type="submit"
          name="acao"
          value="municipios"
          formnovalidate
          class="btn btn-secondary btn-sm"
          data-city-refresh
        >
          Atualizar municípios
        </button>{" "}
        <FieldError name="state" errors={errors} />
      </p>
      <p>
        <label>
          Município{" "}
          <select
            name="cityCode"
            required
            data-city-select
            aria-invalid={errors.cityCode ? "true" : undefined}
            aria-describedby={errors.cityCode ? "erro-cityCode" : undefined}
          >
            <option value="">
              {places.cities.length > 0 ? "Escolha…" : "Escolha a UF primeiro"}
            </option>
            {places.cities.map((city) => (
              <option
                value={String(city.ibgeCode)}
                selected={values.cityCode === String(city.ibgeCode)}
                safe
              >
                {city.name}
              </option>
            ))}
          </select>
        </label>{" "}
        <FieldError name="cityCode" errors={errors} />
      </p>
      <p class="hint" data-city-hint>
        Sem a lista certa? Escolha a UF e toque em Atualizar municípios.
      </p>
    </div>
  );
}

const CONDITION_GROUPS: {
  purpose: OfferPurpose;
  legend: string;
  names: readonly OfferCondition[];
}[] = [
  { purpose: "sale", legend: "Condições da venda", names: SALE_CONDITIONS },
  { purpose: "rent", legend: "Condições do aluguel", names: RENT_CONDITIONS },
  { purpose: "seasonal", legend: "Condições da temporada", names: SEASONAL_CONDITIONS },
];

/**
 * Hospedagem da temporada (#241): hóspedes (obrigatório), mínimo de noites,
 * taxa de limpeza e "Valores e regras", com o lembrete da lei. Sem datas: o
 * site não controla calendário, reservas nem pagamento.
 */
function SeasonalFields({
  values,
  errors,
}: {
  values: FormValues;
  errors: FieldErrors;
}): JSX.Element {
  return (
    <fieldset data-seasonal>
      <legend>Hospedagem</legend>
      <p class="small t2">{SEASONAL_LEGAL_NOTE}</p>
      <div class="field-row field-row-wide">
        <Input
          name="maxGuests"
          label="Máximo de hóspedes"
          values={values}
          errors={errors}
          required
          inputmode="numeric"
          maxlength={2}
          hint={`De 1 a ${MAX_GUESTS}`}
        />
        <Input
          name="minNights"
          label="Mínimo de noites (opcional)"
          values={values}
          errors={errors}
          inputmode="numeric"
          maxlength={2}
          hint={`Até ${MAX_MIN_NIGHTS}`}
        />
        <Input
          name="cleaningFee"
          label="Taxa de limpeza (R$, opcional)"
          values={values}
          errors={errors}
          inputmode="decimal"
          maxlength={30}
        />
      </div>
      <p>
        <label>
          Valores e regras (opcional){" "}
          <textarea
            name="seasonalRules"
            rows="5"
            maxlength={SEASONAL_RULES_MAX}
            aria-invalid={errors.seasonalRules ? "true" : undefined}
            aria-describedby={errors.seasonalRules ? "erro-seasonalRules" : undefined}
            safe
          >
            {values.seasonalRules ?? ""}
          </textarea>
        </label>{" "}
        <small>
          Alta temporada, feriados, horários de entrada e saída e regras da casa. As datas são
          combinadas com quem procura, fora do site.
        </small>{" "}
        <FieldError name="seasonalRules" errors={errors} />
      </p>
    </fieldset>
  );
}

/**
 * Custos mensais (condomínio e IPTU) e condições da oferta (#153), todos
 * opcionais. `purposes` diz quais grupos de condições mostrar. A temporada
 * (#241) troca os custos mensais e a documentação pela hospedagem.
 */
export function TermsFields({
  values,
  errors,
  purposes,
}: {
  values: FormValues;
  errors: FieldErrors;
  purposes: readonly OfferPurpose[];
}): JSX.Element {
  const checkbox = (name: OfferCondition) => (
    <label class="check">
      <input type="checkbox" name={name} value="1" checked={values[name] === "1"} />{" "}
      <span safe>{CONDITION_LABELS[name]}</span>
    </label>
  );
  const monthly = purposes.some((purpose) => purpose !== "seasonal");
  return (
    <>
      {purposes.includes("seasonal") ? <SeasonalFields values={values} errors={errors} /> : ""}
      {monthly ? (
        <fieldset>
          <legend>Custos (opcional)</legend>
          <div class="field-row field-row-wide">
            <Input
              name="condoFee"
              label="Condomínio por mês (R$)"
              values={values}
              errors={errors}
              inputmode="decimal"
              maxlength={30}
              hint="Em branco se não houver ou não souber"
            />
            <Input
              name="iptu"
              label="IPTU (R$)"
              values={values}
              errors={errors}
              inputmode="decimal"
              maxlength={30}
            />
            <p>
              <label>
                IPTU informado{" "}
                <select
                  name="iptuPeriod"
                  aria-invalid={errors.iptuPeriod ? "true" : undefined}
                  aria-describedby={errors.iptuPeriod ? "erro-iptuPeriod" : undefined}
                >
                  {IPTU_PERIODS.map((period) => (
                    <option
                      value={period}
                      selected={(values.iptuPeriod || "month") === period}
                      safe
                    >
                      {IPTU_PERIOD_LABELS[period]}
                    </option>
                  ))}
                </select>
              </label>{" "}
              <small>O anúncio sempre mostra o IPTU por mês.</small>{" "}
              <FieldError name="iptuPeriod" errors={errors} />
            </p>
          </div>
        </fieldset>
      ) : (
        ""
      )}
      {CONDITION_GROUPS.filter((group) => purposes.includes(group.purpose)).map((group) => (
        <fieldset>
          <legend safe>{group.legend}</legend>
          <div class="field-row field-row-wide">{group.names.map(checkbox)}</div>
        </fieldset>
      ))}
      {monthly ? (
        <fieldset>
          <legend>Documentação</legend>
          {COMMON_CONDITIONS.map(checkbox)}
        </fieldset>
      ) : (
        ""
      )}
    </>
  );
}

export function PriceInput({
  values,
  errors,
  label = "Preço (R$)",
  hint = "Valor total na venda; valor mensal no aluguel; a menor diária na temporada",
  required = true,
}: {
  values: FormValues;
  errors: FieldErrors;
  label?: string;
  hint?: string;
  required?: boolean;
}): JSX.Element {
  return (
    <Input
      name="price"
      label={label}
      values={values}
      errors={errors}
      required={required}
      inputmode="decimal"
      maxlength={30}
      hint={hint}
    />
  );
}

/** "Não mostrar o preço" (#526): o valor continua obrigatório e fica só no painel. */
export function HidePriceField({ values }: { values: FormValues }): JSX.Element {
  return (
    <div class="field">
      <label class="check">
        <input
          type="checkbox"
          name="hidePrice"
          value="1"
          checked={values.hidePrice === "1"}
          aria-describedby="dica-hidePrice"
        />{" "}
        <span>Não mostrar o preço</span>
      </label>
      <small id="dica-hidePrice">
        O site e a divulgação dizem “{PRICE_ON_REQUEST}”, e o valor fica só no painel. A oferta sai
        da busca por faixa de preço e não vai a portais nem a marketplaces. Confira se o título, a
        descrição e os textos do Google não citam o valor.
      </small>
    </div>
  );
}

/** Campo adicional de um imóvel, como o formulário precisa. */
export interface AttributeFieldData {
  id: string;
  label: string;
  valueType: AttributeValueType;
  unit: string;
  isPublic: boolean;
}

/** Um campo por atributo do tipo do imóvel, com o nome campo_<id>. */
export function AttributeValueFields({
  attributes,
  values,
  errors,
}: {
  attributes: readonly AttributeFieldData[];
  values: FormValues;
  errors: FieldErrors;
}): JSX.Element {
  return (
    <>
      {attributes.map((attribute) => {
        const isNumber = attribute.valueType === "number";
        const unit = isNumber && attribute.unit ? ` (${attribute.unit})` : "";
        return (
          <Input
            name={attributeFieldName(attribute.id)}
            label={`${attribute.label}${unit}`}
            values={values}
            errors={errors}
            inputmode={isNumber ? "numeric" : undefined}
            maxlength={isNumber ? 11 : ATTRIBUTE_TEXT_MAX}
            hint={attribute.isPublic ? "Aparece no site" : "Só no painel"}
          />
        );
      })}
    </>
  );
}

/** Checkbox "Mostrar no site" de um campo adicional; desmarcado por padrão. */
function PublicCheckbox({ values }: { values: FormValues }): JSX.Element {
  return (
    <p>
      <label>
        <input type="checkbox" name="isPublic" value="1" checked={values.isPublic === "1"} />{" "}
        Mostrar no site, nos anúncios publicados
      </label>
    </p>
  );
}

const VALUE_TYPE_OPTIONS: Options = ATTRIBUTE_VALUE_TYPES.map((value) => ({
  value,
  label: ATTRIBUTE_VALUE_TYPE_LABELS[value],
}));

/** Formulário de um campo adicional novo: tipo do imóvel e formato só aqui. */
export function NewAttributeFields({
  values,
  errors,
}: {
  values: FormValues;
  errors: FieldErrors;
}): JSX.Element {
  return (
    <>
      <Select
        name="propertyType"
        label="Tipo do imóvel"
        options={TYPE_OPTIONS}
        values={values}
        errors={errors}
      />
      <Input
        name="label"
        label="Nome do campo"
        values={values}
        errors={errors}
        required
        maxlength={ATTRIBUTE_LABEL_MAX}
        hint="Ex.: Distância da praia, Topografia, Onde ficam as chaves"
      />
      <div class="draft-row">
        <Select
          name="valueType"
          label="Formato"
          options={VALUE_TYPE_OPTIONS}
          values={values}
          errors={errors}
        />
        <div class="attribute-unit">
          <Input
            name="unit"
            label="Unidade (opcional)"
            values={values}
            errors={errors}
            maxlength={ATTRIBUTE_UNIT_MAX}
            placeholder="m, km, sacas"
          />
        </div>
      </div>
      <PublicCheckbox values={values} />
    </>
  );
}

/** Edição de um campo existente: nome, unidade (se número) e exibição no site. */
export function AttributeFields({
  valueType,
  values,
  errors,
}: {
  valueType: AttributeValueType;
  values: FormValues;
  errors: FieldErrors;
}): JSX.Element {
  return (
    <>
      <Input
        name="label"
        label="Nome do campo"
        values={values}
        errors={errors}
        required
        maxlength={ATTRIBUTE_LABEL_MAX}
      />
      {valueType === "number" ? (
        <Input
          name="unit"
          label="Unidade (opcional)"
          values={values}
          errors={errors}
          maxlength={ATTRIBUTE_UNIT_MAX}
          placeholder="m, km, sacas"
        />
      ) : (
        ""
      )}
      <PublicCheckbox values={values} />
    </>
  );
}

/** Nomes dos bairros novos, um por linha (#274). */
export function NeighborhoodNamesField({
  values,
  errors,
}: {
  values: FormValues;
  errors: FieldErrors;
}): JSX.Element {
  return (
    <p>
      <label>
        Nomes dos bairros, um por linha{" "}
        <textarea
          name="names"
          rows="8"
          required
          maxlength={NEIGHBORHOOD_NAMES_LENGTH}
          aria-invalid={errors.names ? "true" : undefined}
          aria-describedby={errors.names ? "erro-names" : undefined}
          safe
        >
          {values.names ?? ""}
        </textarea>
      </label>{" "}
      <small>Dá para colar a lista da cidade, até {NEIGHBORHOOD_NAMES_MAX} nomes por vez.</small>{" "}
      <FieldError name="names" errors={errors} />
    </p>
  );
}

/** Nome e texto de um bairro da lista (#176), na página dele. */
export function NeighborhoodFields({
  values,
  errors,
}: {
  values: FormValues;
  errors: FieldErrors;
}): JSX.Element {
  return (
    <>
      <Input
        name="name"
        label="Nome"
        values={values}
        errors={errors}
        required
        maxlength={NEIGHBORHOOD_NAME_MAX}
      />
      <p>
        <label>
          Texto da página no site (opcional){" "}
          <textarea
            name="description"
            rows="4"
            maxlength={NEIGHBORHOOD_DESCRIPTION_MAX}
            aria-invalid={errors.description ? "true" : undefined}
            aria-describedby={errors.description ? "erro-description" : undefined}
            safe
          >
            {values.description ?? ""}
          </textarea>
        </label>{" "}
        <small>Como é a vizinhança e o que há por perto.</small>{" "}
        <FieldError name="description" errors={errors} />
      </p>
    </>
  );
}
