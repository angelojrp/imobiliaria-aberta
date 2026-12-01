// @ts-check
// Adaptadores disponíveis na tela inicial. Para acrescentar um provedor, crie
// wizard/providers/<id>/index.js seguindo contract.js e importe-o aqui
// (ver wizard/README.md).
import hostinger from "./hostinger/index.js";
import other from "./other/index.js";

/** @type {import("./contract.js").Adapter[]} */
export const adapters = [hostinger, other];
