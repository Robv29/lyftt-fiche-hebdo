import Link from "next/link";
import { denyCommercial } from "@/lib/internal/authorization";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  getTicketTypeDefinition,
  isServiceRequest,
  isServiceRequestOverdue,
  serviceRequestAgeInDays,
  type TicketType,
} from "@/lib/domain/ticket-types";
import { isActionableOverdue } from "@/lib/domain/planning";
import { deadlineState } from "@/lib/domain/deadline";
import { ticketDeadline, ticketSlaState } from "@/lib/domain/ticket-sla";
import {
  ticketPriorityLabel,
  ticketStatusLabel,
  type TicketStatus
} from "@/lib/domain/types";
import { ClientAvatar, EmptyState, PageHeader } from "@/components/ui";
import { RequestLinkButton } from "./RequestLinkButton";
import { Icon } from "@/components/Icon";

/** §9 — Écran interne « Retours clients ». */

const STATUS_FILTERS: { value: string; label: string }[] = [
  { value: "open", label: "Ouverts" },
  { value: "new", label: "Nouveau" },
  { value: "to_qualify", label: "À qualifier" },
  { value: "assigned", label: "Affecté" },
  { value: "in_progress", label: "En cours" },
  { value: "ready_for_review", label: "Prêt à contrôler" },
  { value: "internally_reviewed", label: "Contrôlé" },
  { value: "sent_back_to_client", label: "Renvoyé au client" },
  { value: "approved_by_client", label: "Validé" },
  { value: "closed", label: "Fermé" },
  { value: "reopened", label: "Rouvert" },
  { value: "overdue", label: "En retard" },
  { value: "all", label: "Tous" },
];

/**
 * Natures de demande qu'on isole d'un clic.
 *
 * `?type=` existait déjà côté requête : seul le raccourci manquait. Les envies
 * s'ouvrent sur « Tous » — une envie prise en compte est close, et la liste
 * « Ouverts » l'aurait masquée alors que c'est précisément celle qu'on relit
 * en préparant la fiche suivante.
 */
const TYPE_FILTERS: { value?: TicketType; label: string; statut?: string }[] = [
  { label: "Toutes natures" },
  { value: "weekly_wish", label: "Envies des clients", statut: "all" },
];

