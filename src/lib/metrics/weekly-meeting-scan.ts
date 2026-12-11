import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { CLIENT_FORMULA_COLUMNS } from "@/lib/domain/client-formula";
import { todayInParis } from "@/lib/domain/client-lifecycle";
import { buildWeekHistory } from "@/lib/domain/history";
import { latePublications, type LatePublicationRow } from "@/lib/domain/late-publications";
import { MEDIA_FORMAT_LABELS, type MediaFormat, type SheetStatus } from "@/lib/domain/types";
import { getTicketTypeDefinition, isServiceRequest, type TicketType } from "@/lib/domain/ticket-types";
import { sendCutoffFor } from "@/lib/domain/weekly-advice";
import {
  byMeetingUrgency,
  reviewedWeek,
  subjectWeek,
  weekEnd,
  type MeetingClientFacts,
  type MeetingCorrectionCount,
  type MeetingShooting,
  type MeetingWeek,
} from "@/lib/domain/weekly-meeting";
import { sheetsToCreate, weekExpectation, type WeekExpectationRow } from "@/lib/domain/week-expectation";
import { briefStateOf, readShootingBriefs } from "@/lib/internal/shooting-brief-read";
import { readShootings, type ShootingClient } from "@/lib/shootings/query";

/**
 * Ce que la réunion du lundi a besoin de savoir : requêtes, et rien d'autre.
 *
 * Tout ce qui compte, trie ou formule vit dans les modules purs — `history.ts`
 * pour ce qui a accroché dans une semaine, `late-publications.ts` pour les
 * publications non confirmées, `weekly-advice.ts` pour l'heure limite d'envoi
 * du vendredi, `week-expectation.ts` pour ce qu'on attend d'un client,
 * `weekly-meeting.ts` pour les étapes et la clôture. Ce module ramène des
 * lignes, les renomme, et appelle ces règles. **Aucune mesure n'est réécrite
 * ici** : c'est la seule façon que la réunion dise la même chose que le
 * tableau de bord, l'historique et la pop-up des publications en retard.
 *
 * La même fonction sert les deux appelants, et c'est voulu :
 *
 * - l'onglet passe le client de la personne connectée. La RLS borne alors tout
 *   — un community manager ne voit que ses dossiers ;
 * - la tâche planifiée de 14 h passe le client à privilèges, parce qu'elle n'a
 *   pas de session : `auth.uid()` est nul et toutes les politiques passent par
 *   `can_access_client`, donc une lecture sous RLS ne ramènerait rien et
 *   l'e-mail d'ordre du jour partirait vide.
 *
 * Deux lecteurs, une seule requête : un second scan recopié pour le cron
 * aurait fini par annoncer dans l'e-mail autre chose que ce que l'écran montre.
 */

/** Un client dont la fiche se prépare cette semaine, et son sujet. */
export interface MeetingSubject {
  clientId: string;
  clientName: string;
  /** Fiche de la semaine préparée. Nulle quand elle reste à créer. */
  sheetId: string | null;
  sheetStatus: SheetStatus | null;
  topic: string | null;
  /** Formats attendus, lus par le rythme vendu. */
  formats: MediaFormat[];
  formatLabels: string[];
  /** Les envies déposées par le client sur son lien de validation, encore ouvertes. */
  wishes: MeetingWish[];
}

/** Une envie du client, recueillie à côté de sa validation. */
export interface MeetingWish {
  id: string;
  ticketNumber: string;
  title: string;
  description: string;
  submittedAt: string;
}

export interface WeeklyMeetingScan {
  /** Semaine de la réunion : le lundi même. */
  week: MeetingWeek;
  /** Semaine passée en revue à l'étape 1. */
  reviewed: MeetingWeek;
  /** Semaine dont on écrit les sujets à l'étape 2. */
  prepared: MeetingWeek;
  /** Étape 1, du plus accroché au plus calme. */
  facts: MeetingClientFacts[];
  /** Étape 2, par nom de client. */
  subjects: MeetingSubject[];
  /** Étape 3, par date. */
  shootings: MeetingShooting[];
}

