import type { CompatibleService, Integrator, IntegratorHttp } from "../integrator.js";
import { createBuffer } from "./buffer/index.js";
import { READ_TIMEOUT_MS, SERVICE_MAX_BYTES } from "./compatible/contract.js";
import { createCompatible } from "./compatible/index.js";
import { readService, type ServiceRefusal } from "./compatible/service.js";
import { createReporteiFlux } from "./reportei-flux/index.js";

/**
 * Integradores que o dono pode escolher, em ordem alfabética, sem nenhum
 * recomendado. Requisitos para entrar na lista: ADR-028 §2. Fora dela, o dono
 * informa o endereço de um serviço que siga o contrato público (#466).
 */
export function createIntegrators(http: IntegratorHttp): readonly Integrator[] {
  return [createBuffer(http), createReporteiFlux(http)].sort((a, b) =>
    a.name.localeCompare(b.name, "pt-BR"),
  );
}

/** Serviços que seguem o contrato público e que o dono informa pelo endereço. */
export interface CompatibleServices {
  /** Lê e confere a apresentação do serviço, sem chave e sem gravar nada. */
  read(address: string): Promise<CompatibleService | ServiceRefusal>;
  /** O integrador de um serviço já conferido. Não chama ninguém. */
  open(service: CompatibleService): Integrator;
}

export function createCompatibleServices(http: IntegratorHttp): CompatibleServices {
  const fetchDocument = (address: string) =>
    http.safeFetch(address, {
      production: http.production,
      timeoutMs: READ_TIMEOUT_MS,
      maxBytes: SERVICE_MAX_BYTES,
      headers: { "user-agent": "imobiliaria-aberta" },
    });
  return {
    read: (address) => readService(fetchDocument, address),
    open: (service) => createCompatible(http, service),
  };
}
