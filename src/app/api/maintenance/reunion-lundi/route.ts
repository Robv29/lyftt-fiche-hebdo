import { NextResponse, type NextRequest } from "next/server";
import {
  MEETING_ESCALATION_HOUR,
  MEETING_HOUR,
  escalationDate,
  isMeetingClosed,
  isMeetingEscalationWindow,
  meetingTotals,
  meetingWeek,
  reviewedWeek,
  type MeetingAction,
} from "@/lib/domain/weekly-meeting";
import { cronAuthorizationError } from "@/lib/internal/cron-auth";
import {
  ensureMeeting,
  readMeeting,
  readMeetingActions,
} from "@/lib/internal/weekly-meeting-read";
import { scanWeeklyMeeting } from "@/lib/metrics/weekly-meeting-scan";
import { leadRecipients } from "@/lib/notifications/leads";
import { isEmailConfigured, sendEmail } from "@/lib/notifications/resend";
import {
  buildMeetingAgendaHtml,
  buildMeetingAgendaSubject,
  buildMeetingAgendaText,
  type MeetingAgendaInput,
} from "@/lib/notifications/weekly-meeting-email";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/supabase/env";

/**
 * Escalade du lundi 14 h : la réunion de 9 h n'est pas clôturée.
 *
 * **L'e-mail est le livrable, pas le rappel.** L'équipe est dans la salle, elle
 * n'ouvre pas forcément l'application : le message porte donc l'ordre du jour
 * complet — les trois étapes, ce qu'on dit dans chacune, les chiffres de la
 * semaine passée déjà calculés, la liste des clients à passer en revue, celle
 * des shootings de la semaine, les actions de la réunion précédente, et le lien
 * pour remplir. C'est ce qui permet de mener la réunion depuis le message.
 *
 * Vercel déclenche ses tâches planifiées en **GET** et ses horaires sont en UTC,
 * sans heure d'été : deux entrées distinctes, 12 h et 13 h UTC le lundi — 14 h à
 * Paris, l'une en été, l'autre en hiver —, et c'est `isMeetingEscalationWindow`
 * qui tranche. Deux entrées plutôt qu'un seul horaire à deux heures : l'offre
 * Hobby refuse au déploiement tout horaire qui part plus d'une fois par jour.
 * L'heure hors saison tombe à 13 h ou 15 h à Paris : dans le créneau pour la
 * seconde, elle sert alors de rattrapage. Un seul envoi malgré les deux
 * déclenchements : la ligne de trace est posée avant l'envoi et son unicité fait
 * foi — jamais l'horloge.
 *
 * `?apercu` rend l'objet et le corps du message sans rien écrire ni envoyer,
 * n'importe quel jour de la semaine : c'est ainsi qu'on relit l'ordre du jour
 * avant que l'équipe ne le reçoive.
 */

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const GET = handle;
export const POST = handle;

/** Valeurs acceptées pour l'aperçu : le drapeau seul, ou `?apercu=oui`. */
const PREVIEW_VALUES = ["", "oui"] as const;

