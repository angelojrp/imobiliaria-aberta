import { createPublicKey, verify } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  addOffer,
  createListing,
  findProperty,
  publishOffer,
  setResponsibleMember,
} from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import { signFormStamp } from "../src/contacts/form-guard.js";
import { writeContactAlertPreference } from "../src/contacts/new-contact-alert.js";
import { OWNER_LEAD_PATH } from "../src/contacts/owner-lead.js";
import { appSettings, contacts, properties, pushSubscriptions } from "../src/db/schema.js";
import { SafeFetchError } from "../src/net/safe-fetch.js";
import { DATA_ENTRY, MANIFEST_ENTRY } from "../src/portability/format.js";
import { ZipReader } from "../src/portability/zip.js";
import { MAX_DEVICES_PER_USER, saveDevice } from "../src/push/devices.js";
import { parsePushEndpoint } from "../src/push/endpoints.js";
import { ensurePushKeys, PUSH_KEYS_SETTING, readPushKeys } from "../src/push/keys.js";
import {
  encryptPushPayload,
  generateVapidKeys,
  isVapidKeyPair,
  MAX_PLAINTEXT_BYTES,
  parseSubscriptionKeys,
  vapidAuthorization,
} from "../src/push/webpush.js";
import { identityRows, SITE_KEYS } from "../src/site/settings.js";
import {
  browse,
  CookieJar,
  csrfFrom,
  loginWithLink,
  nextAddress,
  type SeededBroker,
  type SeededUsers,
  seedBroker,
  seedUsers,
} from "./auth-helpers.js";
import {
  createTestApp,
  resetAuthData,
  resetCatalogData,
  seedNeighborhood,
  TEST_BASE_URL,
  termFrom,
} from "./helpers.js";
import { CapturingPush, FakeDevice, readVapid } from "./push-helpers.js";
import { loadWorker, SW_SOURCE } from "./service-worker-harness.js";

const b64 = (text: string) => Buffer.from(text, "base64url");

// ── Criptografia (RFC 8291 e RFC 8292) ───────────────────────────────────────

describe("cifra da mensagem (RFC 8291)", () => {
  // Exemplo da RFC 8291, §5 e Apêndice A.
  const RFC = {
    plaintext: "When I grow up, I want to be a watermelon",
    uaPublic:
      "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
    auth: "BTBZMqHH6r4Tts7J_aSIgg",
    asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
    salt: "DGv6ra1nlYgDCS1FRnbzlw",
    body:
      "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml" +
      "mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT" +
      "pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
  };

  it("reproduz byte a byte o exemplo do Apêndice A", () => {
    const body = encryptPushPayload({
      plaintext: Buffer.from(RFC.plaintext, "ascii"),
      keys: { p256dh: b64(RFC.uaPublic), auth: b64(RFC.auth) },
      salt: b64(RFC.salt),
      senderPrivateKey: b64(RFC.asPrivate),
    });
    expect(body.toString("base64url")).toBe(RFC.body);
  });

  it("sorteia o sal e a chave a cada mensagem, e o aparelho decifra", () => {
    const device = new FakeDevice();
    const { p256dh, auth } = device.subscription();
    const keys = parseSubscriptionKeys(p256dh, auth);
    if (!keys) throw new Error("Chaves do aparelho recusadas.");
    const text = "Novo pedido de visita · ação em São José";
    const first = encryptPushPayload({ plaintext: Buffer.from(text, "utf8"), keys });
    const second = encryptPushPayload({ plaintext: Buffer.from(text, "utf8"), keys });
    expect(first.equals(second)).toBe(false);
    expect(device.decrypt(first)).toBe(text);
    expect(device.decrypt(second)).toBe(text);
    // Outro aparelho não abre a mensagem.
    expect(() => new FakeDevice().decrypt(first)).toThrow();
  });

  it("recusa a mensagem que não cabe num registro", () => {
    const { p256dh, auth } = new FakeDevice().subscription();
    const keys = parseSubscriptionKeys(p256dh, auth);
    if (!keys) throw new Error("Chaves do aparelho recusadas.");
    const fits = Buffer.alloc(MAX_PLAINTEXT_BYTES, 0x61);
    expect(encryptPushPayload({ plaintext: fits, keys }).length).toBe(16 + 4 + 1 + 65 + 4096);
    expect(() =>
      encryptPushPayload({ plaintext: Buffer.alloc(MAX_PLAINTEXT_BYTES + 1), keys }),
    ).toThrow(RangeError);
  });

  it("confere as chaves do navegador: tamanho, formato e ponto na curva", () => {
    const { p256dh, auth } = new FakeDevice().subscription();
    expect(parseSubscriptionKeys(p256dh, auth)).not.toBeNull();
    // Ponto que não está na curva P-256.
    expect(parseSubscriptionKeys(`B${"A".repeat(86)}`, auth)).toBeNull();
    // Chave comprimida, curta, com base64 comum ou com sobra.
    expect(parseSubscriptionKeys(p256dh.slice(0, 44), auth)).toBeNull();
    expect(parseSubscriptionKeys(p256dh.replace(/[-_]/g, "+"), `${auth}==`)).toBeNull();
    expect(parseSubscriptionKeys(`${p256dh}AAAA`, auth)).toBeNull();
    expect(parseSubscriptionKeys(p256dh, auth.slice(0, 10))).toBeNull();
    expect(parseSubscriptionKeys(p256dh, `${auth}AAAA`)).toBeNull();
    expect(parseSubscriptionKeys("", "")).toBeNull();
  });
});

