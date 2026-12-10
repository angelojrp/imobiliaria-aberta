// API de hospedagem simulada para os testes do caminho automático do wizard
// (wizard/providers/hostinger/). Reproduz as respostas observadas na prova
// técnica da issue #105, com dados fictícios. Guarda cada chamada para os
// testes conferirem o que o wizard fez na conta.

export const API_ORIGIN = "https://developers.hostinger.com";
export const VALID_TOKEN = "token-de-teste-ficticio-123";
export const ACCOUNT = "u1234567";

type Site = {
  domain: string;
  vhost_type: "main" | "addon";
  username: string;
  order_id: number;
  root_directory: string;
  website_type?: string;
};

type Database = { name: string; user: string; domain: string; password: string };
type MailOrder = {
  id: string;
  status: "pending_setup" | "active" | "suspended";
  domain: { id: string; name: string } | null;
  plan: { name: string; title: string } | null;
};
type Mailbox = { id: string; orderId: string; address: string; password: string };
type Build = {
  uuid: string;
  domain: string;
  polls: number;
  fail: boolean;
  body: unknown;
  created_at: string;
  /** Estado fixo (builds anteriores ao teste); sem ele, o estado anda com as consultas. */
  settled?: "completed" | "failed" | "running";
};

/** Corpos que o wizard envia (só os campos que a simulação usa). */
type Payload = {
  domain?: string;
  local_part?: string;
  name?: string;
  user?: string;
  password?: string;
  website_domain?: string;
  directory?: string;
  env_vars?: { key: string; value: string }[];
};

export type Call = {
  method: string;
  path: string;
  authorization: string;
  body: unknown;
};

function site(domain: string, vhost: Site["vhost_type"], order = 1001): Site {
  return {
    domain,
    vhost_type: vhost,
    username: ACCOUNT,
    order_id: order,
    root_directory: `/home/${ACCOUNT}/domains/${domain}/public_html`,
  };
}

export class FakeHostingApi {
  orders = [
    { id: 1001, status: "active", plan: { name: "hostinger_business" } },
    { id: 1002, status: "active", plan: { name: "hostinger_single" } },
    { id: 1003, status: "deleted", plan: { name: "hostinger_business" } },
  ];
  sites: Site[] = [
    site("principal-exemplo.com.br", "main"),
    site("ocupado-exemplo.com.br", "addon"),
  ];
  portfolio = [
    { id: 1, domain: "imobiliariaexemplo.com.br", type: "domain", status: "active" },
    { id: 2, domain: "ocupado-exemplo.com.br", type: "domain", status: "active" },
    { id: 3, domain: "vencido-exemplo.com.br", type: "domain", status: "expired" },
  ];
  databases: Database[] = [];
  /** Pedidos de e-mail da conta (o gratuito do plano aparece como `hostinger_free`). */
  mailOrders: MailOrder[] = [];
  mailboxes: Mailbox[] = [];
  /** Limite de envio do plano de e-mail (`mensagens/segundos`). */
  mailRateLimit = "100/3600";
  /** O token não tem permissão para o grupo Mail. */
  mailForbidden = false;
  private mailboxCount = 0;
  env = new Map<string, { key: string; value: string }[]>();
  builds = new Map<string, Build>();
  setups = new Map<string, { polls: number }>();
  ssl = new Map<string, { status: string; polls: number }>();
  calls: Call[] = [];
  /** Quantos builds seguidos falham. */
  failBuilds = 0;
  /** Quantas senhas de banco a API recusa (422) antes de aceitar. */
  rejectDbPasswords = 0;
  /** Tipo do próximo site criado (a conta sem site cria o principal). */
  nextVhost: Site["vhost_type"] = "addon";
  /** Erros de execução que a aplicação registra depois do deploy. */
  runtimeErrors: string[] = [];
  /** Linhas do log da aplicação com horário e nível próprios. */
  runtimeLog: { timestamp: string; level: string; message: string }[] = [];
  /** Builds ficam em andamento (a página fecha antes de terminar). */
  holdBuilds = false;
  /**
   * A branch com o ZIP foi regravada (commit órfão): numa pasta já clonada, a
   * hospedagem faz git pull, que falha (observado na validação da #118).
   */
  distRewritten = false;
  /**
   * Pastas do site que não existem mais (apagadas pelo corretor): um build de
   * ZIP dentro delas termina com falha, como a hospedagem faria sem o arquivo.
   */
  missingFolders = new Set<string>();
  /** A hospedagem recusa (422) o pedido de build de um ZIP que não existe, em vez de falhar o build. */
  rejectMissingArchive = false;
  /**
   * Versões cujo ZIP a branch `dist` guarda (a mais recente e a anterior);
   * `null` aceita qualquer uma.
   */
  distTags: string[] | null = null;
  private cloned = new Set<string>();
  /** Pastas clonadas da `dist` nesta conta (têm só os ZIPs de `distTags`). */
  private freshFolders = new Set<string>();
  private freeCount = 0;
  private buildCount = 0;
  private clock = 0;

