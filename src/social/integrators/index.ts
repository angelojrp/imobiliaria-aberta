import type { Integrator } from "../integrator.js";
import { createReporteiFlux, type IntegratorHttp } from "./reportei-flux/index.js";

/**
 * Integradores que o dono pode escolher, em ordem alfabética, sem nenhum
 * recomendado. Requisitos para entrar na lista: ADR-028 §2.
 */
export function createIntegrators(http: IntegratorHttp): readonly Integrator[] {
  return [createReporteiFlux(http)].sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}