describe("identificação do servidor (VAPID, RFC 8292)", () => {
  // Exemplo da RFC 8292, §2.4.
  const RFC = {
    unsigned:
      "eyJ0eXAiOiJKV1QiLCJhbGciOiJFUzI1NiJ9.eyJhdWQiOiJodHRwczovL3B1c2guZXhhbXBsZS5uZXQiLCJleHAiOjE0NTM1MjM3NjgsInN1YiI6Im1haWx0bzpwdXNoQGV4YW1wbGUuY29tIn0",
    signature:
      "i3CYb7t4xfxCDquptFOepC9GAu_HLGkMlMuCGSK2rpiUfnK9ojFwDXb1JrErtmysazNjjvW2L9OkSSHzvoD1oA",
    x: "DUfHPKLVFQzVvnCPGyfucbECzPDa7rWbXriLcysAjEc",
    y: "F6YK5h4SDYic-dRuU_RCPCfA5aq9ojSwk5Y2EmClBPs",
  };

  it("monta o JWT do exemplo, com a assinatura no formato que a RFC usa", () => {
    const keys = generateVapidKeys();
    const header = vapidAuthorization({
      audience: "https://push.example.net",
      subject: "mailto:push@example.com",
      keys,
      expiresAt: 1453523768,
    });
    const parts = readVapid(header);
    // Mesmo cabeçalho e mesmos campos do exemplo, na mesma ordem.
    expect(header.startsWith(`vapid t=${RFC.unsigned}.`)).toBe(true);
    expect(parts.key).toBe(keys.publicKey);
    expect(parts.verified).toBe(true);
    // A conferência usada aqui aceita a assinatura do exemplo da RFC.
    const rfcKey = createPublicKey({
      format: "jwk",
      key: { kty: "EC", crv: "P-256", x: RFC.x, y: RFC.y },
    });
    expect(
      verify(
        "sha256",
        Buffer.from(RFC.unsigned, "ascii"),
        { key: rfcKey, dsaEncoding: "ieee-p1363" },
        b64(RFC.signature),
      ),
    ).toBe(true);
  });

  it("gera pares de chaves P-256 no tamanho certo", () => {
    for (let i = 0; i < 20; i++) {
      const keys = generateVapidKeys();
      expect(b64(keys.publicKey)).toHaveLength(65);
      expect(b64(keys.privateKey)).toHaveLength(32);
      expect(isVapidKeyPair(keys)).toBe(true);
    }
    const [one, other] = [generateVapidKeys(), generateVapidKeys()];
    expect(isVapidKeyPair({ publicKey: one.publicKey, privateKey: other.privateKey })).toBe(false);
    expect(isVapidKeyPair({ publicKey: "x", privateKey: "y" })).toBe(false);
  });
});

describe("serviços de notificação aceitos", () => {
  it("aceita os serviços dos navegadores conhecidos, em https", () => {
    for (const endpoint of [
      "https://fcm.googleapis.com/fcm/send/abc:def",
      "https://fcm.googleapis.com/wp/abc",
      "https://updates.push.services.mozilla.com/wpush/v2/gAAAA",
      "https://web.push.apple.com/QGnQ",
      "https://wns2-par02p.notify.windows.com/w/?token=BQYAAAD",
    ]) {
      expect(parsePushEndpoint(endpoint)?.href).toBe(endpoint);
    }
  });

  it("recusa qualquer outro endereço", () => {
    for (const endpoint of [
      "",
      "não é endereço",
      "http://fcm.googleapis.com/fcm/send/abc",
      "https://fcm.googleapis.com:8443/fcm/send/abc",
      "https://usuario:senha@fcm.googleapis.com/fcm/send/abc",
      "https://fcm.googleapis.com.exemplo.test/fcm/send/abc",
      "https://xfcm.googleapis.com/fcm/send/abc",
      "https://outro.googleapis.com/fcm/send/abc",
      "https://push.apple.com.exemplo.test/abc",
      "https://exemplo.test/?u=https://fcm.googleapis.com/",
      "https://127.0.0.1/fcm/send/abc",
      "https://169.254.169.254/latest/meta-data",
      "https://[::1]/abc",
      "https://localhost/abc",
      "ftp://fcm.googleapis.com/abc",
      `https://fcm.googleapis.com/${"a".repeat(2100)}`,
    ]) {
      expect(parsePushEndpoint(endpoint)).toBeNull();
    }
  });
});

// ── Painel e envio ───────────────────────────────────────────────────────────

const PUSH = "/painel/avisos-no-celular";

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
  neighborhoodId: null,
  reference: "",
  latitude: null,
  longitude: null,
  locationPrecision: "neighborhood",
};

/** Dados do interessado marcados: nenhum deles pode aparecer no aviso. */
const LEAD = {
  name: "Sentinela Interessada",
  phone: "(11) 97654-3210",
  digits: "976543210",
  email: "sentinela.interessada@exemplo.test",
  message: "Mensagem-sentinela do interessado",
};

const validForm = {
  tipo: "visita",
  nome: LEAD.name,
  telefone: LEAD.phone,
  email: LEAD.email,
  periodo: "manha",
  mensagem: LEAD.message,
  consentimento: "sim",
};

