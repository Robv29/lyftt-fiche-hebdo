import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { verifyCalSignature } from "@/lib/security/cal-signature";
import { calBookingState, readCalBooking } from "@/lib/domain/cal-booking";
import { monthlyPointPeriod } from "@/lib/domain/monthly-point";
import { todayInParis } from "@/lib/domain/client-lifecycle";

/**
 * Rendez-vous pris par un client sur l'agenda de Théo (Cal.com).
 *
 * Chaque mois, l'agence propose un point de suivi avec un lien de réservation.
 * Le clic partait chez l'agenda et **rien ne revenait** : personne ne pouvait
 * dire quels clients avaient réservé, ni lesquels n'avaient pas pris de point
 * depuis trois mois. Cette route ferme la boucle.
 *
 * Règle de conduite, héritée du webhook Calendly du CRM : **elle ne fait jamais
 * échouer l'agenda pour une raison métier.** Un webhook qui répond en erreur
 * est un webhook que le prestataire finit par désactiver, et personne ne s'en
 * aperçoit avant plusieurs semaines. Une adresse inconnue, un événement d'un
 * autre type, un client archivé : tout cela répond 200, avec une trace dans les
 * journaux. Seuls une signature invalide (l'appelant n'est pas l'agenda) et un
 * corps illisible sont refusés.
 *
 * Le mois retenu est celui du **jour de la réservation**, pas celui du créneau :
 * un rendez-vous pris le 31 janvier pour le 2 février reste le point de
 * janvier, le mois où l'agence l'a proposé.
 */

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  // Le corps brut, avant tout parsage : la signature porte sur ces octets
  // exactement, et re-sérialiser le JSON suffirait à la faire échouer.
  const raw = await request.text();

  const secret = process.env.CAL_WEBHOOK_SECRET;
  if (secret) {
    const valid = verifyCalSignature({
      header: request.headers.get("x-cal-signature-256"),
      body: raw,
      secret,
    });
    if (!valid) {
      return NextResponse.json({ error: "Signature Cal.com invalide." }, { status: 401 });
    }
  } else {
    /*
     * Sans secret configuré, on accepte quand même : le webhook doit pouvoir
     * être branché avant que la variable ne soit posée dans Vercel. Refuser ici
     * obligerait à faire les deux dans le bon ordre, et un webhook refusé dès
     * sa création est un webhook que l'agenda désactive aussitôt.
     */
    console.warn("[cal] CAL_WEBHOOK_SECRET absent : requête acceptée sans vérification de signature.");
  }

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Corps JSON illisible." }, { status: 422 });
  }

  const booking = readCalBooking(body);
  if (booking === null) {
    return NextResponse.json({ ok: true, matched: 0 });
  }
  if (booking.email === null) {
    // La forme du corps n'étant pas publiée, une adresse introuvable est
    // possible : on le dit dans les journaux plutôt que de perdre l'information
    // en silence. Le rendez-vous reste alors à cocher à la main.
    console.warn("[cal] réservation sans adresse exploitable", booking.uid ?? "(sans uid)");
    return NextResponse.json({ ok: true, matched: 0 });
  }

  const admin = createSupabaseAdminClient();

  /*
   * Rapprochement par l'adresse du contact. Un même contact peut suivre deux
   * dossiers : l'invitation mensuelle lui part en **un** message qui les nomme
   * tous les deux, donc un rendez-vous vaut pour tous ses dossiers. Les
   * rattacher tous est le seul choix cohérent avec l'e-mail envoyé.
   */
  const { data: contacts, error: searchError } = await admin
    .from("client_contacts")
    .select("client_id, clients!inner ( is_active )")
    .eq("email", booking.email)
    .eq("clients.is_active", true);

  if (searchError) {
    console.error("[cal] recherche impossible", searchError.message);
    return NextResponse.json({ ok: true, matched: 0 });
  }

  const clientIds = [...new Set((contacts ?? []).map((row) => row.client_id))];
  if (clientIds.length === 0) {
    console.warn("[cal] aucun client actif pour cette adresse");
    return NextResponse.json({ ok: true, matched: 0 });
  }

  const state = calBookingState(booking.event);
  const period = monthlyPointPeriod(todayInParis());
  const now = new Date().toISOString();

  /*
   * Un point déjà marqué « fait » n'est jamais défait par l'agenda. Le
   * rendez-vous a eu lieu : quelqu'un l'a constaté. Qu'une annulation arrive
   * ensuite — un créneau de rattrapage annulé, une série supprimée — ne doit
   * pas effacer ce constat, que l'agenda, lui, ignore.
   */
  const { data: known } = await admin
    .from("client_monthly_points")
    .select("client_id, state")
    .eq("period", period)
    .in("client_id", clientIds);
  const held = new Set((known ?? []).filter((row) => row.state === "honore").map((row) => row.client_id));
  const targets = clientIds.filter((clientId) => !held.has(clientId));
  if (targets.length === 0) {
    return NextResponse.json({ ok: true, matched: 0, state });
  }

  const { error: writeError } = await admin.from("client_monthly_points").upsert(
    targets.map((clientId) => ({
      client_id: clientId,
      period,
      state,
      scheduled_for: state === "reserve" && booking.startsAt !== null ? booking.startsAt : null,
      booked_at: state === "reserve" ? now : null,
      booking_uid: booking.uid,
      source: "agenda" as const,
    })),
    { onConflict: "client_id,period" },
  );

  if (writeError) {
    console.error("[cal] rendez-vous non enregistré", writeError.message);
    return NextResponse.json({ ok: true, matched: 0 });
  }

  return NextResponse.json({ ok: true, matched: targets.length, state });
}
