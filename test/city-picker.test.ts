import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { describe, expect, it, vi } from "vitest";
import { PropertyFields } from "../src/views/catalog.js";

const SCRIPT = readFileSync(new URL("../assets/municipios.js", import.meta.url), "utf8");

// Nada de tipos do DOM no tsconfig: os elementos são tratados pelo que o teste usa.
type El = {
  value: string;
  hidden: boolean;
  textContent: string;
  options: ArrayLike<{ value: string; textContent: string }>;
  dispatchEvent(event: unknown): boolean;
};

const STATES = [
  { code: "BA", ibgeCode: 29, name: "Bahia" },
  { code: "PI", ibgeCode: 22, name: "Piauí" },
];
const BAHIA = [
  { ibgeCode: 2910727, name: "Eunápolis", stateCode: "BA" },
  { ibgeCode: 2925303, name: "Porto Seguro", stateCode: "BA" },
  { ibgeCode: 2927705, name: "Santa Cruz Cabrália", stateCode: "BA" },
];

/** Formulário do imóvel com o script de municípios, como o navegador o vê. */
async function setup(fetchImpl: (url: string) => Promise<unknown>) {
  const window = new Window({ url: "https://imobiliaria-exemplo.test/painel/imoveis/novo" });
  const { document } = window;
  const html = await PropertyFields({
    values: { state: "BA", cityCode: "2925303" },
    errors: {},
    places: { states: STATES, cities: BAHIA },
  });
  document.body.innerHTML = `<form>${html}</form>`;
  // O happy-dom não aplica o atributo selected das opções vindas do innerHTML;
  // o navegador aplica. Marca-se à mão, como o navegador faria ao ler o HTML.
  for (const option of document.querySelectorAll("option[selected]")) {
    (option as unknown as { selected: boolean }).selected = true;
  }
  const fetch = vi.fn(fetchImpl);
  new Function("document", "fetch", SCRIPT)(document, fetch);
  const $ = (selector: string) => document.querySelector(selector) as unknown as El;
  const fire = (element: El, type: string) => element.dispatchEvent(new window.Event(type));
  const names = () =>
    Array.from($("[data-city-select]").options, (option) => option.textContent).slice(1);
  return { $, fire, fetch, names, search: () => $('input[type="search"]') };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("lista de municípios no formulário (assets/municipios.js)", () => {
  it("esconde o botão sem JavaScript e busca sem diferença de acento", async () => {
    const { $, fire, names, search } = await setup(async () => ({
      ok: true,
      json: async () => [],
    }));
    expect($("[data-city-refresh]").hidden).toBe(true);
    expect($("[data-city-hint]").hidden).toBe(true);
    expect($("[data-city-select]").value).toBe("2925303");
    expect(names()).toEqual(["Eunápolis", "Porto Seguro", "Santa Cruz Cabrália"]);

    search().value = "CABRALIA";
    fire(search(), "input");
    expect(names()).toEqual(["Santa Cruz Cabrália"]);
    expect($("[data-city-select]").value).toBe("2927705");

    search().value = "zzz";
    fire(search(), "input");
    expect(names()).toEqual([]);
    expect($("[data-city-select]").options[0]?.textContent).toBe("Nenhum município encontrado");
  });

  it("o primeiro botão de envio é o padrão do formulário, não o de atualizar municípios", async () => {
    const { $ } = await setup(async () => ({ ok: true, json: async () => [] }));
    const first = $("button[type=submit]") as unknown as { name: string; value: string };
    expect(first.name).toBe("");
    expect($("[data-city-refresh]")).not.toBe(first);
  });

  it("troca a lista ao escolher outra UF", async () => {
    const { $, fire, fetch, names } = await setup(async () => ({
      ok: true,
      json: async () => [{ code: 2201903, name: "Bom Jesus" }],
    }));
    $("[data-city-state]").value = "PI";
    fire($("[data-city-state]"), "change");
    await flush();
    expect(fetch).toHaveBeenCalledWith("/painel/imoveis/municipios?uf=PI", expect.anything());
    expect(names()).toEqual(["Bom Jesus"]);
    expect($("[data-city-select]").value).toBe("");
  });

  it("sem a lista do servidor, volta ao botão de atualizar", async () => {
    const { $, fire, names } = await setup(async () => ({ ok: false, json: async () => [] }));
    $("[data-city-state]").value = "PI";
    fire($("[data-city-state]"), "change");
    await flush();
    expect($("[data-city-refresh]").hidden).toBe(false);
    expect($("[data-city-hint]").hidden).toBe(false);
    expect(names()).toEqual(["Eunápolis", "Porto Seguro", "Santa Cruz Cabrália"]);
  });
});
