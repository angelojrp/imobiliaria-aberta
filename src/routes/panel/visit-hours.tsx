import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Type } from "typebox";
import { DEFAULT_VISIT_MINUTES, VISIT_DURATIONS } from "../../agenda/model.js";
import {
  parseScheduleForm,
  readSchedule,
  SCHEDULE_WEEKDAYS,
  type ScheduleErrors,
  SLOT_DAYS,
  saveSchedule,
  type VisitSchedule,
  WINDOWS_PER_DAY,
  windowField,
} from "../../agenda/schedule.js";
import { weekdayName } from "../../agenda/time.js";
import type { Database } from "../../db/client.js";
import type { SiteSettings } from "../../site/settings.js";
import {
  CsrfField,
  FieldError,
  FORM_ERROR,
  invalidAttrs,
  Notice,
  type NoticeMessage,
  noticeFor,
  ok,
} from "../../views/forms.js";
import { PanelHead, PanelPage, panelShell } from "../../views/panel.js";
import { panelOf } from "./context.js";

export const VISIT_HOURS_PATH = "/painel/agenda/horarios";

const NOTICES: Record<string, NoticeMessage> = {
  salvo: ok("Horários salvos."),
};

type Values = Readonly<Record<string, string | undefined>>;

const FIELDS = SCHEDULE_WEEKDAYS.flatMap((weekday) =>
  Array.from({ length: WINDOWS_PER_DAY }, (_, index) => [
    windowField("de", weekday, index),
    windowField("ate", weekday, index),
  ]).flat(),
);

const ScheduleBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String()),
    duracao: Type.Optional(Type.String({ maxLength: 5 })),
    ...Object.fromEntries(
      FIELDS.map((name) => [name, Type.Optional(Type.String({ maxLength: 10 }))]),
    ),
  },
  { additionalProperties: false },
);
const NoticeQuery = Type.Object(
  { aviso: Type.Optional(Type.String({ maxLength: 40 })) },
  { additionalProperties: false },
);

/** Horários gravados como valores do formulário. */
function valuesOf(schedule: VisitSchedule | null): Values {
  const values: Record<string, string> = {
    duracao: String(schedule?.durationMinutes ?? DEFAULT_VISIT_MINUTES),
  };
  for (const weekday of SCHEDULE_WEEKDAYS) {
    const windows = schedule?.windows.filter((window) => window.weekday === weekday) ?? [];
    windows.forEach((window, index) => {
      values[windowField("de", weekday, index)] = window.from;
      values[windowField("ate", weekday, index)] = window.to;
    });
  }
  return values;
}

const durationLabel = (minutes: number) =>
  minutes < 60
    ? `${minutes} minutos`
    : minutes === 60
      ? "1 hora"
      : minutes === 90
        ? "1h30"
        : "2 horas";

function DayFields({
  weekday,
  values,
  error,
}: {
  weekday: number;
  values: Values;
  error: string | undefined;
}): JSX.Element {
  const name = weekdayName(weekday);
  const errorId = `horario-${weekday}-erro`;
  return (
    <fieldset class="field">
      <legend class="label" safe>
        {name.charAt(0).toLocaleUpperCase("pt-BR") + name.slice(1)}
      </legend>
      <div class="visit-windows">
        {Array.from({ length: WINDOWS_PER_DAY }, (_, index) => {
          const from = windowField("de", weekday, index);
          const to = windowField("ate", weekday, index);
          const which = `${name}, ${index + 1}º período`;
          return (
            <div class="visit-window">
              <input
                class="input"
                type="time"
                name={from}
                value={values[from] ?? ""}
                aria-label={`${which}: das`}
                {...invalidAttrs(errorId, error)}
              />
              <span class="small t2" aria-hidden="true">
                às
              </span>
              <input
                class="input"
                type="time"
                name={to}
                value={values[to] ?? ""}
                aria-label={`${which}: às`}
                {...invalidAttrs(errorId, error)}
              />
            </div>
          );
        })}
      </div>
      <FieldError id={errorId} message={error} />
    </fieldset>
  );
}

