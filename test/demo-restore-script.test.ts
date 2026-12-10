import { execFile } from "node:child_process";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// Script do cron da demonstração (#316): roda fora da aplicação, com as variáveis do site.
const run = promisify(execFile);
const TOKEN = "token-de-teste-do-cron-0123456789abcdef";

interface Received {
  method: string | undefined;
  url: string | undefined;
  headers: IncomingHttpHeaders;
}

describe("scripts/demo-restore.mjs", () => {
  let server: Server;
  let base: string;
  let status: number;
  let received: Received[];

  beforeEach(async () => {
    status = 204;
    received = [];
    server = createServer((request, response) => {
      received.push({ method: request.method, url: request.url, headers: request.headers });
      response.writeHead(status).end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  async function script(env: Record<string, string>) {
    try {
      const { stdout, stderr } = await run(process.execPath, ["scripts/demo-restore.mjs"], {
        env: { PATH: process.env.PATH ?? "", ...env },
      });
      return { code: 0, out: stdout + stderr };
    } catch (error) {
      const failed = error as { code: number; stdout: string; stderr: string };
      return { code: failed.code, out: failed.stdout + failed.stderr };
    }
  }

  it("chama o endpoint com o token no cabeçalho e não o escreve na saída", async () => {
    const result = await script({ DEMO_RESTORE_TOKEN: TOKEN, BASE_URL: base });
    expect(result.code).toBe(0);
    expect(result.out).toMatch(/Demonstração restaurada: HTTP 204 em \d+ ms/);
    expect(result.out).not.toContain(TOKEN);
    expect(received).toHaveLength(1);
    expect(received[0]?.method).toBe("POST");
    expect(received[0]?.url).toBe("/demonstracao/restaurar");
    expect(received[0]?.headers.authorization).toBe(`Bearer ${TOKEN}`);
  });

  it("sem o token ou sem BASE_URL, termina com erro sem chamar o endpoint", async () => {
    const noToken = await script({ BASE_URL: base });
    expect(noToken.code).toBe(1);
    expect(noToken.out).toContain("falta DEMO_RESTORE_TOKEN");
    const noBase = await script({ DEMO_RESTORE_TOKEN: TOKEN });
    expect(noBase.code).toBe(1);
    expect(noBase.out).toContain("falta BASE_URL");
    expect(received).toHaveLength(0);
  });

  it("resposta diferente de 204 termina com erro, sem o token na saída", async () => {
    for (const code of [401, 404, 303, 500]) {
      status = code;
      const result = await script({ DEMO_RESTORE_TOKEN: TOKEN, BASE_URL: base });
      expect(result.code, String(code)).toBe(1);
      expect(result.out).toContain(`HTTP ${code}`);
      expect(result.out).not.toContain(TOKEN);
    }
  });

  it("servidor fora do ar termina com erro", async () => {
    await new Promise((resolve) => server.close(resolve));
    const result = await script({ DEMO_RESTORE_TOKEN: TOKEN, BASE_URL: base });
    expect(result.code).toBe(1);
    expect(result.out).toContain("falha ao chamar");
    server = createServer();
    server.listen(0);
  });
});
