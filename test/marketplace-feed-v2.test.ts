import { readdirSync, readFileSync } from "node:fs";
import type { TSchema } from "typebox";
import { Value } from "typebox/value";
import { describe, expect, it } from "vitest";
import {
  FEED_V2_DEFAULT_LIMIT,
  FEED_V2_LOOKUP_PATH,
  FEED_V2_MAX_LIMIT,
  FEED_V2_MAX_LOOKUP_IDS,
  FEED_V2_PATH,
  FEED_V2_VERSION,
  FeedCursor,
  FeedLookup,
  FeedPage,
  FeedPhoto,
  FeedV2Error,
} from "../src/marketplace/contract.js";
import {
  CHANGE_NOTICE_EXAMPLES,
  FEED_V2_CURSOR_EXAMPLE,
  FEED_V2_ERROR_EXAMPLES,
  FEED_V2_FIRST_PAGE_EXAMPLE,
  FEED_V2_LAST_PAGE_EXAMPLE,
  FEED_V2_LOOKUP_EXAMPLE,
  FEED_V2_LOOKUP_IDS_EXAMPLE,
  FEED_V2_PHOTO_EXAMPLE,
  feedV2OpenApi,
} from "../src/marketplace/openapi.js";
import {
  CHANGE_NOTICE_TYPES,
  ChangeNotice,
  FEED_NOTIFY_CAPABILITY,
  KNOWN_CAPABILITIES,
  MAX_NOTICE_OFFER_IDS,
} from "../src/marketplace/protocol.js";
import { reducedPhotoVariants } from "../src/media/variants.js";

/**
 * Especificação do feed v2 do marketplace (ADR-023, #372). Confere que o
 * OpenAPI publicado está em dia com o código, que os exemplos seguem os
 * schemas e as regras da paginação e da busca por ids, e que todo bloco JSON
 * do guia do feed é um dos exemplos do OpenAPI. As rotas, servidas desde a
 * #373, são testadas em test/marketplace-feed.test.ts.
 */

