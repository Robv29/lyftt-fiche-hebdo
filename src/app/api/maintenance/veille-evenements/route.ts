import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorizationError } from "@/lib/internal/cron-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { todayInParis } from "@/lib/domain/client-lifecycle";
import { addDays } from "@/lib/domain/editorial-events";
import { readEditorialEventAlerts, readLocalEvents } from "@/lib/internal/editorial-events-read";
import { readPortfolioCities } from "@/lib/internal/portfolio-cities";
import { citiesWithoutLocalEvents } from "@/lib/domain/local-events";
import { leadRecipients } from "@/lib/notifications/leads";
import {
  buildEditorialWatchHtml,
  buildEditorialWatchSubject,
  buildEditorialWatchText,
  watchWaitingCount,
  type EditorialWatchInput,
} from "@/lib/notifications/editorial-watch";
import { isEmailConfigured, sendEmail } from "@/lib/notifications/resend";
import { env } from "@/lib/supabase/env";

/**
 * Veille du calendrier éditorial, le 1er et le 16 de chaque mois.
 *
 * L'accueil montre déjà les événements à préparer, mais un écran ne prévient
 * personne : il faut l'ouvrir. Cette tâche est le rappel qui arrive sans qu'on
 * le demande — et deux fois par mois suffit : avec une fenêtre d'alerte d'un
 * mois et au plus seize jours entre deux passages, **aucun événement ne peut
 * passer entre les mailles**. C'est le calcul qui fixe la cadence, pas
 * l'inverse.
 *
 * Elle n'écrit à personne d'autre qu'à l'agence. Les messages clients, eux, se
 * copient à la main depuis l'accueil : une proposition commerciale part de la
 * main de quelqu'un, qui l'aura relue.
 *
 * `?apercu=1` renvoie ce qui serait envoyé, sans rien envoyer ni rien inscrire.
 */

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Vercel déclenche ses tâches planifiées en GET.
export const GET = handle;
export const POST = handle;

