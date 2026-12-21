import "server-only";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import { monthlyPointPeriod, type MonthlyPoint, type MonthlyPointSource, type MonthlyPointState } from "@/lib/domain/monthly-point";
import { todayInParis } from "@/lib/domain/client-lifecycle";

/**
 * Les points mensuels, par client.
 *
 * Deux sources, et c'est voulu : les **propositions** sont lues sur la
 * campagne d'envoi (`client_follow_up_emails`), les **réservations** sur
 * l'agenda (`client_monthly_points`). Recopier la proposition dans la seconde
 * table ferait deux vérités pour un fait, et la moins lue finirait par mentir.
 *
 * Lu avec la session de l'utilisateur, donc sous RLS : un community manager ne
 * voit que ses clients, et c'est très bien ainsi.
 */

export interface ClientMonthlyPoints {
  points: MonthlyPoint[];
  /** Une invitation est partie ce mois-ci pour ce client. */
  proposedThisMonth: boolean;
  /**
   * Les mois où une invitation est effectivement partie, du plus ancien au plus
   * récent.
   *
   * Sans cet historique, on ne peut pas distinguer un client qui ne répond plus
   * d'un client qu'on a cessé d'inviter, et l'alerte des points manqués
   * reprocherait au premier ce qui est la faute du second.
   */
  proposedPeriods: string[];
}

function parseState(value: unknown): MonthlyPointState {
  return value === "reserve" || value === "honore" || value === "annule" ? value : "propose";
}

function parseSource(value: unknown): MonthlyPointSource {
  return value === "agenda" ? "agenda" : "manuel";
}

export async function readMonthlyPoints(
  today: string = todayInParis(),
): Promise<Map<string, ClientMonthlyPoints>> {
  const supabase = await createSupabaseServerClient();
  const period = monthlyPointPeriod(today);

  const [{ data: points }, { data: sent }] = await Promise.all([
    supabase
      .from("client_monthly_points")
      .select("client_id, period, state, scheduled_for, source")
      .order("period", { ascending: true }),
    /*
     * Les invitations des douze derniers mois, pas seulement celles du mois en
     * cours : l'alerte des points manqués remonte plusieurs mois en arrière, et
     * une seconde requête pour le mois courant aurait donné deux lectures d'un
     * même fait.
     */
    supabase
      .from("client_follow_up_emails")
      .select("client_id, period_month")
      .gte("period_month", monthsAgo(period, 12))
      .not("sent_at", "is", null)
      .order("period_month", { ascending: true }),
  ]);

  const byClient = new Map<string, ClientMonthlyPoints>();
  const entry = (clientId: string): ClientMonthlyPoints => {
    const known = byClient.get(clientId);
    if (known) return known;
    const fresh: ClientMonthlyPoints = { points: [], proposedThisMonth: false, proposedPeriods: [] };
    byClient.set(clientId, fresh);
    return fresh;
  };

  for (const row of points ?? []) {
    const clientId = row.client_id as string;
    entry(clientId).points.push({
      period: String(row.period).slice(0, 10),
      state: parseState(row.state),
      scheduledFor: typeof row.scheduled_for === "string" ? row.scheduled_for : null,
      source: parseSource(row.source),
    });
  }
  for (const row of sent ?? []) {
    const slot = entry(row.client_id as string);
    const month = String(row.period_month).slice(0, 10);
    slot.proposedPeriods.push(month);
    if (month === period) slot.proposedThisMonth = true;
  }

  return byClient;
}

/** Le premier du mois, `count` mois avant la période donnée. */
function monthsAgo(period: string, count: number): string {
  const [year, month] = period.split("-").map(Number);
  const index = year! * 12 + (month! - 1) - count;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}-01`;
}
