import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { CLIENT_FORMULA_COLUMNS } from "@/lib/domain/client-formula";
import { todayInParis } from "@/lib/domain/client-lifecycle";
import { buildWeekHistory } from "@/lib/domain/history";
import { latePublications, type LatePublicationRow } from "@/lib/domain/late-publications";
import {
  productionHistorySummary,
  type ProductionHistoryInput,
  type ProductionRequestStatus,
} from "@/lib/domain/production-requests";
import { ticketSlaSummary, type TicketSlaInput, type TicketSlaSummary } from "@/lib/domain/ticket-sla";
import { MEDIA_FORMAT_LABELS, type MediaFormat, type SheetStatus } from "@/lib/domain/types";
import { getTicketTypeDefinition, isServiceRequest, type TicketType } from "@/lib/domain/ticket-types";
import { sendCutoffFor } from "@/lib/domain/weekly-advice";
import {
  byMeetingUrgency,
  reviewedWeek,
  subjectWeek,
  weekEnd,
  type MeetingClientFacts,
  type MeetingClientRating,
  type MeetingCorrectionCount,
  type MeetingPersonLoad,
  type MeetingShooting,
  type MeetingWeek,
} from "@/lib/domain/weekly-meeting";
import { sheetsToCreate, weekExpectation, type WeekExpectationRow } from "@/lib/domain/week-expectation";
import { briefStateOf, readShootingBriefs, type ShootingBriefDesk } from "@/lib/internal/shooting-brief-read";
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
  /** Le sujet écrit sur la fiche. C'est lui qui fait foi dès qu'elle existe. */
  topic: string | null;
  /**
   * Le sujet gardé sur la réunion, pour les semaines dont la fiche n'existe
   * pas encore. `meetingTopicState` tranche entre les deux.
   */
  meetingTopic: string | null;
  /** Comment réaliser le sujet, écrit sur la fiche. Même préséance que `topic`. */
  how: string | null;
  /** Comment le réaliser, gardé sur la réunion tant que la fiche n'existe pas. */
  meetingHow: string | null;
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
  /**
   * Le délai de réponse de l'agence sur les corrections de la semaine passée.
   *
   * La règle complète existait déjà (`ticket-sla.ts` : dix heures ouvrées,
   * 9 h-18 h, jours fériés) et la réunion ne l'appelait jamais. Elle est
   * calculée ici parce que le `respondedAt` qu'elle réclame — l'envoi de la
   * version corrigée — se lit sur les lignes déjà ramenées.
   */
  response: TicketSlaSummary;
  /** La charge par personne, mesurée sur les commandes dues dans la semaine. */
  load: MeetingPersonLoad[];
  /**
   * Les briefs des tournages de la semaine, lus une seule fois.
   *
   * Ils étaient lus **deux fois** par chargement : ici pour la complétude, et
   * dans `weekly-meeting-read.ts` pour l'éditeur — le second échec étant
   * avalé. Les deux pouvaient donc diverger : la clôture bloquait sur des
   * briefs que l'écran déclarait illisibles, et le seul remède proposé était
   * de sortir de l'onglet. Une lecture, une vérité.
   */
  briefs: ShootingBriefDesk[];
}

/** Statuts terminaux d'une envie : l'agence n'a plus rien à en faire. */
const WISH_CLOSED_STATUSES = ["closed", "cancelled", "rejected", "approved_by_client"];

/*
 * `source_ticket_id` sur les versions : une seule colonne de plus, et elle
 * débloque deux mesures que la réunion n'avait pas. Le délai de réponse se
 * juge sur « la version corrigée est repartie chez le client » et non sur
 * `resolved_at`, presque jamais renseigné (`ticket-sla.ts`) ; et les
 * corrections renvoyées se comptent sur les mêmes lignes. Aucune requête
 * supplémentaire.
 */
const SHEET_FIELDS = `id, client_id, iso_week, period_start, period_end, status, sent_to_client_at,
  approved_at, validation_deadline_at,
  weekly_sheet_versions!weekly_sheet_versions_weekly_sheet_id_fkey ( version_number, sent_to_client_at, source_ticket_id ),
  client_message_dispatches ( template_type, sent_at ),
  weekly_sheet_items ( id, scheduled_date, scheduled_time, format, approval_status, published_at,
    is_cancelled, collaboration_handle, collaboration_done_at ),
  weekly_sheet_staff_validations ( created_at, validated_by_name ),
  client_sheet_ratings ( score, comment, submitted_at )`;

const SHOOTING_KIND_LABELS: Record<string, string> = {
  photo: "Photo",
  video: "Vidéo",
  photo_video: "Photo et vidéo",
};

const dayLabel = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", timeZone: "UTC" });

/**
 * Nombre de semaines lues pour les motifs de correction.
 *
 * Deux : celle qu'on passe en revue, et celle d'avant. C'est le minimum pour
 * répondre à « ce motif revient-il chez ce client ? », et c'est honnête sur
 * les volumes réels — deux tickets sur la seule semaine passée, un graphique à
 * une barre. L'écran affiche ce `n`.
 */
