import type { Database } from "../db/client.js";
import type { Role } from "../db/schema.js";
import { canCreateNeighborhoods } from "./access.js";
import { type FieldErrors, type FormValues, parseNeighborhood } from "./forms.js";
import {
  createNeighborhood,
  DuplicateNeighborhoodError,
  findNeighborhood,
  findNeighborhoodByName,
  type Neighborhood,
} from "./neighborhoods.js";
import type { City } from "./places.js";

/**
 * Campo Bairro dos formulários do painel (#274): `neighborhoodId` traz o id de
 * um bairro da lista, e `newNeighborhood`, o nome escrito por quem pode criar
 * bairros (canCreateNeighborhoods). O nome escrito vale mais que a escolha.
 */
export interface NeighborhoodField {
  /** Valores para a conferência do formulário, com o bairro já resolvido. */
  values: FormValues;
  /** Bairro da lista, ou o que será criado (id "novo"); undefined sem bairro ou fora da lista. */
  neighborhood: Pick<Neighborhood, "id" | "cityCode"> | undefined;
  errors: FieldErrors;
  /** Id para gravar: cria o bairro escrito, se for o caso. Chame só com o formulário aceito. */
  save(): Promise<string | null>;
}

const NEW = "novo";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Id do bairro com esse nome no município; cria o que faltar. */
async function ensureNeighborhood(db: Database, city: City, name: string): Promise<string | null> {
  try {
    return await createNeighborhood(db, city, { name, description: "" });
  } catch (error) {
    if (!(error instanceof DuplicateNeighborhoodError)) throw error;
    return (await findNeighborhoodByName(db, city.ibgeCode, name))?.id ?? null;
  }
}

export async function readNeighborhoodField(
  db: Database,
  role: Role,
  body: FormValues,
  city: City | undefined,
): Promise<NeighborhoodField> {
  const written = canCreateNeighborhoods(role) ? (body.newNeighborhood ?? "").trim() : "";
  if (written === "") {
    const id = (body.neighborhoodId ?? "").trim();
    const neighborhood = UUID.test(id) ? await findNeighborhood(db, id) : undefined;
    return { values: body, neighborhood, errors: {}, save: async () => neighborhood?.id ?? null };
  }
  const parsed = parseNeighborhood({ name: written });
  if (!parsed.ok || !city) {
    return {
      values: { ...body, neighborhoodId: "" },
      neighborhood: undefined,
      errors: parsed.ok ? {} : { neighborhoodId: parsed.errors.name },
      save: async () => null,
    };
  }
  const { name } = parsed.value;
  return {
    values: { ...body, neighborhoodId: NEW },
    neighborhood: { id: NEW, cityCode: city.ibgeCode },
    errors: {},
    save: () => ensureNeighborhood(db, city, name),
  };
}
