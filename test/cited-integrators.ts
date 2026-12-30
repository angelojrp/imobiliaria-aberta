import { createIntegrators } from "../src/social/integrators/index.js";

/**
 * Integradores com adaptador que estão fora das citações (ADR-029 §5): sem guia,
 * sem ficha na página Integrações e sem o campo `guide`. O id entra aqui no PR
 * que tira a citação; um adaptador novo fora desta lista precisa de guia e ficha.
 */
export const UNCITED_INTEGRATORS: readonly string[] = [];

const unused = () => Promise.reject(new Error("este teste não chama o integrador"));

export const listedIntegrators = createIntegrators({
  safeFetch: unused,
  safePost: unused,
  production: true,
});

/** Os que o site do projeto e os guias citam pelo nome. */
export const citedIntegrators = listedIntegrators.filter(
  ({ id }) => !UNCITED_INTEGRATORS.includes(id),
);