export const MEETING_MOTIF_WEEKS = 2;

export async function scanWeeklyMeeting(
  supabase: SupabaseClient,
  week: MeetingWeek,
  now: Date = new Date(),
  /** La ligne de la réunion, quand elle existe : ses sujets y sont gardés. */
  meetingId: string | null = null,
): Promise<WeeklyMeetingScan> {
  const reviewed = reviewedWeek(week.weekStart);
  const prepared = subjectWeek(week.weekStart);
  // La semaine d'avant celle passée en revue : elle ne sert qu'à la répétition.
  const earlier = reviewedWeek(reviewed.weekStart);
  const today = todayInParis(now);

  const [clientRows, sheetRows, trackingRows, preparedRows, wishRows, earlierSheetRows, orderRows, topicRows] = await Promise.all([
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
      .select("id, client_id, status, topic, topic_how")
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
    /*
     * La semaine d'avant, et uniquement pour la répétition des motifs : on ne
     * lit que l'identifiant des fiches, les tickets viennent après. Rien de
     * cette semaine-là n'est affiché comme une mesure — un motif isolé deux
     * semaines plus tôt n'a aucune conséquence de production.
     */
    unwrap(supabase
      .from("weekly_sheets")
      .select("id, client_id")
      .eq("iso_year", earlier.isoYear)
      .eq("iso_week", earlier.isoWeek)),
    /*
     * La charge par personne : les commandes de production dues dans la
     * semaine passée en revue. C'est la seule lecture vraiment nouvelle de ce
     * lot, et elle répond à une demande explicite — « la charge par
     * personne ». Elle est bornée par la RLS, ne porte aucun montant, et la
     * mesure elle-même appartient à `production-requests.ts`.
     */
    unwrap(supabase
      .from("production_requests")
      .select("due_on, status, assigned_to, assigned_to_name, delivered_at, delivered_by, delivered_by_name")
      .gte("due_on", reviewed.weekStart)
      .lte("due_on", weekEnd(reviewed.weekStart))),
    /*
     * Les sujets gardés sur la réunion, pour les clients dont la fiche de la
     * semaine préparée n'existe pas encore. Sans réunion — l'aperçu de la
     * tâche planifiée —, il n'y a rien à lire.
     */
    meetingId
      ? unwrap(supabase
          .from("weekly_meeting_topics")
          .select("client_id, topic, topic_how")
          .eq("meeting_id", meetingId))
          /*
           * Seule lecture rattrapée de ce scan, et pour une raison précise :
           * la migration qui crée cette table est écrite mais pas appliquée.
           * Tant qu'elle ne l'est pas, la réunion doit s'afficher — un sujet
           * qu'on ne peut pas garder est un désagrément, un écran blanc le
           * lundi à 9 h est une panne. L'écriture, elle, dit son échec.
           */
          .catch((error) => {
            console.error("[réunion] sujets de réunion illisibles", error);
            return [] as Record<string, unknown>[];
          })
      : Promise.resolve([] as Record<string, unknown>[]),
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

  /*
   * Les motifs de la semaine d'avant, par client. Même filtre que ci-dessus —
   * une envie ou un devis n'est pas une correction de notre travail — pour que
   * « Texte ×2 puis ×3 » compare deux fois la même chose.
   */
  const earlierSheetIds = earlierSheetRows.map((row) => row.id as string);
  const earlierTicketRows = earlierSheetIds.length > 0
    ? await unwrap(supabase
        .from("client_tickets")
        .select("client_id, ticket_type")
        .in("weekly_sheet_id", earlierSheetIds))
    : [];
  const earlierByClient = new Map<string, Map<string, number>>();
  for (const ticket of earlierTicketRows) {
    if (isServiceRequest(ticket.ticket_type as TicketType)) continue;
    const clientId = ticket.client_id as string;
    const label = getTicketTypeDefinition(ticket.ticket_type as TicketType).label;
    const byLabel = earlierByClient.get(clientId) ?? new Map<string, number>();
    byLabel.set(label, (byLabel.get(label) ?? 0) + 1);
    earlierByClient.set(clientId, byLabel);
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
    const correctionsBefore: MeetingCorrectionCount[] = [...(earlierByClient.get(client.id) ?? new Map()).entries()]
      .map(([label, count]) => ({ label: label as string, count: count as number }))
      .sort((first, second) => second.count - first.count || first.label.localeCompare(second.label, "fr"));

    /*
     * Les corrections reparties chez le client : une version au-delà de la
     * première, effectivement envoyée. La donnée était lue et jetée — seul
     * `assessment` était consommé.
     */
    const versions = (sheet?.weekly_sheet_versions ?? []) as unknown as RawVersion[];
    const correctionsResent = versions
      .filter((version) => version.version_number > 1 && Boolean(version.sent_to_client_at))
      .length;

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
      /*
       * La note donnée par le client sur la fiche de la semaine passée.
       *
       * Une note par fiche validée, posée à l'écran de validation : c'est la
       * seule parole du client dans tout l'écran. Elle est lue avec son
       * commentaire, parce qu'une note basse sans sa raison ne se traite pas
       * en réunion.
       */
      rating: ratingOf(sheet),
      corrections,
      correctionsTotal: tickets.length,
      correctionsBefore,
      // Même population et même fenêtre que les non confirmées : les tranches
      // de la barre s'additionnent.
      confirmedPublications: late.confirmed,
      publicationsNotSent: late.plannedNotSent,
      unconfirmedPublications: late.late.length,
      awaitingApproval: late.awaitingApproval,
      shootingsDelivered: shootings.filter((entry) => Boolean(entry.details?.deliveredOn)).length,
      shootingsPending: shootings.filter((entry) => !entry.details?.deliveredOn).length,
      correctionsResent,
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

  /*
   * Le sujet et sa consigne de réalisation dans la même entrée : ils voyagent
   * ensemble et se reportent ensemble. Deux tables de correspondance auraient
   * permis d'en oublier une.
   */
  const meetingTopicByClient = new Map(
    topicRows.map((row) => [row.client_id as string, {
      topic: (row.topic as string | null) ?? null,
      how: (row.topic_how as string | null) ?? null,
    }]),
  );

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
      meetingTopic: meetingTopicByClient.get(client.id)?.topic ?? null,
      how: (sheet?.topic_how as string | null | undefined) ?? null,
      meetingHow: meetingTopicByClient.get(client.id)?.how ?? null,
      formats: expectation.formats,
      formatLabels: expectation.formats.map((format) => MEDIA_FORMAT_LABELS[format]),
      wishes: wishesByClient.get(client.id) ?? [],
    }];
  });

  /*
   * Le délai de réponse de la semaine passée.
   *
   * `respondedAt` est le **premier envoi d'une version issue du ticket**, pas
   * la clôture : la règle le dit, et `resolved_at` n'est presque jamais
   * renseigné. Le rapprochement se fait sur `source_ticket_id`, exactement
   * comme dans les indicateurs de l'agence — ni la règle ni le barème ne sont
   * réécrits ici.
   */
  const answeredAt = new Map<string, string>();
  for (const sheet of sheetRows) {
    for (const version of ((sheet.weekly_sheet_versions ?? []) as unknown as RawVersion[])) {
      const ticketId = version.source_ticket_id;
      const sentAt = version.sent_to_client_at;
      if (!ticketId || !sentAt) continue;
      const known = answeredAt.get(ticketId);
      if (!known || new Date(sentAt) < new Date(known)) answeredAt.set(ticketId, sentAt);
    }
  }
  const slaTickets: TicketSlaInput[] = ticketRows
    .filter((ticket) => !isServiceRequest(ticket.ticket_type as TicketType))
    .flatMap((ticket) => {
      const submittedAt = (ticket.submitted_at as string | null) ?? (ticket.created_at as string | null);
      if (!submittedAt) return [];
      return [{
        submittedAt,
        respondedAt: answeredAt.get(ticket.id as string) ?? (ticket.resolved_at as string | null) ?? null,
      }];
    });
  const response = ticketSlaSummary(slaTickets, now);

  /*
   * La charge par personne : la mesure appartient à `production-requests.ts`,
   * qui sait déjà qui répond d'une commande (confiée à, sinon livrée par) et
   * ce que vaut une livraison. On n'en garde que les colonnes que la réunion
   * montre — aucun montant n'existe sur cette table.
   */
  const orders: ProductionHistoryInput[] = orderRows.map((row) => ({
    dueOn: String(row.due_on).slice(0, 10),
    deliveredAt: (row.delivered_at as string | null) ?? null,
    status: row.status as ProductionRequestStatus,
    assignedToId: (row.assigned_to as string | null) ?? null,
    assignedToName: (row.assigned_to_name as string | null) ?? null,
    deliveredById: (row.delivered_by as string | null) ?? null,
    deliveredByName: (row.delivered_by_name as string | null) ?? null,
  }));
  const load: MeetingPersonLoad[] = productionHistorySummary(orders, today).byPerson.map((person) => ({
    key: person.key,
    name: person.name ?? "Non renseigné",
    orders: person.orders,
    onTime: person.onTime,
    late: person.late,
    pending: person.pending,
    overdue: person.overdue,
    openActions: 0,
    overdueActions: 0,
  }));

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
    response,
    load,
    briefs: [...briefs.values()],
  };
}

/** Une version de fiche, telle que la requête la ramène. */
interface RawVersion {
  version_number: number;
  sent_to_client_at: string | null;
  source_ticket_id: string | null;
}

/** Une publication de la semaine passée, telle que la requête la ramène. */
/** La note du client sur une fiche, quand elle a été donnée. */
function ratingOf(sheet: { client_sheet_ratings?: unknown } | null): MeetingClientRating | null {
  const rows = (sheet?.client_sheet_ratings ?? []) as { score?: number; comment?: string | null }[];
  const first = rows.find((row) => typeof row.score === "number");
  if (!first || typeof first.score !== "number") return null;
  return { score: first.score, comment: (first.comment ?? null) || null };
}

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
