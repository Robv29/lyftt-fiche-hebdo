import Link from "next/link";
import { clientFormula } from "@/lib/domain/client-formula";
import { redirect } from "next/navigation";
import { createSupabaseServerClient, getCurrentProfile } from "@/lib/supabase/server";
import { Icon } from "@/components/Icon";
import { BILLING_MODE_LABELS, billableLines, budgetSummary, formatEuros, type BillingMode, type BudgetLine } from "@/lib/domain/budget";
import { clientLifecycle, todayInParis, parseClientKind } from "@/lib/domain/client-lifecycle";
import { invoiceMonths, pendingInvoiceCount, type InvoiceStatus } from "@/lib/domain/invoicing";
import { syncAllManagementMonths } from "@/lib/budget/management-months";

export const dynamic = "force-dynamic";

interface ClientRow {
  id: string;
  name: string;
  notes: string | null;
  contract_start_date: string | null;
  contract_end_date: string | null;
  pause_start_date: string | null;
  pause_end_date: string | null;
  is_active: boolean;
  client_kind: string | null;
}

export default async function BudgetPage() {
  const profile = await getCurrentProfile();
  if (!profile) redirect("/login");
  if (profile.role !== "super_admin") {
    return (
      <p className="card px-4 py-8 text-center text-sm text-ink-faint">
        Cet écran est réservé aux administrateurs.
      </p>
    );
  }

  const supabase = await createSupabaseServerClient();
  const today = todayInParis();

  const { data: clients } = await supabase
    .from("clients")
    .select("id, name, notes, contract_start_date, contract_end_date, pause_start_date, pause_end_date, is_active, client_kind")
    .eq("is_active", true)
    .order("name");

  /*
   * Les échéances tombées depuis le dernier passage de la tâche planifiée sont
   * inscrites avant l'affichage : sans cela, le consommé restait sous-évalué
   * jusqu'à ce qu'on ouvre la fiche de chaque client.
   */
  await syncAllManagementMonths(supabase, clients ?? []);

  const [{ data: budgets }, { data: lines }] = await Promise.all([
    supabase.from("client_budgets").select("client_id, billing_mode, budget_cents, rib_storage_path"),
    supabase
      .from("client_budget_lines")
      .select("id, client_id, service_key, label, billing, unit_price_cents, quantity, months, performed_on, billed_directly"),
  ]);

  const { data: invoices } = await supabase
    .from("client_invoices")
    .select("client_id, period_month, status");

  const invoiceStatusByClient = new Map<string, Record<string, InvoiceStatus>>();
  for (const row of invoices ?? []) {
    const clientId = row.client_id as string;
    const statuses = invoiceStatusByClient.get(clientId) ?? {};
    statuses[row.period_month as string] = row.status as InvoiceStatus;
    invoiceStatusByClient.set(clientId, statuses);
  }

  const budgetByClient = new Map(
    (budgets ?? []).map((row) => [row.client_id as string, row]),
  );
  const linesByClient = new Map<string, BudgetLine[]>();
  for (const row of lines ?? []) {
    const list = linesByClient.get(row.client_id as string) ?? [];
    list.push({
      id: row.id as string,
      serviceKey: row.service_key as string,
      label: row.label as string,
      billing: row.billing as BudgetLine["billing"],
      unitPriceCents: row.unit_price_cents as number,
      quantity: Number(row.quantity),
      months: row.months as number | null,
      performedOn: row.performed_on as string,
      billedDirectly: Boolean(row.billed_directly),
    });
    linesByClient.set(row.client_id as string, list);
  }

  /*
   * Le budget suit les clients en gestion, et ceux en prestation ponctuelle :
   * ils n'ont pas de rythme, mais leur prestation se facture comme le reste —
   * les écarter les rendait introuvables d'ici. Un client archivé, en pause ou
   * dont le contrat est arrivé à terme n'a plus rien à suivre : le laisser
   * encombrerait l'écran de dossiers clos.
   */
  const managed = ((clients ?? []) as ClientRow[]).filter((client) => {
    const lifecycle = clientLifecycle({
      isActive: client.is_active,
      kind: parseClientKind(client.client_kind),
      contractEndDate: client.contract_end_date,
      pauseStartDate: client.pause_start_date,
      pauseEndDate: client.pause_end_date,
    }, today);
    return lifecycle.canProduce || lifecycle.state === "one_shot";
  });

  const rows = managed.map((client) => {
    const budget = budgetByClient.get(client.id);
    const mode = (budget?.billing_mode ?? "comptant") as BillingMode;
    const ribOnFile = Boolean(budget?.rib_storage_path);
    const summary = budgetSummary({
      billingMode: mode,
      annualBudgetCents: budget?.budget_cents ?? 0,
      lines: linesByClient.get(client.id) ?? [],
      // Formule complète, forfait négocié compris : voir `clientFormula`.
      ...clientFormula(client),
      ribOnFile,
      today,
    });
    // Factures en attente : tout le comptant, et les refus de prise en charge.
    const toInvoice = pendingInvoiceCount(invoiceMonths(
      billableLines(linesByClient.get(client.id) ?? [], mode),
      invoiceStatusByClient.get(client.id) ?? {},
      client.contract_start_date as string | null,
    ));
    /*
     * Sans date de début, aucun mois n'est dû : le consommé reste à zéro et,
     * au comptant, aucune facture mensuelle n'est jamais créée. Un zéro muet
     * se lit comme un bug ; il faut dire pourquoi.
     */
    // Une prestation ponctuelle n'a pas de gestion : il ne lui manque aucune date.
    const missingStart = !client.contract_start_date && parseClientKind(client.client_kind) === "gestion";
    // Le RIB ne concerne que les modes qui prélèvent le client.
    const ribMissing = mode !== "financement" && !ribOnFile;
    return { client, summary, toInvoice, missingStart, mode, ribMissing };
  });

  const totalToInvoice = rows.reduce((total, row) => total + row.toInvoice, 0);
  const missingStart = rows.filter((row) => row.missingStart);
  const financed = rows.filter((row) => row.summary.applicable);
  const cash = rows.filter((row) => !row.summary.applicable);
  const critical = financed.filter((row) =>
    row.summary.alerts.some((alert) => alert.level === "critique"),
  );

  return (
    <div className="space-y-7">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Direction</p>
          <h1 className="page-title mt-1">Budget</h1>
          <p className="mt-2 max-w-2xl text-sm text-ink-soft">
            Suivi des enveloppes de financement. Un budget non consommé à la fin de
            gestion est perdu : l&apos;objectif est de le remplir entièrement.
          </p>
        </div>
        <Link href="/budget/facturation" className="btn-primary">
          <Icon name="chart" className="h-4 w-4"/>
          Factures du mois
          {totalToInvoice > 0 && (
            <span className="rounded-full bg-white/20 px-2 py-0.5 text-[11px]">{totalToInvoice}</span>
          )}
        </Link>
      </header>

      {missingStart.length > 0 && (
        <section className="card border-state-changes/40 bg-state-changes/5 p-5">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-state-changes/10 text-state-changes-ink">
              <Icon name="warning" className="h-5 w-5"/>
            </span>
            <div>
              <strong className="text-sm text-state-changes-ink">
                {missingStart.length} client{missingStart.length > 1 ? "s" : ""} sans date de début de gestion
              </strong>
              <p className="mt-1 text-xs leading-relaxed text-ink-soft">
                Aucun mois n&apos;est décompté pour eux : leur budget consommé reste à
                0 €, et aucune facture mensuelle n&apos;est établie. Renseignez la date
                sur leur fiche client.
              </p>
              <p className="mt-2 text-xs font-semibold text-state-changes-ink">
                {missingStart.map((row) => row.client.name).join(" · ")}
              </p>
            </div>
          </div>
        </section>
      )}

      {critical.length > 0 && (
        <section className="card border-state-changes/40 bg-state-changes/5 p-5">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-state-changes/10 text-state-changes-ink">
              <Icon name="message" className="h-5 w-5"/>
            </span>
            <div>
              <strong className="text-sm text-state-changes-ink">
                {critical.length} client{critical.length > 1 ? "s" : ""} à régulariser
              </strong>
              <p className="mt-1 text-xs leading-relaxed text-ink-soft">
                Date de fin de gestion manquante, budget non renseigné ou déjà dépassé.
                Aucune projection n&apos;est possible tant que ce n&apos;est pas corrigé.
              </p>
              <p className="mt-2 text-xs font-semibold text-state-changes-ink">
                {critical.map((row) => row.client.name).join(" · ")}
              </p>
            </div>
          </div>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-sm font-semibold">Clients avec enveloppe</h2>
        {financed.length === 0 ? (
          <p className="card px-4 py-8 text-center text-sm text-ink-faint">
            Aucun client avec enveloppe. Ouvrez une fiche pour basculer un client
            du comptant vers le financement ou l&apos;hybride.
          </p>
        ) : (
          <ul className="grid gap-4 lg:grid-cols-2">
            {financed.map(({ client, summary, mode, toInvoice }) => {
              const worst = summary.alerts.find((alert) => alert.level === "critique")
                ?? summary.alerts.find((alert) => alert.level === "attention")
                ?? summary.alerts.find((alert) => alert.level === "reliquat");
              const overspent = summary.remainingCents < 0;
              return (
                <li key={client.id} className={`card lift-card p-5 ${worst && worst.level !== "reliquat" ? "border-state-changes/40" : ""}`}>
                  <Link href={`/budget/${client.id}`} className="block">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="truncate font-semibold">{client.name}</h3>
                        <p className="mt-1 flex flex-wrap items-center gap-2">
                          <span className="badge bg-[#e8f2ff] text-[#0b5e9f]">{BILLING_MODE_LABELS[mode]}</span>
                          {toInvoice > 0 && <span className="badge bg-[#fff4e5] text-[#8a5700]">{toInvoice} à facturer</span>}
                        </p>
                        <p className="mt-1 text-xs text-ink-faint">
                          {client.contract_end_date
                            ? `Fin de gestion : ${client.contract_end_date}`
                            : "Fin de gestion non renseignée"}
                        </p>
                      </div>
                      <Icon name="arrow" className="mt-1 h-4 w-4 shrink-0 text-ink-faint"/>
                    </div>

                    <dl className="mt-4 grid grid-cols-3 gap-3 text-center">
                      <div>
                        <dt className="text-[11px] text-ink-faint">Budget</dt>
                        <dd className="mt-0.5 text-sm font-semibold">{formatEuros(summary.budgetCents)}</dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-ink-faint">Consommé</dt>
                        <dd className="mt-0.5 text-sm font-semibold">{formatEuros(summary.consumedCents)}</dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-ink-faint">Restant</dt>
                        <dd className={`mt-0.5 text-sm font-semibold ${overspent ? "text-state-changes-ink" : "text-state-approved-ink"}`}>
                          {formatEuros(summary.remainingCents)}
                        </dd>
                      </div>
                    </dl>

                    <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-[#e8edf4]" role="progressbar" aria-label={`Budget consommé : ${summary.consumedPercentage}%`} aria-valuenow={summary.consumedPercentage} aria-valuemin={0} aria-valuemax={100}>
                      <span
                        className={`block h-full origin-left rounded-full transition-transform duration-300 ${overspent ? "bg-state-changes" : summary.consumedPercentage >= 90 ? "bg-state-approved" : "bg-[#1468ff]"}`}
                        style={{ transform: `scaleX(${summary.consumedPercentage / 100})` }}
                      />
                    </div>

                    {worst && (
                      <p className={`mt-3 rounded-xl px-3 py-2 text-[11px] leading-relaxed ${worst.level === "reliquat" ? "bg-[#fff4e5] text-[#8a5700]" : "bg-state-changes/10 text-state-changes-ink"}`}>
                        {worst.title}
                      </p>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold">Clients au comptant</h2>
        <p className="text-xs text-ink-faint">
          Facturés à la prestation : aucune enveloppe à suivre, mais une facture à
          établir chaque mois où ils ont consommé.
        </p>
        {cash.length === 0 ? (
          <p className="card px-4 py-6 text-center text-sm text-ink-faint">Aucun client au comptant.</p>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {cash.map(({ client, toInvoice, missingStart: sansDebut, ribMissing }) => (
              <li key={client.id}>
                <Link href={`/budget/${client.id}`} className={`card flex items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-canvas ${sansDebut || ribMissing ? "border-state-changes/40" : ""}`}>
                  <span className="truncate text-ink-soft">{client.name}</span>
                  {sansDebut
                    ? <span className="badge shrink-0 bg-state-changes/10 text-state-changes-ink">Début manquant</span>
                    : ribMissing
                    ? <span className="badge shrink-0 bg-state-changes/10 text-state-changes-ink">RIB manquant</span>
                    : toInvoice > 0
                      ? <span className="badge shrink-0 bg-[#fff4e5] text-[#8a5700]">{toInvoice} à facturer</span>
                      : <span className="badge shrink-0 bg-canvas text-ink-faint">À jour</span>}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
