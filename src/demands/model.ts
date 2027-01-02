import {
  isSharedPurpose,
  type OfferPurpose,
  type PropertyType,
  type SharedPurpose,
} from "../catalog/model.js";

/**
 * Demandas de compra ou aluguel (#28, ADR-013): a intenção de um cliente, com
 * finalidade, tipo, região e faixa de preço. Ficam no painel; só a demanda
 * ativa e marcada para o marketplace pode sair da instalação, e só pela
 * projeção de shareableDemand, sem os dados do cliente.
 */

/** Estado da demanda: ativa (procurando) ou encerrada (atendida ou desistiu). */
export const DEMAND_STATUSES = ["active", "closed"] as const;
export type DemandStatus = (typeof DEMAND_STATUSES)[number];

export const DEMAND_STATUS_LABELS: Record<DemandStatus, string> = {
  active: "Ativa",
  closed: "Encerrada",
};

export function isDemandStatus(value: string): value is DemandStatus {
  return (DEMAND_STATUSES as readonly string[]).includes(value);
}

/**
 * Visibilidade (ADR-013): "private" fica só no painel (padrão); "marketplace"
 * autoriza levar ao marketplace a parte da demanda sem dados do cliente.
 */
export const DEMAND_VISIBILITIES = ["private", "marketplace"] as const;
export type DemandVisibility = (typeof DEMAND_VISIBILITIES)[number];

export const DEMAND_VISIBILITY_LABELS: Record<DemandVisibility, string> = {
  private: "Só no painel",
  marketplace: "Pode ir ao marketplace, sem os dados do cliente",
};

export function isDemandVisibility(value: string): value is DemandVisibility {
  return (DEMAND_VISIBILITIES as readonly string[]).includes(value);
}

/** Limites dos textos (colunas de demands). */
export const DEMAND_CLIENT_NAME_MAX = 120;
export const DEMAND_CLIENT_CONTACT_MAX = 120;
export const DEMAND_NOTES_MAX = 2000;

/** Demanda como o painel e a exportação leem. */
export interface Demand {
  id: string;
  purpose: OfferPurpose;
  /** Null: qualquer tipo. */
  propertyType: PropertyType | null;
  cityCode: number;
  /** Null: qualquer bairro do município. */
  neighborhoodId: string | null;
  /** Faixa de preço em centavos (venda: total; aluguel: por mês; temporada: diária); null = sem limite. */
  minPriceCents: number | null;
  maxPriceCents: number | null;
  /** Mínimos opcionais (#492); null = não restringe. Não saem na ShareableDemand. */
  minBedrooms: number | null;
  minParkingSpaces: number | null;
  /** Área em m²: do terreno em terreno e rural, construída nos demais. */
  minArea: number | null;
  /**
   * Ficha de cliente ligada (#487). Com ela, o nome e o contato vêm da ficha, e só
   * para quem a vê; para os demais, ficam vazios.
   */
  customerId: string | null;
  /**
   * Os dados do cliente saíram, a pedido ou no fim do prazo, com a ficha (#487) ou sem ela
   * (#574), mesmo que a limpeza ainda não tenha rodado: a demanda fica só para consulta.
   */
  erased: boolean;
  clientName: string;
  clientContact: string;
  notes: string;
  visibility: DemandVisibility;
  status: DemandStatus;
  createdByUserId: string | null;
  createdAt: Date;
  updatedAt: Date;
  closedAt: Date | null;
}

/**
 * O que pode sair da instalação (ADR-013): finalidade, tipo, região e faixa de
 * preço. Nunca o cliente, o contato, as observações nem quem cadastrou.
 */
export interface ShareableDemand {
  id: string;
  /** Só venda e aluguel: a demanda de temporada não sai da instalação (#241). */
  purpose: SharedPurpose;
  propertyType: PropertyType | null;
  cityCode: number;
  neighborhoodId: string | null;
  minPriceCents: number | null;
  maxPriceCents: number | null;
  updatedAt: Date;
}

/**
 * Regra única da visibilidade: a demanda só pode ser compartilhada ativa e
 * marcada para o marketplace. A conexão com o marketplace é conferida em
 * listShareableDemands, que é a única leitura para fora do painel.
 */
export function isShareable(demand: Pick<Demand, "status" | "visibility">): boolean {
  return demand.status === "active" && demand.visibility === "marketplace";
}

/**
 * Projeção para compartilhar; null quando a demanda não pode sair. A demanda de
 * temporada não sai (#241): o marketplace só conhece venda e aluguel mensal.
 */
export function shareableDemand(demand: Demand): ShareableDemand | null {
  if (!isShareable(demand)) return null;
  const { purpose } = demand;
  if (!isSharedPurpose(purpose)) return null;
  return {
    id: demand.id,
    purpose,
    propertyType: demand.propertyType,
    cityCode: demand.cityCode,
    neighborhoodId: demand.neighborhoodId,
    minPriceCents: demand.minPriceCents,
    maxPriceCents: demand.maxPriceCents,
    updatedAt: demand.updatedAt,
  };
}
