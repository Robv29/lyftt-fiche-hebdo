"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  MEETING_MINUTES_ROLES,
  MEETING_VERDICTS,
  meetingClosing,
  meetingCounts,
  type MeetingClientReview,
} from "@/lib/domain/weekly-meeting";
import { requireEditorialProfile } from "@/lib/internal/authorization";
import {
  readMeetingActions,
  readMeetingById,
  readMeetingTeam,
  readMeetingVerdicts,
} from "@/lib/internal/weekly-meeting-read";
import { scanWeeklyMeeting } from "@/lib/metrics/weekly-meeting-scan";
import { teamRecipients } from "@/lib/notifications/leads";
import { sendEmail } from "@/lib/notifications/resend";
import {
  buildMeetingMinutesHtml,
  buildMeetingMinutesSubject,
  buildMeetingMinutesText,
  type MeetingMinutesInput,
} from "@/lib/notifications/weekly-meeting-email";
import { sanitizeText } from "@/lib/security/sanitize";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { env } from "@/lib/supabase/env";

/**
 * Ce que la réunion du lundi écrit.
 *
 * **Tout passe par le client de l'utilisateur, soumis à la RLS.** Aucune clé
 * service ici, et pour cause : ces tables ne portent aucun montant, et leurs
 * politiques disent déjà qui peut écrire — les trois rôles qui produisent, dans
 * le périmètre de leurs dossiers. Une seconde barrière recopiée dans ce fichier
 * aurait fini par diverger de la première, et c'est l'oubliée qui laisse
 * passer. Le contrôle de rôle qui reste (`requireEditorialProfile`) ne sert
 * qu'à répondre une phrase utile au lieu d'une erreur de base.
 *
 * **Le sujet de la semaine a deux destinations, et une seule règle.** Quand la
 * fiche de la semaine préparée existe, l'étape 2 appelle `setSheetTopic`
 * (`fiches/topic-actions.ts`) — exactement l'action que le planning utilise :
 * deux chemins d'écriture vers `weekly_sheets.topic` auraient donné deux
 * consignes à la production pour la même semaine. Quand elle n'existe pas
 * encore, le sujet se pose ici (`setMeetingTopic`) et sera reporté sur la
 * fiche à sa création. C'est `meetingTopicState` qui tranche, et lui seul.
 */

export interface MeetingActionResult {
  ok: boolean;
  message?: string;
}

const uuid = z.string().uuid();

/**
 * La réunion passe « en cours » à la première saisie.
 *
 * Bornée à `a_remplir` : une réunion clôturée ne doit pas rouvrir parce que
 * quelqu'un a corrigé une note, et « en cours » n'a pas à être réécrit à chaque
 * frappe. La base tranche, pas une lecture préalable.
 */
async function markInProgress(meetingId: string): Promise<void> {
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("weekly_meetings")
    .update({ status: "en_cours" })
    .eq("id", meetingId)
    .eq("status", "a_remplir");
  if (error) console.error("[réunion] passage en cours impossible", error.message);
}

function revalidateMeeting(): void {
  revalidatePath("/reunion");
  // La coquille porte la pastille et la pop-up : le tableau de bord est la
  // route par laquelle elle se relit le plus souvent.
  revalidatePath("/");
}

const verdictSchema = z.object({
  meetingId: uuid,
  clientId: uuid,
  verdict: z.enum(MEETING_VERDICTS),
  note: z.string().trim().max(500, "Une phrase, pas un compte rendu (500 caractères maximum).").optional(),
});

/** Le verdict posé sur un client, et la phrase qui l'accompagne. */
export async function setClientVerdict(input: {
  meetingId: string;
  clientId: string;
  verdict: string;
  note?: string;
}): Promise<MeetingActionResult> {
  const profile = await requireEditorialProfile();
  if (!profile) return { ok: false, message: "Action non autorisée." };

  const parsed = verdictSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0]?.message ?? "Verdict invalide." };
  }

  const supabase = await createSupabaseServerClient();
  const note = sanitizeText(parsed.data.note ?? "", 500).trim();
  const { error } = await supabase
    .from("weekly_meeting_client_reviews")
    .upsert(
      {
        meeting_id: parsed.data.meetingId,
        client_id: parsed.data.clientId,
        verdict: parsed.data.verdict,
        note: note || null,
        updated_by: profile.id,
      },
      { onConflict: "meeting_id,client_id" },
    );

  if (error) return { ok: false, message: `Enregistrement impossible : ${error.message}` };

  await markInProgress(parsed.data.meetingId);
  revalidateMeeting();
  return { ok: true };
}

