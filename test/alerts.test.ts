import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Writable } from "node:stream";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  cancelAlert,
  claimNotification,
  createAlert,
  purgeExpiredAlerts,
} from "../src/alerts/alerts.js";
import { type AlertCriteria, criteriaLabels, parseAlertSearch } from "../src/alerts/model.js";
import { cancelLink, confirmLink, dispatchAlerts } from "../src/alerts/notify.js";
import type { Mailer, MailMessage } from "../src/auth/mailer.js";
import { createListing, findProperty, publishOffer } from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import { formatPrice, type OfferPurpose, type PropertyType } from "../src/catalog/model.js";
import { listNeighborhoods } from "../src/catalog/neighborhoods.js";
import { signFormStamp } from "../src/contacts/form-guard.js";
import { appSettings, searchAlertNotifications, searchAlerts } from "../src/db/schema.js";
import { createSiteSettings, identityRows, SITE_KEYS } from "../src/site/settings.js";
import {
  browse,
  CookieJar,
  csrfFrom,
  csrfToken,
  loginWithLink,
  nextAddress,
  type SeededUsers,
  seedUsers,
} from "./auth-helpers.js";
import {
  accepted,
  createTestApp,
  resetAuthData,
  resetCatalogData,
  seedNeighborhood,
  termFrom,
} from "./helpers.js";

const house: PropertyInput = {
  type: "house",
  title: "Casa com quintal e 3 quartos",
  description: "Casa térrea.",
  bedrooms: 3,
  bathrooms: 2,
  parkingSpaces: 1,
  builtArea: 120,
  landArea: 300,
  cityCode: 2925303, // Porto Seguro (BA)
  city: "",
  // Bairro da lista (#176): o "Centro" é criado no beforeEach.
  neighborhoodId: null,
  reference: "",
  latitude: null,
  longitude: null,
  locationPrecision: "neighborhood",
};

const EMAIL = "ana.souza@exemplo.test";
const SECOND = "bruno.lima@exemplo.test";
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** "Até R$ 450.000,00", com o espaço do Intl. */
const UP_TO = `Até ${formatPrice(45_000_000)}`;

const ALERT_CONSENT_VERSION = "alert-v1";
/** O texto do formulário, como sempre foi mostrado (alert-v1). */
const ALERT_CONSENT_TEXT =
  "Quero receber por e-mail os imóveis novos com estes critérios. Posso cancelar a qualquer momento pelo link do próprio e-mail.";

/** Valores ocultos do bloco do alerta, como o navegador envia. */
function hiddenFields(html: string): Record<string, string> {
  const block = html.slice(html.indexOf('action="/alertas'));
  const value = (name: string) =>
    block.match(new RegExp(`name="${name}" value="([^"]*)"`))?.[1]?.replaceAll("&amp;", "&") ?? "";
  return {
    _csrf: csrfFrom(html),
    termo: termFrom(html),
    finalidade: value("finalidade"),
    tipo: value("tipo"),
    local: value("local"),
    bairro: value("bairro"),
    preco: value("preco"),
  };
}

/** Caminho e querystring de um link absoluto. */
const pathOf = (href: string) => {
  const url = new URL(href);
  return `${url.pathname}${url.search}`;
};

/** Link do e-mail para o caminho dado. */
function linkIn(message: MailMessage, path: string): string {
  const match = message.text.match(new RegExp(`https?://\\S*${path}\\?\\S+`));
  if (!match) throw new Error(`E-mail sem o link ${path}.`);
  return pathOf(match[0]);
}

