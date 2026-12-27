import { FREE_TEXT_GUIDANCE } from "../contacts/model.js";
import type { LinkedRecord, LinkKind } from "../customers/conditions.js";
import type {
  CustomerDetail,
  CustomerLink,
  CustomerSummary,
  ExpiringCustomer,
} from "../customers/customers.js";
import {
  CUSTOMER_NOTES_MAX,
  type CustomerFields,
  type CustomerFormErrors,
  type CustomerFormInput,
  LINK_PARAM_OF,
  NAME_MAX,
} from "../customers/model.js";
import { formatWhatsapp } from "../site/settings.js";
import type { TeamMember } from "../site/team.js";
import type { ShownConsent } from "../terms/terms.js";
import { CsrfField, FieldError, formatDate, invalidAttrs } from "./forms.js";
import { Icon } from "./icons.js";
import type { Confirmation } from "./panel.js";
import { MoreLink, PENDING_LIMIT } from "./pending.js";

/** Telas da ficha de cliente (#487). Só o painel usa: aqui há dados pessoais. */

export const CUSTOMERS_PATH = "/painel/clientes";
export const customerUrl = (id: string) => `${CUSTOMERS_PATH}/${id}`;

/** Endereço do registro de onde a ficha saiu ou a que ela está ligada. */
export const recordUrl = ({ kind, id }: LinkedRecord): string =>
  ({
    contact: `/painel/contatos/${id}`,
    demand: `/painel/demandas/${id}`,
    visit: `/painel/agenda/${id}`,
  })[kind];

/** "este contato": como as telas chamam o registro. */
export const RECORD_NAMES: Record<LinkKind, { this: string; label: string }> = {
  contact: { this: "este contato", label: "Contato" },
  demand: { this: "esta procura", label: "Procura" },
  visit: { this: "esta visita", label: "Visita" },
};

/**
 * "Apagar agora" na ficha. O aviso cita sempre os registros que a pessoa pode não
 * ver, sem dizer se há algum (ADR-011).
 */
export const ERASE_CUSTOMER: Confirmation = {
  title: "Apagar esta ficha de cliente?",
  text: "Os dados da pessoa, a parceria e o histórico, com as notas e as tarefas, somem agora e não voltam, na ficha e em todos os contatos, visitas e procuras ligados a ela, inclusive os que você não vê. Os contatos e as visitas ficam só para as contagens, e as procuras são encerradas sem o nome.",
  confirmLabel: "Apagar agora",
};

/** Fichas sugeridas pelo telefone. Com um registro, cada uma oferece "Ligar a esta ficha". */
function SamePhone({
  customers,
  record,
  csrf,
}: {
  customers: CustomerSummary[];
  record: LinkedRecord | null;
  csrf: string;
}): JSX.Element {
  return (
    <ul class="pending-list" data-same-phone>
      {customers.map((customer) => (
        <li class="pending-item">
          <span class="stack pending-text">
            <a href={customerUrl(customer.id)} safe>
              {customer.name}
            </a>
            <span class="small t2" safe>
              {`${formatWhatsapp(customer.phone)} · ${customer.assignedName ?? "Sem corretor"}`}
            </span>
          </span>
          {record ? (
            <form method="post" action={`${CUSTOMERS_PATH}/ligar`}>
              <CsrfField token={csrf} />
              <input type="hidden" name={LINK_PARAM_OF[record.kind]} value={record.id} />
              <button
                class="btn btn-secondary btn-sm"
                type="submit"
                name="ficha"
                value={customer.id}
                aria-label={`Ligar à ficha de ${customer.name}`}
              >
                Ligar a esta ficha
              </button>
            </form>
          ) : (
            ""
          )}
        </li>
      ))}
    </ul>
  );
}

