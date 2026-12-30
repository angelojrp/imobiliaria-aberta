import { finished, Readable } from "node:stream";
import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Type } from "typebox";
import type { Database } from "../../db/client.js";
import { properties } from "../../db/schema.js";
import type { MediaStorage } from "../../media/storage.js";
import { type ContentItem, EXPORT_EXCLUDES, EXPORT_INCLUDES } from "../../portability/contents.js";
import { exportEntries, exportFileName } from "../../portability/export.js";
import { EXPORT_VERSION } from "../../portability/format.js";
import {
  ImportRejected,
  type ImportReport,
  importArchive,
  MAX_IMPORT_BYTES,
} from "../../portability/import.js";
import {
  readLastExport,
  recordExport,
  snoozeExportReminder,
} from "../../portability/last-export.js";
import { writeZip } from "../../portability/zip.js";
import type { SiteIdentity, SiteSettings } from "../../site/settings.js";
import type { ThemeLibrary } from "../../themes/reader.js";
import { BACKUP_PAGE_PATH, BACKUP_SNOOZE_PATH, brazilianDay } from "../../views/backup.js";
import { CsrfField, err, Notice, Section } from "../../views/forms.js";
import { Icon } from "../../views/icons.js";
import { PanelHead, PanelPage, panelShell, SETTINGS_BACK } from "../../views/panel.js";
import { requireOwner } from "./context.js";
import { isDiskUpload } from "./upload.js";

/** Endereços da tela. */
export const DATA_PANEL_PATH = BACKUP_PAGE_PATH;
const EXPORT_PATH = `${DATA_PANEL_PATH}/exportar`;
const IMPORT_PATH = `${DATA_PANEL_PATH}/importar`;

const MAX_IMPORT_MEGABYTES = MAX_IMPORT_BYTES / (1024 * 1024);

const ImportBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    identidade: Type.Optional(Type.Literal("1")),
    pacote: Type.Optional(Type.Unknown()),
  },
  { additionalProperties: false },
);

const SnoozeBody = Type.Object(
  { _csrf: Type.Optional(Type.String({ maxLength: 200 })) },
  { additionalProperties: false },
);

/** Mensagens fixas do envio. */
const UPLOAD_ERRORS = {
  missing: "Escolha o arquivo .zip da exportação.",
  "too-big": `O arquivo passa de ${MAX_IMPORT_MEGABYTES} MB, o máximo aceito pela importação.`,
} as const;

export interface DataPanelOptions {
  db: Database;
  site: SiteSettings;
  storage: MediaStorage;
  themes: ThemeLibrary;
}

const integer = new Intl.NumberFormat("pt-BR");
const plural = (count: number, one: string, many: string) =>
  `${integer.format(count)} ${count === 1 ? one : many}`;

function ContentList({
  title,
  name,
  items,
}: {
  title: string;
  name: "vai" | "nao-vai";
  items: readonly ContentItem[];
}): JSX.Element {
  return (
    <>
      <h3 safe>{title}</h3>
      <ul data-export-list={name}>
        {items.map((item) => (
          <li data-item={item.id} safe>
            {item.label}
          </li>
        ))}
      </ul>
    </>
  );
}

function ExportSection({ lastExport }: { lastExport: string | null }): JSX.Element {
  return (
    <Section title="Exportar">
      <p>
        Baixe um arquivo .zip com o que você cadastrou. Com ele, você leva o site para outra
        hospedagem ou guarda uma cópia.
      </p>
      <p data-last-export>
        {lastExport
          ? `Última exportação: ${brazilianDay(lastExport)}.`
          : "Você ainda não baixou nenhuma exportação."}
      </p>
      <ContentList title="Vai no arquivo" name="vai" items={EXPORT_INCLUDES} />
      <ContentList title="Não vai no arquivo" name="nao-vai" items={EXPORT_EXCLUDES} />
      <p class="t2">
        O que não vai continua só neste site. Depois de importar em outro, configure de novo o que
        precisar.
      </p>
      <div class="alert alert-warn" role="note">
        <Icon name="alert" />
        <span>
          O arquivo tem o endereço exato dos imóveis, os contatos da equipe e os dos clientes que
          estão procurando imóvel. Guarde-o com o mesmo cuidado de um documento.
        </span>
      </div>
      <a class="btn btn-primary" href={EXPORT_PATH} download="">
        <Icon name="download" />
        Baixar a exportação
      </a>
      <p class="hint">{`Formato de exportação ${EXPORT_VERSION}.`}</p>
    </Section>
  );
}

/**
 * Site recém-instalado, só com o que o instalador pede: a importação já sugere
 * trazer a identidade do arquivo. Em qualquer outro, o dono precisa marcar (#274).
 */