/**
 * "Meus horários de visita" (/painel/agenda/horarios, #495): cada pessoa diz os
 * dias e horários em que atende e quanto dura a visita. O formulário do anúncio
 * passa a mostrar os horários livres; sem nenhum período, pede só o melhor
 * período. Cada um só lê e grava os próprios. O assistente não é responsável por
 * imóvel nem recebe os contatos do site: não tem esta página.
 */
export const visitHoursRoutes: FastifyPluginAsyncTypebox<{
  db: Database;
  site: SiteSettings;
}> = async (app, { db, site }) => {
  app.addHook("onRequest", async (request, reply) => {
    if (panelOf(request).user.role === "assistant") return reply.redirect("/painel/agenda", 303);
  });

  async function render(
    request: FastifyRequest,
    reply: FastifyReply,
    options: { values?: Values; errors?: ScheduleErrors; notice?: NoticeMessage | undefined } = {},
  ) {
    const { user } = panelOf(request);
    const values = options.values ?? valuesOf(await readSchedule(db, user.id));
    const { errors } = options;
    const shell = panelShell(request, reply, (await site.identity()).name);
    const html = await (
      <PanelPage shell={shell} title="Meus horários de visita" current="agenda">
        <PanelHead
          title="Meus horários de visita"
          back={{ href: "/painel/agenda", label: "Agenda" }}
        />
        <Notice notice={errors ? FORM_ERROR : options.notice} />
        <section class="box visit-hours" aria-label="Meus horários de visita">
          <form class="stack" method="post" action={VISIT_HOURS_PATH} novalidate>
            <CsrfField token={shell.csrf} />
            <p class="small t2">
              {user.role === "owner"
                ? `O anúncio mostra os seus horários livres dos próximos ${SLOT_DAYS} dias nos imóveis sem um corretor responsável com acesso ao painel. Com o rodízio ligado, só nos que têm responsável.`
                : `O anúncio dos imóveis em que você é o responsável mostra os seus horários livres dos próximos ${SLOT_DAYS} dias.`}
            </p>
            <p class="small t2">
              As visitas da agenda saem da lista, e cada pedido espera a sua confirmação. Sem nenhum
              horário, o anúncio pergunta só o melhor período.
            </p>
            <div class="field">
              <label class="label" for="duracao">
                Duração da visita
              </label>
              <select
                class="select"
                id="duracao"
                name="duracao"
                {...invalidAttrs("duracao-erro", errors?.duration)}
              >
                {VISIT_DURATIONS.map((minutes) => (
                  <option
                    value={String(minutes)}
                    selected={values.duracao === String(minutes)}
                    safe
                  >
                    {durationLabel(minutes)}
                  </option>
                ))}
              </select>
              <FieldError id="duracao-erro" message={errors?.duration} />
            </div>
            <p class="small t2">
              Até dois períodos por dia, como manhã e tarde. Deixe em branco o dia em que não
              atende.
            </p>
            {SCHEDULE_WEEKDAYS.map((weekday) => (
              <DayFields weekday={weekday} values={values} error={errors?.days.get(weekday)} />
            ))}
            <div class="row">
              <button class="btn btn-primary" type="submit">
                Salvar horários
              </button>
            </div>
          </form>
        </section>
      </PanelPage>
    );
    return reply
      .code(errors ? 400 : 200)
      .type("text/html; charset=utf-8")
      .send(html);
  }

  app.get("/", { schema: { querystring: NoticeQuery } }, async (request, reply) =>
    render(request, reply, { notice: noticeFor(NOTICES, request.query.aviso) }),
  );

  app.post("/", { schema: { body: ScheduleBody } }, async (request, reply) => {
    const values = request.body as Values;
    const parsed = parseScheduleForm(values);
    if (!parsed.ok) return render(request, reply, { values, errors: parsed.errors });
    await saveSchedule(db, panelOf(request).user.id, parsed.value);
    return reply.redirect(`${VISIT_HOURS_PATH}?aviso=salvo`, 303);
  });
};
