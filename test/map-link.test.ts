import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { parseMapLink } from "../src/catalog/map-link.js";

const POINT = { ok: true, latitude: "-16.2861", longitude: "-39.0247" };

describe("leitura do link do mapa", () => {
  it.each([
    "geo:-16.2861,-39.0247",
    "geo:-16.2861,-39.0247,12;u=35",
    "geo:0,0?q=-16.2861,-39.0247(Casa)",
    "https://www.google.com/maps?q=-16.2861,-39.0247",
    "https://maps.google.com/?q=loc:-16.2861,-39.0247",
    "https://www.google.com.br/maps/search/?api=1&query=-16.2861%2C-39.0247",
    "https://www.google.com/maps/@-16.2861,-39.0247,17z",
    "https://www.google.com/maps/search/-16.2861,+-39.0247?entry=tts",
    "https://www.google.com/maps/dir/-16.1,-39.1/-16.2861,-39.0247/@-16.2,-39.0,12z",
    "https://www.google.com/maps/place/Casa/@-16.3,-39.1,17z/data=!3m1!4b1!4m6!3d-16.2861!4d-39.0247",
    "Casa na praia https://maps.google.com/?q=-16.2861,-39.0247",
    "www.google.com/maps?q=-16.2861,-39.0247",
    "https://www.google.com/maps/dir/?api=1&origin=-16.1,-39.1&destination=-16.2861,-39.0247",
    "https://maps.apple.com/?saddr=-16.1,-39.1&daddr=-16.2861,-39.0247",
    "https://maps.apple.com/?ll=-16.2861,-39.0247&q=Casa",
    "https://maps.apple.com/place?coordinate=-16.2861%2C-39.0247&name=Casa",
    "https://www.openstreetmap.org/?mlat=-16.2861&mlon=-39.0247#map=17/-16.3/-39.1",
    "https://www.openstreetmap.org/#map=17/-16.2861/-39.0247",
    "https://www.openstreetmap.org/directions?route=-16.1,-39.1;-16.2861,-39.0247#map=12/-16.2/-39.06",
    "https://www.openstreetmap.org/directions?from=-16.1%2C-39.1&to=-16.2861%2C-39.0247#map=12/-16.2/-39.06",
    "https://www.openstreetmap.org/search?query=-16.2861%2C-39.0247#map=12/-16.2/-39.06",
    "https://waze.com/ul?ll=-16.2861%2C-39.0247&navigate=yes",
    "https://www.waze.com/live-map/directions?to=ll.-16.2861%2C-39.0247",
    "https://www.bing.com/maps?cp=-16.2861~-39.0247&lvl=17",
    "https://www.bing.com/maps?sp=point.-16.2861_-39.0247_Casa&cp=-16.3~-39.1",
    "https://www.bing.com/maps?rtp=pos.-16.1_-39.1_Origem~pos.-16.2861_-39.0247_Casa&cp=-16.2~-39.06",
    "https://www.bing.com/maps?q=-16.2861%2C-39.0247&cp=-16.3~-39.1",
    "-16.2861, -39.0247",
    "(-16.2861, -39.0247)",
  ])("lê %s", (text) => {
    expect(parseMapLink(text)).toEqual(POINT);
  });

  it("arredonda para 6 casas, como o banco guarda", () => {
    expect(parseMapLink("geo:-16.286123456,-39.0247000001")).toEqual({
      ok: true,
      latitude: "-16.286123",
      longitude: "-39.0247",
    });
  });

  it.each([
    "https://maps.app.goo.gl/AbCdEf123",
    "https://goo.gl/maps/AbCdEf123",
    "https://maps.apple/p/AbCdEf123",
    "https://waze.com/ul/h7abcde",
    "https://osm.org/go/AbCdEf",
  ])("recusa o link encurtado %s", (text) => {
    expect(parseMapLink(text)).toEqual({ ok: false, reason: "short" });
  });

  it.each([
    "Rua das Jangadas, 42",
    "geo:0,0",
    "geo:-91,-39",
    "https://www.google.com/maps/search/Rua+das+Jangadas",
    // Rota com o destino em texto: a origem e o centro da tela não são o imóvel.
    "https://www.google.com/maps/dir/-16.2861,-39.0247/Porto+Seguro/",
    "https://www.google.com/maps/dir/-16.2861,-39.0247/Porto+Seguro/@-16.3,-39.1,12z",
    "https://www.google.com/maps/dir/?api=1&origin=-16.2861,-39.0247&destination=Porto+Seguro",
    "https://maps.apple.com/?saddr=-16.2861,-39.0247&daddr=Porto+Seguro&ll=-16.3,-39.1",
    "https://www.google.com/maps/search/Rua+das+Jangadas/@-16.3,-39.1,15z",
    "https://maps.apple.com/?q=Padaria&sll=-16.3,-39.1",
    "https://www.openstreetmap.org/directions?from=-16.2861%2C-39.0247&to=#map=12/-16.3/-39.1",
    "https://www.openstreetmap.org/directions?route=-16.2861,-39.0247#map=12/-16.3/-39.1",
    "https://www.openstreetmap.org/search?query=Porto+Seguro#map=12/-16.3/-39.1",
    "https://www.bing.com/maps?q=Rua+das+Jangadas&cp=-16.3~-39.1",
    "https://www.bing.com/maps?where1=Porto+Seguro&cp=-16.3~-39.1",
    "https://www.bing.com/maps?rtp=pos.-16.2861_-39.0247~adr.Porto+Seguro&cp=-16.3~-39.1",
    "https://exemplo.invalid/?q=-16.2861,-39.0247",
    "https://google.com.exemplo.invalid/maps?q=-16.2861,-39.0247",
    "https://[",
    "10, 20",
  ])("não reconhece %s", (text) => {
    expect(parseMapLink(text)).toEqual({ ok: false, reason: "unknown" });
  });
});

