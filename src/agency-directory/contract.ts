import { type Static, Type } from "typebox";
import { UFS } from "../catalog/ufs.js";

/**
 * Contrato da lista pública de imobiliárias (ADR-025, #416). Três documentos:
 * o que o site publica depois do aceite do dono (AgencyProfile), o aviso que a
 * instalação manda ao serviço da lista (DirectoryNotice) e a situação que o
 * serviço devolve (DirectoryStatus). Estes schemas são a fonte única: os JSON
 * Schema de docs/api/agency-directory/ saem daqui
 * (npm run agency-directory:schema).
 *
 * A lista de campos é FECHADA (`additionalProperties: false`): o dono aceitou
 * publicar estes campos, e só estes. Um campo novo exige emendar o ADR-025,
 * abrir a versão "2" e pedir o aceite de novo.
 *
 * Este módulo não importa nada de src/install-stats/, e o contrário também
 * vale: nenhum dado liga a lista às estatísticas anônimas (ADR-014, ADR-025 §5).
 */
export const DIRECTORY_VERSION = "1";

/** Onde o site publica os dados, só com o aceite do dono; sem ele, 404. */
export const AGENCY_PROFILE_PATH = "/.well-known/imobiliaria-aberta-directory";

/** Parâmetro da consulta da situação: GET <AGENCY_DIRECTORY_URL>?site=<origem do site>. */
export const STATUS_SITE_PARAM = "site";

/** Limites do documento, os mesmos da identidade do site (src/site/settings.ts). */
export const AGENCY_NAME_MAX = 120;
export const AGENCY_CRECI_MAX = 30;
export const AGENCY_MAX_CITIES = 10;

/**
 * Situação do site na lista. `under_review`: em análise; `listed`: na lista;
 * `refused`: recusado; `not_listed`: fora da lista (nunca entrou ou já saiu).
 */
export const DIRECTORY_STATUSES = ["under_review", "listed", "refused", "not_listed"] as const;
export type DirectoryStatusValue = (typeof DIRECTORY_STATUSES)[number];

/** Uma linha, sem espaço nas pontas. */
const Line = (maxLength: number, description: string) =>
  Type.String({ minLength: 1, maxLength, pattern: "^\\S(.*\\S)?$", description });

const Version = Type.Literal(DIRECTORY_VERSION, { description: "Versão do contrato." });

/** Origem https com domínio, sem porta, caminho, usuário nem barra no fim. */
const Site = (description: string) =>
  Type.String({
    pattern: "^https://([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])$",
    maxLength: 261,
    description,
  });

export const AgencyCity = Type.Object(
  {
    ibgeCode: Type.Integer({
      minimum: 1000000,
      maximum: 9999999,
      description: "Código IBGE do município, com 7 dígitos.",
    }),
    name: Line(120, "Nome do município na lista do IBGE."),
    state: Type.Enum(UFS, { description: "Sigla da UF." }),
  },
  { additionalProperties: false, description: "Município de atuação." },
);

export const AgencyProfile = Type.Object(
  {
    version: Version,
    site: Site(
      "Endereço do site: a origem, sem barra no fim. Precisa ser a origem de onde o documento foi lido.",
    ),
    name: Line(AGENCY_NAME_MAX, "Nome comercial mostrado no site. Texto simples."),
    creci: Line(AGENCY_CRECI_MAX, "CRECI mostrado no site, da empresa ou do corretor."),
    cities: Type.Array(AgencyCity, {
      minItems: 1,
      maxItems: AGENCY_MAX_CITIES,
      uniqueItems: true,
      description: "Municípios de atuação, na ordem definida pelo dono.",
    }),
  },
  {
    additionalProperties: false,
    description:
      "Dados que o site publica para a lista, só com o aceite do dono. Lista fechada de campos (ADR-025 §3).",
  },
);
export type AgencyProfile = Static<typeof AgencyProfile>;

export const DirectoryNotice = Type.Object(
  {
    version: Version,
    site: Site("Endereço do site que mudou: a origem, sem barra no fim."),
  },
  {
    additionalProperties: false,
    description:
      "Aviso da instalação ao serviço da lista, igual na entrada e na saída. É só uma pista: o serviço lê o endereço público do site e decide pela resposta.",
  },
);
export type DirectoryNotice = Static<typeof DirectoryNotice>;

export const DirectoryStatus = Type.Object(
  {
    version: Version,
    site: Site("O site consultado."),
    status: Type.Enum(DIRECTORY_STATUSES, {
      description:
        "under_review: em análise; listed: na lista; refused: recusado; not_listed: fora da lista.",
    }),
  },
  {
    additionalProperties: false,
    description: "Situação do site na lista, sem motivo, data nem outro dado.",
  },
);
export type DirectoryStatus = Static<typeof DirectoryStatus>;

/** Documentos publicados em docs/api/agency-directory/, com o nome do arquivo. */
export const DIRECTORY_DOCUMENTS = {
  "agency-profile": {
    schema: AgencyProfile,
    title: "Dados do site para a lista",
    where: `Resposta de GET <site>${AGENCY_PROFILE_PATH}.`,
  },
  "directory-notice": {
    schema: DirectoryNotice,
    title: "Aviso à lista",
    where: "Corpo do POST em <AGENCY_DIRECTORY_URL>.",
  },
  "directory-status": {
    schema: DirectoryStatus,
    title: "Situação na lista",
    where: `Resposta de GET <AGENCY_DIRECTORY_URL>?${STATUS_SITE_PARAM}=<site>.`,
  },
} as const;
export type DirectoryDocument = keyof typeof DIRECTORY_DOCUMENTS;

/** JSON Schema publicado de um documento do contrato. */
export function directoryJsonSchema(name: DirectoryDocument) {
  const { schema, title, where } = DIRECTORY_DOCUMENTS[name];
  const { description, ...rest } = JSON.parse(JSON.stringify(schema));
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: `${title} · lista pública de imobiliárias ${DIRECTORY_VERSION}`,
    description: `${description} ${where} Gerado por npm run agency-directory:schema a partir de src/agency-directory/contract.ts.`,
    ...rest,
  };
}

/** Nome do arquivo do JSON Schema em docs/api/agency-directory/. */
export const directorySchemaFile = (name: DirectoryDocument) =>
  `${name}-v${DIRECTORY_VERSION}.schema.json`;
