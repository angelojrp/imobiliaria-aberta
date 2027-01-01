import { dateToBrasilia } from "../agenda/model.js";
import type { DayVisit } from "../agenda/visits.js";
import { whatsappUrl } from "../site/settings.js";
import { VisitStatusChip } from "./agenda.js";
import { Icon } from "./icons.js";

/** Blocos do Início do painel que não são pendência: as visitas de hoje e o primeiro dia (#274). */

/**
 * Visitas de hoje, por horário: hora, imóvel, pessoa e, para quem vê o contato,
 * o WhatsApp. Some sem visita. O nome do corretor só aparece para quem vê as
 * visitas de todos.
 */
export function TodayVisits({
  visits,
  userId,
}: {
  visits: DayVisit[];
  userId: string;
}): JSX.Element {
  if (visits.length === 0) return "";
  return (
    <section class="box pending" aria-labelledby="visitas-hoje" data-today-visits>
      <div class="pending-h">
        <h2 id="visitas-hoje">Visitas de hoje</h2>
        <a class="small" href="/painel/agenda">
          Abrir a agenda
        </a>
      </div>
      <ul class="pending-list">
        {visits.map((visit) => {
          const person = visit.name ?? "Interessado sem nome";
          const agent =
            visit.agentUserId === userId ? null : (visit.agentName ?? "sem corretor definido");
          return (
            <li class="pending-item today-visit">
              <b class="num today-time" safe>
                {dateToBrasilia(visit.startsAt).time}
              </b>
              <span class="stack pending-text">
                <a class="pending-title" href={`/painel/agenda/${visit.id}`} safe>
                  {visit.propertyTitle}
                </a>
                <span class="small t2" safe>
                  {agent ? `${person} · com ${agent}` : person}
                </span>
                {visit.status === "pending" || visit.status === "requested" ? (
                  <span>
                    <VisitStatusChip status={visit.status} />
                  </span>
                ) : (
                  ""
                )}
              </span>
              {visit.phone ? (
                <a
                  class="btn btn-secondary btn-sm"
                  href={whatsappUrl(visit.phone)}
                  rel="noopener noreferrer"
                  aria-label={`WhatsApp de ${person}`}
                >
                  <Icon name="chat" size={16} />
                  WhatsApp
                </a>
              ) : (
                ""
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Passo do "Deixe o site pronto": o sistema confere sozinho se já foi feito. */
export interface SetupStep {
  id: "contact" | "brand" | "property" | "publish" | "email";
  label: string;
  detail: string;
  href: string;
  done: boolean;
}

/** Passos da instalação nova, só para o dono, na ordem em que fazem sentido. */
export function setupSteps(state: {
  hasContact: boolean;
  /** Há foto profissional ou logotipo na identidade do site. */
  hasBrand: boolean;
  /** Imóvel a completar; null sem nenhum imóvel. */
  propertyId: string | null;
  /** Alguma oferta já foi publicada, mesmo que tenha saído do ar depois. */
  published: boolean;
  emailConfigured: boolean;
}): SetupStep[] {
  return [
    {
      id: "contact",
      label: "Seus contatos",
      detail: "Ponha o WhatsApp no site.",
      href: "/painel/site/canais",
      done: state.hasContact,
    },
    {
      id: "brand",
      label: "Sua foto e seu logotipo",
      detail: "Um dos dois já completa. A foto fica em Contatos; o logotipo, em Marca.",
      href: "/painel/site",
      done: state.hasBrand,
    },
    {
      id: "property",
      label: "Primeiro imóvel",
      detail: "Cadastre o que você mais quer anunciar.",
      href: "/painel/imoveis/novo",
      done: state.propertyId !== null,
    },
    {
      id: "publish",
      label: "Fotos e publicação",
      detail: "Ponha as fotos e publique o anúncio.",
      href: state.propertyId ? `/painel/imoveis/${state.propertyId}` : "/painel/imoveis/novo",
      done: state.published,
    },
    {
      id: "email",
      label: "E-mail de envio",
      detail: "Sem ele, ninguém recebe aviso, convite nem link de acesso.",
      href: "/painel/email",
      done: state.emailConfigured,
    },
  ];
}

/** "Deixe o site pronto": some quando todos os passos estão feitos. */
export function SetupList({ steps }: { steps: SetupStep[] }): JSX.Element {
  const done = steps.filter((step) => step.done).length;
  if (done === steps.length) return "";
  return (
    <section class="box pending" aria-labelledby="site-pronto" data-setup>
      <div class="pending-h">
        <h2 id="site-pronto">Deixe o site pronto</h2>
        <span class="small t2 num" safe>{`${done} de ${steps.length}`}</span>
      </div>
      <ol class="setup-list">
        {steps.map((step, index) =>
          step.done ? (
            <li class="setup-step setup-done" data-setup-done={step.id}>
              <Icon name="check-circle" />
              <span>
                <span safe>{step.label}</span>
                <span class="sr-only">: feito</span>
              </span>
            </li>
          ) : (
            <li data-setup-todo={step.id}>
              <a class="setup-step" href={step.href}>
                <span class="setup-n num" aria-hidden="true">
                  {index + 1}
                </span>
                <span class="stack">
                  <b safe>{step.label}</b>
                  <span class="small t2" safe>
                    {step.detail}
                  </span>
                </span>
                <Icon name="chevron-right" />
              </a>
            </li>
          ),
        )}
      </ol>
    </section>
  );
}
