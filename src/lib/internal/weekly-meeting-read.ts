import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { todayInParis } from "@/lib/domain/client-lifecycle";
import type { AppRole } from "@/lib/domain/types";
import {
  MEETING_MOTIF_WEEKS,
  scanWeeklyMeeting,
  type WeeklyMeetingScan,
} from "@/lib/metrics/weekly-meeting-scan";
import type { ShootingBriefDesk } from "@/lib/internal/shooting-brief-read";
import { readIncompleteDossiers, type IncompleteDossier } from "@/lib/internal/client-dossier-read";
import {
  MEETING_MINUTES_ROLES,
  isMeetingActionStatus,
  isMeetingStatus,
  isMeetingVerdict,
  meetingClosing,
  meetingEscalatesAt,
  meetingOpensAt,
  meetingProgress,
  meetingReviewStats,
  meetingWeek,
  reviewedWeek,
  type MeetingAction,
  type MeetingBlocker,
  type MeetingClientReview,
  type MeetingProgress,
  type MeetingReviewStats,
  type MeetingStatus,
  type MeetingVerdict,
  type MeetingWeek,
} from "@/lib/domain/weekly-meeting";

/**
 * Lecture de la réunion du lundi, pour celui qui regarde.
 *
 * Soumise à RLS, et c'est tout le point : la politique de `weekly_meetings`
 * ouvre la ligne aux trois rôles qui produisent — super_admin, responsable de
 * production, community manager — et à eux seuls. Il n'y a donc **aucun
 * contrôle de rôle à écrire ici** : la base répond déjà ce que la personne a le
 * droit de lire, et une seconde barrière recopiée dans le code aurait fini par
 * diverger de la première. Même argument que `weekly-advice-read.ts`.
 *
 * Aucune règle ici non plus : les heures, les statuts et la clôture vivent dans
 * `@/lib/domain/weekly-meeting`. Ce module ramène des lignes.
 */

/** L'état de la réunion d'une semaine, et les deux instants du lundi. */
export interface MeetingAlertView {
  isoYear: number;
  isoWeek: number;
  weekStart: string;
  /** Nul quand la ligne de la semaine n'existe pas encore : rien n'est rempli. */
  meetingId: string | null;
  status: MeetingStatus | null;
  /** Lundi 9 h à Paris, en instant : le navigateur comparera. */
  opensAt: string;
  /** Lundi 14 h à Paris, en instant : l'heure où l'alerte devient sérieuse. */
  escalatesAt: string;
}

const MEETING_FIELDS = "id, iso_year, iso_week, week_start, status, closed_at, closed_by, created_at";

/**
 * L'état de la réunion de la semaine en cours, en une ligne.
 *
 * Lue par la coquille, donc à chaque affichage d'un écran interne : une seule
 * ligne, prise sur l'index d'unicité `(iso_year, iso_week)`. C'est le coût des
 * deux lectures des conseils hebdo, et moins que n'importe laquelle des
 * pastilles de production.
 *
 * Ne décide rien : ni l'heure, ni la pastille. Elle rend l'état et les deux
 * instants ; le croisement est fait par la règle (`meetingAlertActive`) et le
 * moment par l'île, côté navigateur — une mise en page partagée n'est pas
 * re-rendue lors d'une navigation côté client, donc une décision d'heure prise
 * ici serait figée au dernier chargement.
 */
export async function readMeetingAlert(
  supabase: SupabaseClient,
  now: Date = new Date(),
): Promise<MeetingAlertView> {
  const week = meetingWeek(now);
  const { data, error } = await supabase
    .from("weekly_meetings")
    .select("id, status")
    .eq("iso_year", week.isoYear)
    .eq("iso_week", week.isoWeek)
    .maybeSingle();

  if (error) throw new Error(error.message);

  return {
    ...week,
    meetingId: (data?.id as string | undefined) ?? null,
    status: isMeetingStatus(data?.status) ? data.status : null,
    opensAt: meetingOpensAt(week.weekStart).toISOString(),
    escalatesAt: meetingEscalatesAt(week.weekStart).toISOString(),
  };
}

export interface MeetingRecord {
  id: string;
  week: MeetingWeek;
  status: MeetingStatus;
  closedAt: string | null;
  closedByName: string | null;
  opensAt: string;
  escalatesAt: string;
}

/** Le verdict et la phrase posés sur un client, par l'animateur. */
export interface MeetingVerdictRow {
  clientId: string;
  verdict: MeetingVerdict;
  note: string | null;
}

/** Une personne de l'équipe, et la note de la semaine à son sujet. */
export interface MeetingTeamLine {
  profileId: string;
  name: string;
  role: AppRole;
  note: string | null;
}