describe('botão "Usar onde estou"', () => {
  const SCRIPT = readFileSync(new URL("../assets/localizacao.js", import.meta.url), "utf8");

  function open(position: { latitude: number; longitude: number } | { code: number }) {
    const window = new Window();
    const { document } = window;
    document.body.innerHTML = `<form><input name="mapLink" value="geo:1.5,2.5">
      <p data-map-point hidden><span></span><a href="#">Conferir no mapa</a></p>
      <p data-locate hidden><button type="button">Usar onde estou</button><small role="status"></small></p>
      <input name="latitude"><input name="longitude"></form>`;
    let asked = 0;
    const navigator = {
      geolocation: {
        getCurrentPosition: (ok: (value: unknown) => void, fail: (error: unknown) => void) => {
          asked++;
          if ("code" in position) fail(position);
          else ok({ coords: { ...position, accuracy: 12.4 } });
        },
      },
    };
    new Function("document", "navigator", SCRIPT)(document, navigator);
    const get = (selector: string) =>
      document.querySelector(selector) as unknown as {
        hidden: boolean;
        value: string;
        textContent: string;
        href: string;
        click(): void;
      };
    return { get, asked: () => asked };
  }

  it("só pede a permissão no clique e preenche o ponto", () => {
    const { get, asked } = open({ latitude: -16.286123456, longitude: -39.0247 });
    expect(get("[data-locate]").hidden).toBe(false);
    expect(asked()).toBe(0);
    get("button").click();
    expect(get('[name="latitude"]').value).toBe("-16.286123");
    expect(get('[name="longitude"]').value).toBe("-39.0247");
    expect(get('[name="mapLink"]').value).toBe("");
    expect(get("[data-map-point]").hidden).toBe(false);
    expect(get("a").href).toContain("mlat=-16.286123&mlon=-39.0247");
    expect(get('[role="status"]').textContent).toContain("cerca de 12 m");
  });

  it("sem permissão, avisa e não apaga o que estava preenchido", () => {
    const { get } = open({ code: 1 });
    get("button").click();
    expect(get('[role="status"]').textContent).toContain("não deixou");
    expect(get('[name="mapLink"]').value).toBe("geo:1.5,2.5");
    expect(get('[name="latitude"]').value).toBe("");
  });
});