const teamNoteSchema = z.object({
  meetingId: uuid,
  profileId: uuid,
  note: z.string().trim().max(1000, "Note trop longue (1000 caractères maximum).").optional(),
});

/** La note de la semaine sur un membre de l'équipe. */
export async function setTeamNote(input: {
  meetingId: string;
  profileId: string;
  note?: string;
}): Promise<MeetingActionResult> {
  const profile = await requireEditorialProfile();
  if (!profile) return { ok: false, message: "Action non autorisée." };

  const parsed = teamNoteSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0]?.message ?? "Note invalide." };
  }

  const supabase = await createSupabaseServerClient();
  const note = sanitizeText(parsed.data.note ?? "", 1000).trim();
  const { error } = await supabase
    .from("weekly_meeting_team_notes")
    .upsert(
      {
        meeting_id: parsed.data.meetingId,
        profile_id: parsed.data.profileId,
        note: note || null,
        updated_by: profile.id,
      },
      { onConflict: "meeting_id,profile_id" },
    );

  if (error) return { ok: false, message: `Enregistrement impossible : ${error.message}` };

  await markInProgress(parsed.data.meetingId);
  revalidateMeeting();
  return { ok: true };
}

const meetingTopicSchema = z.object({
  meetingId: uuid,
  clientId: uuid,
  topic: z.string().trim().max(300, "Sujet trop long (300 caractères maximum).").optional(),
  how: z.string().trim().max(1200, "Consigne trop longue (1200 caractères maximum).").optional(),
});

/**
 * Le sujet de la semaine, gardé sur la réunion.
 *
 * Appelée **uniquement** quand la fiche de la semaine préparée n'existe pas
 * encore : c'est le cas que l'écran refusait de traiter, en renvoyant vers le
 * planning un sujet qui venait d'être dicté. La règle de préséance est dans le
 * domaine (`meetingTopicState`) ; cette action ne décide rien, elle écrit à
 * l'endroit que la règle a désigné.
 *
 * Sous RLS comme tout le reste de la réunion : la politique borne au périmètre
 * du dossier. Un sujet vide efface la ligne plutôt que d'y laisser une chaîne
 * vide — « rien n'a été dicté » et « on a dicté le vide » ne doivent pas se
 * lire pareil au moment du report.
 */
export async function setMeetingTopic(input: {
  meetingId: string;
  clientId: string;
  topic?: string;
  how?: string;
}): Promise<MeetingActionResult> {
  const profile = await requireEditorialProfile();
  if (!profile) return { ok: false, message: "Action non autorisée." };

  const parsed = meetingTopicSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0]?.message ?? "Sujet invalide." };
  }

  const supabase = await createSupabaseServerClient();
  const topic = sanitizeText(parsed.data.topic ?? "", 300).trim();
  const how = sanitizeText(parsed.data.how ?? "", 1200).trim();

  /*
   * La ligne ne s'efface que si les deux sont vides. Une consigne de
   * réalisation sans son sujet n'a pas de sens — mais effacer la ligne parce
   * que le sujet vient d'être vidé emporterait la consigne avec lui, sans
   * prévenir.
   */
  if (!topic && !how) {
    const { error } = await supabase
      .from("weekly_meeting_topics")
      .delete()
      .eq("meeting_id", parsed.data.meetingId)
      .eq("client_id", parsed.data.clientId);
    if (error) return { ok: false, message: `Effacement impossible : ${error.message}` };
    revalidateMeeting();
    return { ok: true, message: "Sujet effacé." };
  }

  const { error } = await supabase
    .from("weekly_meeting_topics")
    .upsert(
      {
        meeting_id: parsed.data.meetingId,
        client_id: parsed.data.clientId,
        topic,
        topic_how: how || null,
        updated_by: profile.id,
      },
      { onConflict: "meeting_id,client_id" },
    );

  if (error) return { ok: false, message: `Enregistrement impossible : ${error.message}` };

  await markInProgress(parsed.data.meetingId);
  revalidateMeeting();
  return {
    ok: true,
    message: how
      ? "Enregistré — sujet et consigne seront reportés sur la fiche à sa création."
      : "Sujet enregistré. Il reste à dire comment le réaliser.",
  };
}

