import Link from "next/link";
import { monthlyPointMissLine } from "@/lib/domain/monthly-point";

export interface MonthlyPointAlertRow {
  clientId: string;
  clientName: string;
  /** Nombre d'invitations consécutives restées sans réponse. */
  misses: number;
  /** Dernier mois où l'on a vu ce client, quand on l'a vu. */
  lastHeld: string | null;
}

function monthLabel(period: string): string {
  return new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(`${period}T00:00:00Z`));
}

/**
 * Encart des clients qui ne prennent plus leur point mensuel.
 *
 * Deux invitations de suite sans réponse, et la ligne apparaît. Le calcul vit
 * dans `@/lib/domain/monthly-point` : il ne compte que les mois où une
 * invitation est réellement partie, pour ne jamais reprocher à un client un
 * silence que personne n'a provoqué.
 *
 * Aucun bouton de relance, et c'est délibéré : après deux e-mails sans réponse,
 * un troisième e-mail n'est pas la suite logique. Ce qu'il faut, c'est un appel.
 * L'encart nomme le client et ouvre sa fiche — le reste se fait au téléphone.
 */
export function MonthlyPointAlerts({ rows }: { rows: MonthlyPointAlertRow[] }) {
  if (rows.length === 0) return null;

  return (
    <section className="section-card">
      <div className="section-card-header">
        <div>
          <p className="eyebrow">Point mensuel</p>
          <h2 className="mt-1 font-semibold">Clients qu’on ne voit plus</h2>
        </div>
        <span className="badge bg-state-changes/10 text-state-changes-ink">{rows.length}</span>
      </div>
      <ul className="divide-y divide-line">
        {rows.map((row) => (
          <li key={row.clientId} className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
            <div className="min-w-0">
              <Link href={`/clients?nom=${encodeURIComponent(row.clientName)}`} className="block truncate text-sm font-semibold hover:underline">
                {row.clientName}
              </Link>
              <p className="mt-0.5 text-xs text-ink-faint">
                {row.lastHeld
                  ? `Dernier point en ${monthLabel(row.lastHeld)}`
                  : "Aucun point depuis l’ouverture du dossier"}
              </p>
            </div>
            <span className="badge bg-state-changes/10 text-state-changes-ink">
              {monthlyPointMissLine(row.misses)}
            </span>
          </li>
        ))}
      </ul>
      <p className="px-5 pb-4 text-xs text-ink-faint">
        Un appel vaut mieux qu’une troisième invitation.
      </p>
    </section>
  );
}
