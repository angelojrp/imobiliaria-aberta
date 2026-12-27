import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { saveManualContact } from "../contacts/contacts.js";
import type { ContactStatus, LostReason } from "../contacts/model.js";
import type { Database } from "../db/client.js";
import {
  contacts,
  customers,
  demands,
  neighborhoods,
  offerDailyStats,
  ownerLeads,
  serviceHistory,
  serviceTasks,
  teamMembers,
  users,
  visits,
} from "../db/schema.js";
import { saveOwner } from "../owners/owners.js";
import { savePartner } from "../partners/partners.js";
import { RETENTION } from "../retention/model.js";
import { createSelection } from "../selections/selections.js";
import { addDays, localDay, TRAFFIC_SOURCES, type TrafficSource } from "../stats/model.js";
import { consentInForce } from "../terms/terms.js";
import { DEMO_PROFILES } from "./profiles.js";

/**
 * Movimento do painel da demonstração (#224): contas dos três perfis, contatos,
 * visitas, fichas de cliente, tarefas, seleção por link, proprietários, parceria, demandas e
 * números, todos fictícios e contados a partir da restauração. O pacote demo/ (ADR-012) não leva dados de terceiros,
 * por isso eles nascem aqui. Telefones com o DDD 23, que não existe.
 */

/** Imóveis e ofertas de demo/data.json usados nos exemplos (test/demo-panel.test.ts confere). */
export const SAMPLE_OFFERS = {
  casaQuintal: {
    propertyId: "57d72c79-66db-45e0-8c89-c6825b565290",
    offerId: "6d5a450d-b3df-45d6-8202-55e17ce34942",
  },
  garden: {
    propertyId: "94e17e6e-2d30-4f03-91b4-8c2128f20258",
    offerId: "b1aa7de1-0c91-44e1-a757-4e8d5412c514",
  },
  apartamento2: {
    propertyId: "8b816f29-c579-4203-86e7-adb77e7c778b",
    offerId: "9bc3e420-d850-41bb-8264-8e8ea59ddb7a",
  },
  compacto: {
    propertyId: "742d5bcb-dcfc-4e2c-8871-89bea0edfff2",
    offerId: "494e7222-b68a-4733-8ec3-d8e4ba7a3145",
  },
  cobertura: {
    propertyId: "48024640-b209-4b04-a976-ccbdcf5606e8",
    offerId: "c1cf1c4f-dee4-4cb2-a234-5d91ae64753f",
  },
  condominio: {
    propertyId: "a726fd66-bfe4-4306-89d0-8912f766c926",
    offerId: "c49b1f4e-9b38-4c91-8315-6939d44dfc47",
  },
  chacara: {
    propertyId: "40579835-e9d9-46bb-8a46-5cc77b40c60d",
    offerId: "3eba4a14-eb5f-45b4-846f-4047b52d26ec",
  },
  /** Oferta de temporada (#241) do imóvel que também está à venda. */
  temporada: {
    propertyId: "b361474f-7e66-4961-99c8-42b7e564c6c0",
    offerId: "c7a2f4d1-5b3e-4c8a-9f16-2d7e8a4b6c31",
  },
  galpao: {
    propertyId: "96fde1ff-ac24-4d84-af89-d759d674f5c4",
    offerId: "96fb25e8-e222-4e56-837c-0e7ce37d4be4",
  },
} as const;

type SampleOffer = keyof typeof SAMPLE_OFFERS;

/** Pessoas da Equipe de demo/data.json. */
const ANA = "64a396a6-6832-4a47-8669-60c64f6f29e1";
const BRUNO = "d96299c6-9c1a-4c82-8876-88776fd806a7";

/** Município fictício (o mesmo de restore.ts, sem importar dele: restore.ts importa este módulo). */
const CITY_CODE = 5999999;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

interface SampleContact {
  key: string;
  offer: SampleOffer;
  kind: "visit" | "info";
  name: string;
  phone: string;
  message: string | null;
  origin: TrafficSource;
  status: ContactStatus;
  lostReason?: LostReason;
  member: string;
  /** Há quanto tempo chegou. */
  ageHours: number;
}