/** Statuts terminaux d'une envie : l'agence n'a plus rien à en faire. */
const WISH_CLOSED_STATUSES = ["closed", "cancelled", "rejected", "approved_by_client"];

const SHEET_FIELDS = `id, client_id, iso_week, period_start, period_end, status, sent_to_client_at,
  approved_at, validation_deadline_at,
  weekly_sheet_versions!weekly_sheet_versions_weekly_sheet_id_fkey ( version_number, sent_to_client_at ),
  client_message_dispatches ( template_type, sent_at ),
  weekly_sheet_items ( id, scheduled_date, scheduled_time, format, approval_status, published_at,
    is_cancelled, collaboration_handle, collaboration_done_at ),
  weekly_sheet_staff_validations ( created_at, validated_by_name )`;

const SHOOTING_KIND_LABELS: Record<string, string> = {
  photo: "Photo",
  video: "Vidéo",
  photo_video: "Photo et vidéo",
};

const dayLabel = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", timeZone: "UTC" });

export async function scanWeeklyMeeting(
  supabase: SupabaseClient,
  week: MeetingWeek,
  now: Date = new Date(),
): Promise<WeeklyMeetingScan> {
  const reviewed = reviewedWeek(week.weekStart);
  const prepared = subjectWeek(week.weekStart);
  const today = todayInParis(now);

  const [clientRows, sheetRows, trackingRows, preparedRows, wishRows] = await Promise.all([
    unwrap(supabase
      .from("clients")
      .select(`id, name, is_active, weekly_sheet_alert, ${CLIENT_FORMULA_COLUMNS}`)
      .eq("is_active", true)
      .order("name")),
    unwrap(supabase
      .from("weekly_sheets")
      .select(SHEET_FIELDS)
      .eq("iso_year", reviewed.isoYear)
      .eq("iso_week", reviewed.isoWeek)),
    unwrap(supabase
      .from("client_tracking_reports")
      .select("id, client_id")
      .eq("status", "a_faire")),
    unwrap(supabase
      .from("weekly_sheets")
      .select("id, client_id, status, topic")
      .eq("iso_year", prepared.isoYear)
      .eq("iso_week", prepared.isoWeek)),
    /*
     * Les envies encore ouvertes, sans borne de date : une envie déposée il y a
     * trois semaines et jamais traitée reste une envie. C'est précisément ce
     * moment-là qui doit la faire ressortir.
     */
    unwrap(supabase
      .from("client_tickets")
      .select("id, client_id, ticket_number, title, description, status, submitted_at")
      .eq("ticket_type", "weekly_wish")
      .not("status", "in", `(${WISH_CLOSED_STATUSES.join(",")})`)
      .order("submitted_at", { ascending: true })),
  ]);

  const clients = clientRows.map((row) => ({
    id: row.id as string,
    name: row.name as string,
    is_active: Boolean(row.is_active),
    alertEnabled: row.weekly_sheet_alert !== false,
    client_kind: (row.client_kind as string | null) ?? null,
    notes: (row.notes as string | null) ?? null,
    contract_start_date: (row.contract_start_date as string | null) ?? null,
    contract_end_date: (row.contract_end_date as string | null) ?? null,
    pause_start_date: (row.pause_start_date as string | null) ?? null,
    pause_end_date: (row.pause_end_date as string | null) ?? null,
  }));
  const nameById = new Map(clients.map((client) => [client.id, client.name]));

  /*
   * Les corrections de la semaine passée, lues sur les fiches de cette
   * semaine-là. Les demandes hors publication en sortent — devis, envie,
   * prestation annexe —, comme elles sortent du diagnostic hebdomadaire : une
   * idée partagée par un client n'est pas une correction de notre travail.
   */
  const sheetIds = sheetRows.map((row) => row.id as string);
  const ticketRows = sheetIds.length > 0
    ? await unwrap(supabase
        .from("client_tickets")
        .select("id, client_id, title, ticket_type, category, submitted_at, created_at, resolved_at, due_at, weekly_sheet_id, weekly_sheet_item_id")
        .in("weekly_sheet_id", sheetIds))
    : [];

  const ticketsBySheet = new Map<string, typeof ticketRows>();
  for (const ticket of ticketRows) {
    const key = ticket.weekly_sheet_id as string;
    const list = ticketsBySheet.get(key) ?? [];
    list.push(ticket);
    ticketsBySheet.set(key, list);
  }

  const trackingByClient = new Map<string, number>();
  for (const row of trackingRows) {
    const key = row.client_id as string;
    trackingByClient.set(key, (trackingByClient.get(key) ?? 0) + 1);
  }

  /*
   * Les shootings passent par le module qui possède déjà la question « quand a
   * eu lieu un shooting et qu'en sait-on ? ». La date vit dans la ligne de
   * budget, table réservée à la direction : la lecture passe donc par la clé
   * service, bornée aux clients que l'appelant a déjà le droit de voir — c'est
   * la liste ci-dessus, lue sous la RLS de celui qui regarde.
   */
  const shootingClients: ShootingClient[] = clients.map((client) => ({
    id: client.id,
    name: client.name,
    notes: client.notes,
    contract_start_date: client.contract_start_date,
  }));
  const { entries: shootingEntries } = clients.length > 0
    ? await readShootings(shootingClients, today)
    : { entries: [] };

  const reviewedEnd = weekEnd(reviewed.weekStart);
  const meetingEnd = weekEnd(week.weekStart);

  const facts: MeetingClientFacts[] = clients.map((client) => {
    const sheet = sheetRows.find((row) => row.client_id === client.id) ?? null;
    const sheetItems = ((sheet?.weekly_sheet_items ?? []) as unknown as RawItem[]);

    /*
     * Publications non confirmées : la règle partagée, appelée sur la seule
     * semaine passée. `today` vaut le lundi de la réunion et la fenêtre est de
     * sept jours : elle couvre donc exactement lundi à dimanche de la semaine
     * écoulée, sans qu'un second calcul de bornes soit écrit ici.
     */
    const rows: LatePublicationRow[] = sheet
      ? sheetItems.map((item) => ({
          id: item.id,
          scheduledDate: item.scheduled_date,
          scheduledTime: item.scheduled_time ?? null,
          clientName: client.name,
          format: item.format as MediaFormat,
          approvalStatus: item.approval_status,
          sheetStatus: sheet.status as SheetStatus,
          publishedAt: item.published_at ?? null,
          isCancelled: Boolean(item.is_cancelled),
          alertEnabled: client.alertEnabled,
          collaborationHandle: item.collaboration_handle ?? null,
          collaborationDoneAt: item.collaboration_done_at ?? null,
        }))
      : [];
    const late = latePublications({ rows, today: week.weekStart });

    const tickets = (ticketsBySheet.get((sheet?.id as string) ?? "") ?? [])
      .filter((ticket) => !isServiceRequest(ticket.ticket_type as TicketType));
    const byType = new Map<string, number>();
    for (const ticket of tickets) {
      const label = getTicketTypeDefinition(ticket.ticket_type as TicketType).label;
      byType.set(label, (byType.get(label) ?? 0) + 1);
    }
    const corrections: MeetingCorrectionCount[] = [...byType.entries()]
      .map(([label, count]) => ({ label, count }))
      .sort((first, second) => second.count - first.count || first.label.localeCompare(second.label, "fr"));

    const shootings = shootingEntries.filter((entry) =>
      entry.clientId === client.id
      && entry.status !== "annule"
      && entry.date >= reviewed.weekStart
      && entry.date <= reviewedEnd);

    return {
      clientId: client.id,
      clientName: client.name,
      sheet: sheet
        ? {
            id: sheet.id as string,
            sentAt: (sheet.sent_to_client_at as string | null) ?? null,
            /*
             * « À temps » se juge sur le vendredi 16 h de l'alerte des fiches
             * non envoyées, et nulle part ailleurs : deux heures limites
             * distinctes finiraient par ne plus s'accorder sur ce qu'est une
             * fiche partie à temps.
             */
            sentOnTime: Boolean(sheet.sent_to_client_at)
              && new Date(sheet.sent_to_client_at as string) <= sendCutoffFor(sheet.period_start as string),
            approved: Boolean(sheet.approved_at),
          }
        : null,
      corrections,
      correctionsTotal: tickets.length,
      unconfirmedPublications: late.late.length,
      awaitingApproval: late.awaitingApproval,
      shootingsDelivered: shootings.filter((entry) => Boolean(entry.details?.deliveredOn)).length,
      shootingsPending: shootings.filter((entry) => !entry.details?.deliveredOn).length,
      trackingReportsToFill: trackingByClient.get(client.id) ?? 0,
      /*
       * Le verdict de la semaine vient de `buildWeekHistory`, qui est la règle
       * de l'historique client : coquilles signalées, publications sorties en
       * retard ou jamais confirmées d'un côté, relances et validation tardive
       * de l'autre. Seul `assessment` est consommé — les commandes en
       * production et les comptes rendus ne sont pas passés parce qu'ils
       * n'entrent dans aucun de ses motifs ; ils n'alimentent que la
       * chronologie, dont la réunion n'a pas l'usage.
       */
      assessment: sheet
        ? buildWeekHistory({
            sheetId: sheet.id as string,
            isoWeek: sheet.iso_week as number,
            periodStart: sheet.period_start as string,
            periodEnd: sheet.period_end as string,
            approvedAt: (sheet.approved_at as string | null) ?? null,
            deadlineAt: (sheet.validation_deadline_at as string | null) ?? null,
            versions: (sheet.weekly_sheet_versions ?? []) as unknown as { version_number: number; sent_to_client_at: string | null }[],
            dispatches: (sheet.client_message_dispatches ?? []) as unknown as { template_type: string; sent_at: string }[],
            tickets: tickets.map((ticket) => ({
              id: ticket.id as string,
              title: (ticket.title as string | null) ?? null,
              ticket_type: ticket.ticket_type as string,
              typeLabel: getTicketTypeDefinition(ticket.ticket_type as TicketType).label,
              submitted_at: (ticket.submitted_at as string | null) ?? null,
              created_at: ticket.created_at as string,
              resolved_at: (ticket.resolved_at as string | null) ?? null,
              due_at: (ticket.due_at as string | null) ?? null,
              weekly_sheet_item_id: (ticket.weekly_sheet_item_id as string | null) ?? null,
              category: (ticket.category as string | null) ?? null,
            })),
            publications: sheetItems
              .filter((item) => !item.is_cancelled)
              .map((item) => ({
                published_at: item.published_at ?? null,
                scheduledDate: item.scheduled_date,
                scheduledLabel: dayLabel.format(new Date(`${item.scheduled_date}T12:00:00Z`)),
                formatLabel: MEDIA_FORMAT_LABELS[item.format as MediaFormat],
              })),
            staffValidations: ((sheet.weekly_sheet_staff_validations ?? []) as unknown as { created_at: string; validated_by_name: string | null }[])
              .map((validation) => ({ at: validation.created_at, byName: validation.validated_by_name })),
          }, now).assessment
        : null,
    };
  });

  /*
   * Étape 2 : les clients dont la fiche se prépare cette semaine.
   *
   * `weekExpectation` est l'unique règle qui dit ce qu'on attend d'un client
   * une semaine donnée — hors contrat, en pause, ponctuel, ou rythme vendu qui
   * ne prévoit rien cette semaine-là. Sans elle, on réclamerait un sujet à un
   * client vendu à deux vidéos par mois chaque lundi de l'année.
   *
   * `sheetsToCreate` donne le même périmètre privé des fiches qui existent
   * déjà : c'est lui qui dit à l'écran « fiche à créer » plutôt que d'offrir un
   * champ qui n'a nulle part à s'écrire.
   */
  const preparedByClient = new Map(preparedRows.map((row) => [row.client_id as string, row]));
  const toCreate = new Set(
    sheetsToCreate(
      clients as unknown as Array<WeekExpectationRow & { id: string }>,
      new Set(preparedByClient.keys()),
      prepared.weekStart,
    ).map((entry) => entry.client.id),
  );
  const wishesByClient = new Map<string, MeetingWish[]>();
  for (const row of wishRows) {
    const key = row.client_id as string;
    const list = wishesByClient.get(key) ?? [];
    list.push({
      id: row.id as string,
      ticketNumber: row.ticket_number as string,
      title: row.title as string,
      description: row.description as string,
      submittedAt: row.submitted_at as string,
    });
    wishesByClient.set(key, list);
  }

  const subjects: MeetingSubject[] = clients.flatMap((client) => {
    const expectation = weekExpectation(client, prepared.weekStart);
    if (expectation.kind !== "publish") return [];
    const sheet = preparedByClient.get(client.id);
    return [{
      clientId: client.id,
      clientName: client.name,
      sheetId: toCreate.has(client.id) ? null : ((sheet?.id as string | undefined) ?? null),
      sheetStatus: (sheet?.status as SheetStatus | undefined) ?? null,
      topic: (sheet?.topic as string | null | undefined) ?? null,
      formats: expectation.formats,
      formatLabels: expectation.formats.map((format) => MEDIA_FORMAT_LABELS[format]),
      wishes: wishesByClient.get(client.id) ?? [],
    }];
  });

  /*
   * Étape 3 : les tournages qui tombent dans la semaine de la réunion, y
   * compris ceux déjà passés depuis lundi matin — une réunion de 14 h ne doit
   * pas escamoter le shooting du matin.
   */
  const weekShootings = shootingEntries
    .filter((entry) => entry.date >= week.weekStart && entry.date <= meetingEnd);

  /*
   * L'état du brief de chaque tournage de la semaine, jugé par la seule règle
   * de complétude (`shootingBriefComplete`), appelée par le module de lecture.
   * Rien n'est recalculé ici : c'est ce qui garantit que l'écran du brief, le
   * PDF du cadreur, l'e-mail de 14 h et le refus de clôture s'accordent sur le
   * même « il manque le téléphone de l'interlocuteur ».
   *
   * Les tournages annulés en sont exclus : on ne briefe pas un shooting qui
   * n'a pas lieu, et la clôture les laisse passer pour la même raison.
   */
  const briefs = await readShootingBriefs(
    supabase,
    weekShootings
      .filter((entry) => entry.status !== "annule")
      .map((entry) => ({ lineId: entry.lineId, clientId: entry.clientId, date: entry.date })),
  );

  const shootings: MeetingShooting[] = weekShootings
    .map((entry) => {
      const cancelled = entry.status === "annule";
      const brief = cancelled ? { complete: true, missing: [] } : briefStateOf(briefs.get(entry.lineId));
      return {
        lineId: entry.lineId,
        clientId: entry.clientId,
        clientName: nameById.get(entry.clientId) ?? entry.clientName,
        date: entry.date,
        label: entry.details?.name?.trim() || entry.label,
        place: entry.details?.place ?? null,
        kindLabel: entry.details?.kind ? SHOOTING_KIND_LABELS[entry.details.kind] ?? null : null,
        cancelled,
        briefComplete: brief.complete,
        briefMissing: brief.missing,
      };
    })
    .sort((first, second) => first.date.localeCompare(second.date)
      || first.clientName.localeCompare(second.clientName, "fr"));

  return {
    week,
    reviewed,
    prepared,
    facts: facts.sort(byMeetingUrgency),
    subjects,
    shootings,
  };
}

/** Une publication de la semaine passée, telle que la requête la ramène. */
interface RawItem {
  id: string;
  scheduled_date: string;
  scheduled_time: string | null;
  format: string;
  approval_status: LatePublicationRow["approvalStatus"];
  published_at: string | null;
  is_cancelled: boolean;
  collaboration_handle: string | null;
  collaboration_done_at: string | null;
}

/**
 * Lignes d'une requête, ou une erreur qui remonte.
 *
 * Une lecture muette produirait une réunion fausse : « aucune correction la
 * semaine passée » parce que la requête a échoué se lit exactement comme « une
 * semaine sans accroc », et c'est sur cette base que l'équipe déciderait de sa
 * semaine. Même choix que `weekly-advice-scan.ts` : on échoue bruyamment, et
 * l'appelant tranche.
 */
async function unwrap<T>(
  query: PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const { data, error } = await query;
  if (error) throw new Error(`Lecture impossible : ${error.message}`);
  return data ?? [];
}
