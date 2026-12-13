import { readdirSync, readFileSync } from "node:fs";
import { Value } from "typebox/value";
import { describe, expect, it } from "vitest";
import {
  AGENT_SEARCH_MAX_RESULTS,
  AGENT_SEARCH_OPTIONAL_FILTERS,
  AGENT_SEARCH_REQUIRED_FILTERS,
  AGENT_SEARCH_SCHEMAS,
  AGENT_SEARCH_STATUSES,
  AGENT_SEARCH_TOOL,
  AgentSearchInput,
  type AgentSearchOffer,
  AgentSearchOutput,
  AgentSearchResult,
  type AgentSearchSchemaFile,
  agentSearchJsonSchema,
  agentSearchToolDocument,
} from "../src/marketplace/agent-search.js";
import { checkClientMetadata } from "../src/marketplace/client-metadata.js";
import { FeedOffer } from "../src/marketplace/contract.js";
import {
  FEED_V2_FIRST_PAGE_EXAMPLE,
  FEED_V2_LAST_PAGE_EXAMPLE,
} from "../src/marketplace/openapi.js";
import { AGENTS_SEARCH_CAPABILITY, KNOWN_CAPABILITIES } from "../src/marketplace/protocol.js";

/**
 * Contrato da busca que um marketplace oferece a agentes de IA (ADR-026, #401,
 * docs/api/marketplace/agent-search/). Confere que os arquivos publicados estão
 * em dia com o código, que os exemplos seguem o schema e as regras do guia, e
 * que o schema separa os estados da resposta.
 */

const DIR = new URL("../docs/api/marketplace/agent-search/", import.meta.url);
const EXAMPLES = new URL("examples/", DIR);
const readJson = (url: URL) => JSON.parse(readFileSync(url, "utf8"));
const example = (name: string) => readJson(new URL(`${name}.json`, EXAMPLES));
const files = readdirSync(EXAMPLES).filter((file) => file.endsWith(".json"));
const results = files.filter((file) => file.startsWith("result-"));
const valid = (value: unknown) => Value.Check(AgentSearchResult, value);
const feedOffers = [...FEED_V2_FIRST_PAGE_EXAMPLE.offers, ...FEED_V2_LAST_PAGE_EXAMPLE.offers];

describe("arquivos publicados da busca para agentes", () => {
  it.each(Object.keys(AGENT_SEARCH_SCHEMAS) as AgentSearchSchemaFile[])(
    "%s está em dia com o código (npm run marketplace:schema)",
    (file) => {
      expect(readJson(new URL(file, DIR))).toEqual(agentSearchJsonSchema(file));
    },
  );

  it("tool-v1.json está em dia com o código (npm run marketplace:schema)", () => {
    const published = readJson(new URL("tool-v1.json", DIR));
    expect(published).toEqual(JSON.parse(JSON.stringify(agentSearchToolDocument())));
  });

  it("a ferramenta é só de leitura, com raízes de objeto sem composição", () => {
    expect(AGENT_SEARCH_TOOL.annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
    });
    for (const schema of [AGENT_SEARCH_TOOL.inputSchema, AGENT_SEARCH_TOOL.outputSchema]) {
      const root = JSON.parse(JSON.stringify(schema));
      expect(root).toMatchObject({ type: "object", additionalProperties: false });
      for (const keyword of ["anyOf", "oneOf", "allOf", "if"])
        expect(root).not.toHaveProperty(keyword);
    }
  });

  it("todo bloco JSON do guia é um dos exemplos, e todo exemplo aparece no guia", () => {
    const guide = readFileSync(new URL("README.md", DIR), "utf8");
    const blocks = [...guide.matchAll(/```json\n([\s\S]*?)```/g)].map((m) =>
      JSON.parse(m[1] ?? ""),
    );
    const examples = files.map((file) => readJson(new URL(file, EXAMPLES)));
    for (const block of blocks) expect(examples).toContainEqual(block);
    for (const value of examples) expect(blocks).toContainEqual(value);
  });
});