describe("avisos no celular (#234)", async () => {
  const push = new CapturingPush();
  const logLines: string[] = [];
  const logStream = new Writable({
    write(chunk, _encoding, done) {
      logLines.push(String(chunk));
      done();
    },
  });
  const { app, db, mailer, config } = await createTestApp(
    { LOG_LEVEL: "info" },
    { pushTransport: push.transport, logStream },
  );
  const secret = config.AUTH_SECRET;
  const origin = new URL(TEST_BASE_URL).origin;
  let team: SeededUsers;
  let broker: SeededBroker;

  afterAll(async () => {
    await resetCatalogData(db);
    await resetAuthData(db);
    await app.close();
  });

  beforeEach(async () => {
    await resetCatalogData(db);
    house.neighborhoodId = await seedNeighborhood(db, "Centro");
    house.locationPrecision = "neighborhood";
    await resetAuthData(db);
    await db
      .insert(appSettings)
      .values([
        ...identityRows({ name: "Imobiliária Exemplo", city: "Cidade Exemplo", color: "#1f5f8b" }),
        { key: SITE_KEYS.whatsapp, value: "5573999990000" },
      ]);
    team = await seedUsers(db);
    broker = await seedBroker(db);
    mailer.messages.length = 0;
    push.sent.length = 0;
    push.respond = () => 201;
    logLines.length = 0;
  });

  async function seedListing(memberId?: string) {
    const id = await createListing(db, house, { purpose: "sale", priceCents: 48_000_000 });
    await addOffer(db, id, { purpose: "rent", priceCents: 250_000 });
    const offers = (await findProperty(db, id))?.offers ?? [];
    for (const offer of offers) await publishOffer(db, id, offer.id);
    if (memberId) await setResponsibleMember(db, id, memberId);
    return id;
  }

  async function submit(id: string, form: Record<string, string> = validForm) {
    const jar = new CookieJar();
    const page = await browse(app, jar, { url: `/imoveis/${id}?finalidade=sale` });
    const value = (name: string) =>
      page.body.match(new RegExp(`name="${name}" value="([^"]*)"`))?.[1] ?? "";
    const response = await browse(app, jar, {
      method: "POST",
      url: `/imoveis/${id}/pedido`,
      form: {
        _csrf: csrfFrom(page.body),
        termo: termFrom(page.body),
        oferta: value("oferta"),
        origem: value("origem"),
        t: signFormStamp(secret, new Date(Date.now() - 10_000)),
        ...form,
      },
      remoteAddress: nextAddress(),
    });
    await app.backgroundTasks.settled();
    return response;
  }

  /** Ativa os avisos no aparelho, como o script faz depois da permissão do navegador. */
  async function enable(jar: CookieJar, device: FakeDevice) {
    const page = await browse(app, jar, { url: PUSH });
    return browse(app, jar, {
      method: "POST",
      url: `${PUSH}/aparelhos`,
      form: { _csrf: csrfFrom(page.body), ...device.subscription() },
    });
  }

  /** Conferência que o script faz ao abrir o painel num aparelho já inscrito. */
  async function conferir(jar: CookieJar, device: FakeDevice) {
    const page = await browse(app, jar, { url: "/painel" });
    const csrf = page.body.match(/data-csrf="([^"]+)"/)?.[1] ?? "";
    return browse(app, jar, {
      method: "POST",
      url: `${PUSH}/conferir`,
      form: device.subscription(),
      headers: { "x-csrf-token": csrf },
    });
  }

  const devices = () => db.select().from(pushSubscriptions);
  const login = (email: string) => loginWithLink(app, mailer, email);

  /** Id do aparelho na lista da tela, pelo botão de teste. */
  async function listedIds(jar: CookieJar) {
    const page = await browse(app, jar, { url: PUSH });
    return [...page.body.matchAll(/aparelhos\/([0-9a-f-]{36})\/testar/g)].map((match) => match[1]);
  }

  // ── Tela ───────────────────────────────────────────────────────────────────

  it("a tela abre para o dono e o corretor, por Minha conta; o assistente não a tem", async () => {
    for (const email of [team.owner.email, broker.email]) {
      const jar = await login(email);
      const account = await browse(app, jar, { url: "/painel/seguranca" });
      expect(account.body).toContain(`href="${PUSH}"`);
      expect(account.body).toContain("Avisos no celular");
      expect(account.body).toContain("Nenhum aparelho ativado.");
      const page = await browse(app, jar, { url: PUSH });
      expect(page.statusCode).toBe(200);
      expect(page.body).toContain("<h1>Avisos no celular</h1>");
      expect(page.headers["cache-control"]).toBe("no-store");
    }
    const assistant = await login(team.assistant.email);
    const account = await browse(app, assistant, { url: "/painel/seguranca" });
    expect(account.body).not.toContain(PUSH);
    expect(account.body).not.toContain("avisos-celular.js");
    expect((await browse(app, assistant, { url: PUSH })).statusCode).toBe(404);
    const device = new FakeDevice();
    const refused = await browse(app, assistant, {
      method: "POST",
      url: `${PUSH}/aparelhos`,
      form: { _csrf: csrfFrom(account.body), ...device.subscription() },
    });
    expect(refused.statusCode).toBe(404);
    expect(await devices()).toHaveLength(0);
  });

  it("sem sessão, a tela leva à entrada e a gravação é recusada", async () => {
    const response = await app.inject({ url: PUSH });
    expect(response.statusCode).toBe(303);
    expect(response.headers.location).toBe("/entrar?voltar=%2Fpainel%2Favisos-no-celular");
    const post = await app.inject({
      method: "POST",
      url: `${PUSH}/aparelhos`,
      payload: new FakeDevice().subscription(),
    });
    expect(post.statusCode).toBe(401);
    expect(await devices()).toHaveLength(0);
  });

  it("sem JavaScript ou sem suporte, a tela explica e não pede permissão sozinha", async () => {
    const jar = await login(team.owner.email);
    const page = await browse(app, jar, { url: PUSH });
    // A explicação aparece por padrão; o botão só aparece pelo script, depois da detecção.
    expect(page.body).toMatch(/<div class="alert alert-warn"[^>]*data-push-state="unsupported">/);
    expect(page.body).toContain("O painel continua funcionando");
    expect(page.body).toMatch(/<button[^>]*data-push-enable[^>]*hidden/);
    expect(page.body).toMatch(/data-push-state="ios-install"[^>]*hidden/);
    expect(page.body).toMatch(/data-push-state="denied"[^>]*hidden/);
    // No iPhone sem o painel instalado, a tela leva ao passo a passo da #233.
    expect(page.body).toContain('<a href="/painel/aplicativo">Ver como instalar</a>');
    // A tela explica a troca de endereço e o que desliga os avisos.
    expect(page.body).toContain(new URL(TEST_BASE_URL).host);
    expect(page.body).toContain("Se o endereço");
    expect(page.body).toContain("mudar, ative os avisos de novo em cada aparelho");
    expect(page.body).toContain("Sair da conta neste aparelho");
    expect(page.body).toContain("Nenhum aparelho ativado.");
    expect(page.body).toContain('src="/assets/avisos-celular.js"');
    // A chave pública de envio vai para o navegador; a privada, nunca.
    const key = page.body.match(/data-push-key="([\w-]+)"/)?.[1] ?? "";
    expect(b64(key)).toHaveLength(65);
  });

  // ── Chaves de envio ────────────────────────────────────────────────────────

  it("gera as chaves de envio uma vez, com a privada cifrada", async () => {
    expect(await readPushKeys(db, secret, origin)).toBeNull();
    const jar = await login(team.owner.email);
    const key = (await browse(app, jar, { url: PUSH })).body.match(/data-push-key="([\w-]+)"/)?.[1];
    const again = (await browse(app, await login(broker.email), { url: PUSH })).body.match(
      /data-push-key="([\w-]+)"/,
    )?.[1];
    expect(again).toBe(key);

    const keys = await readPushKeys(db, secret, origin);
    if (!keys) throw new Error("Chaves não gravadas.");
    expect(keys.publicKey).toBe(key);
    expect(isVapidKeyPair(keys)).toBe(true);
    const [row] = await db.select().from(appSettings).where(eq(appSettings.key, PUSH_KEYS_SETTING));
    const stored = JSON.parse(row?.value ?? "{}") as Record<string, string>;
    expect(stored.publicKey).toBe(key);
    expect(stored.origin).toBe(origin);
    // Formato de encryptSecret; o escalar em claro não está na linha.
    expect(stored.privateKey).toMatch(/^v2\./);
    expect(row?.value).not.toContain(keys.privateKey);
  });

  it("duas aberturas ao mesmo tempo ficam com o mesmo par", async () => {
    const all = await Promise.all(
      Array.from({ length: 6 }, () => ensurePushKeys(db, secret, origin)),
    );
    expect(new Set(all.map((keys) => keys.publicKey)).size).toBe(1);
  });

  it("trocar o endereço do site ou o AUTH_SECRET gera outro par e apaga os aparelhos", async () => {
    const jar = await login(team.owner.email);
    await enable(jar, new FakeDevice());
    const first = await readPushKeys(db, secret, origin);
    expect(await devices()).toHaveLength(1);

    // Outro endereço: as chaves gravadas não valem para o envio, e a tela gera outras.
    const moved = "https://novo-endereco.test";
    expect(await readPushKeys(db, secret, moved)).toBeNull();
    const second = await ensurePushKeys(db, secret, moved);
    expect(second.publicKey).not.toBe(first?.publicKey);
    expect(await devices()).toHaveLength(0);
    expect(await readPushKeys(db, secret, origin)).toBeNull();

    // Outro AUTH_SECRET: a chave privada não abre mais.
    const session = await login(team.owner.email);
    await db.delete(pushSubscriptions);
    expect(
      await saveDevice(db, secret, await ownerOf(session), new FakeDevice().subscription()),
    ).toBe("saved");
    const other = "outro-segredo-0123456789abcdef0123456789";
    expect(await readPushKeys(db, other, moved)).toBeNull();
    const third = await ensurePushKeys(db, other, moved);
    expect(third.publicKey).not.toBe(second.publicKey);
    expect(await devices()).toHaveLength(0);
  });

  /** Dono e sessão de um navegador simulado, lidos do banco. */
  async function ownerOf(jar: CookieJar) {
    const before = new Set((await devices()).map((row) => row.id));
    await enable(jar, new FakeDevice());
    const [row] = (await devices()).filter((item) => !before.has(item.id));
    if (!row) throw new Error("Aparelho não gravado.");
    await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, row.id));
    return { userId: row.userId, sessionId: row.sessionId };
  }

  it("as chaves de envio e os aparelhos não entram na exportação", async () => {
    const jar = await login(team.owner.email);
    const device = new FakeDevice();
    await enable(jar, device);
    const keys = await readPushKeys(db, secret, origin);
    if (!keys) throw new Error("Chaves não gravadas.");
    const response = await browse(app, jar, { url: "/painel/dados/exportar" });
    expect(response.statusCode).toBe(200);
    const path = join(mkdtempSync(join(tmpdir(), "imobiliaria-aberta-teste-push-")), "pacote.zip");
    writeFileSync(path, response.rawPayload);
    const zip = await ZipReader.open(path);
    const text = [
      String(await zip.read(MANIFEST_ENTRY, 65_536)),
      String(await zip.read(DATA_ENTRY, 10_000_000)),
      [...zip.entries.keys()].join("\n"),
    ].join("\n");
    await zip.close();
    const { endpoint, p256dh, auth } = device.subscription();
    for (const secretText of [
      endpoint,
      p256dh,
      auth,
      keys.publicKey,
      keys.privateKey,
      PUSH_KEYS_SETTING,
      "push",
      "fcm.googleapis.com",
    ]) {
      expect(text).not.toContain(secretText);
    }
  });

  // ── Ativar, listar, remover ────────────────────────────────────────────────

  it("ativa o aparelho da sessão, guarda o segredo cifrado e o mostra na lista", async () => {
    const jar = await login(team.owner.email);
    const device = new FakeDevice();
    const response = await enable(jar, device);
    expect(response.statusCode).toBe(303);
    expect(response.headers.location).toBe(`${PUSH}?aviso=ativado`);

    const [row] = await devices();
    if (!row) throw new Error("Aparelho não gravado.");
    expect(row.userId).toBe(team.owner.id);
    expect(row.endpoint).toBe(device.endpoint);
    expect(row.p256dh).toBe(device.subscription().p256dh);
    expect(row.authEncrypted).toMatch(/^v2\./);
    expect(row.authEncrypted).not.toContain(device.subscription().auth);

    const page = await browse(app, jar, { url: `${PUSH}?aviso=ativado` });
    expect(page.body).toContain("Avisos ativados neste aparelho.");
    expect(page.body).toContain("Este aparelho recebe os avisos.");
    expect(page.body).toMatch(/data-push-active="1"/);
    expect(page.body).toContain("Este aparelho");
    expect(page.body).toContain("Enviar aviso de teste");
    expect(page.body).toContain("Remover");
    // A lista não mostra o endereço nem as chaves do aparelho.
    expect(page.body).not.toContain(device.endpoint);
    expect(page.body).not.toContain(device.subscription().p256dh);
    expect(page.body).not.toContain(device.subscription().auth);
    const account = await browse(app, jar, { url: "/painel/seguranca" });
    expect(account.body).toContain("1 aparelho ativado.");

    // Ativar de novo no mesmo aparelho não duplica.
    await enable(jar, device);
    expect(await devices()).toHaveLength(1);
    // Outra inscrição na mesma sessão troca a anterior.
    const renewed = new FakeDevice();
    await enable(jar, renewed);
    expect((await devices()).map((item) => item.endpoint)).toEqual([renewed.endpoint]);
  });

  it("o aparelho ativado por outra pessoa no mesmo navegador passa a ser dela", async () => {
    const device = new FakeDevice();
    await enable(await login(team.owner.email), device);
    await enable(await login(broker.email), device);
    const rows = await devices();
    expect(rows.map((row) => row.userId)).toEqual([broker.id]);
  });

  it("recusa o endereço fora da lista de serviços e as chaves inválidas, sem gravar", async () => {
    const jar = await login(team.owner.email);
    const page = await browse(app, jar, { url: PUSH });
    const csrf = csrfFrom(page.body);
    const good = new FakeDevice().subscription();
    for (const form of [
      { ...good, endpoint: "https://interno.exemplo.test/push/abc" },
      { ...good, endpoint: "http://fcm.googleapis.com/fcm/send/abc" },
      { ...good, endpoint: "https://127.0.0.1/abc" },
      { ...good, endpoint: "https://169.254.169.254/latest/meta-data" },
      { ...good, p256dh: `B${"A".repeat(86)}` },
      { ...good, auth: "curto" },
    ]) {
      const response = await browse(app, jar, {
        method: "POST",
        url: `${PUSH}/aparelhos`,
        form: { _csrf: csrf, ...form },
      });
      expect(response.statusCode).toBe(303);
      expect(response.headers.location).toBe(`${PUSH}?aviso=invalido`);
    }
    expect(await devices()).toHaveLength(0);
    expect((await browse(app, jar, { url: `${PUSH}?aviso=invalido` })).body).toContain(
      "serviço de notificação que o site não reconhece",
    );
    // Campo faltando: o formulário nem é lido.
    const partial = await browse(app, jar, {
      method: "POST",
      url: `${PUSH}/aparelhos`,
      form: { _csrf: csrf, endpoint: good.endpoint, p256dh: good.p256dh },
    });
    expect(partial.statusCode).toBe(400);
    // Sem o token CSRF, 403.
    const forged = await browse(app, jar, {
      method: "POST",
      url: `${PUSH}/aparelhos`,
      form: good,
    });
    expect(forged.statusCode).toBe(403);
    expect(await devices()).toHaveLength(0);
  });

  it(`aceita até ${MAX_DEVICES_PER_USER} aparelhos por pessoa`, async () => {
    const jar = await login(team.owner.email);
    const owner = await ownerOf(jar);
    // Outras sessões da mesma pessoa, cada uma com um aparelho.
    for (let i = 0; i < MAX_DEVICES_PER_USER; i++) {
      const other = await ownerOf(await login(team.owner.email));
      expect(await saveDevice(db, secret, other, new FakeDevice().subscription())).toBe("saved");
    }
    const device = new FakeDevice();
    const response = await enable(jar, device);
    expect(response.headers.location).toBe(`${PUSH}?aviso=limite`);
    expect(await devices()).toHaveLength(MAX_DEVICES_PER_USER);
    expect(await saveDevice(db, secret, owner, device.subscription())).toBe("limit");
  });

  it("remove o próprio aparelho; o de outra pessoa não", async () => {
    const owner = await login(team.owner.email);
    const other = await login(broker.email);
    await enable(owner, new FakeDevice());
    await enable(other, new FakeDevice());
    const [ownerDevice] = await listedIds(owner);
    const page = await browse(app, other, { url: PUSH });
    expect(page.body).not.toContain(ownerDevice ?? "id-ausente");

    const refused = await browse(app, other, {
      method: "POST",
      url: `${PUSH}/aparelhos/${ownerDevice}/remover`,
      form: { _csrf: csrfFrom(page.body) },
    });
    expect(refused.headers.location).toBe(`${PUSH}?aviso=nao-encontrado`);
    expect(await devices()).toHaveLength(2);

    const ownerPage = await browse(app, owner, { url: PUSH });
    const removed = await browse(app, owner, {
      method: "POST",
      url: `${PUSH}/aparelhos/${ownerDevice}/remover`,
      form: { _csrf: csrfFrom(ownerPage.body) },
    });
    expect(removed.headers.location).toBe(`${PUSH}?aviso=removido`);
    expect((await devices()).map((row) => row.userId)).toEqual([broker.id]);
  });

  // ── Aviso de contato novo ──────────────────────────────────────────────────

  it("avisa os aparelhos dos donos, sem nenhum dado do interessado", async () => {
    const device = new FakeDevice();
    await enable(await login(team.owner.email), device);
    const brokerDevice = new FakeDevice();
    await enable(await login(broker.email), brokerDevice);

    const response = await submit(await seedListing());
    expect(response.statusCode).toBe(303);
    const [contact] = await db.select().from(contacts);
    if (!contact) throw new Error("Pedido não gravado.");

    // Só o aparelho do dono: ninguém com acesso atende este imóvel.
    expect(push.sent).toHaveLength(1);
    const [request] = push.to(device);
    if (!request) throw new Error("Aviso não enviado.");
    expect(device.read(request)).toEqual({
      title: "Novo pedido de visita",
      body: `${house.title} · Centro`,
      path: `/painel/contatos/${contact.id}`,
      tag: `contato-${contact.id}`,
    });

    // O pedido ao serviço de notificação: cifrado, com TTL e a identificação do site.
    expect(request.headers).toMatchObject({
      "content-encoding": "aes128gcm",
      "content-type": "application/octet-stream",
      ttl: "86400",
      urgency: "high",
    });
    expect(Object.keys(request.headers).sort()).toEqual([
      "authorization",
      "content-encoding",
      "content-type",
      "ttl",
      "urgency",
    ]);
    const vapid = readVapid(request.headers.authorization);
    expect(vapid.verified).toBe(true);
    expect(vapid.header).toEqual({ typ: "JWT", alg: "ES256" });
    expect(vapid.claims.aud).toBe("https://fcm.googleapis.com");
    // O contato enviado ao serviço é o endereço do site, sem e-mail de ninguém.
    expect(vapid.claims.sub).toBe(origin);
    const seconds = Date.now() / 1000;
    expect(vapid.claims.exp).toBeGreaterThan(seconds);
    expect(vapid.claims.exp).toBeLessThanOrEqual(seconds + 24 * 60 * 60);
    expect(vapid.key).toBe((await readPushKeys(db, secret, origin))?.publicKey);

    // Teste-sentinela (ADR-011 §8): nada de quem pediu no aviso, nem em volta dele.
    const everything = [
      device.decrypt(request.body),
      JSON.stringify(request.headers),
      request.endpoint,
      request.body.toString("latin1"),
    ].join("\n");
    for (const text of [LEAD.name, "Sentinela", LEAD.digits, LEAD.email, LEAD.message]) {
      expect(everything).not.toContain(text);
    }
    // O e-mail da #232 sai junto, como antes.
    expect(
      mailer.messages.filter((item) => item.subject.startsWith("Novo pedido de visita")),
    ).toHaveLength(1);
  });

  it("avisa só o corretor atribuído com acesso, em todos os aparelhos dele", async () => {
    const ownerDevice = new FakeDevice();
    await enable(await login(team.owner.email), ownerDevice);
    const phone = new FakeDevice();
    const tablet = new FakeDevice("https://web.push.apple.com/QGnQexemplo");
    await enable(await login(broker.email), phone);
    await enable(await login(broker.email), tablet);

    await submit(await seedListing(broker.memberId), { ...validForm, tipo: "informacao" });
    expect(push.to(ownerDevice)).toHaveLength(0);
    expect(push.sent.map((request) => request.endpoint).sort()).toEqual(
      [phone.endpoint, tablet.endpoint].sort(),
    );
    const [request] = push.to(tablet);
    if (!request) throw new Error("Aviso não enviado.");
    expect(tablet.read(request).title).toBe("Novo pedido de informação");
    expect(readVapid(request.headers.authorization).claims.aud).toBe("https://web.push.apple.com");
  });

  it("o bairro segue a precisão pública do anúncio e não se repete no título", async () => {
    const device = new FakeDevice();
    await enable(await login(team.owner.email), device);
    const body = () => {
      const request = push.to(device).at(-1);
      if (!request) throw new Error("Aviso não enviado.");
      return device.read(request).body;
    };

    // Anúncio que mostra só o município: o bairro não vai no aviso.
    const hidden = await seedListing();
    await db.update(properties).set({ locationPrecision: "city" }).where(eq(properties.id, hidden));
    await submit(hidden);
    expect(body()).toBe(house.title);

    // Título que já diz o bairro: não repete.
    const named = await seedListing();
    await db
      .update(properties)
      .set({ title: "Apartamento no centro" })
      .where(eq(properties.id, named));
    await submit(named, { ...validForm, telefone: "(11) 97654-3211" });
    expect(body()).toBe("Apartamento no centro");
  });

  it("o pedido do proprietário avisa só com o tipo e a finalidade", async () => {
    const device = new FakeDevice();
    await enable(await login(team.owner.email), device);
    const jar = new CookieJar();
    const page = await browse(app, jar, { url: OWNER_LEAD_PATH });
    await browse(app, jar, {
      method: "POST",
      url: OWNER_LEAD_PATH,
      form: {
        _csrf: csrfFrom(page.body),
        termo: termFrom(page.body),
        t: signFormStamp(secret, new Date(Date.now() - 10_000)),
        finalidade: "vender",
        tipo: "house",
        uf: "BA",
        municipio: "2925303",
        bairro: "Bairro-sentinela",
        area: "120",
        quartos: "3",
        nome: LEAD.name,
        telefone: LEAD.phone,
        email: "",
        mensagem: LEAD.message,
        consentimento: "sim",
      },
      remoteAddress: nextAddress(),
    });
    await app.backgroundTasks.settled();
    const [contact] = await db.select().from(contacts);
    const [request] = push.to(device);
    if (!request || !contact) throw new Error("Aviso não enviado.");
    const text = device.decrypt(request.body);
    expect(JSON.parse(text)).toEqual({
      title: "Novo pedido de proprietário",
      body: "Casa · quer vender",
      path: `/painel/contatos/${contact.id}`,
      tag: `contato-${contact.id}`,
    });
    for (const secretText of ["Bairro-sentinela", "Sentinela", LEAD.digits, LEAD.message]) {
      expect(text).not.toContain(secretText);
    }
  });

  it("o pedido repetido não avisa de novo, e o e-mail desligado não desliga o celular", async () => {
    const device = new FakeDevice();
    await enable(await login(team.owner.email), device);
    await writeContactAlertPreference(db, team.owner.id, false);
    mailer.messages.length = 0;
    const id = await seedListing();
    await submit(id);
    await submit(id, { ...validForm, mensagem: "Outra mensagem" });
    expect(await db.select().from(contacts)).toHaveLength(1);
    expect(push.to(device)).toHaveLength(1);
    // Só a confirmação ao interessado saiu por e-mail.
    expect(mailer.messages.map((message) => message.to)).toEqual([LEAD.email]);
  });

  it("falha no aviso não impede a gravação do pedido nem o e-mail, e o log não leva o endereço", async () => {
    const device = new FakeDevice();
    const other = new FakeDevice();
    await enable(await login(team.owner.email), device);
    await enable(await login(team.owner.email), other);
    push.respond = (request) =>
      request.endpoint === device.endpoint ? new SafeFetchError("timeout") : 500;
    mailer.messages.length = 0;

    const response = await submit(await seedListing());
    expect(response.statusCode).toBe(303);
    expect(await db.select().from(contacts)).toHaveLength(1);
    expect(push.sent).toHaveLength(2);
    expect(mailer.messages.map((message) => message.to).sort()).toEqual(
      [LEAD.email, team.owner.email].sort(),
    );
    // Os dois aparelhos continuam na lista: só 404 e 410 os tiram.
    expect(await devices()).toHaveLength(2);
    const log = logLines.join("");
    expect(log).toContain("aviso no celular não enviado");
    expect(log).toContain('"code":"timeout"');
    expect(log).toContain("aviso no celular recusado pelo serviço de notificação");
    expect(log).toContain('"status":500');
    for (const text of [device.endpoint, other.endpoint, "fcm.googleapis.com", team.owner.email]) {
      expect(log).not.toContain(text);
    }
  });

  it("sem e-mail de envio, o aviso no celular sai do mesmo jeito", async () => {
    const offlinePush = new CapturingPush();
    const offline = await createTestApp(
      {},
      { emailConfigured: false, pushTransport: offlinePush.transport },
    );
    try {
      const id = await seedListing();
      const device = new FakeDevice();
      const [session] = await devicesOwner(team.owner.email);
      if (!session) throw new Error("Sessão do dono não encontrada.");
      await ensurePushKeys(offline.db, secret, origin);
      await saveDevice(offline.db, secret, session, device.subscription());

      const jar = new CookieJar();
      const page = await browse(offline.app, jar, { url: `/imoveis/${id}` });
      const value = (name: string) =>
        page.body.match(new RegExp(`name="${name}" value="([^"]*)"`))?.[1] ?? "";
      const response = await browse(offline.app, jar, {
        method: "POST",
        url: `/imoveis/${id}/pedido`,
        form: {
          _csrf: csrfFrom(page.body),
          termo: termFrom(page.body),
          oferta: value("oferta"),
          origem: value("origem"),
          t: signFormStamp(secret, new Date(Date.now() - 10_000)),
          ...validForm,
        },
        remoteAddress: nextAddress(),
      });
      await offline.app.backgroundTasks.settled();
      expect(response.statusCode).toBe(303);
      expect(offline.mailer.messages).toHaveLength(0);
      expect(offlinePush.to(device)).toHaveLength(1);
    } finally {
      await offline.app.close();
    }
  });

  /** Dono e sessão de quem entra agora, para gravar um aparelho direto no banco. */
  async function devicesOwner(email: string) {
    return [await ownerOf(await login(email))];
  }

  it("o aparelho que o serviço informa como inativo é removido", async () => {
    const gone = new FakeDevice();
    const missing = new FakeDevice();
    const alive = new FakeDevice();
    await enable(await login(team.owner.email), gone);
    await enable(await login(team.owner.email), missing);
    await enable(await login(team.owner.email), alive);
    push.respond = (request) =>
      request.endpoint === gone.endpoint ? 410 : request.endpoint === missing.endpoint ? 404 : 201;

    await submit(await seedListing());
    expect(push.sent).toHaveLength(3);
    expect((await devices()).map((row) => row.endpoint)).toEqual([alive.endpoint]);

    // O próximo aviso já não tenta os que saíram.
    push.sent.length = 0;
    await submit(await seedListing(), { ...validForm, telefone: "(11) 97654-3212" });
    expect(push.sent.map((request) => request.endpoint)).toEqual([alive.endpoint]);
  });

  // ── Sessão e acesso ────────────────────────────────────────────────────────

  it("sair da conta encerra os avisos naquele aparelho, e só nele", async () => {
    const phone = await login(team.owner.email);
    const laptop = await login(team.owner.email);
    const phoneDevice = new FakeDevice();
    const laptopDevice = new FakeDevice();
    await enable(phone, phoneDevice);
    await enable(laptop, laptopDevice);

    const page = await browse(app, phone, { url: "/painel/seguranca" });
    const out = await browse(app, phone, {
      method: "POST",
      url: "/painel/sair",
      form: { _csrf: csrfFrom(page.body) },
    });
    expect(out.statusCode).toBe(303);
    expect((await devices()).map((row) => row.endpoint)).toEqual([laptopDevice.endpoint]);

    await submit(await seedListing());
    expect(push.to(phoneDevice)).toHaveLength(0);
    expect(push.to(laptopDevice)).toHaveLength(1);
  });

  it("encerrar a sessão de outro aparelho, ou todas, encerra os avisos deles", async () => {
    const phone = await login(team.owner.email);
    const laptop = await login(team.owner.email);
    await enable(phone, new FakeDevice());
    const [row] = await devices();
    if (!row) throw new Error("Aparelho não gravado.");

    // Do computador, a pessoa encerra a sessão do celular perdido.
    const page = await browse(app, laptop, { url: "/painel/seguranca" });
    const ended = await browse(app, laptop, {
      method: "POST",
      url: `/painel/seguranca/sessoes/${row.sessionId}/encerrar`,
      form: { _csrf: csrfFrom(page.body) },
    });
    expect(ended.headers.location).toBe("/painel/seguranca?aviso=sessao-encerrada");
    expect(await devices()).toHaveLength(0);

    await enable(laptop, new FakeDevice());
    await enable(await login(team.owner.email), new FakeDevice());
    expect(await devices()).toHaveLength(2);
    const again = await browse(app, laptop, { url: "/painel/seguranca" });
    await browse(app, laptop, {
      method: "POST",
      url: "/painel/seguranca/sessoes/encerrar-todas",
      form: { _csrf: csrfFrom(again.body) },
    });
    expect(await devices()).toHaveLength(0);
  });

  it("perder o acesso ao painel encerra os avisos da pessoa", async () => {
    const owner = await login(team.owner.email);
    const device = new FakeDevice();
    await enable(await login(broker.email), device);
    await enable(await login(broker.email), new FakeDevice());
    expect(await devices()).toHaveLength(2);

    // O dono encerra as sessões do corretor.
    const users = await browse(app, owner, { url: "/painel/seguranca/usuarios" });
    await browse(app, owner, {
      method: "POST",
      url: `/painel/seguranca/usuarios/${broker.id}/encerrar-sessoes`,
      form: { _csrf: csrfFrom(users.body) },
    });
    expect(await devices()).toHaveLength(0);

    // O dono remove o acesso do corretor: o pedido do imóvel dele vai para os donos.
    await enable(await login(broker.email), device);
    const ownerDevice = new FakeDevice();
    await enable(owner, ownerDevice);
    const listing = await seedListing(broker.memberId);
    const page = await browse(app, owner, { url: "/painel/seguranca/usuarios" });
    const removed = await browse(app, owner, {
      method: "POST",
      url: `/painel/seguranca/usuarios/${broker.id}/remover`,
      form: { _csrf: csrfFrom(page.body) },
    });
    expect(removed.statusCode).toBe(303);
    expect((await devices()).map((row) => row.userId)).toEqual([team.owner.id]);
    await submit(listing);
    expect(push.to(device)).toHaveLength(0);
    expect(push.to(ownerDevice)).toHaveLength(1);
  });

  it("quem entra de novo no mesmo aparelho continua recebendo, preso à sessão nova", async () => {
    const old = await login(team.owner.email);
    const device = new FakeDevice();
    await enable(old, device);
    const [before] = await devices();

    // A sessão antiga venceu sem ninguém sair; a pessoa entra de novo no aparelho.
    const fresh = await login(team.owner.email);
    expect((await conferir(fresh, device)).statusCode).toBe(204);
    const [after] = await devices();
    expect(after?.id).toBe(before?.id);
    expect(after?.sessionId).not.toBe(before?.sessionId);
    expect((await browse(app, fresh, { url: PUSH })).body).toMatch(/data-push-active="1"/);
    expect((await browse(app, old, { url: PUSH })).body).not.toMatch(/data-push-active="1"/);

    // Agora, sair na sessão nova encerra os avisos do aparelho.
    const page = await browse(app, fresh, { url: "/painel/seguranca" });
    await browse(app, fresh, {
      method: "POST",
      url: "/painel/sair",
      form: { _csrf: csrfFrom(page.body) },
    });
    expect(await devices()).toHaveLength(0);
  });

  it("a conferência nunca ativa um aparelho e tira o de outra pessoa", async () => {
    // Endereço desconhecido: quem saiu não volta a receber só por entrar.
    const device = new FakeDevice();
    const owner = await login(team.owner.email);
    expect((await conferir(owner, device)).statusCode).toBe(204);
    expect(await devices()).toHaveLength(0);

    // O mesmo navegador nas mãos de outra pessoa: o aparelho do dono sai.
    await enable(owner, device);
    const other = await login(broker.email);
    expect((await conferir(other, device)).statusCode).toBe(204);
    expect(await devices()).toHaveLength(0);

    // Endereço fora da lista: ignorado, com a mesma resposta.
    await enable(owner, device);
    const outside = new FakeDevice("https://interno.exemplo.test/push/abc");
    expect((await conferir(owner, outside)).statusCode).toBe(204);
    expect((await devices()).map((row) => row.endpoint)).toEqual([device.endpoint]);

    // Sem o token CSRF, 403.
    const forged = await browse(app, owner, {
      method: "POST",
      url: `${PUSH}/conferir`,
      form: device.subscription(),
    });
    expect(forged.statusCode).toBe(403);
  });

  it("a conferência acompanha a inscrição que o navegador trocou", async () => {
    const jar = await login(team.owner.email);
    const first = new FakeDevice();
    await enable(jar, first);
    const renewed = new FakeDevice("https://updates.push.services.mozilla.com/wpush/v2/novo");
    await conferir(jar, renewed);
    expect((await devices()).map((row) => row.endpoint)).toEqual([renewed.endpoint]);

    await submit(await seedListing());
    expect(push.to(first)).toHaveLength(0);
    const [request] = push.to(renewed);
    if (!request) throw new Error("Aviso não enviado.");
    expect(renewed.read(request).title).toBe("Novo pedido de visita");
  });

  // ── Aviso de teste ─────────────────────────────────────────────────────────

  it("envia o aviso de teste só ao aparelho escolhido", async () => {
    const jar = await login(team.owner.email);
    const device = new FakeDevice();
    const other = new FakeDevice();
    await enable(jar, device);
    await enable(await login(team.owner.email), other);
    const page = await browse(app, jar, { url: PUSH });
    const [row] = (await devices()).filter((item) => item.endpoint === device.endpoint);

    const response = await browse(app, jar, {
      method: "POST",
      url: `${PUSH}/aparelhos/${row?.id}/testar`,
      form: { _csrf: csrfFrom(page.body) },
    });
    expect(response.headers.location).toBe(`${PUSH}?aviso=teste-enviado`);
    expect(push.sent).toHaveLength(1);
    const [request] = push.to(device);
    if (!request) throw new Error("Aviso de teste não enviado.");
    expect(device.read(request)).toEqual({
      title: "Aviso de teste",
      body: "Os avisos de Imobiliária Exemplo chegam neste aparelho.",
      path: PUSH,
      tag: "teste",
    });
  });

  it("o aviso de teste diz quando falhou e tira o aparelho inativo", async () => {
    const jar = await login(team.owner.email);
    const device = new FakeDevice();
    await enable(jar, device);
    const [id] = await listedIds(jar);
    const test = async () => {
      const page = await browse(app, jar, { url: PUSH });
      return browse(app, jar, {
        method: "POST",
        url: `${PUSH}/aparelhos/${id}/testar`,
        form: { _csrf: csrfFrom(page.body) },
      });
    };

    push.respond = () => 503;
    expect((await test()).headers.location).toBe(`${PUSH}?aviso=teste-falhou`);
    push.respond = () => new SafeFetchError("network");
    expect((await test()).headers.location).toBe(`${PUSH}?aviso=teste-falhou`);
    expect(await devices()).toHaveLength(1);

    push.respond = () => 410;
    expect((await test()).headers.location).toBe(`${PUSH}?aviso=aparelho-inativo`);
    expect(await devices()).toHaveLength(0);
    expect((await test()).headers.location).toBe(`${PUSH}?aviso=nao-encontrado`);
    const page = await browse(app, jar, { url: `${PUSH}?aviso=aparelho-inativo` });
    expect(page.body).toContain("saiu da lista");
  });

  it("não envia aviso de teste ao aparelho de outra pessoa, e limita os envios", async () => {
    const owner = await login(team.owner.email);
    await enable(owner, new FakeDevice());
    const [ownerDevice] = await listedIds(owner);
    const other = await login(broker.email);
    const page = await browse(app, other, { url: PUSH });
    const refused = await browse(app, other, {
      method: "POST",
      url: `${PUSH}/aparelhos/${ownerDevice}/testar`,
      form: { _csrf: csrfFrom(page.body) },
    });
    expect(refused.headers.location).toBe(`${PUSH}?aviso=nao-encontrado`);
    expect(push.sent).toHaveLength(0);

    // O limite é por pessoa: o dono esgota o dele sem afetar o corretor.
    const ownerPage = await browse(app, owner, { url: PUSH });
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      const response = await browse(app, owner, {
        method: "POST",
        url: `${PUSH}/aparelhos/${ownerDevice}/testar`,
        form: { _csrf: csrfFrom(ownerPage.body) },
      });
      statuses.push(response.statusCode);
    }
    expect(statuses.slice(0, 10).every((status) => status === 303)).toBe(true);
    expect(statuses[10]).toBe(429);
    expect(push.sent).toHaveLength(10);
    const again = await browse(app, other, {
      method: "POST",
      url: `${PUSH}/aparelhos/${ownerDevice}/testar`,
      form: { _csrf: csrfFrom(page.body) },
    });
    expect(again.statusCode).toBe(303);
  });
});

