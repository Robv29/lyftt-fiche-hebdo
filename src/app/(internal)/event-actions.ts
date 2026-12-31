"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createSupabaseServerClient, getCurrentProfile } from "@/lib/supabase/server";
import { EDITORIAL_EVENTS } from "@/lib/domain/editorial-events";

/**
 * Ce qu'on a décidé, pour chaque client, sur chaque événement.
 *
 * Deux décisions, pas une : le message a été copié, ou il a été écarté. La
 * seconde manquait, et c'est pourtant la plus fréquente — ce client ferme en
 * août, celui-là déteste Halloween, cet autre a déjà reçu trois messages cette
 * semaine. Sans elle, la ligne revenait « à proposer » chaque semaine et
 * redemandait une décision déjà prise.
 *
 * Aucune des deux n'envoie quoi que ce soit : le message part de la main de
 * quelqu'un, qui l'aura relu.
 */

/**
 * Un identifiant d'événement : national connu, ou local préfixé.
 *
 * Les locaux sont saisis à la main et portent l'identifiant de leur ligne —
 * `local:<uuid>`. Le préfixe les garde distincts quoi qu'on ait tapé comme
 * nom : une brocante appelée « saint-valentin » ne doit pas écraser la trace
 * de la vraie Saint-Valentin.
 */
const eventId = z.string().refine(
  (value) =>
    EDITORIAL_EVENTS.some((event) => event.id === value) ||
    /^local:[0-9a-f-]{36}$/i.test(value),
  "Événement inconnu.",
);

const schema = z.object({
  clientId: z.string().uuid(),
  eventId,
  eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export async function markEventProposed(input: unknown): Promise<{ ok: boolean; message?: string }> {
  const profile = await getCurrentProfile();
  if (!profile) return { ok: false, message: "Session expirée." };

  const parsed = schema.safeParse(input);
  if (!parsed.success) return { ok: false, message: "Demande invalide." };

  const supabase = await createSupabaseServerClient();
  /*
   * Copier deux fois le même message n'est pas une erreur — on recopie parce
   * qu'on a fermé la fenêtre. La première trace fait foi, la seconde est
   * ignorée sans bruit.
   */
  const { error } = await supabase.from("client_event_proposals").upsert(
    {
      client_id: parsed.data.clientId,
      event_id: parsed.data.eventId,
      event_date: parsed.data.eventDate,
      copied_at: new Date().toISOString(),
      copied_by: profile.id,
    },
    { onConflict: "client_id,event_id,event_date", ignoreDuplicates: true },
  );
  if (error) return { ok: false, message: "Trace non enregistrée." };

  revalidatePath("/");
  return { ok: true };
}

/**
 * Écarter la proposition pour ce client, sur cette édition.
 *
 * La décision vaut pour cette édition seulement, jamais pour les suivantes :
 * un client qui ne veut pas de Halloween cette année peut vouloir de Noël, et
 * une règle qui s'étendrait toute seule finirait par faire taire un dossier
 * sans que personne ne l'ait décidé.
 *
 * Réversible : c'est un clic, et un clic se fait de travers.
 */
export async function dismissEventProposal(input: unknown): Promise<{ ok: boolean; message?: string }> {
  const profile = await getCurrentProfile();
  if (!profile) return { ok: false, message: "Session expirée." };

  const parsed = schema.safeParse(input);
  if (!parsed.success) return { ok: false, message: "Demande invalide." };

  const supabase = await createSupabaseServerClient();
  /*
   * Fusion, et non `ignoreDuplicates`.
   *
   * Avec `ignoreDuplicates`, la décision ne s'inscrivait que sur une ligne
   * vierge : un client déjà copié restait dans la liste, et l'écran répondait
   * quand même « enregistré ». C'est ce qui a été rapporté — on écarte, et le
   * lendemain le même nom revient.
   *
   * `copied_at` n'est pas dans la charge utile, donc la fusion n'y touche pas :
   * une copie réelle garde sa date. Sur une ligne nouvelle, la colonne reste
   * vide — sa valeur par défaut a été retirée pour ça.
   */
  const { error } = await supabase.from("client_event_proposals").upsert(
    {
      client_id: parsed.data.clientId,
      event_id: parsed.data.eventId,
      event_date: parsed.data.eventDate,
      dismissed_at: new Date().toISOString(),
      dismissed_by: profile.id,
    },
    { onConflict: "client_id,event_id,event_date" },
  );
  if (error) return { ok: false, message: "Décision non enregistrée." };

  revalidatePath("/");
  return { ok: true };
}

/**
 * Remettre la proposition dans la liste.
 *
 * On n'annule que la décision « ne pas envoyer » : une trace de copie reste une
 * trace de copie, même si quelqu'un se trompe de bouton.
 */
export async function restoreEventProposal(input: unknown): Promise<{ ok: boolean; message?: string }> {
  const profile = await getCurrentProfile();
  if (!profile) return { ok: false, message: "Session expirée." };

  const parsed = schema.safeParse(input);
  if (!parsed.success) return { ok: false, message: "Demande invalide." };

  const supabase = await createSupabaseServerClient();
  const { clientId, eventId: event, eventDate } = parsed.data;

  /*
   * Deux cas, parce que la ligne peut porter les deux traces.
   *
   * Jamais copiée : elle n'existe que pour dire « ne pas envoyer », on
   * l'efface. Déjà copiée : on retire la seule décision qu'on annule, et la
   * date de copie reste. L'ancienne version ne traitait que le premier cas et
   * répondait « annulé » dans le second sans rien changer.
   */
  const [{ error: deleteError }, { error: updateError }] = await Promise.all([
    supabase
      .from("client_event_proposals")
      .delete()
      .eq("client_id", clientId)
      .eq("event_id", event)
      .eq("event_date", eventDate)
      .is("copied_at", null),
    supabase
      .from("client_event_proposals")
      .update({ dismissed_at: null, dismissed_by: null })
      .eq("client_id", clientId)
      .eq("event_id", event)
      .eq("event_date", eventDate)
      .not("copied_at", "is", null),
  ]);
  if (deleteError || updateError) return { ok: false, message: "Décision non annulée." };

  revalidatePath("/");
  return { ok: true };
}
