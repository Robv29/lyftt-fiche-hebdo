"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createSupabaseServerClient, getCurrentProfile } from "@/lib/supabase/server";
import { monthlyPointPeriod } from "@/lib/domain/monthly-point";
import { todayInParis } from "@/lib/domain/client-lifecycle";

/**
 * Noter à la main l'état du point mensuel d'un client.
 *
 * L'agenda remplit tout seul ce qu'il sait : les réservations. Il ignore en
 * revanche deux choses qui comptent — qu'un rendez-vous ait **eu lieu**, et
 * qu'un client ait réservé avec une autre adresse que celle de son dossier.
 * D'où ce levier, réservé à l'encadrement, qui est aussi la seule porte de
 * sortie le jour où le webhook se tait.
 *
 * Une seule action pour les trois états : deux chemins d'écriture finiraient
 * par accepter d'un côté ce que l'autre refuse.
 */

const schema = z.object({
  clientId: z.string().uuid(),
  state: z.enum(["reserve", "honore", "annule", "propose"]),
});

export async function setMonthlyPoint(input: unknown): Promise<{ ok: boolean; message?: string }> {
  const profile = await getCurrentProfile();
  if (!profile) return { ok: false, message: "Session expirée." };
  if (profile.role !== "super_admin" && profile.role !== "production_manager") {
    return { ok: false, message: "Réservé à la direction." };
  }

  const parsed = schema.safeParse(input);
  if (!parsed.success) return { ok: false, message: "Demande invalide." };

  const supabase = await createSupabaseServerClient();
  const period = monthlyPointPeriod(todayInParis());

  /*
   * « Sans réponse » efface la ligne plutôt que d'en écrire une : l'état par
   * défaut se déduit de l'invitation envoyée, et une ligne « propose » en base
   * serait justement la seconde vérité qu'on a refusée partout ailleurs.
   */
  if (parsed.data.state === "propose") {
    const { error } = await supabase
      .from("client_monthly_points")
      .delete()
      .eq("client_id", parsed.data.clientId)
      .eq("period", period);
    if (error) return { ok: false, message: "Enregistrement impossible." };
    revalidatePath("/clients");
    return { ok: true };
  }

  const { error } = await supabase.from("client_monthly_points").upsert(
    {
      client_id: parsed.data.clientId,
      period,
      state: parsed.data.state,
      booked_at: parsed.data.state === "reserve" ? new Date().toISOString() : null,
      source: "manuel" as const,
    },
    { onConflict: "client_id,period" },
  );
  if (error) return { ok: false, message: "Enregistrement impossible." };

  revalidatePath("/clients");
  return { ok: true };
}