const CONTACTS: readonly SampleContact[] = [
  {
    key: "helena",
    offer: "casaQuintal",
    kind: "visit",
    name: "Helena Exemplo",
    phone: "5523900001001",
    message: "Posso visitar no sábado de manhã?",
    origin: "google",
    status: "new",
    member: ANA,
    ageHours: 2,
  },
  {
    key: "igor",
    offer: "cobertura",
    kind: "info",
    name: "Igor Modelo",
    phone: "5523900001002",
    message: "O condomínio aceita animais?",
    origin: "ig",
    status: "new",
    member: BRUNO,
    ageHours: 5,
  },
  {
    key: "julia",
    offer: "apartamento2",
    kind: "visit",
    name: "Júlia Exemplo",
    phone: "5523900001003",
    message: null,
    origin: "wa",
    status: "talking",
    member: ANA,
    ageHours: 30,
  },
  {
    key: "lucas",
    offer: "garden",
    kind: "visit",
    name: "Lucas Modelo",
    phone: "5523900001004",
    message: "Tenho interesse no aluguel.",
    origin: "site",
    status: "visit_scheduled",
    member: ANA,
    ageHours: 52,
  },
  {
    key: "marina",
    offer: "condominio",
    kind: "visit",
    name: "Marina Exemplo",
    phone: "5523900001005",
    message: null,
    origin: "qr",
    status: "visit_scheduled",
    member: BRUNO,
    ageHours: 76,
  },
  {
    key: "nelson",
    offer: "chacara",
    kind: "info",
    name: "Nelson Modelo",
    phone: "5523900001006",
    message: "Aceita permuta por apartamento?",
    origin: "direct",
    status: "proposal",
    member: BRUNO,
    ageHours: 140,
  },
  {
    key: "olivia",
    offer: "compacto",
    kind: "visit",
    name: "Olívia Exemplo",
    phone: "5523900001007",
    message: null,
    origin: "google",
    status: "closed",
    member: ANA,
    ageHours: 300,
  },
  {
    key: "paulo",
    offer: "galpao",
    kind: "info",
    name: "Paulo Modelo",
    phone: "5523900001008",
    message: "Qual a altura do pé-direito?",
    origin: "site",
    status: "lost",
    lostReason: "price",
    member: BRUNO,
    ageHours: 400,
  },
];

const ENDED: readonly ContactStatus[] = ["closed", "lost"];

/** Hora de Brasília (sem horário de verão) num dia AAAA-MM-DD. */
const at = (day: string, hour: number) =>
  new Date(`${day}T${String(hour).padStart(2, "0")}:00:00-03:00`);

/** Número pseudoaleatório estável, para os números do painel não mudarem a cada restauração. */
function stable(seed: string): number {
  let hash = 2166136261;
  for (const char of seed) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return (hash >>> 0) / 2 ** 32;
}

/** Contas dos perfis; o corretor fica ligado à pessoa dele na Equipe. */
export async function seedDemoProfiles(db: Database, now: Date): Promise<void> {
  await db.insert(users).values(
    DEMO_PROFILES.map((profile) => ({
      id: profile.userId,
      name: profile.name,
      email: profile.email,
      emailVerified: true,
      role: profile.role,
      createdAt: now,
      updatedAt: now,
    })),
  );
  for (const profile of DEMO_PROFILES) {
    if (profile.memberId) {
      await db
        .update(teamMembers)
        .set({ userId: profile.userId })
        .where(eq(teamMembers.id, profile.memberId));
    }
  }
}

