import { createSupabaseServerClient, getCurrentProfile } from "@/lib/supabase/server";
import { todayInParis } from "@/lib/domain/client-lifecycle";
import { addDays } from "@/lib/domain/editorial-events";
import {
  citiesWithoutLocalEvents,
  parseLocalEventTypes,
  type LocalEvent,
} from "@/lib/domain/local-events";
import { readPortfolioCities } from "@/lib/internal/portfolio-cities";
import { LocalEventsEditor } from "./LocalEventsEditor";

export const dynamic = "force-dynamic";

/**
 * Les événements locaux : la liste qu'aucun calcul ne remplace.
 *
 * Le calendrier national se calcule — Pâques, la fête des mères, le Black
 * Friday. Le marché de Noël de Montauban, la brocante de Castres, le festival
 * d'Albi, eux, se savent. Cette page est l'endroit où on les écrit, une fois
 * par mois, et où l'on voit du même coup les villes où rien n'est prévu.
 *
 * Les villes ne se saisissent pas : elles sont déduites des dossiers. Les
 * retaper serait inventer une seconde source de vérité qui finirait par
 * contredire la première.
 */

const WRITERS = ["super_admin", "production_manager"];

export default async function LocalEventsPage() {
  const profile = await getCurrentProfile();
  const canWrite = profile !== null && WRITERS.includes(profile.role);
  const today = todayInParis();
  const supabase = await createSupabaseServerClient();

  const [cities, { data: events }] = await Promise.all([
    readPortfolioCities(supabase, today),
    supabase
      .from("editorial_local_events")
      .select("id, label, city, event_date, angle, types, approximate")
      .gte("event_date", today)
      .order("event_date"),
  ]);

  const upcoming: LocalEvent[] = (events ?? []).map((row) => ({
    id: row.id as string,
    label: row.label as string,
    city: (row.city as string | null) ?? null,
    date: String(row.event_date).slice(0, 10),
    angle: row.angle as string,
    types: parseLocalEventTypes(row.types),
    approximate: row.approximate === true,
  }));

  const missing = citiesWithoutLocalEvents({ cities, events: upcoming, today, horizonDays: 60 });

  return (
    <LocalEventsEditor
      events={upcoming}
      cities={[...cities.entries()].map(([key, city]) => ({ key, ...city }))}
      missing={missing}
      canWrite={canWrite}
      today={today}
      maxDate={addDays(today, 400)}
    />
  );
}