async function handle(request: NextRequest) {
  const denied = cronAuthorizationError(request);
  if (denied) return denied;

  /*
   * Un aperçu mal nommé ne rendrait rien et répondrait « rien à signaler » :
   * mieux vaut le dire que laisser croire qu'on a relu l'ordre du jour.
   */
  const requested = request.nextUrl.searchParams.get("apercu");
  if (requested !== null && !(PREVIEW_VALUES as readonly string[]).includes(requested)) {
    return NextResponse.json({ error: "apercu s'utilise seul, ou avec la valeur « oui »." }, { status: 400 });
  }
  const preview = requested !== null;

  const now = new Date();
  if (!preview && !isMeetingEscalationWindow(now)) {
    return NextResponse.json(
      {
        skipped: `Hors créneau : l'escalade part le lundi à ${MEETING_ESCALATION_HOUR} h, heure de Paris.`,
        indice: "Ajoutez ?apercu pour relire l'ordre du jour sans rien envoyer.",
      },
      { status: 200 },
    );
  }
  if (!preview && !isEmailConfigured()) {
    console.error("[réunion lundi] messagerie non configurée");
    return NextResponse.json(
      { error: "Messagerie non configurée (RESEND_API_KEY et MAIL_FROM)." },
      { status: 503 },
    );
  }

  /*
   * Client à privilèges : une tâche planifiée n'a pas de session, `auth.uid()`
   * est nul, et toutes les politiques de lecture passent par
   * `can_access_client` ou par un rôle — sous RLS, le scan ne ramènerait rien
   * et l'ordre du jour partirait vide.
   */
  const admin = createSupabaseAdminClient();
  const week = meetingWeek(now);

  /*
   * La ligne de la semaine est créée ici si personne n'a encore ouvert
   * l'onglet : sans elle, l'escalade n'aurait rien à désigner et la réunion
   * remplie l'après-midi repartirait de zéro. L'unicité de (iso_year, iso_week)
   * fait l'idempotence — l'aperçu, lui, n'écrit rien.
   */
  let meeting;
  try {
    meeting = preview
      ? (await readMeeting(admin, week)) ?? null
      : await ensureMeeting(admin, null, now);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[réunion lundi] lecture de la réunion impossible", message);
    return NextResponse.json({ error: `Lecture impossible : ${message}` }, { status: 500 });
  }

  // Clôturée : ni e-mail, ni ligne de trace. La table ne garde que de vraies escalades.
  if (meeting && isMeetingClosed(meeting.status) && !preview) {
    return NextResponse.json({ semaine: week.weekStart, cloturee: true }, { status: 200 });
  }

  let scan;
  try {
    /*
     * L'identifiant de la réunion est passé au scan : sans lui, les sujets
     * gardés sur la réunion — ceux des clients dont la fiche n'existe pas
     * encore — ne seraient pas lus, et l'ordre du jour de 14 h annoncerait
     * « sujet à écrire » pour des sujets déjà dictés le matin.
     */
    scan = await scanWeeklyMeeting(admin, week, now, meeting?.id ?? null);
  } catch (error) {
    /*
     * Une lecture partielle produirait un ordre du jour faux — « aucune
     * correction la semaine passée » parce qu'une requête a échoué —, et c'est
     * sur cette base que l'équipe mènerait sa réunion. On préfère ne rien
     * envoyer : l'onglet, lui, reste disponible.
     */
    const message = error instanceof Error ? error.message : String(error);
    console.error("[réunion lundi] calcul impossible", message);
    return NextResponse.json({ error: `Calcul impossible : ${message}` }, { status: 500 });
  }

  /*
   * Les actions de la réunion précédente, encore ouvertes : c'est par elles que
   * la réunion s'ouvre, et c'est la boucle qui fait que le rituel sert à
   * quelque chose.
   */
  const previous = await readMeeting(admin, reviewedWeek(week.weekStart)).catch((error) => {
    console.error("[réunion lundi] réunion précédente illisible", error);
    return null;
  });
  const previousActions: MeetingAction[] = previous
    ? (await readMeetingActions(admin, [previous.id]).catch((error) => {
        console.error("[réunion lundi] actions précédentes illisibles", error);
        return new Map<string, MeetingAction[]>();
      }))
        .get(previous.id)
        ?.filter((action) => action.status === "a_faire") ?? []
    : [];

  const totals = meetingTotals(scan.facts);
  const email: MeetingAgendaInput = {
    week: scan.week,
    reviewed: scan.reviewed,
    prepared: scan.prepared,
    totals,
    facts: scan.facts,
    subjects: scan.subjects.map((subject) => ({
      clientName: subject.clientName,
      formatLabels: subject.formatLabels,
      // Le sujet qui fait foi : la fiche si elle existe, la réunion sinon.
      topic: subject.topic?.trim() || subject.meetingTopic,
      wishes: subject.wishes.length,
    })),
    shootings: scan.shootings,
    previousActions,
    meetingUrl: `${env.appUrl}/reunion`,
  };

  const summary = {
    clients: totals.clients,
    shootings: scan.shootings.length,
    sujets: scan.subjects.length,
    actions_reportees: previousActions.length,
  };

  if (preview) {
    const { emails, role } = await leadRecipients(admin, "réunion lundi");
    return NextResponse.json({
      apercu: true,
      semaine: `${week.isoYear}-S${week.isoWeek}`,
      lundi: week.weekStart,
      statut: meeting?.status ?? "aucune ligne",
      destinataires: emails,
      role,
      resume: summary,
      objet: buildMeetingAgendaSubject(email),
      texte: buildMeetingAgendaText(email),
    });
  }

  const { emails, role } = await leadRecipients(admin, "réunion lundi");
  if (emails.length === 0) {
    return NextResponse.json(
      { error: "Aucun dirigeant actif à alerter.", semaine: week.weekStart },
      { status: 500 },
    );
  }

  /*
   * Réservation avant l'envoi, une ligne par lundi. Une deuxième exécution —
   * l'autre heure UTC, un rejeu, un appel à la main — n'obtient aucune ligne en
   * retour et n'envoie rien. L'unicité en base est la garantie, pas l'horloge.
   */
  const { data: reserved, error: reserveError } = await admin
    .from("weekly_meeting_escalations")
    .upsert(
      {
        alert_date: escalationDate(now),
        meeting_id: meeting?.id ?? null,
        week_start: week.weekStart,
        summary,
        recipients: emails,
      },
      { onConflict: "alert_date", ignoreDuplicates: true },
    )
    .select("id");

  if (reserveError) {
    console.error("[réunion lundi] réservation impossible", reserveError.message);
    return NextResponse.json({ error: `Réservation impossible : ${reserveError.message}` }, { status: 500 });
  }

  const escalationId = reserved?.[0]?.id as string | undefined;
  if (!escalationId) {
    return NextResponse.json(
      { skipped: "Escalade déjà envoyée ce lundi.", semaine: week.weekStart },
      { status: 200 },
    );
  }

  const outcome = await sendEmail({
    to: emails,
    subject: buildMeetingAgendaSubject(email),
    html: buildMeetingAgendaHtml(email),
    text: buildMeetingAgendaText(email),
    /*
     * Ni `replyTo` ni `displayName` : ce message va à l'agence, pas à un client.
     * `AGENCY_REPLY_TO` est l'adresse de Théo — la poser ici lui ferait se
     * répondre à lui-même. Même choix que l'alerte du vendredi.
     */
  });

  if (!outcome.sent) {
    /*
     * Refus net : rien n'est parti, la réservation est libérée pour que la
     * seconde heure du lundi rattrape. Issue inconnue (coupure, erreur
     * serveur) : elle reste — mieux vaut une alerte manquée qu'un doublon.
     */
    if (outcome.reason === "rejected" || outcome.reason === "no_recipient" || outcome.reason === "not_configured") {
      const { error: releaseError } = await admin
        .from("weekly_meeting_escalations")
        .delete()
        .eq("id", escalationId);
      if (releaseError) console.error("[réunion lundi] libération impossible", releaseError.message);
    }
    console.error("[réunion lundi] envoi impossible", outcome.reason, outcome.detail ?? "");
    return NextResponse.json(
      { error: `Envoi impossible : ${outcome.reason}`, semaine: week.weekStart },
      { status: 502 },
    );
  }

  await admin
    .from("weekly_meeting_escalations")
    .update({ sent_at: new Date().toISOString(), resend_id: outcome.id || null })
    .eq("id", escalationId);

  return NextResponse.json({
    semaine: `${week.isoYear}-S${week.isoWeek}`,
    lundi: week.weekStart,
    reunion: `${MEETING_HOUR} h`,
    statut: meeting?.status ?? null,
    destinataires: emails,
    role,
    resume: summary,
  });
}
