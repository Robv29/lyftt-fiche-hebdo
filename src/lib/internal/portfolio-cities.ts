import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { clientLifecycle, parseClientKind, todayInParis } from "@/lib/domain/client-lifecycle";
import { parseDossierSettings } from "@/lib/domain/client-dossier";
import { cityKey, cityKeysOf } from "@/lib/domain/local-events";

/**
 * Les villes où l'agence travaille, déduites des dossiers.
 *
 * Elles ne se saisissent nulle part : trente-six clients ont une ville sur leur
 * fiche, et la retaper ailleurs créerait une seconde source de vérité qui
 * finirait par contredire la première. Un dossier qui déménage doit changer la
 * carte, les alertes locales et cette liste du même geste.
 *
 * Seuls les clients en gestion active comptent : une ville dont le contrat est
 * terminé n'a pas besoin qu'on lui cherche une brocante.
 *
 * Un seul assemblage pour l'écran et pour la veille — deux copies finiraient
 * par ne plus compter les mêmes villes.
 */
export async function readPortfolioCities(
  supabase: SupabaseClient,
  today: string = todayInParis(),
): Promise<Map<string, { label: string; clientCount: number }>> {
  const { data } = await supabase
    .from("clients")
    .select("id, name, notes, is_active, client_kind, contract_start_date, contract_end_date, pause_start_date, pause_end_date")
    .eq("is_active", true)
    .order("name");

  const cities = new Map<string, { label: string; clientCount: number }>();

  for (const row of data ?? []) {
    const kind = parseClientKind(row.client_kind);
    if (kind !== "gestion") continue;
    const lifecycle = clientLifecycle({
      isActive: row.is_active as boolean,
      kind,
      contractStartDate: row.contract_start_date as string | null,
      contractEndDate: row.contract_end_date as string | null,
      pauseStartDate: row.pause_start_date as string | null,
      pauseEndDate: row.pause_end_date as string | null,
    }, today);
    if (lifecycle.state !== "active") continue;

    const settings = parseDossierSettings(typeof row.notes === "string" ? row.notes : null);
    const written = typeof settings.city === "string" ? settings.city : "";
    for (const key of cityKeysOf(written)) {
      const current = cities.get(key);
      cities.set(key, {
        // Le premier nom écrit fait foi pour l'affichage : « Montauban », pas « montauban ».
        label: current?.label ?? displayCity(written, key),
        clientCount: (current?.clientCount ?? 0) + 1,
      });
    }
  }

  return cities;
}

/**
 * Le nom à afficher pour une ville, repris du dossier.
 *
 * Un dossier multi-villes écrit « Mont-de-Marsan et Dax » : on ne peut pas
 * réafficher cette chaîne pour la clé « dax ». À défaut de retrouver le
 * morceau exact, on remet des majuscules sur la clé normalisée.
 */
function displayCity(written: string, key: string): string {
  const part = written
    .split(/\s*(?:,|\/|&|\bet\b)\s*/i)
    .find((candidate) => cityKey(candidate) === key);
  if (part) return part.trim();
  return key.replace(/(^|[\s-])([a-z])/g, (_, before: string, letter: string) => before + letter.toUpperCase());
}