function isFreshSite(identity: SiteIdentity, propertyCount: number): boolean {
  const { logo, portrait, cover, about, whatsapp, tagline, aboutText, creci } = identity;
  const { email, phone, address, hours } = identity;
  return (
    propertyCount === 0 &&
    identity.teamSize === 0 &&
    Object.keys(identity.social).length === 0 &&
    ![logo, portrait, cover, about, whatsapp, tagline, aboutText, creci].some(Boolean) &&
    ![email, phone, address, hours].some(Boolean)
  );
}

function ImportSection({
  csrf,
  fresh,
  error,
}: {
  csrf: string;
  fresh: boolean;
  error?: string | undefined;
}): JSX.Element {
  return (
    <Section title="Importar" id="importar">
      <p>
        Envie o .zip exportado por um site feito com o software Imobiliária Aberta. A importação
        acrescenta o que falta e não apaga nada: imóveis, procuras e pessoas da equipe que já
        existem aqui são pulados, e bairros e campos adicionais com o mesmo nome são aproveitados.
        Se ela parar no meio, envie o mesmo arquivo de novo para continuar.
      </p>
      <Notice notice={error ? err(error) : undefined} />
      <form method="post" action={IMPORT_PATH} enctype="multipart/form-data" class="stack">
        <CsrfField token={csrf} />
        <label class="label">
          {"Arquivo da exportação "}
          <input type="file" name="pacote" accept=".zip,application/zip" required />
        </label>
        <p class="hint">{`Arquivo .zip de até ${MAX_IMPORT_MEGABYTES} MB.`}</p>
        <label class="check">
          <input type="checkbox" name="identidade" value="1" checked={fresh} />{" "}
          <span>
            Substituir a identidade deste site (nome, cor, tema, contatos, textos e imagens) pela do
            arquivo
          </span>
        </label>
        <div>
          <button type="submit" class="btn btn-primary">
            Importar
          </button>
        </div>
      </form>
    </Section>
  );
}

const IDENTITY_SUMMARY: Record<ImportReport["identity"], string | undefined> = {
  replaced: "Identidade do site substituída pela do arquivo.",
  kept: "Identidade do site mantida, como pedido.",
  absent: undefined,
  invalid: "Identidade do site mantida: a do arquivo não passou na validação.",
};

/** Só quando o arquivo traz textos publicados pelo dono (#482). */
function termsSummary({ added, existing, inForce }: ImportReport["terms"]): string | undefined {
  if (added + existing === 0) return undefined;
  const saved = `${plural(added, "versão de termo importada", "versões de termos importadas")}.`;
  return `${saved} ${
    inForce > 0
      ? "Os textos de autorização e de privacidade do arquivo passaram a valer neste site."
      : "Os textos de autorização e de privacidade deste site não mudaram."
  }`;
}