const actionSchema = z.object({
  meetingId: uuid,
  title: z.string().trim().min(3, "Dites en quoi consiste l'action.").max(300, "Titre trop long (300 caractères maximum)."),
  ownerId: uuid.nullable(),
  dueOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Échéance invalide.").nullable(),
  clientId: uuid.nullable(),
});

/**
 * Une action décidée en réunion.
 *
 * Le responsable est un profil, jamais un nom libre : une action confiée à un
 * texte ne se retrouve pas. L'échéance est facultative — toutes les décisions
 * n'ont pas de date, et en inventer une ferait du retard là où il n'y en a pas.
 */
export async function createMeetingAction(input: {
  meetingId: string;
  title: string;
  ownerId: string | null;
  dueOn: string | null;
  clientId: string | null;
}): Promise<MeetingActionResult> {
  const profile = await requireEditorialProfile();
  if (!profile) return { ok: false, message: "Action non autorisée." };

  const parsed = actionSchema.safeParse({
    ...input,
    ownerId: input.ownerId || null,
    dueOn: input.dueOn || null,
    clientId: input.clientId || null,
  });
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0]?.message ?? "Action invalide." };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.from("weekly_meeting_actions").insert({
    meeting_id: parsed.data.meetingId,
    client_id: parsed.data.clientId,
    title: sanitizeText(parsed.data.title, 300).trim(),
    owner_id: parsed.data.ownerId,
    due_on: parsed.data.dueOn,
    created_by: profile.id,
  });

  if (error) return { ok: false, message: `Enregistrement impossible : ${error.message}` };

  await markInProgress(parsed.data.meetingId);
  revalidateMeeting();
  return { ok: true, message: "Action enregistrée." };
}

/**
 * Pointer une action : faite, ou pas encore.
 *
 * Appelée depuis la réunion suivante, sur les actions de la précédente : c'est
 * la boucle du rituel. La contrainte en base exige l'instant quand le statut
 * passe à « faite » — on le pose ici, et on le retire en dépointant.
 */
export async function setMeetingActionDone(input: {
  actionId: string;
  done: boolean;
}): Promise<MeetingActionResult> {
  const profile = await requireEditorialProfile();
  if (!profile) return { ok: false, message: "Action non autorisée." };
  if (!uuid.safeParse(input.actionId).success) return { ok: false, message: "Action invalide." };

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("weekly_meeting_actions")
    .update(
      input.done
        ? { status: "faite", done_by: profile.id, done_at: new Date().toISOString() }
        : { status: "a_faire", done_by: null, done_at: null },
    )
    .eq("id", input.actionId);

  if (error) return { ok: false, message: `Enregistrement impossible : ${error.message}` };

  revalidateMeeting();
  return { ok: true };
}

/** Une action saisie par erreur se retire. Une action faite se pointe. */
export async function deleteMeetingAction(actionId: string): Promise<MeetingActionResult> {
  const profile = await requireEditorialProfile();
  if (!profile) return { ok: false, message: "Action non autorisée." };
  if (!uuid.safeParse(actionId).success) return { ok: false, message: "Action invalide." };

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.from("weekly_meeting_actions").delete().eq("id", actionId);
  if (error) return { ok: false, message: `Suppression impossible : ${error.message}` };

  revalidateMeeting();
  return { ok: true, message: "Action retirée." };
}

/**
 * Clôturer la réunion, et envoyer le compte rendu.
 *
 * La règle de clôture est consultée ici et nulle part ailleurs
 * (`meetingClosing`) : l'écran affiche ses `blockers`, cette action refuse sur
 * son `canClose`. La condition des briefs de shooting s'y est ajoutée sans que
 * ce fichier ait à bouger — c'était la promesse de la couture du premier lot.
 *
 * L'ordre compte : on clôture **puis** on envoie. Un échec d'envoi ne doit
 * jamais faire échouer l'action métier — une réunion clôturée dont le compte
 * rendu n'est pas parti reste très préférable à une réunion que personne ne
 * peut clore parce que la messagerie est tombée. C'est le principe directeur de
 * `resend.ts`.
 */
