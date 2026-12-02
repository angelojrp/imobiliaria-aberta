import type { ContactSummary } from "../contacts/contacts.js";
import {
  CONTACT_KIND_LABELS,
  CONTACT_STATUS_LABELS,
  type ContactStatus,
} from "../contacts/model.js";
import { Icon } from "./icons.js";
import { Chip } from "./panel.js";

const dayFormat = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  timeZone: "America/Sao_Paulo",
});
const dayKey = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" });

/** Quando chegou: "agora", "há 25 min", "há 2 h", "ontem" ou "29/11" (horário de Brasília). */
export function whenText(date: Date, now: Date = new Date()): string {
  const minutes = Math.floor((now.getTime() - date.getTime()) / 60_000);
  if (minutes < 1) return "agora";
  if (minutes < 60) return `há ${minutes} min`;
  const today = dayKey.format(now);
  if (dayKey.format(date) === today) return `há ${Math.floor(minutes / 60)} h`;
  const yesterday = dayKey.format(new Date(now.getTime() - 24 * 60 * 60 * 1000));
  if (dayKey.format(date) === yesterday) return "ontem";
  return dayFormat.format(date);
}

const STATUS_CHIPS: Record<
  ContactStatus,
  { tone: "warn" | "brand" | "line"; icon: "clock" | "chat" | "check" }
> = {
  new: { tone: "warn", icon: "clock" },
  talking: { tone: "brand", icon: "chat" },
  closed: { tone: "line", icon: "check" },
};

/** Situação do contato com ícone e texto (nunca só por cor). */
export function ContactStatusChip({ status }: { status: ContactStatus }): JSX.Element {
  const chip = STATUS_CHIPS[status];
  return (
    <Chip tone={chip.tone} icon={chip.icon}>
      <span safe>{CONTACT_STATUS_LABELS[status]}</span>
    </Chip>
  );
}

/** "Ana Souza · visita". */
export function contactTitle(contact: Pick<ContactSummary, "name" | "kind">): string {
  return `${contact.name} · ${CONTACT_KIND_LABELS[contact.kind]}`;
}

/**
 * Pendência "Contatos sem resposta" do início do painel (protótipo P14): a
 * contagem e os mais recentes, com o botão Responder. Some sem contato novo.
 */
export function NewContactsPending({
  total,
  items,
  now,
}: {
  total: number;
  items: ContactSummary[];
  now: Date;
}): JSX.Element {
  if (total === 0) return "";
  return (
    <section class="box stack pending" aria-labelledby="pendencia-contatos">
      <div class="pending-h">
        <h2 id="pendencia-contatos">Contatos sem resposta</h2>
        <span class="chip chip-err" safe>
          {String(total)}
        </span>
      </div>
      <ul class="pending-list">
        {items.map((contact) => (
          <li class="pending-item">
            <span class="stack pending-text">
              <b safe>{contactTitle(contact)}</b>
              <span class="small t2" safe>
                {`${contact.propertyTitle} · ${whenText(contact.createdAt, now)}`}
              </span>
            </span>
            <a class="btn btn-secondary btn-sm" href={`/painel/contatos/${contact.id}`}>
              Responder
            </a>
          </li>
        ))}
      </ul>
      {total > items.length ? (
        <a class="small" href="/painel/contatos">
          <Icon name="list" size={16} />
          <span safe>{`Ver os ${total} contatos novos`}</span>
        </a>
      ) : (
        ""
      )}
    </section>
  );
}