// ── Service worker ───────────────────────────────────────────────────────────

describe("service worker: notificação do aviso", () => {
  const network = async () => new Response("ok");
  const message = {
    title: "Novo pedido de visita",
    body: "Casa com quintal e 3 quartos · Centro",
    path: "/painel/contatos/0b6f6a52-6f0e-4f43-9f0c-0d6d1f0c2a11",
    tag: "contato-0b6f6a52-6f0e-4f43-9f0c-0d6d1f0c2a11",
  };

  it("mostra a notificação com o texto recebido, sem guardar nada", async () => {
    const worker = loadWorker(network);
    await worker.activate();
    await worker.push(JSON.stringify(message));
    expect(worker.shown).toEqual([
      {
        title: message.title,
        options: {
          body: message.body,
          tag: message.tag,
          renotify: true,
          icon: "/aplicativo/icone-192.png",
          data: { path: message.path },
        },
      },
    ]);
    expect(worker.storageUses).toEqual([]);
  });

  it("mostra um aviso genérico quando a mensagem vem vazia ou ilegível", async () => {
    const worker = loadWorker(network);
    for (const text of [null, "isto não é JSON", "[]", '"texto"', "{}"]) await worker.push(text);
    expect(worker.shown).toHaveLength(5);
    for (const shown of worker.shown) {
      expect(shown.title).toBe("Aviso do painel");
      expect(shown.options.data).toEqual({ path: "/painel" });
    }
  });

  it("o toque só abre páginas do painel deste site", async () => {
    for (const path of [
      "https://outro.example/painel",
      "//outro.example/painel",
      "/painel/../imoveis",
      "/imoveis/123",
      "/painel?voltar=https://outro.example",
      "javascript:alert(1)",
      42,
    ]) {
      const worker = loadWorker(network);
      await worker.push(JSON.stringify({ ...message, path }));
      expect(worker.shown[0]?.options.data).toEqual({ path: "/painel" });
      // Mesmo que a notificação traga outro caminho, o toque confere de novo.
      const { closed } = await worker.click({ options: { data: { path } } });
      expect(closed).toBe(true);
      expect(worker.opened).toEqual([`${TEST_BASE_URL}/painel`]);
    }
  });

  it("o toque abre o contato numa janela nova quando o painel está fechado", async () => {
    const worker = loadWorker(network, [{ url: `${TEST_BASE_URL}/imoveis/123` }]);
    await worker.push(JSON.stringify(message));
    const [shown] = worker.shown;
    if (!shown) throw new Error("Notificação não mostrada.");
    const { closed } = await worker.click(shown);
    expect(closed).toBe(true);
    // A aba do site público fica como está.
    expect(worker.windows[0]?.navigated).toBeUndefined();
    expect(worker.opened).toEqual([`${TEST_BASE_URL}${message.path}`]);
    expect(worker.storageUses).toEqual([]);
  });

  it("o toque reaproveita a janela do painel que já está aberta", async () => {
    const windows = [
      { url: "https://outro.example/painel" },
      { url: `${TEST_BASE_URL}/entrar`, navigable: false },
      { url: `${TEST_BASE_URL}/painel/imoveis` },
    ];
    const worker = loadWorker(network, windows);
    await worker.push(JSON.stringify(message));
    const [shown] = worker.shown;
    if (!shown) throw new Error("Notificação não mostrada.");
    await worker.click(shown);
    expect(windows[2]).toMatchObject({
      navigated: `${TEST_BASE_URL}${message.path}`,
      focused: true,
    });
    expect(worker.opened).toEqual([]);
  });

  it("o código do aviso não usa a rede nem armazenamento", () => {
    const start = SW_SOURCE.indexOf("// ── Avisos no celular");
    expect(start).toBeGreaterThan(0);
    const code = SW_SOURCE.slice(start);
    for (const forbidden of ["fetch(", "caches", "indexedDB", "localStorage", "importScripts"]) {
      expect(code).not.toContain(forbidden);
    }
  });
});