async function handle(request: NextRequest) {
  const denied = cronAuthorizationError(request);
  if (denied) return denied;

  const today = todayInParis();
  const preview = request.nextUrl.searchParams.get("apercu") !== null;
  const admin = createSupabaseAdminClient();

  /*
   * Lecture avec la clé de service : la tâche n'a pas de session, et doit voir
   * tout le portefeuille. Le même assemblage que l'accueil, pas une copie.
   */
  const rows = await readEditorialEventAlerts(today, admin);

  /*
   * Les villes où rien n'est prévu localement, sur deux mois.
   *
   * C'est la moitié de la veille qu'aucune alerte ne peut produire : une alerte
   * ne se déclenche que sur ce qui est écrit, et le marché de Noël de Montauban
   * n'est écrit nulle part tant que personne ne l'a cherché. On regarde deux
   * mois et non un : il faut avoir trouvé l'événement *avant* d'entrer dans la
   * fenêtre d'alerte, sinon le rappel arrive le jour où il est déjà trop tard.
   */
  const [cities, localEvents] = await Promise.all([
    readPortfolioCities(admin, today),
    readLocalEvents(admin, today, addDays(today, 60)),
  ]);
  const missingCities = citiesWithoutLocalEvents({
    cities,
    events: localEvents,
    today,
    horizonDays: 60,
  }).map((city) => ({ label: city.label, clientCount: city.clientCount }));

  const input: EditorialWatchInput = {
    events: rows.map((row) => ({
      label: row.cityLabel ? `${row.label} · ${row.cityLabel}` : row.label,
      dateLabel: row.dateLabel,
      daysUntil: row.daysUntil,
      waiting: row.clients
        .filter((client) => client.copiedOn === null && client.dismissedOn === null)
        .map((client) => client.name),
      done: row.clients.filter((client) => client.copiedOn !== null || client.dismissedOn !== null).length,
    })),
    homeUrl: env.appUrl,
    missingCities,
    localEventsUrl: `${env.appUrl}/evenements-locaux`,
  };

  if (preview) {
    return NextResponse.json({
      jour: today,
      evenements: input.events,
      a_proposer: watchWaitingCount(input),
      villes_sans_evenement: missingCities,
      objet: rows.length > 0 ? buildEditorialWatchSubject(input) : null,
    });
  }

  /*
   * Aucun événement dans le mois : on n'envoie rien. Un e-mail qui dit
   * « rien à signaler » deux fois par mois finit en règle de tri automatique,
   * et emporte avec lui ceux qui disaient quelque chose.
   *
   * Une exception, le 1er : s'il reste des villes sans rien de prévu, le rappel
   * part quand même. C'est le seul moment où l'absence est l'information — et
   * une fois par mois, pas deux : c'est la cadence de la recherche, pas celle
   * de la tâche.
   */
  const firstOfMonth = today.slice(8, 10) === "01";
  if (rows.length === 0 && !(firstOfMonth && missingCities.length > 0)) {
    return NextResponse.json({ skipped: `Aucun événement dans les trente jours au ${today}.` });
  }

  if (!isEmailConfigured()) {
    console.error("[veille éditoriale] messagerie non configurée");
    return NextResponse.json(
      { error: "Messagerie non configurée (RESEND_API_KEY et MAIL_FROM)." },
      { status: 503 },
    );
  }

  const { emails } = await leadRecipients(admin, "veille éditoriale");
  if (emails.length === 0) {
    return NextResponse.json({ error: "Aucun dirigeant actif à prévenir." }, { status: 503 });
  }

  /*
   * Réservation avant l'envoi, une ligne par jour d'exécution. Un rejeu de la
   * plateforme ou un appel à la main n'obtient aucune ligne en retour et
   * n'envoie rien : l'unicité en base est la garantie, pas l'horloge.
   */
  const { data: reserved, error: reserveError } = await admin
    .from("editorial_watch_runs")
    .upsert(
      {
        run_date: today,
        events_count: rows.length,
        waiting_count: watchWaitingCount(input),
        recipients: emails,
      },
      { onConflict: "run_date", ignoreDuplicates: true },
    )
    .select("run_date");

  if (reserveError) {
    console.error("[veille éditoriale] réservation impossible", reserveError.message);
    return NextResponse.json({ error: `Réservation impossible : ${reserveError.message}` }, { status: 500 });
  }
  if ((reserved ?? []).length === 0) {
    return NextResponse.json({ skipped: `Veille déjà envoyée le ${today}.` });
  }

  const outcome = await sendEmail({
    to: emails,
    subject: buildEditorialWatchSubject(input),
    html: buildEditorialWatchHtml(input),
    text: buildEditorialWatchText(input),
    /*
     * Ni `replyTo` ni `displayName` : ce message va à l'agence, pas à un client.
     * `AGENCY_REPLY_TO` est l'adresse de Théo — la poser ici lui ferait se
     * répondre à lui-même. Même choix que l'alerte des fiches non envoyées.
     */
  });

  if (!outcome.sent) {
    /*
     * Refus net : rien n'est parti, la réservation est libérée pour que la
     * prochaine exécution rattrape. Sur une issue inconnue — coupure, erreur
     * serveur —, la réservation reste : mieux vaut une veille manquée qu'un
     * doublon dans la boîte de l'équipe.
     */
    if (outcome.reason === "rejected" || outcome.reason === "no_recipient" || outcome.reason === "not_configured") {
      await admin.from("editorial_watch_runs").delete().eq("run_date", today);
    }
    console.error("[veille éditoriale] envoi impossible", outcome.reason, outcome.detail ?? "");
    return NextResponse.json({ error: `Envoi impossible : ${outcome.reason}` }, { status: 502 });
  }

  await admin
    .from("editorial_watch_runs")
    .update({ sent_at: new Date().toISOString() })
    .eq("run_date", today);

  return NextResponse.json({
    ok: true,
    jour: today,
    evenements: rows.length,
    a_proposer: watchWaitingCount(input),
    destinataires: emails.length,
  });
}