describe("exemplos da busca para agentes", () => {
  it("os argumentos seguem o schema e trazem um filtro exigido", () => {
    const input = example("input-apartments");
    expect([...Value.Errors(AgentSearchInput, input)]).toEqual([]);
    expect(AGENT_SEARCH_REQUIRED_FILTERS.some((name) => name in input)).toBe(true);
  });

  it.each(results)("%s segue o schema de conformidade e o da ferramenta", (file) => {
    const value = readJson(new URL(file, EXAMPLES));
    expect([...Value.Errors(AgentSearchResult, value)]).toEqual([]);
    expect([...Value.Errors(AgentSearchOutput, value)]).toEqual([]);
  });

  it("há exemplo de cada estado e de cobertura parcial com e sem ofertas", () => {
    const values = results.map((file) => readJson(new URL(file, EXAMPLES)));
    expect(new Set(values.map((value) => value.status))).toEqual(new Set(AGENT_SEARCH_STATUSES));
    const partial = values.filter((value) => value.coverage === "partial");
    expect(new Set(partial.map((value) => value.status))).toEqual(new Set(["results", "empty"]));
  });

  it("o link fica na origem do site, e a identidade precisa do site", () => {
    const { offers } = example("result-found") as { offers: AgentSearchOffer[] };
    for (const offer of offers) expect(new URL(offer.url).origin).toBe(offer.site);
    expect(new Set(offers.map((offer) => offer.offerId)).size).toBe(1);
    expect(new Set(offers.map((offer) => `${offer.site} ${offer.offerId}`)).size).toBe(2);
  });

  it("as ofertas do site de exemplo saem do feed de exemplo, e a oculta não aparece", () => {
    const shown = results
      .flatMap((file) => readJson(new URL(file, EXAMPLES)).offers as AgentSearchOffer[])
      .filter((offer) => offer.site === "https://imobiliaria-exemplo.test");
    expect(shown).toHaveLength(2);
    for (const offer of shown) {
      const source = feedOffers.find((item) => item.id === offer.offerId);
      expect(source?.shareWithAgents).toBe(true);
      expect(offer).toMatchObject({
        propertyId: source?.propertyId,
        url: source?.url,
        purpose: source?.purpose,
        price: (source?.priceCents ?? 0) / 100,
        condoFee: source?.condoFeeCents == null ? null : source.condoFeeCents / 100,
        title: source?.property.title,
        neighborhood: source?.location.neighborhood,
      });
    }
    const hidden = feedOffers.filter((offer) => offer.shareWithAgents === false);
    expect(hidden).toHaveLength(1);
    expect(shown.map((offer) => offer.offerId)).not.toContain(hidden[0]?.id);
  });
});