/**
 * La ligne de la semaine, créée à la demande.
 *
 * Deux portes seulement, et la même ligne : celui qui ouvre l'onglet, et la
 * tâche planifiée de 14 h. L'unicité de `(iso_year, iso_week)` fait
 * l'idempotence — deux personnes qui ouvrent l'onglet à la même seconde ne
 * créent pas deux réunions, et la tâche qui passe derrière n'écrase rien. Même
 * motif que la réservation des conseils hebdo, à ceci près qu'ici la ligne naît
 * vide : c'est l'équipe qui la remplit, pas un calcul.
 *
 * `ignoreDuplicates` puis relecture : l'insertion ne rend rien quand la ligne
 * existe, et c'est l'état existant qui fait foi — surtout quand il vaut déjà
 * « clôturée ».
 */
export async function ensureMeeting(
  supabase: SupabaseClient,
  /** Qui ouvre. Nul quand c'est la tâche planifiée : elle n'a pas de session. */
  profileId: string | null,
  now: Date = new Date(),
): Promise<MeetingRecord> {
  const week = meetingWeek(now);

  const { error: insertError } = await supabase
    .from("weekly_meetings")
    .upsert(
      {
        iso_year: week.isoYear,
        iso_week: week.isoWeek,
        week_start: week.weekStart,
        status: "a_remplir",
        created_by: profileId,
      },
      { onConflict: "iso_year,iso_week", ignoreDuplicates: true },
    );

  // Une création refusée n'est pas une panne d'écran : la relecture ci-dessous
  // tranchera. Elle est dite, parce qu'un onglet qui ne crée jamais sa ligne
  // est un onglet qui ne se remplit jamais.
  if (insertError) console.error("[réunion] création impossible", insertError.message);

  const record = await readMeeting(supabase, week);
  if (!record) throw new Error("Réunion de la semaine introuvable après création.");
  return record;
}

/** La ligne d'une semaine, sans la créer. */
export async function readMeeting(
  supabase: SupabaseClient,
  week: MeetingWeek,
): Promise<MeetingRecord | null> {
  const { data, error } = await supabase
    .from("weekly_meetings")
    .select(`${MEETING_FIELDS}, closed:closed_by ( full_name )`)
    .eq("iso_year", week.isoYear)
    .eq("iso_week", week.isoWeek)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return data ? asRecord(data) : null;
}

