"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createSupabaseServerClient, getCurrentProfile } from "@/lib/supabase/server";
import { EDITORIAL_EVENTS } from "@/lib/domain/editorial-events";

/**
 * Garder la trace d'un message d'événement copié pour un client.
 *
 * Posée au moment de la copie, pas de l'envoi : personne ne peut savoir si le
 * message est vraiment parti. Elle répond à une seule question, celle qui se
 * pose avec onze restaurants au portefeuille — à qui ai-je déjà écrit ?
 */

const schema = z.object({
  clientId: z.string().uuid(),
  /* L'identifiant doit exister dans le calendrier : pas de trace orpheline. */
  eventId: z.string().refine(
    (value) => EDITORIAL_EVENTS.some((event) => event.id === value),
    "Événement inconnu.",
  ),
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
      copied_by: profile.id,
    },
    { onConflict: "client_id,event_id,event_date", ignoreDuplicates: true },
  );
  if (error) return { ok: false, message: "Trace non enregistrée." };

  revalidatePath("/");
  return { ok: true };
}