describe("o que o schema de conformidade recusa", () => {
  const found = () => example("result-found");
  const withOffer = (change: object) => {
    const value = found();
    value.offers[0] = { ...value.offers[0], ...change };
    return value;
  };

  it("estados trocados: vazia com ofertas, falha com total e resultado sem total", () => {
    expect(valid({ ...found(), status: "empty" })).toBe(false);
    expect(valid({ ...example("result-empty"), status: "results" })).toBe(false);
    expect(valid({ ...example("result-empty"), status: "unavailable" })).toBe(false);
    expect(valid({ ...example("result-unavailable"), status: "empty" })).toBe(false);
    expect(valid({ ...example("result-unavailable"), total: 0 })).toBe(false);
    expect(valid({ ...found(), coverage: null })).toBe(false);
    expect(valid({ ...found(), status: "error" })).toBe(false);
  });

  it("cobertura parcial, pedido impreciso ou falha sem explicação", () => {
    for (const name of [
      "result-found-partial",
      "result-empty-partial",
      "result-needs-refinement",
      "result-unavailable",
    ]) {
      expect(valid({ ...example(name), message: null })).toBe(false);
    }
  });

  it("unidade do preço que não é a da finalidade, e temporada", () => {
    expect(valid(withOffer({ purpose: "rent", priceUnit: "month" }))).toBe(true);
    expect(valid(withOffer({ purpose: "rent", priceUnit: "total" }))).toBe(false);
    expect(valid(withOffer({ priceUnit: "month" }))).toBe(false);
    expect(valid(withOffer({ purpose: "seasonal", priceUnit: "day" }))).toBe(false);
  });

  it("oferta sem anunciante, sem link, sem site ou com custo omitido", () => {
    for (const field of ["advertiser", "url", "site", "condoFee", "iptu"]) {
      expect(valid(withOffer({ [field]: undefined }))).toBe(false);
      const value = found();
      delete value.offers[0][field];
      expect(valid(value)).toBe(false);
    }
    expect(valid(withOffer({ url: "http://imobiliaria-exemplo.test/imoveis/1" }))).toBe(false);
    expect(valid(withOffer({ site: "https://imobiliaria-exemplo.test/" }))).toBe(false);
  });

  it("dado interno, contato ou localização além do contrato", () => {
    for (const field of [
      "shareWithAgents",
      "description",
      "responsible",
      "whatsapp",
      "reference",
      "latitude",
      "connectionId",
    ]) {
      expect(valid(withOffer({ [field]: "x" }))).toBe(false);
    }
    expect(valid({ ...found(), hiddenOffers: 1 })).toBe(false);
  });

  it("página acima do teto, offset no teto e filtro desconhecido", () => {
    const [offer] = found().offers;
    const many = Array.from({ length: AGENT_SEARCH_MAX_RESULTS + 1 }, () => offer);
    expect(valid({ ...found(), total: many.length, offers: many })).toBe(false);
    const input = { purpose: "sale" };
    const accepts = (extra: object) => Value.Check(AgentSearchInput, { ...input, ...extra });
    expect(accepts({ limit: AGENT_SEARCH_MAX_RESULTS })).toBe(true);
    expect(accepts({ offset: AGENT_SEARCH_MAX_RESULTS })).toBe(false);
    expect(accepts({ purpose: "seasonal" })).toBe(false);
    expect(accepts({ advertiser: "Imobiliária Exemplo" })).toBe(false);
  });

  it("os filtros exigidos e os opcionais existem na entrada e não se misturam", () => {
    const names = Object.keys(AgentSearchInput.properties);
    for (const name of [...AGENT_SEARCH_REQUIRED_FILTERS, ...AGENT_SEARCH_OPTIONAL_FILTERS]) {
      expect(names).toContain(name);
    }
    for (const name of AGENT_SEARCH_OPTIONAL_FILTERS) {
      expect(AGENT_SEARCH_REQUIRED_FILTERS).not.toContain(name);
    }
  });
});

describe("compatibilidade da conexão e do feed", () => {
  it("a marca é opcional no feed e só aceita sim ou não", () => {
    const [offer] = feedOffers;
    if (!offer) throw new Error("exemplo sem oferta");
    const { shareWithAgents, ...without } = offer;
    expect(shareWithAgents).toBe(true);
    expect(Value.Check(FeedOffer, without)).toBe(true);
    expect(Value.Check(FeedOffer, { ...offer, shareWithAgents: false })).toBe(true);
    for (const value of ["true", 1, null]) {
      expect(Value.Check(FeedOffer, { ...offer, shareWithAgents: value })).toBe(false);
    }
  });

  it("até a #402, a capacidade é aceita no documento e não é guardada na conexão", () => {
    expect(KNOWN_CAPABILITIES).not.toContain(AGENTS_SEARCH_CAPABILITY);
    const document = readJson(new URL("../examples/client-metadata-agents.json", DIR));
    const checked = checkClientMetadata(document, document.client_id, document.redirect_uris[0]);
    if (!("client" in checked)) throw new Error(`documento recusado: ${checked.reason}`);
    expect(checked.client.capabilities).toEqual(["feed.read", "feed.notify"]);
  });
});