/** Seção "Ficha de cliente" do contato, da demanda e da visita com nome avulso. */
export function CustomerSection({
  link,
  record,
  csrf,
}: {
  link: CustomerLink;
  record: LinkedRecord;
  csrf: string;
}): JSX.Element {
  const param = LINK_PARAM_OF[record.kind];
  const name = RECORD_NAMES[record.kind].this;
  return (
    <section class="box stack lead-detail" id="ficha" aria-labelledby="ficha-h">
      <h2 id="ficha-h">Ficha de cliente</h2>
      {link.state === "linked" ? (
        <>
          <p>
            <a href={customerUrl(link.customer.id)} safe>
              {link.customer.name}
            </a>
          </p>
          <p class="small t2" safe>
            {`Os dados ficam até ${formatDate(link.customer.expiresAt)}, se não houver outro atendimento.`}
          </p>
          <div class="row">
            <a
              class="btn btn-secondary btn-sm"
              href={`${customerUrl(link.customer.id)}/desligar?${param}=${record.id}`}
            >
              Desligar da ficha
            </a>
          </div>
        </>
      ) : link.state === "hidden" ? (
        <p safe>
          {`${name.charAt(0).toLocaleUpperCase("pt-BR")}${name.slice(1)} está em uma ficha de cliente que você não vê. Fale com o dono do site se precisar dela.`}
        </p>
      ) : (
        <>
          <p class="t2">
            Para continuar ajudando a pessoa além deste atendimento. Precisa da concordância dela.
          </p>
          {link.samePhone.length > 0 ? (
            <>
              <p>Já há ficha com este telefone:</p>
              <SamePhone customers={link.samePhone} record={record} csrf={csrf} />
            </>
          ) : (
            ""
          )}
          <div class="row">
            <a
              class="btn btn-secondary btn-sm"
              href={`${CUSTOMERS_PATH}/nova?${param}=${record.id}`}
            >
              <Icon name="plus" size={18} />
              Criar ficha
            </a>
          </div>
          {link.choices.length > link.samePhone.length ? (
            <details>
              <summary class="small">Ligar a uma ficha que já existe</summary>
              <form method="post" action={`${CUSTOMERS_PATH}/ligar`} class="pn-form">
                <CsrfField token={csrf} />
                <input type="hidden" name={param} value={record.id} />
                <label class="field">
                  <span class="label">Ficha</span>
                  <select class="select" name="ficha" required>
                    <option value="">Escolha a ficha</option>
                    {link.choices.map((customer) => (
                      <option value={customer.id} safe>
                        {`${customer.name} · ${formatWhatsapp(customer.phone)}`}
                      </option>
                    ))}
                  </select>
                </label>
                <button type="submit" class="btn btn-secondary btn-sm">
                  Ligar à ficha
                </button>
              </form>
            </details>
          ) : (
            ""
          )}
        </>
      )}
    </section>
  );
}

/** Campos da pessoa, comuns a "Criar ficha" e "Editar ficha". */
function PersonFields({
  values,
  errors,
}: {
  values: CustomerFields;
  errors: CustomerFormErrors;
}): JSX.Element {
  return (
    <>
      <div class="field">
        <label class="label" for="ficha-nome">
          Nome
        </label>
        <input
          class="input"
          id="ficha-nome"
          name="nome"
          autocomplete="off"
          maxlength={String(NAME_MAX)}
          required
          value={values.name}
          {...invalidAttrs("ficha-nome-erro", errors.name)}
        />
        <FieldError id="ficha-nome-erro" message={errors.name} />
      </div>
      <div class="field">
        <label class="label" for="ficha-telefone">
          Telefone com DDD
        </label>
        <input
          class="input"
          id="ficha-telefone"
          name="telefone"
          type="tel"
          inputmode="tel"
          autocomplete="off"
          maxlength="20"
          placeholder="(11) 90000-0000"
          required
          value={values.phone}
          {...invalidAttrs("ficha-telefone-erro", errors.phone)}
        />
        <FieldError id="ficha-telefone-erro" message={errors.phone} />
      </div>
      <div class="field">
        <label class="label" for="ficha-email">
          E-mail (opcional)
        </label>
        <input
          class="input"
          id="ficha-email"
          name="email"
          type="email"
          inputmode="email"
          autocomplete="off"
          maxlength="254"
          value={values.email}
          {...invalidAttrs("ficha-email-erro", errors.email)}
        />
        <FieldError id="ficha-email-erro" message={errors.email} />
      </div>
      <div class="field">
        <label class="label" for="ficha-observacoes">
          Observações (opcional)
        </label>
        <textarea
          class="textarea"
          id="ficha-observacoes"
          name="observacoes"
          rows="4"
          maxlength={String(CUSTOMER_NOTES_MAX)}
          aria-invalid={errors.notes ? "true" : undefined}
          aria-describedby={`ficha-observacoes-dica${errors.notes ? " ficha-observacoes-erro" : ""}`}
          safe
        >
          {values.notes}
        </textarea>
        <span class="hint" id="ficha-observacoes-dica">
          {FREE_TEXT_GUIDANCE}
        </span>
        <FieldError id="ficha-observacoes-erro" message={errors.notes} />
      </div>
    </>
  );
}

