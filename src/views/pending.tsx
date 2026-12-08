import { OFFER_PURPOSE_LABELS } from "../catalog/model.js";
import { MAX_STALE_DAYS, MIN_STALE_DAYS, plural } from "../pending/model.js";
import type { PendingGroup, PendingItem } from "../pending/pending.js";
import { CsrfField, Section } from "./forms.js";
import { Icon } from "./icons.js";
import { Chip } from "./panel.js";

/**
 * Pendências do Início do painel e preferências ligadas a elas (#156, #254). Cada grupo tem um título, a contagem e as linhas com a ação que
 * resolve; a ação funciona por form POST, sem JavaScript.
 */

function ItemAction({
  group,
  item,
  csrf,
}: {
  group: PendingGroup;
  item: PendingItem;
  csrf: string;
}) {
  if (group.kind === "stale-offer") {
    return (
      <form
        method="post"
        action={`/painel/imoveis/${item.propertyId}/ofertas/${item.offerId}/disponivel`}
        class="inline"
      >
        <CsrfField token={csrf} />
        <input type="hidden" name="voltar" value="inicio" />
        <button
          type="submit"
          class="btn btn-secondary btn-sm"
          aria-label={`Continua disponível: ${item.title}, ${OFFER_PURPOSE_LABELS[item.purpose]}`}
        >
          <Icon name="check" size={16} />
          Continua disponível
        </button>
      </form>
    );
  }
  return (
    <a
      class="btn btn-secondary btn-sm"
      href="/painel/estatisticas"
      aria-label={`Ver as estatísticas: ${item.title}`}
    >
      <Icon name="chart" size={16} />
      Ver estatísticas
    </a>
  );
}

export function PendingList({
  groups,
  csrf,
  others = 0,
}: {
  groups: PendingGroup[];
  csrf: string;
  /** Pendências mostradas por outros blocos (contatos sem resposta, autorizações). */
  others?: number;
}): JSX.Element {
  const visible = groups.filter((group) => group.items.length > 0);
  if (visible.length === 0) {
    if (others > 0) return "";
    return (
      <div class="box empty-pending" data-pending-empty>
        <Icon name="check-circle" size={24} />
        <span>Nenhuma pendência. As ofertas no ar estão com a disponibilidade em dia.</span>
      </div>
    );
  }
  return (
    <>
      {visible.map((group) => (
        <section class="box pending" data-pending={group.kind} aria-labelledby={`p-${group.kind}`}>
          <div class="pending-h">
            <h2 id={`p-${group.kind}`} safe>
              {group.title}
            </h2>
            <Chip tone="warn" icon="alert">
              <span safe>{String(group.items.length)}</span>
            </Chip>
          </div>
          <ul class="pending-list">
            {group.items.map((item) => (
              <li class="pending-item">
                <span class="stack">
                  <a class="pending-title" href={`/painel/imoveis/${item.propertyId}`} safe>
                    {item.title}
                  </a>
                  <span class="small t2" safe>
                    {`${OFFER_PURPOSE_LABELS[item.purpose]} · ${item.detail}`}
                  </span>
                </span>
                <ItemAction group={group} item={item} csrf={csrf} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

/** Frase do topo do Início: quantas pendências há hoje. */
export function pendingSummary(count: number): string {
  if (count === 0) return "Nenhuma pendência hoje.";
  return `${plural(count, "pendência", "pendências")} hoje. Resolver leva poucos minutos.`;
}

/** Escolha de cada pessoa sobre o resumo semanal, em Minha conta (#254). */
export function DigestSection({
  enabled,
  emailConfigured,
  isOwner,
  csrf,
}: {
  enabled: boolean;
  emailConfigured: boolean;
  isOwner: boolean;
  csrf: string;
}): JSX.Element {
  return (
    <Section title="Resumo semanal por e-mail" id="resumo-semanal">
      <p class="small t2">
        Toda segunda-feira: visualizações e cliques no WhatsApp da semana e as pendências
        {isOwner ? "." : " dos imóveis que você mantém."}
      </p>
      {/* O dono já vê o aviso fixo do painel (shell.emailMissing). */}
      {emailConfigured || isOwner ? (
        ""
      ) : (
        <div class="alert alert-warn" role="status" data-digest-no-email>
          <Icon name="alert" />
          <span>Sem o e-mail de envio, o resumo não sai. As pendências continuam no Início.</span>
        </div>
      )}
      <form method="post" action="/painel/resumo-semanal" class="pn-form">
        <CsrfField token={csrf} />
        <label class="check">
          <input type="checkbox" name="receber" value="1" checked={enabled} />
          <span>Receber o resumo semanal</span>
        </label>
        <button type="submit" class="btn btn-secondary btn-sm">
          Salvar
        </button>
      </form>
    </Section>
  );
}

/** Prazo de reconfirmação, que é do dono, em E-mails e avisos (#254). */
export function StaleDaysSection({
  staleDays,
  invalid,
  csrf,
}: {
  staleDays: number;
  invalid: boolean;
  csrf: string;
}): JSX.Element {
  return (
    <Section title="Reconfirmação da disponibilidade" id="reconfirmacao">
      <p class="small t2">
        Passado o prazo, a oferta no ar entra nas pendências do Início e no resumo semanal.
      </p>
      <form method="post" action="/painel/pendencias/prazo" class="pn-form">
        <CsrfField token={csrf} />
        <label class="field">
          <span class="label">Pedir a reconfirmação depois de quantos dias</span>
          <input
            class="input"
            type="number"
            name="dias"
            inputmode="numeric"
            min={String(MIN_STALE_DAYS)}
            max={String(MAX_STALE_DAYS)}
            required
            value={String(staleDays)}
            aria-invalid={invalid ? "true" : undefined}
            aria-describedby={invalid ? "erro-prazo" : undefined}
          />
          <span class="hint">Vale para todos os imóveis. Padrão: 30 dias.</span>
        </label>
        {invalid ? (
          <p class="err-msg" id="erro-prazo" role="alert">
            {`Informe um prazo de ${MIN_STALE_DAYS} a ${MAX_STALE_DAYS} dias.`}
          </p>
        ) : (
          ""
        )}
        <button type="submit" class="btn btn-secondary btn-sm">
          Salvar o prazo
        </button>
      </form>
    </Section>
  );
}
