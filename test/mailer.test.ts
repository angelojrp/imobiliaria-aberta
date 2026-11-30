import { Writable } from "node:stream";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { createMailer, smtpConfigured } from "../src/auth/mailer.js";
import { loadConfig } from "../src/config.js";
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

  it("com SMTP completo, o envio fica configurado", () => {
    const config = loadConfig({ ...base, ...smtp, NODE_ENV: "production" });
    expect(smtpConfigured(config)).toBe(true);
    expect(createMailer(config, logger().log).isConfigured()).toBe(true);
  });
});
