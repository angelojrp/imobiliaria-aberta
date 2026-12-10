import { Type } from "typebox";
import type { FieldErrors, FormValues, ParseResult } from "../catalog/forms.js";
import {
  formatPriceInput,
  isOfferPurpose,
  isPropertyType,
  type OfferPurpose,
  type PropertyType,
  parsePriceCents,
} from "../catalog/model.js";
import type { Neighborhood } from "../catalog/neighborhoods.js";
import type { City } from "../catalog/places.js";
import {
  DEMAND_CLIENT_CONTACT_MAX,
  DEMAND_CLIENT_NAME_MAX,
  DEMAND_NOTES_MAX,
  type Demand,
  type DemandVisibility,
  isDemandVisibility,
} from "./model.js";

/**
 * Formulário da demanda (#28). O schema só limita o formato; as regras ficam em
 * parseDemand, com mensagens fixas por campo, como no catálogo.
 */

const text = (maxLength: number) => Type.Optional(Type.String({ maxLength }));

/** Campos lidos do formulário da demanda. */
export const DEMAND_FIELDS = [
  "purpose",
  "propertyType",
  "state",
  "cityCode",
  "neighborhoodId",
  "minPrice",
  "maxPrice",
  "clientName",
  "clientContact",
  "notes",
  "visibility",
] as const;

export const DemandBody = Type.Object(
  {
    _csrf: text(200),
    acao: Type.Optional(Type.Literal("municipios")),
    purpose: text(20),
    propertyType: text(20),
    state: text(10),
    cityCode: text(20),
    neighborhoodId: text(60),
    minPrice: text(30),
    maxPrice: text(30),
    clientName: text(DEMAND_CLIENT_NAME_MAX * 2),
    clientContact: text(DEMAND_CLIENT_CONTACT_MAX * 2),
    notes: text(DEMAND_NOTES_MAX * 2),
    visibility: text(20),
  },
  { additionalProperties: false },
);

/** Demanda pronta para gravar. */
export interface DemandInput {
  purpose: OfferPurpose;
  propertyType: PropertyType | null;
  cityCode: number;
  neighborhoodId: string | null;
  minPriceCents: number | null;
  maxPriceCents: number | null;
  clientName: string;
  clientContact: string;
  notes: string;
  visibility: DemandVisibility;
}

const oneLine = (raw: string | undefined) => (raw ?? "").trim().replace(/\s+/g, " ");

/** Valor opcional em reais; vazio = sem limite. undefined = inválido. */
function optionalMoney(raw: string | undefined): number | null | undefined {
  const value = (raw ?? "").trim();
  if (value === "") return null;
  return parsePriceCents(value) ?? undefined;
}

/**
 * Regras da demanda: finalidade obrigatória; tipo opcional (qualquer); município
 * da lista do IBGE, da UF escolhida; bairro opcional, da lista do dono e do
 * mesmo município; faixa de preço opcional, com o mínimo até o máximo; a
 * visibilidade é escolhida de propósito (sem valor, o formulário é recusado).
 *
 * `city` e `neighborhood` são lidos do banco pela rota a partir dos ids enviados.
 */
export function parseDemand(
  body: FormValues,
  city: City | undefined,
  neighborhood: Neighborhood | undefined,
): ParseResult<DemandInput> {
  const errors: FieldErrors = {};
  const purpose = (body.purpose ?? "").trim();
  if (!isOfferPurpose(purpose)) errors.purpose = "Escolha compra, aluguel ou temporada.";

  const rawType = (body.propertyType ?? "").trim();
  if (rawType !== "" && !isPropertyType(rawType)) errors.propertyType = "Escolha o tipo na lista.";

  const state = (body.state ?? "").trim();
  if (state === "") {
    errors.state = "Escolha a UF.";
  } else if (!city) {
    errors.cityCode = "Escolha o município na lista.";
  } else if (city.stateCode !== state) {
    errors.cityCode = "Escolha um município da UF escolhida.";
  }

  const neighborhoodId = (body.neighborhoodId ?? "").trim();
  if (neighborhoodId !== "") {
    if (!neighborhood || neighborhood.id !== neighborhoodId) {
      errors.neighborhoodId = "Escolha o bairro na lista.";
    } else if (city && neighborhood.cityCode !== city.ibgeCode) {
      errors.neighborhoodId = "Escolha um bairro do município escolhido.";
    }
  }

  const moneyError = "Informe o valor em reais, como 450.000 ou 2.500, ou deixe em branco.";
  const minPriceCents = optionalMoney(body.minPrice);
  const maxPriceCents = optionalMoney(body.maxPrice);
  if (minPriceCents === undefined) errors.minPrice = moneyError;
  if (maxPriceCents === undefined) errors.maxPrice = moneyError;
  if (
    typeof minPriceCents === "number" &&
    typeof maxPriceCents === "number" &&
    minPriceCents > maxPriceCents
  ) {
    errors.maxPrice = "O valor máximo precisa ser maior ou igual ao mínimo.";
  }

  const clientName = oneLine(body.clientName);
  if (clientName.length > DEMAND_CLIENT_NAME_MAX) {
    errors.clientName = `O nome pode ter até ${DEMAND_CLIENT_NAME_MAX} caracteres.`;
  }
  const clientContact = oneLine(body.clientContact);
  if (clientContact.length > DEMAND_CLIENT_CONTACT_MAX) {
    errors.clientContact = `O contato pode ter até ${DEMAND_CLIENT_CONTACT_MAX} caracteres.`;
  }
  const notes = (body.notes ?? "").trim();
  if (notes.length > DEMAND_NOTES_MAX) {
    errors.notes = `As observações podem ter até ${DEMAND_NOTES_MAX} caracteres.`;
  }

  const visibility = (body.visibility ?? "").trim();
  if (!isDemandVisibility(visibility)) {
    errors.visibility = "Escolha onde a demanda pode aparecer.";
  }

  if (
    Object.keys(errors).length > 0 ||
    !isOfferPurpose(purpose) ||
    !city ||
    minPriceCents === undefined ||
    maxPriceCents === undefined ||
    !isDemandVisibility(visibility)
  ) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    value: {
      purpose,
      propertyType: rawType === "" ? null : (rawType as PropertyType),
      cityCode: city.ibgeCode,
      neighborhoodId: neighborhoodId === "" ? null : neighborhoodId,
      minPriceCents,
      maxPriceCents,
      clientName,
      clientContact,
      notes,
      visibility,
    },
  };
}

/** Valores do formulário a partir da demanda gravada (edição). */
export function demandValues(demand: Demand, stateCode: string): FormValues {
  return {
    purpose: demand.purpose,
    propertyType: demand.propertyType ?? "",
    state: stateCode,
    cityCode: String(demand.cityCode),
    neighborhoodId: demand.neighborhoodId ?? "",
    minPrice: demand.minPriceCents === null ? "" : formatPriceInput(demand.minPriceCents),
    maxPrice: demand.maxPriceCents === null ? "" : formatPriceInput(demand.maxPriceCents),
    clientName: demand.clientName,
    clientContact: demand.clientContact,
    notes: demand.notes,
    visibility: demand.visibility,
  };
}