function ReportSection({
  report,
  missingTheme,
}: {
  report: ImportReport;
  /** Id do tema do arquivo que não pode ser usado neste site. */
  missingTheme: string | undefined;
}): JSX.Element {
  const lines = [
    IDENTITY_SUMMARY[report.identity],
    `${plural(report.properties.added, "imóvel importado", "imóveis importados")}, com ${plural(report.offers, "oferta", "ofertas")} e ${plural(report.photos, "foto", "fotos")}.`,
    `${plural(report.team.added, "pessoa", "pessoas")} da equipe ${report.team.added === 1 ? "importada" : "importadas"}.`,
    `${plural(report.neighborhoods.added, "bairro criado", "bairros criados")} e ${plural(report.neighborhoods.matched, "aproveitado", "aproveitados")}.`,
    `${plural(report.attributes.added, "campo adicional criado", "campos adicionais criados")} e ${plural(report.attributes.matched, "aproveitado", "aproveitados")}.`,
    `${plural(report.demands.added, "procura importada", "procuras importadas")}.`,
    termsSummary(report.terms),
    report.messageTemplates.added > 0
      ? `${plural(report.messageTemplates.added, "modelo de mensagem importado", "modelos de mensagem importados")}.`
      : undefined,
    report.contactLists.added > 0
      ? "Etapas do atendimento ou motivos de perda importados."
      : undefined,
  ].filter((line): line is string => line !== undefined);
  return (
    <Section title="Resultado da importação" id="resultado">
      <div class={report.skipped.length > 0 ? "alert alert-warn" : "alert alert-ok"} role="status">
        <Icon name={report.skipped.length > 0 ? "alert" : "check-circle"} />
        <span>
          {report.skipped.length > 0
            ? `Importação concluída com ${plural(report.skipped.length, "registro ignorado", "registros ignorados")}.`
            : "Importação concluída sem nenhum registro ignorado."}
        </span>
      </div>
      {missingTheme ? (
        <div class="alert alert-warn" role="status" data-import-theme>
          <Icon name="alert" />
          <span>
            O site do arquivo usa o tema <b safe>{missingTheme}</b>, que não está instalado aqui. A
            escolha foi guardada, e o site fica no Reto, o visual padrão, até você copiar a pasta do
            tema. <a href="/painel/site#tema">Ver os temas</a>
          </span>
        </div>
      ) : (
        ""
      )}
      <ul data-import-summary>
        {lines.map((line) => (
          <li safe>{line}</li>
        ))}
      </ul>
      {report.skipped.length > 0 ? (
        <>
          <h3>Registros ignorados</h3>
          <ul data-import-skipped>
            {report.skipped.map((issue) => (
              <li>
                <b safe>{issue.subject}</b>: <span safe>{issue.reason}</span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        ""
      )}
      <p>
        <a href="/painel/imoveis">Ver os imóveis</a>
      </p>
    </Section>
  );
}

/**
 * Tela "Exportar e importar" (/painel/dados, #25), só do dono: baixa o pacote
 * com os dados do site e importa um pacote de outro site, com o relatório do
 * que entrou e do que foi ignorado.
 */
export const dataPanelRoutes: FastifyPluginAsyncTypebox<DataPanelOptions> = async (
  app,
  { db, site, storage, themes },
) => {
  app.addHook("onRequest", requireOwner);

  async function render(
    request: FastifyRequest,
    reply: FastifyReply,
    state: { error?: string; report?: ImportReport } = {},
  ) {
    // Lê a pasta de novo: o tema pode ter sido copiado antes da importação.
    const theme = state.report?.theme;
    const missing =
      theme && !(await themes.reload()).themes.some((item) => item.sheet.id === theme);
    const [identity, total, lastExport] = await Promise.all([
      site.identity(),
      db.$count(properties),
      readLastExport(db),
    ]);
    const shell = panelShell(request, reply, identity.name);
    return (
      <PanelPage shell={shell} title="Exportar e importar" current="configuracoes">
        <PanelHead title="Exportar e importar" back={SETTINGS_BACK} />
        {state.report ? (
          <ReportSection report={state.report} missingTheme={missing ? theme : undefined} />
        ) : (
          ""
        )}
        <ExportSection lastExport={lastExport} />
        <ImportSection csrf={shell.csrf} fresh={isFreshSite(identity, total)} error={state.error} />
      </PanelPage>
    );
  }

  app.get("/", async (request, reply) =>
    reply.type("text/html; charset=utf-8").send(await render(request, reply)),
  );

  app.get("/exportar", async (request, reply) => {
    const now = new Date();
    request.log.info("dados: exportação baixada");
    // A cópia só conta quando a resposta saiu inteira: um download interrompido,
    // em qualquer ponto, e o HEAD não gravam o dia (#531).
    if (request.method === "GET") {
      finished(reply.raw, (error) => {
        if (error || reply.raw.statusCode !== 200) return;
        request.server.backgroundTasks.run(() =>
          recordExport(db, now).catch((cause) => {
            request.log.error({ err: cause }, "dados: dia da exportação não gravado");
          }),
        );
      });
    }
    return reply
      .type("application/zip")
      .header("content-disposition", `attachment; filename="${exportFileName(now)}"`)
      .send(Readable.from(writeZip(exportEntries(db, storage, now), now)));
  });

  // O dono dispensa o lembrete do Início por um tempo (#531).
  app.post(
    BACKUP_SNOOZE_PATH.slice(DATA_PANEL_PATH.length),
    { schema: { body: SnoozeBody } },
    async (_request, reply) => {
      await snoozeExportReminder(db, new Date());
      return reply.redirect("/painel?aviso=copia-adiada", 303);
    },
  );

  app.post(
    "/importar",
    {
      schema: { body: ImportBody },
      config: {
        uploadToDisk: true,
        // Sem throwFileSizeLimit, o envio grande é cortado (truncated) e a tela
        // mostra a mensagem do limite, em vez do 413 do @fastify/multipart.
        multipartOptions: {
          limits: { fileSize: MAX_IMPORT_BYTES, files: 1 },
          throwFileSizeLimit: false,
        },
      },
    },
    async (request, reply) => {
      const upload = request.body.pacote;
      const fail = async (error: string) =>
        reply
          .code(400)
          .type("text/html; charset=utf-8")
          .send(await render(request, reply, { error }));
      // Sem arquivo escolhido, o navegador manda uma parte vazia sem nome.
      if (!isDiskUpload(upload) || upload.filename === "") return fail(UPLOAD_ERRORS.missing);
      if (upload.truncated) return fail(UPLOAD_ERRORS["too-big"]);
      let report: ImportReport;
      try {
        report = await importArchive(db, storage, upload.path, {
          replaceIdentity: request.body.identidade === "1",
          variants: request.server.photoVariants,
        });
      } catch (error) {
        if (error instanceof ImportRejected) {
          request.log.info({ reason: error.reason }, "dados: importação recusada");
          return fail(error.message);
        }
        throw error;
      }
      request.log.info(
        {
          properties: report.properties.added,
          offers: report.offers,
          photos: report.photos,
          skipped: report.skipped.length,
        },
        "dados: importação concluída",
      );
      return reply.type("text/html; charset=utf-8").send(await render(request, reply, { report }));
    },
  );
};