describe("alerta de imóvel novo (#175)", async () => {
  const lines: string[] = [];
  const logStream = new Writable({
    write(chunk, _encoding, done) {
      lines.push(String(chunk));
      done();
    },
  });
  const { app, db, mailer, config } = await createTestApp({ LOG_LEVEL: "info" }, { logStream });
  const secret = config.AUTH_SECRET;
  const baseUrl = config.BASE_URL;
  const site = createSiteSettings(db, "Imobiliária Exemplo");
  let centro: string;
  let slug: string;

  afterAll(async () => {
    await resetCatalogData(db);
    await resetAuthData(db);
    await app.close();
  });

  beforeEach(async () => {
    await resetCatalogData(db);
    centro = await seedNeighborhood(db, "Centro");
    house.neighborhoodId = centro;
    slug = (await listNeighborhoods(db)).find((item) => item.id === centro)?.slug ?? "";
    await resetAuthData(db);
    mailer.messages.length = 0;
    lines.length = 0;
    await db
      .insert(appSettings)
      .values([
        ...identityRows({ name: "Imobiliária Exemplo", city: "Porto Seguro", color: "#1f5f8b" }),
        { key: SITE_KEYS.whatsapp, value: "5573999990000" },
      ]);
  });

  /** Imóvel com a oferta publicada (ou não). */
  async function seedListing(
    options: {
      title?: string;
      type?: PropertyType;
      purpose?: OfferPurpose;
      priceCents?: number;
      publish?: boolean;
    } = {},
  ) {
    const id = await createListing(
      db,
      { ...house, title: options.title ?? house.title, type: options.type ?? "house" },
      { purpose: options.purpose ?? "sale", priceCents: options.priceCents ?? 40_000_000 },
    );
    const offer = (await findProperty(db, id))?.offers[0];
    if (!offer) throw new Error("Oferta não criada.");
    if (options.publish !== false) await publishOffer(db, id, offer.id);
    return { id, offerId: offer.id };
  }

  /** Busca sem resultado: casa à venda no Centro até R$ 450.000. */
  const emptySearch = () => `/?finalidade=sale&tipo=house&bairro=${slug}&preco=450.000`;

  const criteria = (): AlertCriteria => ({
    purpose: "sale",
    propertyType: "house",
    locality: null,
    neighborhoodId: centro,
    maxPriceCents: 45_000_000,
  });

  /** Abre a busca e envia o bloco do alerta com o carimbo de 10 segundos atrás. */
  async function subscribe(form: Record<string, string>, search = emptySearch()) {
    const jar = new CookieJar();
    const page = await browse(app, jar, { url: search });
    expect(page.body).toContain("Me avise quando aparecer um imóvel assim");
    const stamp = signFormStamp(secret, new Date(Date.now() - 10_000));
    return browse(app, jar, {
      method: "POST",
      url: "/alertas",
      form: { ...hiddenFields(page.body), t: stamp, ...form },
      remoteAddress: nextAddress(),
    });
  }

  const valid = { email: EMAIL, consentimento: "sim" };

  const rows = () => db.select().from(searchAlerts);

  /** Confirma pelo link do e-mail e recua a confirmação um segundo (ofertas "depois" dela). */
  async function confirmByLink(message: MailMessage) {
    const jar = new CookieJar();
    const url = linkIn(message, "/alertas/confirmar");
    const page = await browse(app, jar, { url });
    const confirmed = await browse(app, jar, {
      method: "POST",
      url,
      form: { _csrf: csrfFrom(page.body) },
    });
    expect(confirmed.statusCode).toBe(200);
    expect(confirmed.body).toContain("Alerta confirmado");
    const id = new URL(url, baseUrl).searchParams.get("a") ?? "";
    await db
      .update(searchAlerts)
      .set({ confirmedAt: new Date(Date.now() - 1000) })
      .where(eq(searchAlerts.id, id));
  }

  const deps = () => ({ db, mailer, site, log: app.log, secret, baseUrl });

  describe("busca", () => {
    it("filtra por preço até e mostra o filtro ativo", async () => {
      await seedListing({ title: "Casa barata", priceCents: 30_000_000 });
      await seedListing({ title: "Casa cara", priceCents: 90_000_000 });
      const page = await app.inject({ url: "/?preco=450.000" });
      expect(page.statusCode).toBe(200);
      expect(page.body).toContain("Casa barata");
      expect(page.body).not.toContain("Casa cara");
      expect(page.body).toContain(UP_TO);
      expect(page.body).toContain('name="preco"');
      expect(page.body).toContain('value="450.000"');
    });

    it("recusa preço inválido com 400", async () => {
      const page = await app.inject({ url: "/?preco=abc" });
      expect(page.statusCode).toBe(400);
      expect(page.body).toContain("A busca tem um filtro inválido.");
    });
  });

  describe("bloco na busca sem resultado", () => {
    it("mostra os critérios, o e-mail, o consentimento e o botão", async () => {
      await seedListing({ priceCents: 90_000_000 });
      const page = await app.inject({ url: emptySearch() });
      expect(page.body).toContain("Me avise quando aparecer um imóvel assim");
      for (const label of ["Casa", "Venda", "Centro", UP_TO]) {
        expect(page.body).toContain(`>${label}</li>`);
      }
      expect(page.body).toContain("Ajustar critérios");
      expect(page.body).toContain(ALERT_CONSENT_TEXT);
      expect(page.body).toContain("Criar alerta");
      expect(page.body).toContain('name="t"');
      expect(page.body).toContain('class="hp"');

      // Financiamento e animais não entram no alerta: com eles, o bloco não aparece.
      for (const extra of ["financiamento=1", "animais=1"]) {
        const filtered = await app.inject({ url: `${emptySearch()}&${extra}` });
        expect(filtered.body, extra).toContain("Nenhum imóvel com esses filtros");
        expect(filtered.body, extra).not.toContain("Criar alerta");
      }
    });

    it("não aparece com resultado, sem critério do alerta nem na página inicial", async () => {
      await seedListing({ priceCents: 30_000_000 });
      expect((await app.inject({ url: emptySearch() })).body).not.toContain("Criar alerta");
      expect((await app.inject({ url: "/?animais=1" })).body).not.toContain("Criar alerta");
      expect((await app.inject({ url: "/" })).body).not.toContain("Criar alerta");
    });

    it("não aparece sem o e-mail de envio, e o envio não grava nada", async () => {
      const bare = await createTestApp({}, { emailConfigured: false });
      try {
        const { id } = await seedListing({ priceCents: 90_000_000 });
        const jar = new CookieJar();
        const page = await browse(bare.app, jar, { url: emptySearch() });
        expect(page.body).toContain("Nenhum imóvel com esses filtros");
        expect(page.body).not.toContain("Criar alerta");
        // O CSRF vem do formulário do anúncio: a busca não tem formulário sem o e-mail de envio.
        const listing = await browse(bare.app, jar, { url: `/imoveis/${id}` });
        const response = await browse(bare.app, jar, {
          method: "POST",
          url: "/alertas",
          form: {
            _csrf: csrfFrom(listing.body),
            finalidade: "sale",
            t: signFormStamp(secret, new Date(Date.now() - 10_000)),
            ...valid,
          },
        });
        expect(response.statusCode).toBe(303);
        expect(await rows()).toHaveLength(0);
      } finally {
        await bare.app.close();
      }
    });
  });

  describe("inscrição", () => {
    it("grava sem confirmação e manda o e-mail de confirmação com os links", async () => {
      const response = await subscribe(valid);
      expect(response.statusCode).toBe(303);
      expect(response.headers.location).toBe(`${emptySearch()}&alerta=enviado#alerta`);
      const [row] = await rows();
      expect(row).toMatchObject({
        email: EMAIL,
        purpose: "sale",
        propertyType: "house",
        neighborhoodId: centro,
        locality: null,
        maxPriceCents: 45_000_000,
        consentVersion: ALERT_CONSENT_VERSION,
        confirmedAt: null,
      });
      await app.backgroundTasks.settled();
      expect(mailer.messages).toHaveLength(1);
      const [message] = mailer.messages;
      expect(message?.to).toBe(EMAIL);
      expect(message?.subject).toContain("Confirme seu alerta");
      expect(message?.text).toContain(`Casa · Venda · Centro · ${UP_TO}`);
      expect(message?.text).toContain("Sem a confirmação, nada é enviado");
      expect(message?.html).toContain("Confirmar alerta");
      const cancel = new URL(linkIn(message as MailMessage, "/alertas/cancelar"), baseUrl).href;
      expect(message?.headers).toEqual({
        "List-Unsubscribe": `<${cancel}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      });

      const after = await app.inject({ url: response.headers.location as string });
      expect(after.body).toContain("Confira seu e-mail");
      expect(after.body).not.toContain(EMAIL);
    });

    it("sem consentimento ou com e-mail inválido volta com a mensagem e não grava", async () => {
      const noConsent = await subscribe({ email: EMAIL });
      expect(noConsent.statusCode).toBe(400);
      expect(noConsent.body).toContain("Marque a caixa para receber os imóveis novos por e-mail.");
      expect(noConsent.body).toContain(`value="${EMAIL}"`);
      const badEmail = await subscribe({ email: "ana@", consentimento: "sim" });
      expect(badEmail.statusCode).toBe(400);
      expect(badEmail.body).toContain("Informe um e-mail válido");
      expect(await rows()).toHaveLength(0);
      await app.backgroundTasks.settled();
      expect(mailer.messages).toHaveLength(0);
    });

    it("campo isca: a mesma resposta do sucesso, e nada é gravado", async () => {
      const response = await subscribe({ ...valid, site: "https://spam.example" });
      expect(response.statusCode).toBe(303);
      expect(response.headers.location).toContain("alerta=enviado");
      expect(await rows()).toHaveLength(0);
    });

    it("carimbo rápido demais volta com a mensagem fixa", async () => {
      const jar = new CookieJar();
      const page = await browse(app, jar, { url: emptySearch() });
      const response = await browse(app, jar, {
        method: "POST",
        url: "/alertas",
        form: { ...hiddenFields(page.body), t: signFormStamp(secret, new Date()), ...valid },
        remoteAddress: nextAddress(),
      });
      expect(response.statusCode).toBe(400);
      expect(response.body).toContain("Confira os dados e envie de novo.");
      expect(await rows()).toHaveLength(0);
    });

    it("critério editado à mão volta para a busca limpa, sem gravar", async () => {
      const jar = new CookieJar();
      const page = await browse(app, jar, { url: emptySearch() });
      const response = await browse(app, jar, {
        method: "POST",
        url: "/alertas",
        form: {
          ...hiddenFields(page.body),
          tipo: "castelo",
          t: signFormStamp(secret, new Date(Date.now() - 10_000)),
          ...valid,
        },
        remoteAddress: nextAddress(),
      });
      expect(response.statusCode).toBe(303);
      expect(response.headers.location).toBe("/");
      expect(await rows()).toHaveLength(0);
    });

    it("recusa o envio sem CSRF", async () => {
      const response = await app.inject({
        method: "POST",
        url: "/alertas",
        payload: new URLSearchParams({ finalidade: "sale", ...valid }).toString(),
        headers: { "content-type": "application/x-www-form-urlencoded" },
      });
      expect(response.statusCode).toBe(403);
      expect(await rows()).toHaveLength(0);
    });

    it("a confirmação sai no máximo uma vez por endereço a cada 24 horas", async () => {
      const now = new Date();
      const first = await createAlert(db, EMAIL, criteria(), accepted("alert-v1"), now);
      expect(first.sendConfirmation).toBe(true);
      // Mesmo e-mail e critérios: a mesma linha, sem outra confirmação.
      const again = await createAlert(
        db,
        EMAIL,
        criteria(),
        accepted("alert-v1"),
        new Date(now.getTime() + 1000),
      );
      expect(again).toEqual({ id: first.id, sendConfirmation: false });
      // Outros critérios: outra linha, mas a confirmação espera as 24 horas.
      const other = await createAlert(
        db,
        EMAIL,
        { ...criteria(), maxPriceCents: null },
        accepted("alert-v1"),
        new Date(now.getTime() + HOUR),
      );
      expect(other.id).not.toBe(first.id);
      expect(other.sendConfirmation).toBe(false);
      const later = await createAlert(
        db,
        EMAIL,
        { ...criteria(), propertyType: null },
        accepted("alert-v1"),
        new Date(now.getTime() + DAY + 1000),
      );
      expect(later.sendConfirmation).toBe(true);
      // Outro endereço não espera.
      expect(
        (await createAlert(db, SECOND, criteria(), accepted("alert-v1"), now)).sendConfirmation,
      ).toBe(true);
    });

    it("inscrições simultâneas do mesmo e-mail criam um alerta e uma confirmação", async () => {
      const now = new Date();
      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          createAlert(db, EMAIL, criteria(), accepted("alert-v1"), now),
        ),
      );
      expect(await rows()).toHaveLength(1);
      expect(results.filter((result) => result.sendConfirmation)).toHaveLength(1);
    });

    it("não registra o e-mail nem os critérios no log", async () => {
      await subscribe(valid);
      await app.backgroundTasks.settled();
      const log = lines.join("");
      expect(log).toContain("/alertas");
      expect(log).not.toContain(EMAIL);
      expect(log).not.toContain("450.000");
    });
  });

  describe("avisos", () => {
    it("sem confirmar o e-mail, nenhum aviso é enviado", async () => {
      await subscribe(valid);
      await app.backgroundTasks.settled();
      mailer.messages.length = 0;
      await db.update(searchAlerts).set({ createdAt: new Date(Date.now() - 2000) });
      await seedListing({ priceCents: 40_000_000 });
      expect(await dispatchAlerts(deps(), new Date())).toBe(0);
      expect(mailer.messages).toHaveLength(0);
    });

    it("oferta compatível gera um aviso por inscrito, sem repetir", async () => {
      await subscribe(valid);
      await subscribe({ ...valid, email: SECOND });
      await app.backgroundTasks.settled();
      for (const message of [...mailer.messages]) await confirmByLink(message);
      mailer.messages.length = 0;

      // Antes da confirmação, incompatíveis e rascunho: nada.
      await seedListing({ title: "Apartamento", type: "apartment" });
      await seedListing({ title: "Casa cara", priceCents: 90_000_000 });
      await seedListing({ title: "Casa para alugar", purpose: "rent", priceCents: 300_000 });
      await seedListing({ title: "Casa em rascunho", publish: false });
      const match = await seedListing({ title: "Casa do aviso", priceCents: 42_000_000 });

      expect(await dispatchAlerts(deps(), new Date())).toBe(2);
      expect(mailer.messages.map((message) => message.to).sort()).toEqual([EMAIL, SECOND]);
      for (const message of mailer.messages) {
        expect(message.subject).toContain("Apareceu um imóvel para o seu alerta");
        expect(message.text).toContain("Casa do aviso");
        expect(message.text).toContain(`/imoveis/${match.id}`);
        expect(message.text).not.toContain("Apartamento");
        expect(message.text).not.toContain("Casa cara");
        expect(message.text).not.toContain("Casa para alugar");
        expect(message.text).not.toContain("rascunho");
        expect(message.text).toContain("Cancelar alerta:");
        expect(message.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
      }
      const [ana] = mailer.messages.filter((message) => message.to === EMAIL);
      expect(ana?.text).not.toContain(SECOND);

      mailer.messages.length = 0;
      expect(await dispatchAlerts(deps(), new Date())).toBe(0);
      expect(mailer.messages).toHaveLength(0);
      expect(await db.select().from(searchAlertNotifications)).toHaveLength(2);
    });

    it("oferta publicada antes da confirmação não é avisada", async () => {
      await seedListing({ title: "Casa antiga" });
      const { id } = await createAlert(db, EMAIL, criteria(), accepted("alert-v1"), new Date());
      await db
        .update(searchAlerts)
        .set({ confirmedAt: new Date(Date.now() + 1000) })
        .where(eq(searchAlerts.id, id));
      expect(await dispatchAlerts(deps(), new Date())).toBe(0);
    });

    it("a reivindicação impede o segundo envio da mesma oferta", async () => {
      const { id } = await createAlert(db, EMAIL, criteria(), accepted("alert-v1"), new Date());
      const { offerId } = await seedListing({ publish: false });
      expect(await claimNotification(db, id, offerId, new Date())).toBe(true);
      expect(await claimNotification(db, id, offerId, new Date())).toBe(false);
    });

    it("falha de envio devolve a reserva e registra só o código", async () => {
      const { id } = await createAlert(db, EMAIL, criteria(), accepted("alert-v1"), new Date());
      await db
        .update(searchAlerts)
        .set({ confirmedAt: new Date(Date.now() - 1000) })
        .where(eq(searchAlerts.id, id));
      await seedListing();
      const failing: Mailer = {
        isConfigured: () => true,
        send: async () => {
          throw Object.assign(new Error(`falhou para ${EMAIL}`), { code: "ECONNECTION" });
        },
      };
      expect(await dispatchAlerts({ ...deps(), mailer: failing }, new Date())).toBe(0);
      expect(await db.select().from(searchAlertNotifications)).toHaveLength(0);
      const log = lines.join("");
      expect(log).toContain("ECONNECTION");
      expect(log).not.toContain(EMAIL);
      // Na rodada seguinte, com o envio de volta, a oferta sai.
      expect(await dispatchAlerts(deps(), new Date())).toBe(1);
    });

    it("publicar pelo painel dispara o aviso depois da resposta", async () => {
      const live = await createTestApp({}, { alertDispatch: true });
      try {
        const users: SeededUsers = await seedUsers(db);
        const { id } = await createAlert(db, EMAIL, criteria(), accepted("alert-v1"), new Date());
        await db
          .update(searchAlerts)
          .set({ confirmedAt: new Date(Date.now() - 1000) })
          .where(eq(searchAlerts.id, id));
        const { id: propertyId, offerId } = await seedListing({ publish: false });
        const jar = await loginWithLink(live.app, live.mailer, users.owner.email);
        live.mailer.messages.length = 0;
        const csrf = await csrfToken(live.app, jar, `/painel/imoveis/${propertyId}`);
        const published = await browse(live.app, jar, {
          method: "POST",
          url: `/painel/imoveis/${propertyId}/ofertas/${offerId}/publicar`,
          form: { _csrf: csrf },
        });
        expect(published.statusCode).toBe(303);
        await live.app.alertDispatcher?.idle();
        const sent = live.mailer.messages.filter((message) => message.to === EMAIL);
        expect(sent).toHaveLength(1);
        expect(sent[0]?.text).toContain(house.title);
      } finally {
        await live.app.close();
      }
    });
  });

  describe("links do e-mail", () => {
    it("o GET da confirmação só mostra a página, sem dado pessoal; o POST confirma", async () => {
      await subscribe(valid);
      await app.backgroundTasks.settled();
      const url = linkIn(mailer.messages[0] as MailMessage, "/alertas/confirmar");
      const jar = new CookieJar();
      const page = await browse(app, jar, { url });
      expect(page.statusCode).toBe(200);
      expect(page.headers["cache-control"]).toBe("no-store");
      expect(page.headers["x-robots-tag"]).toBe("noindex");
      expect(page.body).toContain("Confirmar alerta");
      expect(page.body).not.toContain(EMAIL);
      expect((await rows())[0]?.confirmedAt).toBeNull();
      await browse(app, jar, { method: "POST", url, form: { _csrf: csrfFrom(page.body) } });
      expect((await rows())[0]?.confirmedAt).not.toBeNull();
      // De novo: o alerta já está confirmado.
      expect((await browse(app, jar, { url })).body).toContain("Alerta confirmado");
    });

    it("o link de descadastro apaga a inscrição", async () => {
      await subscribe(valid);
      await app.backgroundTasks.settled();
      const url = linkIn(mailer.messages[0] as MailMessage, "/alertas/cancelar");
      const jar = new CookieJar();
      const page = await browse(app, jar, { url });
      expect(page.statusCode).toBe(200);
      expect(page.body).toContain("Cancelar alerta");
      expect(page.body).not.toContain(EMAIL);
      expect(await rows()).toHaveLength(1);
      const done = await browse(app, jar, {
        method: "POST",
        url,
        form: { _csrf: csrfFrom(page.body) },
      });
      expect(done.statusCode).toBe(200);
      expect(done.body).toContain("Alerta cancelado");
      expect(await rows()).toHaveLength(0);
      // O mesmo link, depois: a página neutra.
      const reused = await app.inject({ url });
      expect(reused.statusCode).toBe(404);
      expect(reused.body).toContain("Não encontramos dados para este link.");
    });

    it("o descadastro de um clique (RFC 8058) apaga sem cookie nem CSRF", async () => {
      const { id } = await createAlert(db, EMAIL, criteria(), accepted("alert-v1"), new Date());
      await claimNotification(db, id, (await seedListing()).offerId, new Date());
      const response = await app.inject({
        method: "POST",
        url: pathOf(cancelLink(baseUrl, secret, id)),
        payload: "List-Unsubscribe=One-Click",
        headers: { "content-type": "application/x-www-form-urlencoded" },
      });
      expect(response.statusCode).toBe(200);
      expect(await rows()).toHaveLength(0);
      expect(await db.select().from(searchAlertNotifications)).toHaveLength(0);
    });

    it("o descadastro de um clique também aceita multipart/form-data", async () => {
      const { id } = await createAlert(db, EMAIL, criteria(), accepted("alert-v1"), new Date());
      const boundary = "----exemplo";
      const response = await app.inject({
        method: "POST",
        url: pathOf(cancelLink(baseUrl, secret, id)),
        payload: `--${boundary}\r\nContent-Disposition: form-data; name="List-Unsubscribe"\r\n\r\nOne-Click\r\n--${boundary}--\r\n`,
        headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
      });
      expect(response.statusCode).toBe(200);
      expect(await rows()).toHaveLength(0);
    });

    it("token adulterado, de outra finalidade ou de alerta inexistente cai na página neutra", async () => {
      const { id } = await createAlert(db, EMAIL, criteria(), accepted("alert-v1"), new Date());
      const confirm = new URL(confirmLink(baseUrl, secret, id));
      const cancel = new URL(cancelLink(baseUrl, secret, id));
      const wrongPurpose = `/alertas/cancelar?a=${id}&t=${confirm.searchParams.get("t")}`;
      const tampered = `/alertas/confirmar?a=${id}&t=${"x".repeat(43)}`;
      const missing = pathOf(cancelLink(baseUrl, secret, "00000000-0000-4000-8000-000000000000"));
      for (const url of [wrongPurpose, tampered, missing, "/alertas/confirmar"]) {
        const response = await app.inject({ url });
        expect(response.statusCode, url).toBe(404);
        expect(response.body).toContain("Não encontramos dados para este link.");
      }
      const post = await app.inject({
        method: "POST",
        url: wrongPurpose,
        payload: "List-Unsubscribe=One-Click",
        headers: { "content-type": "application/x-www-form-urlencoded" },
      });
      expect(post.statusCode).toBe(404);
      expect(await rows()).toHaveLength(1);
      expect(cancel.searchParams.get("t")).not.toBe(confirm.searchParams.get("t"));
    });
  });

  describe("prazos", () => {
    it("apaga o alerta não confirmado depois de 7 dias e mantém o confirmado", async () => {
      const now = new Date();
      const pending = await createAlert(db, EMAIL, criteria(), accepted("alert-v1"), now);
      const kept = await createAlert(db, SECOND, criteria(), accepted("alert-v1"), now);
      await db.update(searchAlerts).set({ confirmedAt: now }).where(eq(searchAlerts.id, kept.id));
      expect(await purgeExpiredAlerts(db, new Date(now.getTime() + 6 * DAY))).toBe(0);
      // Vencido, o link de confirmação já responde como inexistente, antes da limpeza.
      await db
        .update(searchAlerts)
        .set({ createdAt: new Date(now.getTime() - 8 * DAY) })
        .where(eq(searchAlerts.id, pending.id));
      const link = pathOf(confirmLink(baseUrl, secret, pending.id));
      expect((await app.inject({ url: link })).statusCode).toBe(404);
      expect(await purgeExpiredAlerts(db, now)).toBe(1);
      expect((await rows()).map((row) => row.id)).toEqual([kept.id]);
    });

    it("descadastro apaga a linha e as ofertas avisadas", async () => {
      const { id } = await createAlert(db, EMAIL, criteria(), accepted("alert-v1"), new Date());
      await claimNotification(db, id, (await seedListing()).offerId, new Date());
      expect(await cancelAlert(db, id)).toBe(true);
      expect(await db.select().from(searchAlertNotifications)).toHaveLength(0);
    });
  });

  describe("vocabulário", () => {
    it("confere os critérios da busca", () => {
      expect(parseAlertSearch({ finalidade: "rent", preco: "2.500,50" })).toEqual({
        purpose: "rent",
        propertyType: null,
        locality: null,
        maxPriceCents: 250_050,
      });
      expect(parseAlertSearch({ tipo: "castelo" })).toBeNull();
      expect(parseAlertSearch({ preco: "abc" })).toBeNull();
      expect(criteriaLabels({ ...criteria(), locality: "Praia" }, "Centro")).toEqual([
        "Casa",
        "Venda",
        "Centro",
        "Praia",
        UP_TO,
      ]);
    });
  });

  describe("teste-sentinela", () => {
    it("nenhuma resposta pública mostra o e-mail do inscrito", async () => {
      const { id: propertyId } = await seedListing();
      const marker = "sentinela175@exemplo.test";
      const { id } = await createAlert(
        db,
        marker,
        { ...criteria(), locality: "Sentinela175" },
        accepted("alert-v1"),
        new Date(),
      );
      await db.update(searchAlerts).set({ confirmedAt: new Date() }).where(eq(searchAlerts.id, id));
      const urls = [
        "/",
        emptySearch(),
        "/?local=Sentinela175",
        `/imoveis/${propertyId}`,
        "/bairros",
        `/bairros/${slug}`,
        "/privacidade",
        "/sitemap.xml",
        "/robots.txt",
        "/feed.json",
      ];
      for (const url of urls) {
        const response = await app.inject({ url });
        expect(response.body, url).not.toContain(marker);
      }
    });

    it("só o módulo do alerta lê as tabelas, e nenhum código público as importa", () => {
      const users: string[] = [];
      const walk = (dir: string) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const path = join(dir, entry.name);
          if (entry.isDirectory()) walk(path);
          else if (/searchAlert/.test(readFileSync(path, "utf8"))) users.push(path);
        }
      };
      walk("src");
      expect(users.sort()).toEqual(["src/alerts/alerts.ts", "src/db/schema.ts"]);
    });
  });
});