/** Opções do responsável, para o dono e o assistente. */
function AssigneeOptions({
  team,
  selected,
}: {
  team: TeamMember[];
  selected: string | null;
}): JSX.Element {
  return (
    <>
      <option value="" selected={!selected}>
        Sem corretor (só o dono e o assistente veem)
      </option>
      {team.map((member) => (
        <option value={member.id} selected={member.id === selected} safe>
          {member.userId ? member.name : `${member.name} (sem acesso ao painel)`}
        </option>
      ))}
    </>
  );
}

export interface NewCustomerFormProps {
  csrf: string;
  values: CustomerFormInput;
  errors: CustomerFormErrors;
  /** O registro de onde a ficha sai; null na ficha em branco. */
  source: LinkedRecord | null;
  /** Fichas com o mesmo telefone, entre as que a pessoa vê; vazio: sem sugestão. */
  samePhone: CustomerSummary[];
  /** O envio foi recusado pelo telefone repetido: oferece "Criar mesmo assim". */
  confirmSamePhone: boolean;
  /** Pessoas da Equipe, para o dono e o assistente; null: a ficha fica com quem a cria. */
  team: TeamMember[] | null;
  consent: ShownConsent;
  /** Hoje, no calendário de Brasília: o último dia aceito na data da concordância. */
  today: string;
}

/**
 * "Criar ficha" (#487, ADR-011). A pessoa não está na frente da tela: quem atende lê
 * ou envia o texto, e registra a concordância e o dia. A caixa nunca vem marcada.
 */
export function NewCustomerForm(props: NewCustomerFormProps): JSX.Element {
  const { values, errors, source, samePhone, consent } = props;
  return (
    <>
      {samePhone.length > 0 ? (
        <section
          class="box stack visit-detail"
          aria-labelledby="mesmo-telefone-h"
          role={props.confirmSamePhone ? "alert" : undefined}
        >
          <h2 id="mesmo-telefone-h">Já há ficha com este telefone</h2>
          <p class="t2">
            {props.confirmSamePhone
              ? "Nada foi salvo ainda. Use a ficha que já existe ou crie outra mesmo assim."
              : "Confira se é a mesma pessoa antes de criar outra."}
          </p>
          <SamePhone customers={samePhone} record={source} csrf={props.csrf} />
        </section>
      ) : (
        ""
      )}
      <section class="box visit-detail" aria-label="Criar ficha">
        <form class="stack visit-form" method="post" action={`${CUSTOMERS_PATH}/nova`} novalidate>
          <CsrfField token={props.csrf} />
          {source ? (
            <input type="hidden" name={LINK_PARAM_OF[source.kind]} value={source.id} />
          ) : (
            ""
          )}
          <PersonFields values={values} errors={errors} />
          {props.team ? (
            <div class="field">
              <label class="label" for="ficha-responsavel">
                Responsável
              </label>
              <select
                class="select"
                id="ficha-responsavel"
                name="responsavel"
                {...invalidAttrs("ficha-responsavel-erro", errors.assignee)}
              >
                <AssigneeOptions team={props.team} selected={values.assignee} />
              </select>
              <FieldError id="ficha-responsavel-erro" message={errors.assignee} />
            </div>
          ) : (
            ""
          )}
          <fieldset class="field contact-req-set">
            <legend class="label">Concordância da pessoa</legend>
            <p class="small t2">Leia ou envie este texto à pessoa antes de criar a ficha:</p>
            <blockquote class="term-text" id="ficha-termo" data-customer-term safe>
              {consent.text}
            </blockquote>
            <input type="hidden" name="termo" value={consent.token} />
            <label class="check">
              <input
                type="checkbox"
                name="concordancia"
                value="1"
                required
                aria-invalid={errors.consent ? "true" : undefined}
                aria-describedby={`ficha-termo${errors.consent ? " ficha-concordancia-erro" : ""}`}
              />
              <span>A pessoa foi informada deste texto e concordou</span>
            </label>
            <FieldError id="ficha-concordancia-erro" message={errors.consent} />
          </fieldset>
          <div class="field">
            <label class="label" for="ficha-dia">
              Dia em que concordou
            </label>
            <input
              class="input"
              id="ficha-dia"
              name="dia"
              type="date"
              max={props.today}
              required
              value={values.consentOn}
              {...invalidAttrs("ficha-dia-erro", errors.consentOn)}
            />
            <FieldError id="ficha-dia-erro" message={errors.consentOn} />
          </div>
          <div class="row">
            <button class="btn btn-primary" type="submit">
              Criar ficha
            </button>
            {props.confirmSamePhone ? (
              <button class="btn btn-secondary" type="submit" name="mesmo_assim" value="1">
                Criar mesmo assim
              </button>
            ) : (
              ""
            )}
          </div>
        </form>
      </section>
    </>
  );
}