  /** fetch simulado: só responde à origem da API. */
  fetch = async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    if (url.origin !== API_ORIGIN) throw new TypeError(`origem inesperada: ${url.origin}`);
    const headers = (init.headers ?? {}) as Record<string, string>;
    const body: Payload = typeof init.body === "string" ? JSON.parse(init.body) : {};
    const method = init.method ?? "GET";
    const call = {
      method,
      path: url.pathname + url.search,
      authorization: headers.Authorization ?? "",
      body,
    };
    this.calls.push(call);
    if (call.authorization !== `Bearer ${VALID_TOKEN}`) {
      return respond(401, { message: "Unauthenticated.", correlation_id: "teste" });
    }
    const [status, data] = this.route(method, url, body);
    return respond(status, data);
  };

  /** Chamadas que mudam a conta (tudo menos GET). */
  writes() {
    return this.calls.filter((call) => call.method !== "GET");
  }

  count(method: string, pattern: RegExp) {
    return this.calls.filter((call) => call.method === method && pattern.test(call.path)).length;
  }

  /** Pedido de e-mail ativo do domínio, com o plano gratuito da hospedagem. */
  addMailOrder(domain: string, status: MailOrder["status"] = "active") {
    const id = `mail-order-${this.mailOrders.length + 1}`;
    this.mailOrders.push({
      id,
      status,
      domain: { id: `dom-${domain}`, name: domain },
      plan: { name: "hostinger_free", title: "Hostinger Free" },
    });
    return id;
  }

  /** Caixa que já existe na conta (criada pelo corretor, não pelo wizard). */
  addMailbox(orderId: string, address: string) {
    this.mailboxCount++;
    const box = {
      id: `mailbox-${this.mailboxCount}`,
      orderId,
      address,
      password: "Senha-Ficticia-1",
    };
    this.mailboxes.push(box);
    return box;
  }

  /**
   * Site com a Imobiliária Aberta já montado (instalação anterior pelo
   * assistente): um build concluído do ZIP da versão, numa pasta clonada.
   */
  addInstalledSite(
    domain: string,
    tag: string,
    {
      sourceType = "archive",
      archive = `ore-release-${tag}-abc123/open-real-estate-${tag}.zip`,
      options = {},
    }: { sourceType?: string; archive?: string; options?: Record<string, unknown> } = {},
  ) {
    this.sites.push({ ...site(domain, "addon"), website_type: "nodejs" });
    return this.addBuild(domain, "completed", {
      node_version: 22,
      app_type: "fastify",
      root_directory: ".",
      output_directory: "dist",
      build_script: "build",
      entry_file: "dist/server.js",
      package_manager: "npm",
      ...options,
      source_type: sourceType,
      source_options:
        sourceType === "git"
          ? { owner: "exemplo", repository: "imoveis", branch: "main" }
          : { archive_path: archive, message: `Imobiliária Aberta ${tag}` },
    });
  }

  /** Build com estado fixo, criado antes dos que o wizard pede. */
  addBuild(domain: string, state: NonNullable<Build["settled"]>, body: unknown) {
    const uuid = this.nextUuid();
    this.builds.set(uuid, {
      uuid,
      domain,
      polls: 0,
      fail: state === "failed",
      body,
      created_at: this.nextTime(),
      settled: state,
    });
    return uuid;
  }

  /** Versão no ar: a do último build concluído do site. */
  liveArchive(domain: string) {
    const done = [...this.builds.values()]
      .filter((build) => build.domain === domain && this.stateOf(build) === "completed")
      .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
    return (done?.body as { source_options?: { archive_path?: string } } | undefined)
      ?.source_options?.archive_path;
  }

  private nextUuid() {
    this.buildCount++;
    return `00000000-0000-4000-8000-${String(this.buildCount).padStart(12, "0")}`;
  }

  private nextTime() {
    this.clock++;
    return new Date(Date.UTC(2026, 10, 30, 12, 0, this.clock)).toISOString();
  }

  private stateOf(build: Build) {
    if (build.settled) return build.settled;
    return this.holdBuilds || build.polls < 2 ? "running" : build.fail ? "failed" : "completed";
  }

  /** O ZIP existe no site: a pasta não foi apagada e, se veio da `dist`, a versão está lá. */
  private archiveExists(archive: string) {
    const [folder = "", file = ""] = archive.split("/");
    if (this.missingFolders.has(folder)) return false;
    const tag =
      file.match(/^(?:imobiliaria-aberta|open-real-estate)-(v\d+\.\d+\.\d+)\.zip$/)?.[1] ?? "";
    return !this.freshFolders.has(folder) || this.distTags === null || this.distTags.includes(tag);
  }

  envOf(domain: string) {
    return Object.fromEntries((this.env.get(domain) ?? []).map((item) => [item.key, item.value]));
  }

  private route(method: string, url: URL, body: Payload): [number, unknown] {
    const path = url.pathname;
    const q = url.searchParams;
    let m: RegExpMatchArray | null;
    const page = <T>(items: T[]) => {
      const size = Number(q.get("per_page") ?? 25);
      const number = Number(q.get("page") ?? 1);
      return {
        data: items.slice((number - 1) * size, number * size),
        meta: { current_page: number, per_page: size, total: items.length },
      };
    };

    if (method === "GET" && path === "/api/hosting/v1/orders") return [200, page(this.orders)];
    if (method === "GET" && path === "/api/domains/v1/portfolio") return [200, this.portfolio];
    if (method === "GET" && path === "/api/hosting/v1/websites") {
      const filter = (q.get("domain") ?? "").toLowerCase();
      return [200, page(this.sites.filter((item) => item.domain.includes(filter)))];
    }
    if (method === "POST" && path === "/api/hosting/v1/domains/free-subdomains") {
      this.freeCount++;
      return [200, { domain: `sol-azul-${this.freeCount}.hostingersite.com` }];
    }
    m = path.match(/^\/api\/hosting\/v1\/orders\/(\d+)\/onboardings$/);
    if (m && method === "POST") {
      const domain = String(body?.domain ?? "");
      if (this.sites.some((item) => item.domain === domain)) {
        return [422, { message: "The domain has already been taken." }];
      }
      this.sites.push(site(domain, this.nextVhost, Number(m[1])));
      this.setups.set(domain, { polls: 0 });
      return [
        201,
        { domain, username: ACCOUNT, status: "running", created_at: "", updated_at: "" },
      ];
    }
    if (method === "GET" && path === "/api/hosting/v1/onboardings") {
      const domain = q.get("domain") ?? "";
      const setup = this.setups.get(domain);
      if (!setup) return [200, []];
      setup.polls++;
      const status = setup.polls > 1 ? "completed" : "running";
      return [200, [{ domain, username: ACCOUNT, status, error: null }]];
    }
    m = path.match(/^\/api\/hosting\/v1\/websites\/([^/]+)$/);
    if (m && method === "DELETE") {
      const domain = decodeURIComponent(m[1] ?? "");
      const found = this.sites.find((item) => item.domain === domain);
      if (!found) return [404, { message: "Not found" }];
      this.sites = this.sites.filter((item) => item !== found);
      // Como observado na #105: o banco do site continua na conta.
      return [200, { message: "Request accepted" }];
    }

    if (path.startsWith("/api/mail/v1/")) return this.mail(method, path, q, body, page);

    const account = path.match(/^\/api\/hosting\/v1\/accounts\/([^/]+)(\/.*)$/);
    if (!account) return [404, { message: `rota simulada inexistente: ${method} ${path}` }];
    const rest = account[2] ?? "";

    if (rest === "/databases" && method === "GET") {
      const search = q.get("search") ?? "";
      return [
        200,
        page(
          this.databases
            .filter((db) => db.name.includes(search))
            .map(({ password: _password, ...db }) => db),
        ),
      ];
    }
    if (rest === "/databases" && method === "POST") {
      if (this.rejectDbPasswords > 0) {
        this.rejectDbPasswords--;
        return [422, { message: "The password field must contain at least one number." }];
      }
      if (this.databases.some((db) => db.name === body.name)) {
        return [422, { message: "Database already exists." }];
      }
      this.databases.push({
        name: String(body.name),
        user: String(body.user),
        domain: String(body.website_domain),
        password: String(body.password),
      });
      return [200, { message: "Request accepted" }];
    }
    m = rest.match(/^\/databases\/([^/]+)\/change-password$/);
    if (m && method === "PATCH") {
      const db = this.databases.find((item) => item.name === decodeURIComponent(m?.[1] ?? ""));
      if (!db) return [404, { message: "Not found" }];
      db.password = String(body.password);
      return [200, { message: "Request accepted" }];
    }
    m = rest.match(/^\/databases\/([^/]+)$/);
    if (m && method === "DELETE") {
      const name = decodeURIComponent(m[1] ?? "");
      this.databases = this.databases.filter((db) => db.name !== name);
      return [200, { message: "Request accepted" }];
    }

    m = rest.match(/^\/websites\/([^/]+)(\/.*)$/);
    if (!m) return [404, { message: `rota simulada inexistente: ${method} ${path}` }];
    const domain = decodeURIComponent(m[1] ?? "");
    const sub = m[2] ?? "";
    if (!this.sites.some((item) => item.domain === domain)) return [404, { message: "Not found" }];

    if (sub === "/nodejs/builds/settings/env" && method === "PUT") {
      this.env.set(domain, body.env_vars ?? []);
      return [200, { message: "Request accepted" }];
    }
    if (sub === "/git/repositories/deploy" && method === "POST") {
      const key = `${domain}/${body.directory}`;
      if (this.cloned.has(key) && this.distRewritten) {
        return [
          200,
          {
            is_success: false,
            output:
              "fatal: Need to specify how to reconcile divergent branches.\nDeployment failed",
          },
        ];
      }
      this.cloned.add(key);
      this.freshFolders.add(String(body.directory));
      return [200, { is_success: true, output: `Cloning into '${body.directory}'...\ndone.` }];
    }
    if (sub === "/nodejs/builds" && method === "POST") {
      const archive =
        (body as { source_options?: { archive_path?: string } }).source_options?.archive_path ?? "";
      const missing = !this.archiveExists(archive);
      if (missing && this.rejectMissingArchive) {
        return [422, { message: "The archive path does not exist." }];
      }
      const uuid = this.nextUuid();
      const fail = this.failBuilds > 0 || missing;
      if (this.failBuilds > 0) this.failBuilds--;
      this.builds.set(uuid, { uuid, domain, polls: 0, fail, body, created_at: this.nextTime() });
      return [200, { uuid, state: "pending" }];
    }
    if (sub === "/nodejs/builds" && method === "GET") {
      // A ordem da lista da hospedagem não é garantida: aqui, a mais antiga primeiro.
      const list = [...this.builds.values()]
        .filter((build) => build.domain === domain)
        .map((build) => ({
          uuid: build.uuid,
          state: this.stateOf(build),
          options: build.body,
          created_at: build.created_at,
          updated_at: build.created_at,
        }));
      return [200, page(list)];
    }
    m = sub.match(/^\/nodejs\/builds\/([^/]+)\/logs$/);
    if (m && method === "GET") {
      const build = this.builds.get(m[1] ?? "");
      const from = Number(q.get("from_line") ?? 0);
      const lines = ["\u001b[32m==> Extracting archive\u001b[0m", "==> Installing dependencies"];
      if (build?.fail) lines.push("npm error code ETIMEDOUT");
      const fresh = lines.slice(from);
      return [200, { logs: fresh.join("\n"), lines: fresh.length }];
    }
    m = sub.match(/^\/nodejs\/builds\/([^/]+)\/analysis$/);
    if (m && method === "GET") {
      return [
        200,
        {
          analysis: "<p>O registro de pacotes <code>não</code> respondeu &amp; parou.</p>",
          solution: "<ul><li>Tente de novo.</li><li>Confira o <code>.env</code>.</li></ul>",
        },
      ];
    }
    m = sub.match(/^\/nodejs\/builds\/([^/]+)$/);
    if (m && method === "GET") {
      const build = this.builds.get(m[1] ?? "");
      if (!build) return [404, { message: "Not found" }];
      build.polls++;
      return [200, { uuid: build.uuid, state: this.stateOf(build) }];
    }
    if (sub === "/ssl/status" && method === "GET") {
      if (domain.endsWith(".hostingersite.com"))
        return [200, { status: "active", last_error: null }];
      const ssl = this.ssl.get(domain) ?? { status: "not_installed", polls: 0 };
      this.ssl.set(domain, ssl);
      if (ssl.status === "installing" && ++ssl.polls > 1) ssl.status = "active";
      return [200, { status: ssl.status, last_error: null }];
    }
    if (sub === "/ssl/setup" && method === "POST") {
      if (domain.endsWith(".hostingersite.com")) return [422, { message: "Free subdomain." }];
      this.ssl.set(domain, { status: "installing", polls: 0 });
      return [200, { message: "Request accepted" }];
    }
    if (sub === "/nodejs/runtime-logs" && method === "GET") {
      const deployed = "2026-12-01T12:00:00Z";
      return [
        200,
        {
          logs: [
            ...this.runtimeErrors.map((message) => ({
              timestamp: "2026-12-01T12:00:05Z",
              level: "ERROR",
              message,
            })),
            ...this.runtimeLog,
          ],
          started_at: deployed,
          total_lines: this.runtimeErrors.length + this.runtimeLog.length,
          last_deployed_at: deployed,
        },
      ];
    }
    return [404, { message: `rota simulada inexistente: ${method} ${path}` }];
  }

  private mail(
    method: string,
    path: string,
    q: URLSearchParams,
    body: Payload,
    page: <T>(items: T[]) => unknown,
  ): [number, unknown] {
    if (this.mailForbidden) return [403, { message: "Forbidden." }];
    const view = ({ password: _password, orderId: _order, ...box }: Mailbox) => ({
      ...box,
      status: "active",
      protocols: { is_smtp_out_enabled: true },
    });
    let m: RegExpMatchArray | null;
    if (method === "GET" && path === "/api/mail/v1/orders") return [200, page(this.mailOrders)];
    m = path.match(/^\/api\/mail\/v1\/orders\/([^/]+)\/(mailboxes|plan)$/);
    if (m) {
      const order = this.mailOrders.find((item) => item.id === decodeURIComponent(m?.[1] ?? ""));
      if (!order) return [404, { message: "Not found" }];
      if (m[2] === "plan" && method === "GET") {
        return [
          200,
          {
            name: "hostinger_free",
            title: "Hostinger Free",
            mailbox: { rate_limit_outbound: this.mailRateLimit },
          },
        ];
      }
      const boxes = this.mailboxes.filter((box) => box.orderId === order.id);
      if (method === "GET") {
        const search = (q.get("search") ?? "").toLowerCase();
        return [200, page(boxes.filter((box) => box.address.includes(search)).map(view))];
      }
      if (method === "POST") {
        if (order.status !== "active") return [422, { message: "Order is not active." }];
        const local = String(body.local_part ?? "");
        const password = String(body.password ?? "");
        const strong =
          password.length >= 8 &&
          password.length <= 50 &&
          /[a-z]/.test(password) &&
          /[A-Z]/.test(password) &&
          /\d/.test(password) &&
          /[^A-Za-z0-9]/.test(password);
        if (!/^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/.test(local) || !strong) {
          return [422, { message: "The given data was invalid." }];
        }
        const address = `${local}@${order.domain?.name}`;
        if (this.mailboxes.some((box) => box.address === address)) {
          return [409, { message: "Mailbox already exists." }];
        }
        const box = this.addMailbox(order.id, address);
        box.password = password;
        return [201, view(box)];
      }
    }
    m = path.match(/^\/api\/mail\/v1\/mailboxes\/([^/]+)(\/password)?$/);
    if (m) {
      const box = this.mailboxes.find((item) => item.id === decodeURIComponent(m?.[1] ?? ""));
      if (!box) return [404, { message: "Not found" }];
      if (m[2] && method === "PATCH") {
        box.password = String(body.password ?? "");
        return [200, { message: "Request accepted" }];
      }
      if (!m[2] && method === "DELETE") {
        this.mailboxes = this.mailboxes.filter((item) => item !== box);
        return [200, { message: "Request accepted" }];
      }
    }
    return [404, { message: `rota simulada inexistente: ${method} ${path}` }];
  }
}

function respond(status: number, data: unknown) {
  const text = JSON.stringify(data);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => text,
    json: async () => JSON.parse(text),
  } as unknown as Response;
}