/** La ligne d'une réunion par son identifiant — l'historique s'y relit. */
export async function readMeetingById(
  supabase: SupabaseClient,
  meetingId: string,
): Promise<MeetingRecord | null> {
  const { data, error } = await supabase
    .from("weekly_meetings")
    .select(`${MEETING_FIELDS}, closed:closed_by ( full_name )`)
    .eq("id", meetingId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return data ? asRecord(data) : null;
}

function asRecord(row: Record<string, unknown>): MeetingRecord {
  const weekStart = String(row.week_start).slice(0, 10);
  return {
    id: row.id as string,
    week: {
      isoYear: row.iso_year as number,
      isoWeek: row.iso_week as number,
      weekStart,
    },
    status: isMeetingStatus(row.status) ? row.status : "a_remplir",
    closedAt: (row.closed_at as string | null) ?? null,
    closedByName: (row.closed as unknown as { full_name: string } | null)?.full_name ?? null,
    opensAt: meetingOpensAt(weekStart).toISOString(),
    escalatesAt: meetingEscalatesAt(weekStart).toISOString(),
  };
}

/** Les verdicts posés sur une réunion. */
export async function readMeetingVerdicts(
  supabase: SupabaseClient,
  meetingId: string,
): Promise<MeetingVerdictRow[]> {
  const { data, error } = await supabase
    .from("weekly_meeting_client_reviews")
    .select("client_id, verdict, note")
    .eq("meeting_id", meetingId);

  if (error) throw new Error(error.message);
  return (data ?? []).flatMap((row) => {
    if (!isMeetingVerdict(row.verdict)) return [];
    return [{
      clientId: row.client_id as string,
      verdict: row.verdict,
      note: (row.note as string | null) ?? null,
    }];
  });
}

/**
 * L'équipe active, et la note de la semaine à son sujet.
 *
 * Les rôles sont ceux de `MEETING_MINUTES_ROLES` : l'équipe qui produit. Le
 * commercial n'y est pas — il ne produit rien et l'onglet lui est fermé — et
 * `observer` non plus. Une liste de rôles, jamais une liste de noms : un
 * départ ou une arrivée ne doit demander aucune migration.
 */
export async function readMeetingTeam(
  supabase: SupabaseClient,
  meetingId: string,
): Promise<MeetingTeamLine[]> {
  const [{ data: profiles, error: profilesError }, { data: notes, error: notesError }] = await Promise.all([
    supabase
      .from("profiles")
      .select("id, full_name, role")
      .eq("is_active", true)
      .in("role", MEETING_MINUTES_ROLES as unknown as string[])
      .order("full_name"),
    supabase
      .from("weekly_meeting_team_notes")
      .select("profile_id, note")
      .eq("meeting_id", meetingId),
  ]);

  if (profilesError) throw new Error(profilesError.message);
  if (notesError) throw new Error(notesError.message);

  const noteByProfile = new Map((notes ?? []).map((row) => [row.profile_id as string, (row.note as string | null) ?? null]));
  return (profiles ?? []).map((row) => ({
    profileId: row.id as string,
    name: (row.full_name as string | null) ?? "Sans nom",
    role: row.role as AppRole,
    note: noteByProfile.get(row.id as string) ?? null,
  }));
}

/**
 * Les actions d'une réunion, avec leur responsable et leur dossier.
 *
 * Lues par leur réunion d'origine : c'est ce qui permet au lundi suivant de
 * rouvrir celles de la semaine passée, et c'est la boucle qui fait que le
 * rituel sert à quelque chose.
 */
export async function readMeetingActions(
  supabase: SupabaseClient,
  meetingIds: readonly string[],
): Promise<Map<string, MeetingAction[]>> {
  const byMeeting = new Map<string, MeetingAction[]>();
  if (meetingIds.length === 0) return byMeeting;

  const { data, error } = await supabase
    .from("weekly_meeting_actions")
    .select("id, meeting_id, title, owner_id, due_on, status, client_id, owner:owner_id ( full_name ), clients ( name )")
    .in("meeting_id", meetingIds as string[])
    .order("due_on", { ascending: true, nullsFirst: false })
    .order("title", { ascending: true });

  if (error) throw new Error(error.message);

  for (const row of data ?? []) {
    const action: MeetingAction = {
      id: row.id as string,
      title: row.title as string,
      ownerId: (row.owner_id as string | null) ?? null,
      ownerName: (row.owner as unknown as { full_name: string } | null)?.full_name ?? null,
      dueOn: row.due_on ? String(row.due_on).slice(0, 10) : null,
      status: isMeetingActionStatus(row.status) ? row.status : "a_faire",
      clientId: (row.client_id as string | null) ?? null,
      clientName: (row.clients as unknown as { name: string } | null)?.name ?? null,
    };
    const list = byMeeting.get(row.meeting_id as string) ?? [];
    list.push(action);
    byMeeting.set(row.meeting_id as string, list);
  }

  return byMeeting;
}

export interface MeetingListEntry {
  id: string;
  isoYear: number;
  isoWeek: number;
  weekStart: string;
  status: MeetingStatus;
  closedAt: string | null;
  closedByName: string | null;
  verdictsReported: number;
  actionsOpen: number;
}

/**
 * Les réunions passées, les plus récentes d'abord.
 *
 * Une liste, pas un tableau de bord : le compte des verdicts à suivre et des
 * actions encore ouvertes suffit à savoir laquelle rouvrir.
 */
export async function readMeetingHistory(
  supabase: SupabaseClient,
  limit = 26,
  now: Date = new Date(),
): Promise<MeetingListEntry[]> {
  const week = meetingWeek(now);
  const { data, error } = await supabase
    .from("weekly_meetings")
    .select(`${MEETING_FIELDS}, closed:closed_by ( full_name ),
      weekly_meeting_client_reviews ( verdict ),
      weekly_meeting_actions ( status )`)
    .lt("week_start", week.weekStart)
    .order("week_start", { ascending: false })
    .limit(limit);

  if (error) throw new Error(error.message);

  return (data ?? []).map((row) => {
    const verdicts = (row.weekly_meeting_client_reviews ?? []) as unknown as { verdict: string }[];
    const actions = (row.weekly_meeting_actions ?? []) as unknown as { status: string }[];
    return {
      id: row.id as string,
      isoYear: row.iso_year as number,
      isoWeek: row.iso_week as number,
      weekStart: String(row.week_start).slice(0, 10),
      status: isMeetingStatus(row.status) ? row.status : "a_remplir",
      closedAt: (row.closed_at as string | null) ?? null,
      closedByName: (row.closed as unknown as { full_name: string } | null)?.full_name ?? null,
      // « Ça roule » n'est pas une suite à donner : seuls les autres se comptent.
      verdictsReported: verdicts.filter((entry) => entry.verdict !== "ca_roule").length,
      actionsOpen: actions.filter((entry) => entry.status === "a_faire").length,
    };
  });
}

/** Aujourd'hui en date civile parisienne : une action en retard se juge dessus. */
export function meetingToday(now: Date = new Date()): string {
  return todayInParis(now);
}

/**
 * Tout ce que l'écran de la réunion affiche, en une lecture.
 *
 * Partagé par l'onglet de la semaine et par la relecture d'une réunion passée :
 * deux chargements distincts auraient fini par ne plus montrer la même réunion
 * selon la porte d'entrée. La règle de clôture est évaluée ici — une seule fois,
 * par `meetingClosing` — et l'écran comme l'action serveur en reçoivent le même
 * verdict.
 */
export interface MeetingWorkspace {
  meeting: MeetingRecord;
  scan: WeeklyMeetingScan;
  reviews: MeetingClientReview[];
  team: MeetingTeamLine[];
  /** Les briefs des tournages de la semaine, remplis depuis l'étape 3. */
  briefs: ShootingBriefDesk[];
  /** Les actions décidées dans cette réunion. */
  actions: MeetingAction[];
  /** Celles de la réunion précédente, à pointer en ouvrant. */
  previousActions: MeetingAction[];
  previousMeetingId: string | null;
  closing: { canClose: boolean; blockers: MeetingBlocker[] };
  /** L'avancement des trois étapes, pour le fil de tête. */
  progress: MeetingProgress;
  /** La semaine passée réduite à ce qui sert à décider. */
  review: MeetingReviewStats;
  /** Date civile parisienne : une action en retard se juge dessus. */
  today: string;
  /**
   * Les fiches clients encore incomplètes, dans le périmètre de la personne.
   *
   * Lues ici parce que le moment « Un nouveau client ? » les montre : le client
   * esquissé la semaine dernière doit se voir pendant la réunion, sinon le
   * point rouge de la barre est la seule mémoire de son existence.
   */
  incompleteDossiers: IncompleteDossier[];
}

export async function readMeetingWorkspace(
  supabase: SupabaseClient,
  meeting: MeetingRecord,
  now: Date = new Date(),
): Promise<MeetingWorkspace> {
  const previous = await readMeeting(supabase, reviewedWeek(meeting.week.weekStart));
  // Une lecture en échec rend une liste vide : la réunion s'ouvre quand même.
  const incompleteDossiers = await readIncompleteDossiers().catch((error: unknown) => {
    console.error("[reunion] fiches a completer : lecture impossible", error);
    return [];
  });

  const [scan, verdicts, team, actionsByMeeting] = await Promise.all([
    scanWeeklyMeeting(supabase, meeting.week, now, meeting.id),
    readMeetingVerdicts(supabase, meeting.id),
    readMeetingTeam(supabase, meeting.id),
    readMeetingActions(supabase, previous ? [meeting.id, previous.id] : [meeting.id]),
  ]);

  const verdictByClient = new Map(verdicts.map((row) => [row.clientId, row]));
  const reviews: MeetingClientReview[] = scan.facts.map((facts) => ({
    ...facts,
    verdict: verdictByClient.get(facts.clientId)?.verdict ?? null,
    note: verdictByClient.get(facts.clientId)?.note ?? null,
  }));

  const actions = actionsByMeeting.get(meeting.id) ?? [];
  const previousActions = previous ? actionsByMeeting.get(previous.id) ?? [] : [];
  const today = todayInParis(now);

  return {
    meeting,
    scan,
    reviews,
    team,
    /*
     * Les briefs viennent du scan, et d'une seule lecture.
     *
     * Ils étaient lus deux fois — ici pour l'éditeur, là pour la complétude —,
     * et l'échec d'ici était avalé : la réunion affichait « brief illisible
     * pour ce tournage » sur **tous** les tournages à la fois tout en refusant
     * de clôturer à cause d'eux, le seul remède proposé étant un lien hors de
     * l'onglet. Une lecture, une vérité, et un échec qui se dit.
     */
    briefs: scan.briefs,
    actions,
    previousActions,
    previousMeetingId: previous?.id ?? null,
    incompleteDossiers,
    closing: meetingClosing({ status: meeting.status, shootings: scan.shootings }),
    progress: meetingProgress({
      status: meeting.status,
      shootings: scan.shootings,
      verdicts: {
        done: reviews.filter((review) => review.verdict !== null).length,
        total: reviews.length,
      },
      topics: {
        // Le sujet qui compte est celui qui fait foi : la fiche, sinon la réunion.
        done: scan.subjects.filter((subject) =>
          Boolean(subject.topic?.trim() || subject.meetingTopic?.trim())).length,
        total: scan.subjects.length,
      },
    }),
    review: meetingReviewStats(scan.facts, {
      load: scan.load,
      openActions: [...actions, ...previousActions],
      today,
      motifWeeks: MEETING_MOTIF_WEEKS,
    }),
    today,
  };
}
