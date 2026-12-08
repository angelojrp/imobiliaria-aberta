import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { describe, expect, it, vi } from "vitest";
import { LocationFields, type PlaceOptions } from "../src/views/catalog.js";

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
async function setup(
  fetchImpl: (url: string) => Promise<unknown>,
  areas: Partial<PlaceOptions> = {},
  errors: Record<string, string> = {},
) {
  const window = new Window({ url: "https://imobiliaria-exemplo.test/painel/imoveis/novo" });
  const { document } = window;
  const html = await LocationFields({
    values: { state: "BA", cityCode: "2925303" },
    errors,
    places: { states: STATES, cities: BAHIA, ...areas },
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
  return { $, fire, fetch, names, search: () => $("[role=combobox]"), window };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("lista de municípios no formulário (assets/municipios.js)", () => {
  it("mostra um campo só, com o município gravado, e filtra sem diferença de acento", async () => {
    const { $, fire, window, search } = await setup(async () => ({
      ok: true,
      json: async () => [],
    }));
    const shown = () =>
      Array.from(window.document.querySelectorAll("[role=option]"), (item) => item.textContent);
    expect($("[data-city-refresh]").hidden).toBe(true);
    expect($("[data-city-hint]").hidden).toBe(true);
    expect($("[data-city-select]").hidden).toBe(true);
    expect(window.document.querySelectorAll("input")).toHaveLength(
      window.document.querySelectorAll("input[name], [role=combobox]").length,
    );
    expect(search().value).toBe("Porto Seguro");

    fire(search(), "focus");
    expect(shown()).toEqual(["Eunápolis", "Porto Seguro", "Santa Cruz Cabrália"]);

    // Texto sem correspondência exata não deixa o município anterior escolhido.
    search().value = "CABRALIA";
    fire(search(), "input");
    expect(shown()).toEqual(["Santa Cruz Cabrália"]);
    expect($("[data-city-select]").value).toBe("");
    search().dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter" }));
    expect($("[data-city-select]").value).toBe("2927705");
    expect(search().value).toBe("Santa Cruz Cabrália");
    expect($("[role=listbox]").hidden).toBe(true);

    search().value = "zzz";
    fire(search(), "input");
    fire(search(), "blur");
    expect($("[data-city-select]").value).toBe("");
    expect((search() as unknown as { validationMessage: string }).validationMessage).toBe(
      "Escolha um município da lista.",
    );
  });

  it("escolhe com o toque e, ao sair do campo, aceita o único resultado", async () => {
    const { $, fire, window, search } = await setup(async () => ({
      ok: true,
      json: async () => [],
    }));
    fire(search(), "focus");
    const first = window.document.querySelector("[role=option]");
    first?.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
    expect($("[data-city-select]").value).toBe("2910727");

    search().value = "seguro";
    fire(search(), "input");
    fire(search(), "blur");
    expect($("[data-city-select]").value).toBe("2925303");
    expect(search().value).toBe("Porto Seguro");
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

  it("o foco no campo recusado não abre a lista sobre a mensagem; o clique abre (#274)", async () => {
    const { $, fire, search } = await setup(
      async () => ({ ok: true, json: async () => [] }),
      {},
      { cityCode: "Escolha o município na lista." },
    );
    fire(search(), "focus");
    expect($("[role=listbox]").hidden).toBe(true);
    fire(search(), "click");
    expect($("[role=listbox]").hidden).toBe(false);
  });

  it("o bairro mostra só os do município, e quem pode criar escreve o que falta (#274)", async () => {
    const area = (id: string, name: string, city: (typeof BAHIA)[number]) => ({
      id,
      name,
      cityCode: city.ibgeCode,
      slug: id,
      description: "",
      city,
    });
    const [eunapolis, porto] = BAHIA;
    if (!eunapolis || !porto) throw new Error("municípios de teste");
    const { $, fire, window } = await setup(async () => ({ ok: true, json: async () => [] }), {
      neighborhoods: [
        area("a", "Centro", eunapolis),
        area("b", "Centro", porto),
        area("c", "Cidade Alta", porto),
      ],
      createNeighborhoods: true,
    });
    const [city, field] = [
      ...window.document.querySelectorAll("[role=combobox]"),
    ] as unknown as El[];
    if (!city || !field) throw new Error("campos com busca");
    const shown = () =>
      Array.from(window.document.querySelectorAll("[role=option]"), (item) => item.textContent);
    fire(field, "focus");
    expect(shown()).toEqual(["Centro", "Cidade Alta"]);
    field.value = "centro";
    fire(field, "input");
    expect($("[data-neighborhoods]").value).toBe("b");
    expect($("[data-new-neighborhood]").value).toBe("");

    // Fora da lista: a última linha cria, e o nome segue no campo de texto.
    field.value = "Cidade";
    fire(field, "input");
    expect(shown()).toEqual(["Cidade Alta", "Criar “Cidade”"]);
    fire(field, "blur");
    expect($("[data-neighborhoods]").value).toBe("");
    expect($("[data-new-neighborhood]").value).toBe("Cidade");

    // Trocar o município tira o bairro que não é dele.
    field.value = "Cidade Alta";
    fire(field, "input");
    expect($("[data-neighborhoods]").value).toBe("c");
    city.value = "Eunápolis";
    fire(city, "input");
    expect($("[data-neighborhoods]").value).toBe("");
    expect(field.value).toBe("");
  });
});