/** "Editar ficha": só os dados da pessoa. Corrigir não recomeça o prazo. */
export function EditCustomerForm({
  id,
  csrf,
  values,
  errors,
}: {
  id: string;
  csrf: string;
  values: CustomerFields;
  errors: CustomerFormErrors;
}): JSX.Element {
  return (
    <section class="box visit-detail" aria-label="Editar ficha">
      <form class="stack visit-form" method="post" action={`${customerUrl(id)}/editar`} novalidate>
        <CsrfField token={csrf} />
        <PersonFields values={values} errors={errors} />
        <p class="small t2">
          Corrigir os dados não conta como atendimento: o prazo de guarda não muda.
        </p>
        <button class="btn btn-primary" type="submit">
          Salvar ficha
        </button>
      </form>
    </section>
  );
}

/** "Responsável" da ficha, para o dono e o assistente. */
export function CustomerAssigneeForm({
  customer,
  team,
  csrf,
}: {
  customer: CustomerDetail;
  team: TeamMember[];
  csrf: string;
}): JSX.Element {
  return (
    <section class="box stack lead-detail" aria-labelledby="responsavel-h">
      <h2 id="responsavel-h">Responsável</h2>
      <form method="post" action={`${customerUrl(customer.id)}/responsavel`} class="pn-form">
        <CsrfField token={csrf} />
        <label class="field">
          <span class="label">Quem cuida deste cliente</span>
          <select class="select" name="responsavel">
            <AssigneeOptions team={team} selected={customer.assignedMemberId} />
          </select>
          <span class="hint">
            O corretor só vê as fichas dele. Os contatos, as visitas e as procuras ligados continuam
            com quem os atende.
          </span>
        </label>
        <button type="submit" class="btn btn-secondary btn-sm">
          Trocar responsável
        </button>
      </form>
    </section>
  );
}

/** Valor de `?ver=` no Início e âncora do bloco das fichas a vencer. */
export const EXPIRING_CUSTOMERS = "fichas-a-vencer";

/** Pendência do Início: fichas que a limpeza apaga nos próximos 30 dias (ADR-011). */
export function ExpiringCustomersPending({
  items,
  all = false,
}: {
  items: ExpiringCustomer[];
  /** Mostra todas, sem o limite. */
  all?: boolean;
}): JSX.Element {
  if (items.length === 0) return "";
  const shown = all ? items : items.slice(0, PENDING_LIMIT);
  return (
    <section class="box stack pending" id={EXPIRING_CUSTOMERS} aria-labelledby="pendencia-fichas">
      <div class="pending-h">
        <h2 id="pendencia-fichas">Fichas de cliente perto de sair</h2>
        <span class="chip chip-warn" safe>
          {String(items.length)}
        </span>
      </div>
      <p class="small t2">
        Sem um novo atendimento, os dados destas pessoas são apagados no dia indicado.
      </p>
      <ul class="pending-list">
        {shown.map((customer) => (
          <li class="pending-item">
            <span class="stack pending-text">
              <b safe>{customer.name}</b>
              <span class="small t2" safe>
                {`Sai em ${formatDate(customer.expiresAt)} · ${customer.assignedName ?? "Sem corretor"}`}
              </span>
            </span>
            <a
              class="btn btn-secondary btn-sm"
              href={customerUrl(customer.id)}
              aria-label={`Ver a ficha de ${customer.name}`}
            >
              Ver ficha
            </a>
          </li>
        ))}
      </ul>
      {shown.length < items.length ? (
        <MoreLink
          href={`/painel?ver=${EXPIRING_CUSTOMERS}#${EXPIRING_CUSTOMERS}`}
          count={items.length - shown.length}
          label="fichas de cliente perto de sair"
        />
      ) : (
        ""
      )}
    </section>
  );
}