/** `secret` é o AUTH_SECRET, que cifra a chave do link da seleção. */
export async function seedDemoPanel(db: Database, now: Date, secret: string): Promise<void> {
  const today = localDay(now);
  // A importação dá identificador novo aos bairros: a busca é pelo endereço.
  const places = await db
    .select({ id: neighborhoods.id, slug: neighborhoods.slug })
    .from(neighborhoods);
  const place = (slug: string) => places.find((item) => item.slug === slug)?.id ?? null;
  const owner = DEMO_PROFILES[0]?.userId ?? null;
  const broker = DEMO_PROFILES.find((profile) => profile.role === "broker")?.userId ?? null;
  const assistant = DEMO_PROFILES.find((profile) => profile.role === "assistant")?.userId ?? null;
  // Os módulos abaixo conferem o acesso de quem grava.
  const actor = { userId: owner ?? "", role: "owner" as const, memberId: null };
  const brokerActor = { userId: broker ?? "", role: "broker" as const, memberId: ANA };
  const ids = new Map<string, string>();
  const contactTerm = await consentInForce(db, "contact");
  const leadTerm = await consentInForce(db, "owner-lead");
  const customerTerm = await consentInForce(db, "customer");

  // Fichas de cliente (#487): a do corretor, de uma demanda, e a de outro, de um contato com visita.
  const customer = (
    name: string,
    phone: string,
    notes: string,
    member: string,
    registeredBy: string | null,
    ageDays: number,
  ) => {
    const createdAt = new Date(now.getTime() - ageDays * DAY);
    return {
      id: randomUUID(),
      name,
      phone,
      email: null,
      notes,
      assignedMemberId: member,
      consentVersion: customerTerm.version,
      consentOn: localDay(createdAt),
      retentionMonths: customerTerm.months ?? RETENTION.customer.default,
      registeredByUserId: registeredBy,
      interactedAt: createdAt,
      createdAt,
      updatedAt: createdAt,
    };
  };
  const beatriz = customer(
    "Beatriz Exemplo",
    "5523900003001",
    "Prefere mensagem depois das 18h.",
    ANA,
    broker,
    3,
  );
  const marina = customer(
    "Marina Exemplo",
    "5523900001005",
    "Vai se mudar no meio do ano.",
    BRUNO,
    owner,
    2,
  );
  await db.insert(customers).values([beatriz, marina]);

  const arrivedAt = (item: SampleContact) => new Date(now.getTime() - item.ageHours * HOUR);
  const repliedAt = (item: SampleContact) =>
    new Date(Math.min(now.getTime(), arrivedAt(item).getTime() + 3 * HOUR));
  await db.insert(contacts).values(
    CONTACTS.map((item) => {
      const id = randomUUID();
      ids.set(item.key, id);
      const createdAt = arrivedAt(item);
      const updatedAt = repliedAt(item);
      return {
        id,
        offerId: SAMPLE_OFFERS[item.offer].offerId,
        kind: item.kind,
        period: item.kind === "visit" ? ("morning" as const) : null,
        name: item.name,
        phone: item.phone,
        email: null,
        message: item.message,
        origin: item.origin,
        status: item.status,
        lostReason: item.lostReason ?? null,
        assignedMemberId: item.member,
        customerId: item.key === "marina" ? marina.id : null,
        consentVersion: contactTerm.version,
        consentAt: createdAt,
        ...(contactTerm.months === null ? {} : { retentionMonths: contactTerm.months }),
        createdAt,
        updatedAt: item.status === "new" ? createdAt : updatedAt,
        firstReturnAt: item.status === "new" ? null : updatedAt,
        closedAt: ENDED.includes(item.status) ? updatedAt : null,
      };
    }),
  );

  // Contato registrado no painel (#488): chegou por telefone, sobre a temporada.
  const phoned = await saveManualContact(
    db,
    actor,
    {
      offerId: SAMPLE_OFFERS.temporada.offerId,
      kind: "info",
      name: "Sofia Exemplo",
      phone: "5523900001010",
      email: null,
      channel: "phone",
      destinationId: null,
    },
    { allowSamePhone: true, now: new Date(now.getTime() - 4 * HOUR) },
  );
  if (phoned.outcome !== "created") throw new Error("Contato por telefone da demonstração.");

  // Histórico (#498): o retorno dos já respondidos e uma nota no contato e na ficha.
  const entry = { note: null, authorUserId: broker };
  await db.insert(serviceHistory).values([
    ...CONTACTS.filter((item) => item.status !== "new").map((item) => ({
      ...entry,
      id: randomUUID(),
      contactId: ids.get(item.key) ?? null,
      kind: "messaged" as const,
      authorUserId: item.member === ANA ? broker : owner,
      createdAt: repliedAt(item),
    })),
    {
      ...entry,
      id: randomUUID(),
      contactId: ids.get("julia") ?? null,
      kind: "note" as const,
      note: "Quer ver o apartamento de dia, por causa da luz.",
      createdAt: new Date(now.getTime() - 20 * HOUR),
    },
    {
      ...entry,
      id: randomUUID(),
      contactId: phoned.id,
      kind: "note" as const,
      note: "Ligou perguntando pelo feriado. São 6 pessoas e um cachorro.",
      authorUserId: owner,
      createdAt: new Date(now.getTime() - 4 * HOUR),
    },
    {
      ...entry,
      id: randomUUID(),
      customerId: beatriz.id,
      kind: "called" as const,
      createdAt: new Date(now.getTime() - DAY),
    },
    {
      ...entry,
      id: randomUUID(),
      customerId: beatriz.id,
      kind: "note" as const,
      note: "Pode visitar aos sábados de manhã.",
      createdAt: new Date(now.getTime() - DAY + HOUR),
    },
  ]);

  // Tarefas (#499): uma atrasada, uma de amanhã, uma concluída e uma de hoje para cada
  // perfil, porque o Início só mostra as da própria pessoa.
  const task = {
    assigneeUserId: broker,
    authorUserId: broker,
    createdAt: new Date(now.getTime() - DAY),
  };
  await db.insert(serviceTasks).values([
    {
      ...task,
      id: randomUUID(),
      contactId: ids.get("julia") ?? null,
      text: "Mandar as fotos da varanda",
      dueAt: at(addDays(today, -1), 17),
    },
    {
      ...task,
      id: randomUUID(),
      customerId: beatriz.id,
      text: "Ligar para combinar a visita de sábado",
      dueAt: at(today, 18),
    },
    {
      ...task,
      id: randomUUID(),
      contactId: phoned.id,
      text: "Confirmar as datas do feriado",
      dueAt: at(today, 17),
      assigneeUserId: owner,
      authorUserId: owner,
    },
    {
      ...task,
      id: randomUUID(),
      propertyId: SAMPLE_OFFERS.temporada.propertyId,
      text: "Agendar a limpeza antes da próxima estadia",
      dueAt: at(today, 15),
      assigneeUserId: assistant,
      authorUserId: owner,
    },
    {
      ...task,
      id: randomUUID(),
      propertyId: SAMPLE_OFFERS.garden.propertyId,
      text: "Conferir as chaves e a luz da garagem",
      dueAt: at(addDays(today, 1), 9),
      assigneeUserId: owner,
      authorUserId: owner,
    },
    {
      ...task,
      id: randomUUID(),
      contactId: ids.get("julia") ?? null,
      text: "Perguntar o melhor horário",
      dueAt: at(addDays(today, -1), 10),
      completedAt: new Date(now.getTime() - 12 * HOUR),
      completedByUserId: broker,
    },
  ]);

  // Pedido de proprietário que quer anunciar (#210), para o "Converter em imóvel".
  const leadId = randomUUID();
  const leadAt = new Date(now.getTime() - 20 * HOUR);
  await db.insert(contacts).values({
    id: leadId,
    offerId: null,
    kind: "owner",
    period: null,
    name: "Rita Modelo",
    phone: "5523900001009",
    email: null,
    message: "Casa térrea, quero vender ainda este ano.",
    origin: "site",
    status: "new",
    assignedMemberId: null,
    consentVersion: leadTerm.version,
    consentAt: leadAt,
    ...(leadTerm.months === null ? {} : { retentionMonths: leadTerm.months }),
    createdAt: leadAt,
    updatedAt: leadAt,
  });
  await db.insert(ownerLeads).values({
    contactId: leadId,
    purpose: "sale",
    propertyType: "house",
    cityCode: CITY_CODE,
    neighborhood: "Jardim Exemplo",
    area: 120,
    bedrooms: 3,
  });

  // Visitas de hoje e dos próximos dias, e uma já feita, com retorno.
  const visit = (
    offer: SampleOffer,
    startsAt: Date,
    agent: string | null,
    status: "pending" | "confirmed" | "done",
    contact: string | null,
    guestName: string | null,
    feedback: string | null = null,
  ) => ({
    id: randomUUID(),
    propertyId: SAMPLE_OFFERS[offer].propertyId,
    contactId: contact ? (ids.get(contact) ?? null) : null,
    guestName,
    agentUserId: agent,
    startsAt,
    status,
    feedback,
    createdByUserId: owner,
    createdAt: new Date(Math.min(now.getTime(), startsAt.getTime()) - DAY),
    updatedAt: new Date(now.getTime() - DAY),
  });
  await db
    .insert(visits)
    .values([
      visit("garden", at(today, 10), broker, "confirmed", "lucas", null),
      visit("casaQuintal", at(today, 16), broker, "pending", null, "Sérgio Exemplo"),
      visit("condominio", at(addDays(today, 1), 9), owner, "confirmed", "marina", null),
      visit("cobertura", at(addDays(today, 2), 15), owner, "pending", null, "Tânia Modelo"),
      visit("apartamento2", at(addDays(today, 4), 11), broker, "pending", "julia", null),
      visit(
        "compacto",
        at(addDays(today, -6), 17),
        broker,
        "done",
        "olivia",
        null,
        "Gostou da luz e do bairro. Fechou o aluguel.",
      ),
    ]);

  // Proprietários: um com autorização perto do vencimento, que aparece no Início.
  // Pelo módulo do proprietário (ADR-011): só ele grava na tabela.
  const owners = [
    ["casaQuintal", "Vera Exemplo", "5523900002001", true, -170, 10, "Prefere contato à tarde."],
    ["cobertura", "Wagner Modelo", "5523900002002", false, -60, 120, null],
    ["chacara", "Yara Exemplo", "5523900002003", true, -30, 150, "Chaves com o caseiro."],
    ["garden", "Zeca Modelo", "5523900002004", false, -90, 90, null],
  ] as const;
  for (const [offer, name, phone, exclusive, startsIn, expiresIn, notes] of owners) {
    await saveOwner(
      db,
      actor,
      SAMPLE_OFFERS[offer].propertyId,
      {
        name,
        phone,
        email: null,
        notes,
        authType: exclusive ? "exclusive" : "non_exclusive",
        startsOn: addDays(today, startsIn),
        expiresOn: addDays(today, expiresIn),
        commissionBp: 600,
        notifyBeforeExpiry: true,
      },
      now,
    );
  }

  // Corretor parceiro (#528), que só o painel mostra.
  await savePartner(
    db,
    { kind: "property", id: SAMPLE_OFFERS.chacara.propertyId },
    {
      name: "Otávio Modelo",
      creci: "00000-F",
      phone: "5523900004001",
      shareBp: 5000,
      notes: "Trouxe o proprietário. Divide a comissão ao meio.",
    },
    now,
  );

  // Seleção pronta (#493), do corretor, só com imóveis que ele mantém.
  const selection = await createSelection(
    db,
    brokerActor,
    {
      title: "Opções para a Beatriz",
      intro: "Separei estes imóveis pelo que conversamos. Qual você quer visitar?",
    },
    (["casaQuintal", "garden", "apartamento2"] as const).map(
      (name) => SAMPLE_OFFERS[name].propertyId,
    ),
    secret,
    () => null,
    now,
  );
  if (!selection.ok) throw new Error("Seleção de imóveis da demonstração.");

  // Demandas: a do corretor ele vê; as do dono, só o dono e o assistente.
  const demand = (
    purpose: "sale" | "rent",
    propertyType: "house" | "apartment" | null,
    neighborhoodId: string | null,
    maxPriceCents: number | null,
    clientName: string,
    clientContact: string,
    notes: string,
    createdBy: string | null,
    ageDays: number,
    customerId: string | null = null,
  ) => ({
    id: randomUUID(),
    customerId,
    purpose,
    propertyType,
    cityCode: CITY_CODE,
    neighborhoodId,
    minPriceCents: null,
    maxPriceCents,
    clientName,
    clientContact,
    notes,
    visibility: "private" as const,
    status: "active" as const,
    createdByUserId: createdBy,
    createdAt: new Date(now.getTime() - ageDays * DAY),
    updatedAt: new Date(now.getTime() - ageDays * DAY),
  });
  await db
    .insert(demands)
    .values([
      demand(
        "sale",
        "house",
        place("jardim-exemplo"),
        40_000_000,
        "",
        "",
        "Casa com quintal para dois cachorros.",
        broker,
        3,
        beatriz.id,
      ),
      demand(
        "rent",
        "apartment",
        place("centro"),
        200_000,
        "Caio Modelo",
        "(23) 90000-3002",
        "Perto do comércio, sem vaga de garagem tudo bem.",
        owner,
        8,
      ),
      demand(
        "sale",
        null,
        null,
        null,
        "Diana Exemplo",
        "(23) 90000-3003",
        "Investidora: quer terreno ou galpão na cidade.",
        owner,
        15,
      ),
    ]);

  // Números dos últimos 30 dias para as ofertas dos exemplos.
  const rows: (typeof offerDailyStats.$inferInsert)[] = [];
  for (const [name, { offerId }] of Object.entries(SAMPLE_OFFERS)) {
    for (let back = 0; back < 30; back++) {
      const day = addDays(today, -back);
      for (const source of TRAFFIC_SOURCES) {
        const roll = stable(`${name}:${back}:${source}`);
        const views = Math.floor(roll * (source === "google" ? 14 : 6));
        if (views === 0) continue;
        rows.push({
          offerId,
          day,
          source,
          views,
          whatsappClicks: roll > 0.8 ? 1 : 0,
        });
      }
    }
  }
  if (rows.length > 0) await db.insert(offerDailyStats).values(rows);
}