export async function closeMeeting(meetingId: string): Promise<MeetingActionResult> {
  const profile = await requireEditorialProfile();
  if (!profile) return { ok: false, message: "Action non autorisée." };
  if (!uuid.safeParse(meetingId).success) return { ok: false, message: "Réunion invalide." };

  const supabase = await createSupabaseServerClient();
  const meeting = await readMeetingById(supabase, meetingId);
  if (!meeting) return { ok: false, message: "Réunion introuvable ou hors de votre périmètre." };

  const now = new Date();
  const [scan, verdicts, team] = await Promise.all([
    scanWeeklyMeeting(supabase, meeting.week, now, meetingId),
    readMeetingVerdicts(supabase, meetingId),
    readMeetingTeam(supabase, meetingId),
  ]);

  const verdictByClient = new Map(verdicts.map((row) => [row.clientId, row]));
  const reviews: MeetingClientReview[] = scan.facts.map((facts) => ({
    ...facts,
    verdict: verdictByClient.get(facts.clientId)?.verdict ?? null,
    note: verdictByClient.get(facts.clientId)?.note ?? null,
  }));

  const closing = meetingClosing({
    status: meeting.status,
    shootings: scan.shootings,
    ...meetingCounts({ reviews, subjects: scan.subjects }),
  });
  if (!closing.canClose) {
    return { ok: false, message: closing.blockers.map((blocker) => blocker.message).join(" ") };
  }

  const { error } = await supabase
    .from("weekly_meetings")
    .update({ status: "cloturee", closed_by: profile.id, closed_at: now.toISOString() })
    .eq("id", meetingId);
  if (error) return { ok: false, message: `Clôture impossible : ${error.message}` };

  revalidateMeeting();

  /*
   * Le compte rendu part à toute l'équipe interne, par rôle et jamais par
   * adresse : les absents doivent savoir ce qui a été décidé. La lecture des
   * destinataires passe par la session de celui qui clôt — la politique des
   * profils ouvre déjà l'équipe aux trois rôles qui produisent, donc aucune
   * clé service n'est nécessaire.
   */
  const recipients = await teamRecipients(supabase, "réunion lundi", MEETING_MINUTES_ROLES);
  if (recipients.length === 0) {
    return { ok: true, message: "Réunion clôturée. Aucun destinataire actif : le compte rendu n'est pas parti." };
  }

  const actions = (await readMeetingActions(supabase, [meetingId])).get(meetingId) ?? [];
  const minutes: MeetingMinutesInput = {
    week: meeting.week,
    reviewed: scan.reviewed,
    prepared: scan.prepared,
    closedByName: profile.full_name,
    reviews,
    teamNotes: team
      .filter((line) => Boolean(line.note?.trim()))
      .map((line) => ({ name: line.name, note: line.note!.trim() })),
    actions,
    /*
     * Le sujet qui part dans le compte rendu est celui qui fait foi : la fiche
     * si elle existe, la consigne gardée sur la réunion sinon. Relu ici, au
     * moment de la clôture, et non au chargement de l'écran — c'est le dernier
     * état en base qui est annoncé à l'équipe.
     */
    subjects: scan.subjects
      .flatMap((subject) => {
        const topic = subject.topic?.trim() || subject.meetingTopic?.trim() || "";
        return topic ? [{ clientName: subject.clientName, topic }] : [];
      }),
    shootings: scan.shootings,
    meetingUrl: `${env.appUrl}/reunion/${meetingId}`,
  };

  const outcome = await sendEmail({
    to: recipients,
    subject: buildMeetingMinutesSubject(minutes),
    html: buildMeetingMinutesHtml(minutes),
    text: buildMeetingMinutesText(minutes),
    // Message interne : ni `replyTo` ni nom d'expéditeur de client.
  });

  if (!outcome.sent) {
    console.error("[réunion] compte rendu non envoyé", outcome.reason, outcome.detail ?? "");
    return {
      ok: true,
      message: `Réunion clôturée. Le compte rendu n'a pas pu partir (${outcome.reason}) — la réunion reste lisible dans l'historique.`,
    };
  }

  await supabase
    .from("weekly_meetings")
    .update({
      minutes_recipients: recipients,
      minutes_resend_id: outcome.id || null,
      minutes_sent_at: new Date().toISOString(),
    })
    .eq("id", meetingId);

  revalidateMeeting();
  return { ok: true, message: `Réunion clôturée. Compte rendu envoyé à ${recipients.length} personne${recipients.length > 1 ? "s" : ""}.` };
}