const OPENAPI_FILE = new URL("../docs/api/marketplace-feed-v2.openapi.json", import.meta.url);
const GUIDE_FILE = new URL("../docs/api/README.md", import.meta.url);
const NOTICE_EXAMPLES_DIR = new URL("../docs/api/marketplace/examples/", import.meta.url);
const readJson = (url: URL) => JSON.parse(readFileSync(url, "utf8"));
const errorsOf = (schema: TSchema, value: unknown) => [...Value.Errors(schema, value)];
const ids = (offers: { id: string }[]) => offers.map((offer) => offer.id);
const ascending = (values: string[]) => [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

describe("OpenAPI do feed v2", () => {
  const document = feedV2OpenApi();

  it("o arquivo de docs/api está em dia com o código (npm run feed:openapi)", () => {
    expect(readJson(OPENAPI_FILE)).toEqual(JSON.parse(JSON.stringify(document)));
  });

  it("descreve a leitura paginada, a busca por ids e o aviso de mudança", () => {
    expect(Object.keys(document.paths)).toEqual([FEED_V2_PATH, FEED_V2_LOOKUP_PATH]);
    expect(Object.keys(document.webhooks)).toEqual(["changeNotice"]);
    expect(document.info.version).toBe(FEED_V2_VERSION);
    const [limit] = document.paths[FEED_V2_PATH].get.parameters;
    expect(limit?.schema).toMatchObject({
      minimum: 1,
      maximum: FEED_V2_MAX_LIMIT,
      default: FEED_V2_DEFAULT_LIMIT,
    });
  });

  it("nenhum identificador usa o nome antigo do projeto", () => {
    expect(JSON.stringify(document)).not.toMatch(/open-real-estate|\bore[_-]/i);
  });
});

describe("exemplos do feed v2", () => {
  it("as páginas, a busca e os erros seguem os schemas", () => {
    expect(errorsOf(FeedPage, FEED_V2_FIRST_PAGE_EXAMPLE)).toEqual([]);
    expect(errorsOf(FeedPage, FEED_V2_LAST_PAGE_EXAMPLE)).toEqual([]);
    expect(errorsOf(FeedLookup, FEED_V2_LOOKUP_EXAMPLE)).toEqual([]);
    for (const error of Object.values(FEED_V2_ERROR_EXAMPLES)) {
      expect(errorsOf(FeedV2Error, error)).toEqual([]);
    }
  });

  it("as versões reduzidas da foto de exemplo são as que a instalação geraria (#387)", () => {
    const photo = FEED_V2_PHOTO_EXAMPLE;
    if (!photo) throw new Error("exemplo sem foto");
    const storageKey = photo.url.slice(photo.url.lastIndexOf("/") + 1);
    const expected = reducedPhotoVariants({ storageKey, ...photo }).map((variant) => ({
      url: new URL(variant.key, photo.url).href,
      width: variant.width,
      height: variant.height,
    }));
    expect(expected.length).toBeGreaterThan(0);
    expect(photo.variants).toEqual(expected);
  });

  it("a leitura completa traz cada oferta uma vez, em ordem crescente de id", () => {
    const first = FEED_V2_FIRST_PAGE_EXAMPLE;
    const last = FEED_V2_LAST_PAGE_EXAMPLE;
    expect(first.nextCursor).toBe(FEED_V2_CURSOR_EXAMPLE);
    expect(Value.Check(FeedCursor, first.nextCursor)).toBe(true);
    expect(last.nextCursor).toBeNull();
    const all = [...ids(first.offers), ...ids(last.offers)];
    expect(new Set(all).size).toBe(all.length);
    expect(all).toEqual(ascending(all));
  });

  it("a busca devolve só ids pedidos, cada um uma vez e em ordem", () => {
    expect(FEED_V2_LOOKUP_IDS_EXAMPLE.length).toBeLessThanOrEqual(FEED_V2_MAX_LOOKUP_IDS);
    const returned = ids(FEED_V2_LOOKUP_EXAMPLE.offers);
    for (const id of returned) expect(FEED_V2_LOOKUP_IDS_EXAMPLE).toContain(id);
    expect(returned).toEqual(ascending([...new Set(returned)]));
    expect(returned.length).toBeLessThan(FEED_V2_LOOKUP_IDS_EXAMPLE.length);
  });

  it("todo bloco JSON do guia do feed é um dos exemplos do OpenAPI", () => {
    const guide = readFileSync(GUIDE_FILE, "utf8");
    const blocks = [...guide.matchAll(/```json\n([\s\S]*?)```/g)].map((m) =>
      JSON.parse(m[1] ?? ""),
    );
    expect(blocks.length).toBeGreaterThan(0);
    const examples = [
      FEED_V2_FIRST_PAGE_EXAMPLE,
      FEED_V2_LAST_PAGE_EXAMPLE,
      FEED_V2_LOOKUP_EXAMPLE,
      FEED_V2_PHOTO_EXAMPLE,
      ...Object.values(FEED_V2_ERROR_EXAMPLES),
      ...Object.values(CHANGE_NOTICE_EXAMPLES),
    ];
    for (const block of blocks) expect(examples).toContainEqual(block);
  });
});

describe("o que os schemas do v2 recusam", () => {
  it("página sem nextCursor, com versão 1 ou com cursor fora do formato", () => {
    const { nextCursor: _, ...noCursor } = FEED_V2_LAST_PAGE_EXAMPLE;
    expect(Value.Check(FeedPage, noCursor)).toBe(false);
    expect(Value.Check(FeedPage, { ...FEED_V2_LAST_PAGE_EXAMPLE, version: "1.1" })).toBe(false);
    for (const cursor of ["", "com espaço", "a/b", "x".repeat(513)]) {
      expect(Value.Check(FeedPage, { ...FEED_V2_FIRST_PAGE_EXAMPLE, nextCursor: cursor })).toBe(
        false,
      );
    }
  });

  it("página acima do limite e busca com nextCursor ou acima de 100 ofertas", () => {
    const offer = FEED_V2_LAST_PAGE_EXAMPLE.offers[0];
    const tooMany = Array.from({ length: FEED_V2_MAX_LIMIT + 1 }, () => offer);
    expect(Value.Check(FeedPage, { ...FEED_V2_LAST_PAGE_EXAMPLE, offers: tooMany })).toBe(false);
    expect(Value.Check(FeedLookup, { ...FEED_V2_LOOKUP_EXAMPLE, nextCursor: null })).toBe(false);
    const overLookup = Array.from({ length: FEED_V2_MAX_LOOKUP_IDS + 1 }, () => offer);
    expect(Value.Check(FeedLookup, { ...FEED_V2_LOOKUP_EXAMPLE, offers: overLookup })).toBe(false);
  });

  it("foto com variante sem dimensões ou com campo desconhecido; aceita foto sem variants", () => {
    const photo = FEED_V2_PHOTO_EXAMPLE;
    if (!photo?.variants?.[0]) throw new Error("exemplo sem variante");
    const { variants, ...plain } = photo;
    expect(Value.Check(FeedPhoto, plain)).toBe(true);
    expect(Value.Check(FeedPhoto, { ...plain, variants: [] })).toBe(true);
    const { height: _, ...noHeight } = photo.variants[0];
    expect(Value.Check(FeedPhoto, { ...plain, variants: [noHeight] })).toBe(false);
    const extra = { ...photo.variants[0], format: "jpeg" };
    expect(Value.Check(FeedPhoto, { ...plain, variants: [extra] })).toBe(false);
    expect(variants.length).toBeGreaterThan(0);
  });

  it("erro com código desconhecido", () => {
    expect(Value.Check(FeedV2Error, { error: "server_error" })).toBe(false);
  });
});

describe("aviso de mudança no OpenAPI", () => {
  const files = readdirSync(NOTICE_EXAMPLES_DIR).filter((file) =>
    file.startsWith("change-notice-"),
  );

  it("há um exemplo por tipo, igual ao do OpenAPI e ao de docs/api/marketplace/examples", () => {
    const fromFiles = files.map((file) => readJson(new URL(file, NOTICE_EXAMPLES_DIR)));
    expect(fromFiles).toHaveLength(CHANGE_NOTICE_TYPES.length);
    expect(new Set(fromFiles.map((notice) => notice.type))).toEqual(new Set(CHANGE_NOTICE_TYPES));
    for (const notice of fromFiles) {
      expect(Object.values(CHANGE_NOTICE_EXAMPLES)).toContainEqual(notice);
      expect(errorsOf(ChangeNotice, notice)).toEqual([]);
    }
  });

  it("os ids do aviso cabem numa busca e o aviso nunca leva a chave do feed", () => {
    expect(MAX_NOTICE_OFFER_IDS).toBeLessThanOrEqual(FEED_V2_MAX_LOOKUP_IDS);
    const text = JSON.stringify(CHANGE_NOTICE_EXAMPLES);
    expect(text).not.toMatch(/imobiliaria_aberta_feed_|ore_feed_/);
    const offersChanged = CHANGE_NOTICE_EXAMPLES["offers-changed"];
    const feedIds = [
      ...ids(FEED_V2_FIRST_PAGE_EXAMPLE.offers),
      ...ids(FEED_V2_LAST_PAGE_EXAMPLE.offers),
    ];
    for (const id of offersChanged.offerIds) expect(feedIds).toContain(id);
  });

  it("a capacidade do aviso é conhecida pela instalação", () => {
    expect(KNOWN_CAPABILITIES).toContain(FEED_NOTIFY_CAPABILITY);
  });
});