export default async function TicketsPage({
  searchParams,
}: {
  searchParams: Promise<{ statut?: string; client?: string; type?: string }>;
}) {
  await denyCommercial();
  const filters = await searchParams;
  const statusFilter = filters.statut ?? "open";
  const typeFilter = filters.type;
  /*
   * Le filtre par nature voyage avec le filtre par statut : sans quoi cliquer
   * « Ouverts » depuis la liste des envies renvoyait sur tous les tickets, et
   * la lecture « les envies de ce client » se perdait en un clic.
   */
  const keepParams = (params: Record<string, string | undefined>) =>
    `/retours?${Object.entries({ client: filters.client, ...params })
      .filter(([, value]) => value)
      .map(([key, value]) => `${key}=${encodeURIComponent(value as string)}`)
      .join("&")}`;

  const supabase = await createSupabaseServerClient();

  let query = supabase
    .from("client_tickets")
    .select(
      `id, ticket_number, title, ticket_type, category, status, priority, due_at,
       submitted_at, updated_at, resolved_at, weekly_sheet_id,
       clients ( id, name ),
       weekly_sheets ( iso_week, period_start, period_end ),
       client_ticket_assignments ( assignment_role, profiles ( full_name ) )`,
    )
    .order("submitted_at", { ascending: false })
    .limit(200);

  if (statusFilter === "open") {
    query = query.not("status", "in", "(closed,cancelled,rejected,approved_by_client)");
  } else if (statusFilter === "overdue") {
    /*
     * Le retard ne s'exprime plus en SQL : l'échéance dépend des heures
     * ouvrées, des week-ends et des fériés. On ramène donc les tickets ouverts
     * et le tri se fait plus bas, une fois la réponse au client connue.
     */
    query = query.not("status", "in", "(closed,cancelled,rejected,approved_by_client)");
  } else if (statusFilter !== "all") {
    query = query.eq("status", statusFilter as TicketStatus);
  }

  if (filters.client) query = query.eq("client_id", filters.client);
  if (filters.type) query = query.eq("ticket_type", filters.type);

  const { data: tickets } = await query;

  /*
   * Le compte à rebours s'arrête quand le lien corrigé part chez le client.
   * S'appuyer sur `resolved_at` le laisserait courir indéfiniment : on oublie
   * de clore les tickets, et l'écran afficherait des retards imaginaires.
   */
  const { data: correctionVersions } = await supabase
    .from("weekly_sheet_versions")
    .select("source_ticket_id, sent_to_client_at")
    .in("source_ticket_id", (tickets ?? []).map((ticket) => ticket.id))
    .not("sent_to_client_at", "is", null);
  const answeredAt = new Map<string, string>();
  for (const version of correctionVersions ?? []) {
    const ticketId = version.source_ticket_id as string;
    const sentAt = version.sent_to_client_at as string;
    const known = answeredAt.get(ticketId);
    if (!known || new Date(sentAt) < new Date(known)) answeredAt.set(ticketId, sentAt);
  }

  /*
   * Un ticket dont la correction est partie n'est plus en retard, même si
   * personne ne l'a clos. La base ne sait pas faire ce tri — elle ignore le
   * lien entre un ticket et la version envoyée — alors il se fait ici.
   */
  const visibleTickets = (statusFilter === "overdue"
    ? (tickets ?? []).filter((ticket) => ticketSlaState({
        submittedAt: ticket.submitted_at,
        respondedAt: answeredAt.get(ticket.id) ?? ticket.resolved_at ?? null,
      }) === "depasse")
    : tickets ?? [])
    /*
     * Du plus ancien au plus récent : celui qui attend depuis le plus longtemps
     * se traite en premier. La requête reste triée du plus récent, pour que la
     * limite de 200 écarte les vieux tickets et jamais une demande du jour.
     */
    .slice()
    .reverse();

  const { data: linkClients } = await supabase
    .from("clients")
    .select("id, name")
    .eq("is_active", true)
    .order("name");

  return (
    <div className="space-y-7">
      <RequestLinkButton clients={(linkClients ?? []).map((client) => ({ id: client.id as string, name: client.name as string }))}/>

      <PageHeader eyebrow="File d’intervention" title="Tickets clients" description="Qualifiez les demandes, corrigez le contenu concerné et renvoyez la nouvelle version au client." actions={<span className="badge bg-[#e8f2ff] text-[#0b5e9f]">{tickets?.length ?? 0} ticket{(tickets?.length ?? 0) > 1 ? "s" : ""}</span>} />

      <nav className="filter-bar" aria-label="Filtrer les tickets par statut">
        {STATUS_FILTERS.map((filter) => (
          <Link
            key={filter.value}
            href={keepParams({ statut: filter.value, type: typeFilter })}
            className={`btn min-h-9 rounded-xl px-3 py-1.5 text-xs shadow-none ${
              statusFilter === filter.value
                ? "border border-[#1176d3] bg-[#1176d3] text-white"
                : "border border-transparent bg-transparent text-ink-soft hover:bg-canvas hover:text-ink"
            }`}
          >
            {filter.label}
          </Link>
        ))}
      </nav>

      {/*
        Les envies des clients se lisent d'un bloc, toutes semaines confondues
        et de la plus ancienne à la plus récente — un écran dédié n'apporterait
        rien de plus. Ajoutez `&client=<id>` pour n'en lire qu'un, ou passez
        par l'historique du client pour la lecture semaine par semaine.
      */}
      <nav className="filter-bar" aria-label="Filtrer les tickets par nature">
        {TYPE_FILTERS.map((filter) => (
          <Link
            key={filter.label}
            href={keepParams({ statut: filter.statut ?? statusFilter, type: filter.value })}
            className={`btn min-h-9 rounded-xl px-3 py-1.5 text-xs shadow-none ${
              (typeFilter ?? "") === (filter.value ?? "")
                ? "border border-[#1176d3] bg-[#1176d3] text-white"
                : "border border-transparent bg-transparent text-ink-soft hover:bg-canvas hover:text-ink"
            }`}
          >
            {filter.label}
          </Link>
        ))}
      </nav>

      {visibleTickets.length === 0 ? (
        <EmptyState icon="message" title="Aucun ticket" description="Aucune demande ne correspond au filtre sélectionné." />
      ) : (
        <ul className="space-y-3">
          {visibleTickets.map((ticket) => {
            const client = ticket.clients as unknown as { name: string } | null;
            const week = ticket.weekly_sheets as unknown as { iso_week: number; period_start: string | null; period_end: string | null } | null;
            const assignments = (ticket.client_ticket_assignments ?? []) as unknown as {
              assignment_role: string;
              profiles: { full_name: string } | null;
            }[];
            // Tant que la correction n'est pas partie, c'est la promesse des
            // vingt heures qui court ; ensuite l'échéance n'apprend plus rien.
            const answered = answeredAt.get(ticket.id) ?? ticket.resolved_at;
            /*
             * Les dix heures ouvrées promettent le renvoi d'une correction :
             * une demande hors publication n'en a aucune à renvoyer, et
             * affichait donc « en retard de … » dès le lendemain. Elle a sa
             * propre alerte, à droite.
             */
            const serviceRequest = isServiceRequest(ticket.ticket_type);
            const wish = ticket.ticket_type === "weekly_wish";
            const deadlineAt = answered || serviceRequest ? null : ticketDeadline(ticket.submitted_at);
            const due = deadlineAt ? deadlineState(deadlineAt) : null;
            // Même règle que les fiches en attente : seule la semaine en cours
            // porte l'alerte, une correction attendue sur une semaine publiée
            // ne se rattrapant plus.
            const urgent = isActionableOverdue({
              dueAt: deadlineAt?.toISOString() ?? null,
              periodStart: week?.period_start,
              periodEnd: week?.period_end,
            });

            return (
              <li key={ticket.id} className="card lift-card overflow-hidden">
                <Link
                  href={`/retours/${ticket.id}`}
                  className="group grid gap-4 p-4 hover:bg-[#f7fafe] sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-center sm:p-5"
                >
                  <ClientAvatar name={client?.name ?? "Client"}/>
                  <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><strong className="truncate text-sm">{client?.name ?? "Client"}</strong><span className="text-[11px] text-ink-faint">{ticket.ticket_number}{week && ` · semaine ${week.iso_week}`}</span></div><p className="mt-1 truncate text-sm text-ink-soft">{getTicketTypeDefinition(ticket.ticket_type).label} — {ticket.title}</p>{assignments.length > 0 && <p className="mt-1 truncate text-xs text-ink-faint">Responsable : {assignments.map((a) => a.profiles?.full_name).filter(Boolean).join(" · ")}</p>}</div>
                  <div className="flex flex-wrap items-center gap-2 pl-[60px] text-xs sm:max-w-60 sm:justify-end sm:pl-0">
                      {/*
                        Une demande hors publication ne suit pas le circuit de
                        correction : elle doit se repérer d'un coup d'œil, et
                        alerter quand elle traîne — trois jours pour une
                        réponse due, une semaine pour une envie, dont
                        l'échéance est la fiche à venir.
                      */}
                      {serviceRequest && (
                        isServiceRequestOverdue({ type: ticket.ticket_type, submittedAt: ticket.submitted_at, resolvedAt: ticket.resolved_at })
                          ? <span className="badge bg-state-changes text-white">{wish ? "Envie en attente" : "Sans réponse"} depuis {Math.floor(serviceRequestAgeInDays(ticket.submitted_at))} j</span>
                          : <span className={`badge ${wish ? "bg-[#f1f8e4] text-[#4d7c0f]" : "bg-[#e8f2ff] text-[#0b5e9f]"}`}>{wish ? "Envie du client" : "Hors publication"}</span>
                      )}
                      {ticket.priority !== "normal" && (
                        <span className="badge bg-state-progress/10 text-state-progress-ink">
                          {ticketPriorityLabel(ticket.priority)}
                        </span>
                      )}
                      <span className="badge bg-canvas text-ink-soft">
                        {ticketStatusLabel(ticket.status)}
                      </span>
                      {/*
                        Rouge seulement sur la semaine en cours : une correction
                        attendue sur une semaine déjà publiée ne se rattrape
                        plus, et la signaler noyait celles qui comptent encore.
                        La mention reste, en gris.
                      */}
                      {due && (
                        <span
                          className={urgent ? "text-state-changes-ink" : "text-ink-faint"}
                        >
                          {due.isOverdue ? `en retard de ${due.label.replace("en retard de ", "")}` : due.label}
                        </span>
                      )}
                    <Icon name="arrow" className="h-4 w-4 text-ink-faint transition-transform group-hover:translate-x-0.5"/>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
