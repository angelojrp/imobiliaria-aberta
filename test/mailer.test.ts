import { Writable } from "node:stream";
import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decryptSecret, encryptSecret } from "../src/auth/email-settings.js";
import { AppMailer, SMTP_TIMEOUT_MS, SmtpError, smtpConfigured } from "../src/auth/mailer.js";
import { type Config, loadConfig } from "../src/config.js";
import type { Database } from "../src/db/client.js";
import { TEST_BASE_URL } from "./helpers.js";

const base = {
  DATABASE_URL: "mysql://usuario:senha@127.0.0.1:3306/banco",
  BASE_URL: TEST_BASE_URL,
  AUTH_SECRET: "test-secret-0123456789abcdef0123456789",
  MEDIA_DIR: "/var/dados-exemplo/fotos",
};

const smtp = {
  SMTP_HOST: "smtp.imobiliaria-exemplo.test",
  SMTP_PORT: "465",
  SMTP_USER: "painel@imobiliaria-exemplo.test",
  SMTP_PASSWORD: "senha-ficticia",
  SMTP_FROM: "Imobiliária Exemplo <painel@imobiliaria-exemplo.test>",
};

/** Mailer sem banco: estes testes não leem a configuração do painel (load). */
function createMailer(config: Config, log: ReturnType<typeof logger>["log"]) {
  return new AppMailer({ config, log, db: {} as Database });
}

function logger() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, done) {
      lines.push(String(chunk));
      done();
    },
  });
  const app = Fastify({ logger: { level: "info", stream } });
  return { log: app.log, lines };
}

describe("e-mail de envio", () => {
  it("em produção, inicia sem SMTP e não envia nem registra a mensagem", async () => {
    const config = loadConfig({ ...base, NODE_ENV: "production" });
    const { log, lines } = logger();

    const mailer = createMailer(config, log);
    expect(mailer.isConfigured()).toBe(false);
    await mailer.send({
      to: "dona@imobiliaria-exemplo.test",
      subject: "Seu link de acesso",
      text: "https://imobiliaria-exemplo.test/entrar/confirmar?token=token-secreto-123",
    });

    const output = lines.join("");
    expect(output).toContain("E-mail de envio não configurado");
    expect(output).not.toContain("token-secreto-123");
    expect(output).not.toContain("dona@imobiliaria-exemplo.test");
  });

  it("SMTP incompleto conta como não configurado", () => {
    const { SMTP_PASSWORD: _omitted, ...partial } = smtp;
    expect(smtpConfigured(loadConfig({ ...base, ...partial }))).toBe(false);
    expect(createMailer(loadConfig({ ...base, ...partial }), logger().log).isConfigured()).toBe(
      false,
    );
  });

  it("entrega a versão HTML junto do texto à conexão SMTP", async () => {
    const config = loadConfig({ ...base, ...smtp, NODE_ENV: "production" });
    const sent: { text: string; html?: string | undefined }[] = [];
    const mailer = new AppMailer({
      config,
      log: logger().log,
      db: {} as Database,
      transport: () => ({
        sendMail: async (message) => {
          sent.push(message);
        },
      }),
    });
    await mailer.send({
      to: "ana@exemplo.test",
      subject: "Recebemos seu pedido",
      text: "texto",
      html: "<p>html</p>",
    });
    expect(sent).toEqual([expect.objectContaining({ text: "texto", html: "<p>html</p>" })]);
  });

  it("com SMTP completo, o envio fica configurado", () => {
    const config = loadConfig({ ...base, ...smtp, NODE_ENV: "production" });
    expect(smtpConfigured(config)).toBe(true);
    expect(createMailer(config, logger().log).isConfigured()).toBe(true);
  });
});

describe("senha do e-mail de envio no banco", () => {
  const secret = "test-secret-0123456789abcdef0123456789";

  it("cifra com IV aleatório e decifra com o mesmo AUTH_SECRET", () => {
    const first = encryptSecret("senha-ficticia-123", secret);
    const second = encryptSecret("senha-ficticia-123", secret);
    expect(first).not.toContain("senha-ficticia-123");
    expect(first).not.toBe(second);
    expect(first.startsWith("v2.")).toBe(true);
    expect(decryptSecret(first, secret)).toBe("senha-ficticia-123");
  });

  it("não abre com outro AUTH_SECRET nem com o valor adulterado", () => {
    const value = encryptSecret("senha-ficticia-123", secret);
    expect(decryptSecret(value, "outro-segredo-0123456789abcdef012345")).toBeNull();
    const [format, iv, tag, data = ""] = value.split(".");
    const flipped = `${data.slice(0, -2)}${data.endsWith("AA") ? "BA" : "AA"}`;
    expect(decryptSecret([format, iv, tag, flipped].join("."), secret)).toBeNull();
    expect(decryptSecret("texto-qualquer", secret)).toBeNull();
  });
});

describe("envio com tempo limite", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("desiste de um servidor que não responde e não repassa a mensagem do erro", async () => {
    vi.useFakeTimers();
    const config = loadConfig(base);
    const settings = {
      host: "smtp.imobiliaria-exemplo.test",
      port: 587,
      user: "painel@imobiliaria-exemplo.test",
      password: "senha-ficticia",
      from: "painel@imobiliaria-exemplo.test",
    };
    const message = { to: "dona@imobiliaria-exemplo.test", subject: "Teste", text: "Teste" };

    const silent = new AppMailer({
      config,
      log: logger().log,
      db: {} as Database,
      transport: () => ({ sendMail: () => new Promise(() => {}) }),
    });
    const pending = silent.sendWith(settings, message);
    const assertion = expect(pending).rejects.toMatchObject({ code: "ETIMEDOUT" });
    await vi.advanceTimersByTimeAsync(SMTP_TIMEOUT_MS);
    await assertion;

    const refusing = new AppMailer({
      config,
      log: logger().log,
      db: {} as Database,
      transport: () => ({
        sendMail: async () => {
          throw Object.assign(new Error("535 recusado para dona@imobiliaria-exemplo.test"), {
            code: "EAUTH",
            responseCode: 535,
          });
        },
      }),
    });
    const error = await refusing.sendWith(settings, message).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SmtpError);
    expect(error).toMatchObject({ code: "EAUTH", responseCode: 535 });
    expect(String((error as Error).message)).not.toContain("dona@");
  });
});
