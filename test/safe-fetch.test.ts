import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  isPublicAddress,
  type ResolveAll,
  SAFE_POST_JSON_MAX_BYTES,
  SAFE_POST_MAX_BYTES,
  SafeFetchError,
  type SafeFetchErrorCode,
  safeFetchJson,
  safeFetchMessage,
  safePost,
  safePostJson,
} from "../src/net/safe-fetch.js";

type Handler = (request: IncomingMessage, response: ServerResponse) => void;

let server: Server;
let origin: string;
let handler: Handler = () => {};
let hits = 0;

beforeAll(async () => {
  server = createServer((request, response) => {
    hits += 1;
    handler(request, response);
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((done) => server.close(() => done()));
});

/** Dublê local: HTTP e loopback liberados, só fora de produção. */
const LOCAL = { allowHttp: true, allowPrivateAddresses: true } as const;

function json(body: string, headers: Record<string, string> = {}): Handler {
  return (_request, response) => {
    response.writeHead(200, { "content-type": "application/json", ...headers });
    response.end(body);
  };
}

async function codeOf(promise: Promise<unknown>): Promise<SafeFetchErrorCode> {
  const error = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(SafeFetchError);
  return (error as SafeFetchError).code;
}

describe("safeFetchJson — documento válido", () => {
  it("lê o JSON do dublê local", async () => {
    handler = json('{"ok":true,"n":1}');
    const document = await safeFetchJson(`${origin}/doc`, {
      production: false,
      localDoubles: LOCAL,
    });
    expect(document).toEqual({ ok: true, n: 1 });
  });

  it("aceita application/json com charset e tipos +json", async () => {
    handler = json("[1]", { "content-type": "Application/JSON; charset=utf-8" });
    expect(await safeFetchJson(origin, { production: false, localDoubles: LOCAL })).toEqual([1]);
    handler = json("{}", { "content-type": "application/oauth-authz-req+json" });
    expect(await safeFetchJson(origin, { production: false, localDoubles: LOCAL })).toEqual({});
  });

  it("não envia cookie nem autorização e pede JSON", async () => {
    let seen: IncomingMessage["headers"] = {};
    handler = (request, response) => {
      seen = request.headers;
      json("{}")(request, response);
    };
    await safeFetchJson(origin, {
      production: false,
      localDoubles: LOCAL,
      headers: { "user-agent": "teste" },
    });
    expect(seen.accept).toBe("application/json");
    expect(seen["user-agent"]).toBe("teste");
    expect(seen.cookie).toBeUndefined();
    expect(seen.authorization).toBeUndefined();
    expect(seen["accept-encoding"]).toBeUndefined();
  });
});

describe("safeFetchJson — recusas", () => {
  it("recusa HTTP sem HTTPS, mesmo para um endereço público", async () => {
    hits = 0;
    expect(await codeOf(safeFetchJson("http://example.com/doc", { production: false }))).toBe(
      "not-https",
    );
    expect(await codeOf(safeFetchJson(`${origin}/doc`, { production: false }))).toBe("not-https");
    expect(hits).toBe(0);
  });

  it("recusa esquemas que não são http(s) e endereços malformados", async () => {
    for (const address of [
      "ftp://example.com/x",
      "file:///etc/passwd",
      "javascript:1",
      "nada",
      "",
    ]) {
      expect(await codeOf(safeFetchJson(address, { production: false }))).toBe("invalid-url");
    }
  });

  it("recusa usuário e senha na URL", async () => {
    expect(
      await codeOf(safeFetchJson("https://user:pass@example.com/doc", { production: false })),
    ).toBe("invalid-url");
  });

  it("recusa IP privado escrito na URL, sem conectar", async () => {
    hits = 0;
    for (const host of [
      "127.0.0.1",
      "10.1.2.3",
      "192.168.0.10",
      "172.16.0.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "[::1]",
      "[fe80::1]",
      "[fd00::1]",
      "[::ffff:127.0.0.1]",
      "[::ffff:7f00:1]",
      "[64:ff9b::a00:1]",
      "[2002:7f00:1::]",
    ]) {
      expect(await codeOf(safeFetchJson(`https://${host}/doc`, { production: false })), host).toBe(
        "private-address",
      );
    }
    expect(hits).toBe(0);
  });

  it("recusa o nome que resolve para IP privado (DNS rebinding)", async () => {
    hits = 0;
    const privateAnswers = [
      "10.0.0.5",
      "127.0.0.1",
      "169.254.169.254",
      "100.64.1.1",
      "::1",
      "fd12::1",
    ];
    for (const address of privateAnswers) {
      const resolve: ResolveAll = (_host, callback) =>
        callback(null, [{ address, family: address.includes(":") ? 6 : 4 }]);
      const code = await codeOf(
        safeFetchJson("https://marketplace.example.test/doc", {
          production: false,
          localDoubles: { resolve },
        }),
      );
      expect(code, address).toBe("private-address");
    }
    expect(hits).toBe(0);
  });

  it("recusa se qualquer um dos IPs do nome for privado", async () => {
    const resolve: ResolveAll = (_host, callback) =>
      callback(null, [
        { address: "93.184.216.34", family: 4 },
        { address: "10.0.0.5", family: 4 },
      ]);
    expect(
      await codeOf(
        safeFetchJson("https://misto.example.test/doc", {
          production: false,
          localDoubles: { resolve },
        }),
      ),
    ).toBe("private-address");
  });

  it("confere o IP na hora da conexão: segunda resposta do DNS privada é recusada", async () => {
    // O nome responde público na primeira consulta e privado na seguinte.
    // A busca consulta uma única vez, e o IP conferido é o IP conectado.
    let queries = 0;
    const resolve: ResolveAll = (_host, callback) => {
      queries += 1;
      callback(null, [{ address: queries === 1 ? "127.0.0.1" : "93.184.216.34", family: 4 }]);
    };
    expect(
      await codeOf(
        safeFetchJson("https://rebind.example.test/doc", {
          production: false,
          localDoubles: { resolve },
        }),
      ),
    ).toBe("private-address");
    expect(queries).toBe(1);
  });

  it("falha por rede quando o DNS não resolve", async () => {
    const resolve: ResolveAll = (_host, callback) =>
      callback(Object.assign(new Error("nada"), { code: "ENOTFOUND" }), []);
    expect(
      await codeOf(
        safeFetchJson("https://inexistente.example.test/doc", {
          production: false,
          localDoubles: { resolve },
        }),
      ),
    ).toBe("network");
  });

  it("não segue redirecionamento", async () => {
    hits = 0;
    handler = (_request, response) => {
      response.writeHead(302, { location: `${origin}/outro` });
      response.end();
    };
    const error = await safeFetchJson(`${origin}/doc`, {
      production: false,
      localDoubles: LOCAL,
    }).catch((reason: unknown) => reason);
    expect(error).toMatchObject({ code: "redirect", status: 302 });
    expect(hits).toBe(1);
  });

  it("recusa status de erro", async () => {
    handler = (_request, response) => {
      response.writeHead(500, { "content-type": "application/json" });
      response.end("{}");
    };
    const error = await safeFetchJson(origin, {
      production: false,
      localDoubles: LOCAL,
    }).catch((reason: unknown) => reason);
    expect(error).toMatchObject({ code: "http-error", status: 500 });
  });

  it("recusa Content-Type que não é JSON", async () => {
    for (const type of ["text/html", "text/plain", "application/xml", "application/jsonx"]) {
      handler = json("{}", { "content-type": type });
      expect(
        await codeOf(safeFetchJson(origin, { production: false, localDoubles: LOCAL })),
        type,
      ).toBe("unsupported-content-type");
    }
    handler = (_request, response) => {
      response.writeHead(200);
      response.end("{}");
    };
    expect(await codeOf(safeFetchJson(origin, { production: false, localDoubles: LOCAL }))).toBe(
      "unsupported-content-type",
    );
  });

  it("recusa JSON inválido", async () => {
    handler = json("{não é json");
    expect(await codeOf(safeFetchJson(origin, { production: false, localDoubles: LOCAL }))).toBe(
      "invalid-document",
    );
  });

  it("recusa o corpo acima do limite, com ou sem Content-Length", async () => {
    handler = json(JSON.stringify({ texto: "x".repeat(2_000) }));
    const options = { production: false, localDoubles: LOCAL, maxBytes: 1_000 } as const;
    expect(await codeOf(safeFetchJson(origin, options))).toBe("too-large");
    // Sem Content-Length (transferência em partes).
    handler = (_request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.write(`{"texto":"${"x".repeat(800)}`);
      setTimeout(() => response.end(`${"x".repeat(800)}"}`), 20);
    };
    expect(await codeOf(safeFetchJson(origin, options))).toBe("too-large");
  });

  it("aceita um corpo no limite exato", async () => {
    const body = '{"a":1}';
    handler = json(body);
    expect(
      await safeFetchJson(origin, {
        production: false,
        localDoubles: LOCAL,
        maxBytes: body.length,
      }),
    ).toEqual({ a: 1 });
  });

  it("estoura o tempo-limite quando o servidor não responde", async () => {
    handler = () => {};
    const started = Date.now();
    expect(
      await codeOf(
        safeFetchJson(origin, { production: false, localDoubles: LOCAL, timeoutMs: 150 }),
      ),
    ).toBe("timeout");
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("estoura o tempo-limite quando o corpo vem devagar demais", async () => {
    handler = (_request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.write("{");
    };
    expect(
      await codeOf(
        safeFetchJson(origin, { production: false, localDoubles: LOCAL, timeoutMs: 150 }),
      ),
    ).toBe("timeout");
  });

  it("falha por rede quando a porta está fechada", async () => {
    const closed = createServer();
    await new Promise<void>((ready) => closed.listen(0, "127.0.0.1", ready));
    const port = (closed.address() as AddressInfo).port;
    await new Promise<void>((done) => closed.close(() => done()));
    expect(
      await codeOf(
        safeFetchJson(`http://127.0.0.1:${port}`, { production: false, localDoubles: LOCAL }),
      ),
    ).toBe("network");
  });
});

describe("safeFetchJson — exceção dos dublês locais", () => {
  it("sem a exceção, o loopback é recusado mesmo com o nome apontando para ele", async () => {
    const resolve: ResolveAll = (_host, callback) =>
      callback(null, [{ address: "127.0.0.1", family: 4 }]);
    expect(
      await codeOf(
        safeFetchJson("https://local.example.test/doc", {
          production: false,
          localDoubles: { resolve },
        }),
      ),
    ).toBe("private-address");
  });

  it("não vale em produção: a busca nem começa", async () => {
    hits = 0;
    await expect(safeFetchJson(origin, { production: true, localDoubles: LOCAL })).rejects.toThrow(
      /produção/,
    );
    expect(hits).toBe(0);
  });

  it("em produção, sem exceção, mantém todas as recusas", async () => {
    expect(await codeOf(safeFetchJson(`${origin}/doc`, { production: true }))).toBe("not-https");
    expect(await codeOf(safeFetchJson("https://127.0.0.1/doc", { production: true }))).toBe(
      "private-address",
    );
  });
});

describe("safePost — envio a endereço de terceiro (#234)", () => {
  const body = Buffer.from([0, 1, 2, 250, 251, 252]);

  it("envia os bytes e os cabeçalhos e devolve só o status", async () => {
    let seen:
      | { method: string | undefined; headers: IncomingMessage["headers"]; body: Buffer }
      | undefined;
    handler = (request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        seen = { method: request.method, headers: request.headers, body: Buffer.concat(chunks) };
        response.writeHead(201, { "content-type": "text/plain", location: `${origin}/mensagem/1` });
        response.end("corpo que ninguém lê");
      });
    };
    const result = await safePost(`${origin}/push/abc`, body, {
      production: false,
      localDoubles: LOCAL,
      headers: { ttl: "60", "content-encoding": "aes128gcm" },
    });
    expect(result).toEqual({ status: 201 });
    expect(seen?.method).toBe("POST");
    expect(seen?.body.equals(body)).toBe(true);
    expect(seen?.headers).toMatchObject({
      ttl: "60",
      "content-encoding": "aes128gcm",
      "content-length": String(body.length),
    });
    expect(seen?.headers.cookie).toBeUndefined();
  });

  it("status de erro não é exceção: quem chama decide", async () => {
    for (const status of [404, 410, 429, 500]) {
      handler = (_request, response) => {
        response.writeHead(status);
        response.end("erro");
      };
      expect(await safePost(origin, body, { production: false, localDoubles: LOCAL })).toEqual({
        status,
      });
    }
  });

  it("não espera um corpo de resposta que não termina", async () => {
    handler = (_request, response) => {
      response.writeHead(201);
      response.write("começo");
    };
    const started = Date.now();
    expect(
      await safePost(origin, body, { production: false, localDoubles: LOCAL, timeoutMs: 5_000 }),
    ).toEqual({ status: 201 });
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("mantém as recusas de safeFetchJson", async () => {
    hits = 0;
    expect(await codeOf(safePost(`${origin}/push`, body, { production: true }))).toBe("not-https");
    expect(await codeOf(safePost("https://127.0.0.1/push", body, { production: true }))).toBe(
      "private-address",
    );
    expect(
      await codeOf(safePost("https://u:s@exemplo.test/push", body, { production: true })),
    ).toBe("invalid-url");
    const resolve: ResolveAll = (_host, callback) =>
      callback(null, [{ address: "10.0.0.7", family: 4 }]);
    expect(
      await codeOf(
        safePost("https://interno.example.test/push", body, {
          production: false,
          localDoubles: { resolve },
        }),
      ),
    ).toBe("private-address");
    await expect(safePost(origin, body, { production: true, localDoubles: LOCAL })).rejects.toThrow(
      /produção/,
    );
    expect(hits).toBe(0);
  });

  it("não segue redirecionamento nem envia corpo grande demais", async () => {
    hits = 0;
    handler = (_request, response) => {
      response.writeHead(307, { location: `${origin}/outro` });
      response.end();
    };
    const error = await safePost(origin, body, { production: false, localDoubles: LOCAL }).catch(
      (reason: unknown) => reason,
    );
    expect(error).toMatchObject({ code: "redirect", status: 307 });
    expect(hits).toBe(1);
    expect(
      await codeOf(
        safePost(origin, Buffer.alloc(SAFE_POST_MAX_BYTES + 1), {
          production: false,
          localDoubles: LOCAL,
        }),
      ),
    ).toBe("too-large");
    expect(hits).toBe(1);
  });

  it("estoura o tempo-limite quando o serviço não responde", async () => {
    handler = () => {};
    expect(
      await codeOf(
        safePost(origin, body, { production: false, localDoubles: LOCAL, timeoutMs: 150 }),
      ),
    ).toBe("timeout");
  });
});

describe("safePostJson — envio com resposta JSON (#465)", () => {
  const options = { production: false, localDoubles: LOCAL } as const;
  // Maior que o limite de safePost: uma foto não cabe em 8 KiB.
  const body = Buffer.alloc(200_000, 7);

  it("envia os bytes e os cabeçalhos e devolve o status com o documento", async () => {
    let seen: { headers: IncomingMessage["headers"]; body: Buffer } | undefined;
    handler = (request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        seen = { headers: request.headers, body: Buffer.concat(chunks) };
        response.writeHead(201, { "content-type": "application/json" });
        response.end('{"data":{"id":1}}');
      });
    };
    const headers = { "content-type": "multipart/form-data; boundary=x", "idempotency-key": "a" };
    expect(await safePostJson(origin, body, { ...options, headers })).toEqual({
      status: 201,
      document: { data: { id: 1 } },
    });
    expect(seen?.body.equals(body)).toBe(true);
    expect(seen?.headers).toMatchObject({
      ...headers,
      accept: "application/json",
      "content-length": String(body.length),
    });
    expect(seen?.headers.cookie).toBeUndefined();
  });

  it("status de erro não é exceção, e resposta sem JSON legível vira documento nulo", async () => {
    handler = (_request, response) => {
      response.writeHead(422, { "content-type": "application/json" });
      response.end('{"error":{"type":"invalid_request"}}');
    };
    expect(await safePostJson(origin, body, options)).toEqual({
      status: 422,
      document: { error: { type: "invalid_request" } },
    });
    for (const [type, text] of [
      ["application/json", "{quebrado"],
      ["text/html", "<p>erro</p>"],
    ] as const) {
      handler = (_request, response) => {
        response.writeHead(502, { "content-type": type });
        response.end(text);
      };
      expect(await safePostJson(origin, body, options)).toEqual({ status: 502, document: null });
    }
  });

  it("mantém as recusas, os limites e o tempo-limite", async () => {
    hits = 0;
    expect(await codeOf(safePostJson(origin, body, { production: true }))).toBe("not-https");
    expect(await codeOf(safePostJson("https://10.0.0.1/", body, { production: true }))).toBe(
      "private-address",
    );
    const large = Buffer.alloc(SAFE_POST_JSON_MAX_BYTES + 1);
    expect(await codeOf(safePostJson(origin, large, options))).toBe("too-large");
    expect(hits).toBe(0);
    handler = (_request, response) => {
      response.writeHead(307, { location: `${origin}/outro` });
      response.end();
    };
    expect(await codeOf(safePostJson(origin, body, options))).toBe("redirect");
    expect(hits).toBe(1);
    handler = json(`"${"x".repeat(2000)}"`);
    expect(await codeOf(safePostJson(origin, body, { ...options, maxBytes: 1000 }))).toBe(
      "too-large",
    );
    handler = () => {};
    expect(await codeOf(safePostJson(origin, body, { ...options, timeoutMs: 150 }))).toBe(
      "timeout",
    );
  });
});

describe("isPublicAddress", () => {
  it("aceita endereços públicos", () => {
    for (const address of [
      "93.184.216.34",
      "8.8.8.8",
      "100.63.255.255",
      "100.128.0.1",
      "172.15.255.255",
      "172.32.0.1",
      "2606:2800:220:1:248:1893:25c8:1946",
      "2001:4860:4860::8888",
      "::ffff:8.8.8.8",
      "2002:0808:0808::1",
    ]) {
      expect(isPublicAddress(address), address).toBe(true);
    }
  });

  it("recusa faixas privadas, locais e reservadas", () => {
    for (const address of [
      "0.0.0.0",
      "0.1.2.3",
      "10.0.0.1",
      "100.64.0.1",
      "100.127.255.255",
      "127.0.0.1",
      "127.255.255.254",
      "169.254.169.254",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.1.1",
      "192.0.0.1",
      "198.18.0.1",
      "224.0.0.1",
      "240.0.0.1",
      "255.255.255.255",
      "::",
      "::1",
      "fc00::1",
      "fd12:3456::1",
      "fe80::1",
      "febf::1",
      "fec0::1",
      "ff02::1",
      "2001:db8::1",
      "2001::1",
      "::ffff:10.0.0.1",
      "::ffff:a00:1",
      "0:0:0:0:0:ffff:127.0.0.1",
      "::127.0.0.1",
      "64:ff9b::7f00:1",
      "64:ff9b:1::1",
      "2002:7f00:1::1",
      "2002:c0a8:101::",
    ]) {
      expect(isPublicAddress(address), address).toBe(false);
    }
  });

  it("trata o que não é IP como não público", () => {
    for (const value of ["", "example.com", "999.1.1.1", "1.2.3", "::g", "1:2:3:4:5:6:7:8:9"]) {
      expect(isPublicAddress(value), value).toBe(false);
    }
  });
});

describe("safeFetchMessage", () => {
  it("tem uma mensagem em português para cada código", () => {
    const codes: SafeFetchErrorCode[] = [
      "invalid-url",
      "not-https",
      "private-address",
      "redirect",
      "timeout",
      "http-error",
      "unsupported-content-type",
      "too-large",
      "invalid-document",
      "network",
    ];
    const messages = new Set(codes.map((code) => safeFetchMessage(code)));
    expect(messages.size).toBe(codes.length);
    for (const message of messages) expect(message.length).toBeGreaterThan(10);
  });
});
