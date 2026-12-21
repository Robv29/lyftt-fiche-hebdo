"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createSupabaseServerClient, getCurrentProfile } from "@/lib/supabase/server";
import { cityKey } from "@/lib/domain/local-events";
import { LYFTT_CLIENT_TYPE_IDS } from "@/lib/domain/hashtags";

/**
 * La liste des événements locaux, tenue à la main.
 *
 * Elle ne se devine pas : aucune règle ne connaît la date du marché de Noël de
 * Montauban. C'est la contrepartie assumée — une liste à remplir chaque mois,
 * contre des alertes qui parlent enfin de la ville où le client travaille.
 */

/** Les rôles qui tiennent la liste. Le commercial la lit, il ne l'écrit pas. */
const WRITERS = ["super_admin", "production_manager"];

const schema = z.object({
  label: z.string().trim().min(3, "Nom trop court.").max(90, "Nom trop long."),
  /* Vide = partout : un match du Tournoi concerne tous les bars, pas une ville. */
  city: z.string().trim().max(60, "Ville trop longue.").default(""),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date invalide."),
  /*
   * « c'est l'occasion de … » : le message colle l'angle derrière cette
   * amorce. Un angle qui ne commence pas par un infinitif donne une phrase
   * bancale dans un message lu par le client.
   */
  angle: z.string().trim().min(3, "Angle manquant.").max(160, "Angle trop long."),
  types: z.array(z.enum(LYFTT_CLIENT_TYPE_IDS)).default([]),
  approximate: z.boolean().default(false),
});

export async function addLocalEvent(input: unknown): Promise<{ ok: boolean; message?: string }> {
  const profile = await getCurrentProfile();
  if (!profile) return { ok: false, message: "Session expirée." };
  if (!WRITERS.includes(profile.role)) return { ok: false, message: "Droits insuffisants." };

  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0]?.message ?? "Demande invalide." };
  }

  const everywhere = parsed.data.city.trim() === "";
  const key = everywhere ? null : cityKey(parsed.data.city);
  if (key !== null && key.length < 2) return { ok: false, message: "Ville invalide." };

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.from("editorial_local_events").insert({
    label: parsed.data.label,
    city: everywhere ? null : parsed.data.city,
    city_key: key,
    event_date: parsed.data.date,
    angle: parsed.data.angle,
    types: parsed.data.types,
    approximate: parsed.data.approximate,
    created_by: profile.id,
  });

  if (error) {
    // La même fête, la même ville, le même jour : déjà dans la liste.
    if (error.code === "23505") return { ok: false, message: "Cet événement est déjà dans la liste." };
    return { ok: false, message: "Événement non enregistré." };
  }

  revalidatePath("/evenements-locaux");
  revalidatePath("/");
  return { ok: true };
}

export async function deleteLocalEvent(input: unknown): Promise<{ ok: boolean; message?: string }> {
  const profile = await getCurrentProfile();
  if (!profile) return { ok: false, message: "Session expirée." };
  if (!WRITERS.includes(profile.role)) return { ok: false, message: "Droits insuffisants." };

  const parsed = z.object({ id: z.string().uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, message: "Demande invalide." };

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.from("editorial_local_events").delete().eq("id", parsed.data.id);
  if (error) return { ok: false, message: "Événement non supprimé." };

  revalidatePath("/evenements-locaux");
  revalidatePath("/");
  return { ok: true };
}
