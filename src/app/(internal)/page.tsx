import Link from "next/link";
import { clientFormula } from "@/lib/domain/client-formula";
import { readShootings } from "@/lib/shootings/query";
import { denyCommercial } from "@/lib/internal/authorization";
import { createSupabaseServerClient, getCurrentProfile } from "@/lib/supabase/server";
import { deadlineState } from "@/lib/domain/deadline";
import { sheetStatusLabel, ticketStatusLabel, ticketPriorityLabel } from "@/lib/domain/types";
import { getTicketTypeDefinition, isServiceRequest } from "@/lib/domain/ticket-types";
import { requiresProduction } from "@/lib/domain/routing";
import { Icon } from "@/components/Icon";
import { isActionableOverdue, planningBucketForPeriod, planningWeekRange, sheetCompletion } from "@/lib/domain/planning";
import {
  awaitsShootingDecision,
  budgetSummary,
  type BillingMode,
  type BudgetLine,
} from "@/lib/domain/budget";
import { clientLifecycle, todayInParis as civilToday, parseClientKind } from "@/lib/domain/client-lifecycle";
import { HEALTH_TARGET, healthTone, topHealthAction } from "@/lib/domain/health-score";
import { defaultMetricsSince, readAgencyMetrics, type AgencyMetrics } from "@/lib/metrics/agency-metrics";
import { ScoreRing } from "@/components/ScoreRing";
import { captionSignatureFor } from "@/lib/domain/sheet-status";
import { sheetShownForWeek, sheetsToCreate } from "@/lib/domain/week-expectation";
import { readWeeklyAdvice } from "@/lib/internal/weekly-advice-read";
import { ShootingReminders } from "./ShootingReminders";
import { WeeklyAdviceCard } from "./WeeklyAdviceCard";
import { WeeklyAdviceCompute } from "./WeeklyAdviceCompute";
import { TrackingReportReminders, type TrackingReportReminderRow } from "./TrackingReportReminders";
import { EditorialEventAlerts } from "./EditorialEventAlerts";
import { MonthlyPointAlerts, type MonthlyPointAlertRow } from "./MonthlyPointAlerts";
import { DashboardPanels, type DashboardPanel } from "./DashboardPanels";
import { readEditorialEventAlerts } from "@/lib/internal/editorial-events-read";
import { readMonthlyPoints } from "@/lib/internal/monthly-point-read";
import { monthlyPointMisses, MONTHLY_POINT_MISS_ALERT } from "@/lib/domain/monthly-point";
import { findTrackingProduct, trackingMonthLabel } from "@/lib/domain/monthly-tracking";

/**
 * Le niveau de santé, traduit en ton de tuile.
 *
 * Deux échelles existent déjà — celle de la note (`health-score.ts`) et celle
 * des encarts — et c'est la traduction, et non une troisième échelle, qui les
 * relie. Un objectif tenu se voit en vert ; en dessous du seuil d'alerte, le
 * chiffre vire au rouge vif, comme tout ce qui réclame un geste.
 */
const HEALTH_PANEL_TONE: Record<ReturnType<typeof healthTone>, DashboardPanel["tone"]> = {
  success: "good",
  warning: "warn",
  danger: "alert",
  info: "calm",
};

/*
 * Jamais de version mise en cache.
 *
 * L'écran montre des décisions prises à la seconde — un message écarté, une
 * fiche validée. Une page servie depuis un cache, même quelques secondes,
 * redonne la liste d'avant et fait croire que le clic n'a rien enregistré.
 */
export const dynamic = "force-dynamic";

function todayInParis(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

/** Réglages du client, stockés en JSON libre dans le champ `notes`. */

/** Vue opérationnelle du jour, exclusivement alimentée par Supabase. */
export default async function DashboardPage() {
  await denyCommercial();
  const profile = await getCurrentProfile();
  const supabase = await createSupabaseServerClient();
  const today = todayInParis();
  const range = planningWeekRange();

  const isAdmin = profile?.role === "super_admin";

  /*
   * Score de santé, lu exactement comme Indicateurs le lit sans paramètre :
   * même module, même fenêtre, même rôle. Les logos des clients qui ont noté
   * ne sont pas signés : l'encart ne les montre pas.
   *
   * Il part tout de suite mais n'est attendu qu'au rendu. Placé dans le premier
   * lot, il retenait les shootings et les budgets, qui n'ont besoin que des
   * clients. Le `catch` vide évite un rejet non suivi pendant ces attentes ;
   * l'`await` plus bas relève toujours l'erreur.
   */
  const metricsPromise = readAgencyMetrics(supabase, { since: defaultMetricsSince(), isAdmin, withSatisfactionLogos: false });
  metricsPromise.catch(() => {});

  /*
   * Conseils de la semaine, pour l'encart « Revoir ».
   *
   * Durci comme les lectures d'encart de la navigation : la tâche du lundi peut
   * n'avoir rien écrit (première semaine, panne, semaine en cours démarrée
   * avant la mise en service), et la vue d'ensemble doit s'afficher quand même.
   * Sans ligne, l'encart n'existe pas — il n'y a rien à revoir.
   */
  const weeklyAdvicePromise = profile
    ? readWeeklyAdvice(supabase, profile.id).catch((error) => {
        console.error("[conseils hebdo] lecture impossible", error);
        return null;
      })
    : Promise.resolve(null);

  const [ticketsResult, sheetsResult, publicationsResult, clientsResult, preparationResult, weeklyAdvice] = await Promise.all([
    supabase.from("client_tickets").select("id, ticket_number, title, ticket_type, status, priority, due_at, created_at, clients ( name )").not("status", "in", "(closed,cancelled,rejected,approved_by_client)").order("created_at", { ascending: false }).limit(50),
    /*
     * Les envois déjà partis accompagnent chaque fiche : sans eux, l'écran
     * demande de relancer sans dire quand on l'a fait la dernière fois — au
     * risque de relancer un client à deux jours d'intervalle.
     */
    supabase.from("weekly_sheets").select("id, iso_week, status, period_start, period_end, validation_deadline_at, clients ( name ), client_message_dispatches ( template_type, sent_at )").in("status", ["sent_to_client", "partially_approved", "changes_requested", "corrections_in_progress", "new_version_to_send", "awaiting_revalidation"]).order("validation_deadline_at", { ascending: true }).limit(120),
    supabase.from("weekly_sheet_items").select("id, published_at").eq("scheduled_date", today).eq("is_cancelled", false),
    supabase.from("clients").select("id, name, is_active, client_kind, notes, contract_start_date, contract_end_date, pause_start_date, pause_end_date, client_contacts ( first_name, is_primary )").eq("is_active", true),
    /*
     * Fiches de la semaine prochaine, avec de quoi juger si elles sont prêtes.
     * Un simple comptage de brouillons ne disait pas si le travail était fait :
     * une fiche peut rester en préparation alors que tout y est, et une autre
     * paraître avancée sans un seul média.
     */
    supabase.from("weekly_sheets")
      .select("id, client_id, status, clients ( post_signature ), weekly_sheet_items ( caption, hashtags, format, media_asset_id, media_external_url, is_cancelled )")
      .gte("period_start", range.nextStart)
      .lte("period_start", range.nextEnd),
    weeklyAdvicePromise,
  ]);

  /*
   * Fiches à préparer : celles de la semaine prochaine qui ne sont pas
   * complètes, plus les clients pour lesquels aucune fiche n'existe encore —
   * une fiche absente est le cas le moins prêt de tous.
   *
   * « Aucune fiche » ne compte que si une fiche est attendue : client en
   * gestion **la semaine prochaine** (début de contrat compris) et rythme qui
   * y prévoit une publication. Un client à deux vidéos par mois ne publie
   * qu'une semaine sur deux ; le compter chaque semaine réclamait une fiche
   * que personne n'a vendue. La règle est celle du planning (`sheetsToCreate`),
   * pour que ce chiffre et « à créer » du planning ne divergent plus.
   */
  const activeClients = (clientsResult.data ?? []) as unknown as Array<{
    id: string;
    name: string;
    is_active: boolean;
    client_kind: string | null;
    notes: string | null;
    contract_start_date: string | null;
    contract_end_date: string | null;
    pause_start_date: string | null;
    pause_end_date: string | null;
    client_contacts: Array<{ first_name: string | null; is_primary: boolean }> | null;
  }>;

  // Même visibilité que le Planning : un brouillon hors gestion n'est ni du travail à préparer, ni une semaine couverte.
  const clientById = new Map(activeClients.map((client) => [client.id, client]));
  const nextWeekSheets = ((preparationResult.data ?? []) as unknown as Array<{
    id: string;
    client_id: string;
    status: string;
    clients: { post_signature: string | null } | null;
    weekly_sheet_items: Array<{ caption: string | null; hashtags: string[] | null; format: string; media_asset_id: string | null; media_external_url: string | null; is_cancelled: boolean }>;
  }>).filter((sheet) => sheetShownForWeek(sheet.status, clientById.get(sheet.client_id), range.nextStart));
  /*
   * Une légende réduite à la signature préremplie n'est pas un texte rédigé :
   * la fiche reste donc à préparer. La signature ne compte que sur une fiche
   * jamais partie — voir `captionSignatureFor`.
   */
  const incompleteSheets = nextWeekSheets.filter((sheet) => sheetCompletion(
    (sheet.weekly_sheet_items ?? []).map((item) => ({
      caption: item.caption,
      hashtags: item.hashtags,
      format: item.format as never,
      mediaAssetId: item.media_asset_id,
      mediaExternalUrl: item.media_external_url,
      isCancelled: item.is_cancelled,
    })),
    { signature: captionSignatureFor(sheet.status, sheet.clients?.post_signature) },
  ).percentage < 100).length;
  const coveredClients = new Set(nextWeekSheets.map((sheet) => sheet.client_id));
  /*
   * `producible` reste jugé au jour : il sert aussi aux shootings, aux budgets
   * et à « Clients en gestion », qui ne dépendent pas du rythme de la semaine.
   */
  const producible = (activeClients ?? []).filter((client) => clientLifecycle({
    isActive: client.is_active,
    kind: parseClientKind(client.client_kind),
    contractEndDate: client.contract_end_date,
    pauseStartDate: client.pause_start_date,
    pauseEndDate: client.pause_end_date,
  }, civilToday()).canProduce);
  const toPrepare = incompleteSheets + sheetsToCreate(activeClients, coveredClients, range.nextStart).length;

  /*
   * Shootings du forfait à planifier.
   *
   * L'échéance se compte depuis le dernier shooting réalisé — ou depuis le début
   * de gestion s'il n'y en a pas encore eu — et le rappel s'ouvre un mois avant :
   * c'est le délai qu'il faut pour trouver une date avec un client qui travaille.
   *
   * Le calcul vit dans `@/lib/shootings/query`, partagé avec l'onglet
   * Shootings. Il était écrit ici ; le recopier là-bas aurait donné deux
   * réponses à la même question dès la première divergence.
   */
  const { due: shootingRows } = await readShootings(producible);

  /*
   * Les rendez-vous du calendrier commercial à préparer, un mois à l'avance,
   * et les clients que chacun concerne.
   *
   * La règle — quelle date, quelles typologies, quel message — vit dans
   * `@/lib/domain/editorial-events` : la liste des événements se corrige en une
   * ligne, et le message se lit avant d'être envoyé.
   */
  const eventAlerts = await readEditorialEventAlerts();

  /*
   * Clients qui ne prennent plus leur point mensuel.
   *
   * Deux invitations de suite sans réponse : le seuil et le comptage vivent
   * dans `@/lib/domain/monthly-point`, qui ne retient que les mois où une
   * invitation est réellement partie — un dossier qu'on a cessé d'inviter
   * n'a rien manqué, et l'inscrire ici reviendrait à lui reprocher notre
   * propre oubli.
   *
   * Lu sous la RLS de la session : un community manager ne voit remonter que
   * ses clients.
   */
  const monthlyPoints = await readMonthlyPoints(today);
  const monthlyPointRows: MonthlyPointAlertRow[] = producible
    .map((client): MonthlyPointAlertRow | null => {
      const entry = monthlyPoints.get(client.id);
      if (!entry) return null;
      const misses = monthlyPointMisses(entry.points, entry.proposedPeriods, today);
      if (misses < MONTHLY_POINT_MISS_ALERT) return null;
      const held = entry.points
        .filter((point) => point.state === "reserve" || point.state === "honore")
        .map((point) => point.period)
        .sort();
      return {
        clientId: client.id,
        clientName: client.name,
        misses,
        lastHeld: held[held.length - 1] ?? null,
      };
    })
    .filter((row): row is MonthlyPointAlertRow => row !== null)
    .sort((a, b) => b.misses - a.misses || a.clientName.localeCompare(b.clientName, "fr"));

  /*
   * Comptes rendus de suivi mensuel à remplir.
   *
   * Lecture soumise à la RLS : chacun ne voit que les clients qu'il suit, et
   * l'encadrement voit tout. La table ne porte aucun montant, l'encart n'est
   * donc pas réservé à la direction — à la différence des budgets ci-dessous.
   */
  const { data: trackingTodo } = await supabase
    .from("client_tracking_reports")
    .select("id, service_key, period_month, due_on, clients ( name )")
    .eq("status", "a_faire")
    .order("due_on", { ascending: true })
    .limit(8);

  const trackingReportRows: TrackingReportReminderRow[] = (trackingTodo ?? []).map((row) => ({
    id: row.id as string,
    clientName: (row.clients as unknown as { name: string } | null)?.name ?? "Client",
    productLabel: findTrackingProduct(row.service_key as string)?.label ?? "Suivi mensuel",
    monthLabel: trackingMonthLabel(String(row.period_month).slice(0, 10)),
    dueOn: String(row.due_on).slice(0, 10),
    overdue: String(row.due_on).slice(0, 10) < today,
  }));

  /*
   * Budgets à régulariser, pour la direction seule : dates de gestion
   * manquantes, enveloppe non renseignée ou déjà dépassée. Ce sont les
   * dossiers où l'on facture à l'aveugle, ce qui pèse plus lourd qu'un ticket
   * prioritaire — celui-ci reste visible juste en dessous.
   */
  let budgetIssues = 0;
  if (isAdmin) {
    const [{ data: budgets }, { data: budgetLines }] = await Promise.all([
      supabase.from("client_budgets").select("client_id, billing_mode, budget_cents, rib_storage_path"),
      supabase.from("client_budget_lines").select("client_id, service_key, label, billing, unit_price_cents, quantity, months, performed_on, billed_directly, forfait_included"),
    ]);

    const budgetByClient = new Map((budgets ?? []).map((row) => [row.client_id as string, row]));
    /*
     * Shootings dont personne n'a dit s'ils étaient compris dans le forfait ou
     * vendus en plus. Tant que la question n'est pas tranchée, une prestation
     * vendue peut rester offerte sans que personne s'en aperçoive : le dossier
     * est donc à régulariser au même titre qu'un budget non renseigné.
     */
    const pendingShootings = new Set(
      (budgetLines ?? [])
        .filter((row) => awaitsShootingDecision({
          serviceKey: row.service_key as string,
          performedOn: row.performed_on as string,
          forfaitIncluded: row.forfait_included as boolean | null,
        }, civilToday()))
        .map((row) => row.client_id as string),
    );
    const linesByClient = new Map<string, BudgetLine[]>();
    for (const row of budgetLines ?? []) {
      const list = linesByClient.get(row.client_id as string) ?? [];
      list.push({
        id: "", serviceKey: row.service_key as string, label: row.label as string,
        billing: row.billing as BudgetLine["billing"],
        unitPriceCents: row.unit_price_cents as number,
        quantity: Number(row.quantity),
        months: row.months as number | null,
        performedOn: row.performed_on as string,
        billedDirectly: Boolean(row.billed_directly),
      });
      linesByClient.set(row.client_id as string, list);
    }

    budgetIssues = producible.filter((client) => {
      const budget = budgetByClient.get(client.id);
      const summary = budgetSummary({
        billingMode: (budget?.billing_mode ?? "comptant") as BillingMode,
        annualBudgetCents: budget?.budget_cents ?? 0,
        lines: linesByClient.get(client.id) ?? [],
        ...clientFormula(client),
        // Un RIB manquant se compte comme un dossier à régulariser.
        ribOnFile: Boolean(budget?.rib_storage_path),
        today: civilToday(),
      });
      // Sans date de début, rien n'est décompté : le dossier est à l'aveugle.
      if (!client.contract_start_date) return true;
      if (pendingShootings.has(client.id)) return true;
      return summary.alerts.some((alert) => alert.level === "critique" || alert.level === "attention");
    }).length;
  }

  const metrics = await metricsPromise;
  const tickets = ticketsResult.data ?? [];
  const sheets = sheetsResult.data ?? [];
  const publications = publicationsResult.data ?? [];
  const published = publications.filter((item) => item.published_at).length;
  /*
   * « Nouveaux retours » compte ce qui porte sur un contenu de la semaine. Une
   * envie pour la semaine suivante, un devis, une date de shooting ne
   * corrigent rien : les y mêler aurait fait dire au compteur l'inverse de son
   * libellé, avec un volume d'envies supérieur à celui des retours.
   */
  const newTickets = tickets.filter(
    (ticket) => ticket.status === "new" && !isServiceRequest(ticket.ticket_type),
  );
  /*
   * La file garde tout, mais dans l'ordre de l'urgence réelle : une correction
   * attend aujourd'hui, une envie attend la fiche suivante. Sans ce tri, une
   * semaine riche en envies aurait repoussé les corrections hors des quatre
   * lignes affichées. Le tri est stable : à nature égale, l'ordre d'arrivée
   * est conservé.
   */
  const ticketQueue = [...tickets].sort(
    (a, b) => Number(isServiceRequest(a.ticket_type)) - Number(isServiceRequest(b.ticket_type)),
  );
  const urgent = tickets.filter((ticket) => ticket.priority === "urgent" || ticket.priority === "high");
  const production = tickets.filter((ticket) => requiresProduction(ticket.ticket_type));
  const toResend = sheets.filter((sheet) => sheet.status === "new_version_to_send");
  /*
   * En attente de validation : la balle est dans le camp du client. Une fiche
   * en cours de correction chez nous n'attend pas le client, elle nous attend.
   *
   * Deux semaines seulement : celle en cours et la suivante. Une validation
   * jamais venue sur une semaine déjà publiée n'appelle plus rien — la relancer
   * ne rattrape pas des publications passées — et ces fiches encombraient une
   * liste qui doit tenir d'un coup d'œil. Elles restent consultables dans le
   * planning, onglet « Passé ».
   */
  const awaitingClient = sheets.filter((sheet) => {
    if (!["sent_to_client", "partially_approved", "awaiting_revalidation"].includes(sheet.status)) return false;
    if (!sheet.period_start || !sheet.period_end) return true;
    const bucket = planningBucketForPeriod(sheet.period_start as string, sheet.period_end as string);
    return bucket === "current" || bucket === "next";
  });
  /**
   * Dernier message parti sur une fiche.
   *
   * Un `reminder` est une relance à proprement parler ; les autres envois — la
   * première mise à disposition, une nouvelle version — n'en sont pas, mais
   * disent tout de même depuis quand le client n'a pas eu de nos nouvelles.
   * Les deux sont donc distingués à l'affichage.
   */
  const lastContact = (sheet: { client_message_dispatches?: unknown }) => {
    const dispatches = (sheet.client_message_dispatches ?? []) as { template_type: string; sent_at: string }[];
    if (dispatches.length === 0) return null;
    const reminders = dispatches.filter((d) => d.template_type === "reminder");
    const source = reminders.length > 0 ? reminders : dispatches;
    const latest = source.reduce((a, b) => (a.sent_at > b.sent_at ? a : b));
    return { at: latest.sent_at, relance: reminders.length > 0 };
  };

  /**
   * Retard qui appelle une relance aujourd'hui.
   *
   * Seule la semaine en cours est mise en avant. Une fiche de la semaine passée
   * dont l'échéance est dépassée l'est irrémédiablement — ses publications sont
   * derrière nous — et la signaler en rouge noyait les retards sur lesquels on
   * peut encore agir. L'information reste affichée, sans l'alerte.
   */
  const sheetOverdue = (sheet: {
    period_start?: string | null;
    period_end?: string | null;
    validation_deadline_at?: string | null;
  }) => isActionableOverdue({
    dueAt: sheet.validation_deadline_at,
    periodStart: sheet.period_start,
    periodEnd: sheet.period_end,
  });

  const overdueSheets = awaitingClient.filter(sheetOverdue).length;

  /*
   * Plafond de la liste : la page ne doit jamais s'allonger.
   *
   * Huit tient exactement dans les deux colonnes, sur quatre rangées. Les
   * fiches arrivent triées par échéance : ce sont donc les plus urgentes qui
   * restent, et le lien mène au planning pour les autres.
   */
  const AWAITING_SHOWN = 8;
  const awaitingShown = awaitingClient.slice(0, AWAITING_SHOWN);
  const awaitingHidden = awaitingClient.length - awaitingShown.length;
  /*
   * « 18 août à 14 h 32 » : l'année n'apporte rien sur une ligne serrée, mais
   * l'heure si. Deux relances le même jour se distinguent, et on voit si celle
   * du matin laisse encore la journée au client avant d'en envoyer une autre.
   */
  const dayTime = new Intl.DateTimeFormat("fr-FR", {
    day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris",
  });
  const greetingDate = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Paris" }).format(new Date());
  const publicationProgress = publications.length ? Math.round((published / publications.length) * 100) : 100;

  /*
   * Les encarts du haut.
   *
   * Un encart n'a de bouton que s'il a quelque chose à montrer : la barre dit
   * donc, à elle seule, ce qui attend aujourd'hui. Le compteur est celui que
   * l'encart affiche lui-même — le recalculer ici ferait deux comptes d'une
   * même chose, et c'est le bouton, celui qu'on lit sans ouvrir, qui finirait
   * par mentir.
   */
  const eventsWaiting = eventAlerts.reduce(
    (total, row) =>
      total + row.clients.filter((client) => client.copiedOn === null && client.dismissedOn === null).length,
    0,
  );
  const lateReports = trackingReportRows.filter((row) => row.overdue).length;
  const panels: DashboardPanel[] = [
    {
      key: "sante",
      label: "Santé de l’agence",
      icon: "chart",
      badge: metrics.health.score === null ? "non notée" : `${metrics.health.score} %`,
      /*
       * Le seul chiffre de la barre qui se lit comme une note : il prend donc
       * la couleur de son niveau, et le barème est celui de `health-score.ts`,
       * le même qu'Indicateurs. Recomposer un seuil ici ferait dire à l'accueil
       * « à surveiller » là où l'autre écran dirait « en alerte ».
       */
      tone: HEALTH_PANEL_TONE[healthTone(metrics.health.score)],
      content: <AgencyHealth metrics={metrics}/>,
    },
  ];
  if (weeklyAdvice) {
    panels.push({
      key: "conseils",
      label: "Conseils de la semaine",
      icon: "spark",
      badge: weeklyAdvice.advices.length > 0 ? `${weeklyAdvice.advices.length}` : null,
      tone: weeklyAdvice.seen ? "calm" : "alert",
      content: <WeeklyAdviceCard advice={weeklyAdvice}/>,
    });
  } else if (profile?.role === "super_admin") {
    panels.push({
      key: "conseils",
      label: "Conseils de la semaine",
      icon: "spark",
      badge: "à calculer",
      tone: "calm",
      content: <WeeklyAdviceCompute/>,
    });
  }
  if (trackingReportRows.length > 0) {
    panels.push({
      key: "comptes-rendus",
      label: "Comptes rendus",
      icon: "layers",
      badge: `${trackingReportRows.length}`,
      tone: lateReports > 0 ? "alert" : "calm",
      content: <TrackingReportReminders rows={trackingReportRows}/>,
    });
  }
  if (shootingRows.length > 0) {
    panels.push({
      key: "shootings",
      label: "Shootings à planifier",
      icon: "camera",
      badge: `${shootingRows.length}`,
      tone: "alert",
      content: <ShootingReminders rows={shootingRows}/>,
    });
  }
  if (monthlyPointRows.length > 0) {
    panels.push({
      key: "point-mensuel",
      label: "Point mensuel",
      icon: "message",
      badge: `${monthlyPointRows.length}`,
      tone: "alert",
      content: <MonthlyPointAlerts rows={monthlyPointRows}/>,
    });
  }
  if (eventAlerts.length > 0) {
    panels.push({
      key: "evenements",
      label: "Événements à préparer",
      icon: "calendar",
      // Le chiffre seul : le nom de la tuile dit déjà ce qu'on compte.
      badge: eventsWaiting > 0 ? `${eventsWaiting}` : "à jour",
      tone: eventsWaiting > 0 ? "alert" : "calm",
      content: <EditorialEventAlerts rows={eventAlerts} canPropose={profile?.role !== "commercial"}/>,
    });
  }

  /*
   * Les tuiles qui mènent à un écran plutôt qu'à un encart.
   *
   * Ce sont les chiffres qui décident de la semaine — une fiche qu'un client
   * n'a pas validée, un retour sans réponse, une publication qui n'est pas
   * sortie — et ils vivaient uniquement dans le bandeau, qui ne suit pas le
   * défilement. La barre, elle, colle en haut : le chiffre reste sous l'œil
   * quand on est descendu au milieu de la liste des fiches.
   *
   * Aucun d'eux n'ouvre de panneau : on ne traite pas une validation dans un
   * tiroir, on va sur la fiche.
   */
  panels.push(
    {
      key: "validations",
      label: "Validations en attente",
      icon: "check",
      badge: `${awaitingClient.length}`,
      tone: awaitingClient.length > 0 ? "alert" : "good",
      href: "#validations",
    },
    {
      key: "a-renvoyer",
      label: "Fiches à renvoyer",
      icon: "clock",
      badge: `${toResend.length}`,
      tone: toResend.length > 0 ? "alert" : "good",
      href: "/fiches",
    },
    {
      key: "a-preparer",
      label: "Fiches à préparer",
      icon: "layers",
      badge: `${toPrepare}`,
      tone: "calm",
      href: "/fiches?tab=next",
    },
    {
      key: "nouveaux-retours",
      label: "Nouveaux retours",
      icon: "message",
      badge: `${newTickets.length}`,
      tone: newTickets.length > 0 ? "alert" : "good",
      href: "/retours",
    },
    {
      key: "tickets-prioritaires",
      label: "Tickets prioritaires",
      icon: "warning",
      badge: `${urgent.length}`,
      tone: urgent.length > 0 ? "alert" : "good",
      href: "/retours",
    },
    {
      key: "corrections",
      label: "Corrections production",
      icon: "layers",
      badge: `${production.length}`,
      tone: "calm",
      href: "/production",
    },
    {
      /*
       * Deux nombres plutôt qu'un : « 6 » seul ne dit pas s'il en reste trois
       * ou aucune. C'est la seule tuile dont le compteur est une fraction, et
       * c'est voulu — une publication manquée se compte sur la journée.
       */
      key: "publications",
      label: "Publications du jour",
      icon: "send",
      badge: `${published}/${publications.length}`,
      tone: publications.length > 0 && published < publications.length ? "warn" : "good",
      href: "/publications",
    },
  );

  return (
    <div className="dashboard-page">
      {/*
        La barre des encarts, avant tout le reste : c'est d'ici qu'on ouvre la
        santé, les conseils, les shootings et les événements, depuis n'importe
        quel point de la page. Sur téléphone, ces encarts passaient sous le
        reste et ne s'atteignaient qu'au bout d'un long défilement.
      */}
      <DashboardPanels panels={panels}/>

      {/*
        En-tête et indicateurs réunis.
        Ils occupaient deux blocs empilés — un bandeau de bienvenue, puis quatre
        grandes cartes — soit près de la moitié de l'écran avant d'arriver à ce
        qui demande une action. Les huit chiffres tiennent dans le bandeau, et
        chacun mène à l'écran correspondant : un compteur qu'on ne peut pas
        ouvrir n'est qu'une décoration.
      */}
      <section className="dashboard-hero relative overflow-hidden rounded-[26px] bg-gradient-to-br from-[#157bc3] via-[#1166a8] to-[#0b4f88] p-5 text-white shadow-[0_22px_52px_rgba(11,79,136,.20)] sm:p-6">
        <span aria-hidden="true" className="absolute -right-16 -top-24 h-72 w-72 rounded-full bg-white/[.07]" />
        <span aria-hidden="true" className="absolute -bottom-32 left-16 h-64 w-64 rounded-full bg-[#6bc1ff]/10" />
        <div className="relative flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-[clamp(1.3rem,2vw,1.7rem)] font-semibold leading-tight tracking-[-.03em]">
              Bonjour {profile?.full_name?.split(" ")[0]}
            </h1>
            <p className="mt-0.5 text-xs capitalize text-white/65">{greetingDate}</p>
          </div>
          <Link href="/fiches" className="btn w-fit shrink-0 border border-white/20 bg-white/10 text-white shadow-none backdrop-blur-sm hover:bg-white/20"><Icon name="calendar" className="h-4 w-4"/>Ouvrir le planning</Link>
        </div>

        {/*
            Huit chiffres : deux rangées de quatre sur un écran courant, une
            seule sur un grand. Les laisser à quatre colonnes aurait étiré huit
            cartes démesurées plutôt que d'en montrer davantage d'un coup.
          */}
        <div className="dashboard-hero-metrics relative mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-cols-8">
          <HeroMetric icon="check" label="Validations en attente" value={awaitingClient.length} href="#validations" tone={awaitingClient.length ? "alert" : "calm"} />
          <HeroMetric icon="clock" label="Fiches à renvoyer" value={toResend.length} href="/fiches" tone={toResend.length ? "alert" : "calm"} />
          <HeroMetric icon="message" label="Nouveaux retours" value={newTickets.length} href="/retours" tone={newTickets.length ? "alert" : "calm"} />
          <HeroMetric icon="layers" label="Fiches à préparer" value={toPrepare} href="/fiches?tab=next" />
          <HeroMetric icon="layers" label="Corrections production" value={production.length} href="/production" />
          <HeroMetric icon="send" label="Publications du jour" value={`${published}/${publications.length}`} href="/publications" detail={`${publicationProgress} %`} />
          {isAdmin
            ? <HeroMetric icon="euro" label="Budgets à régulariser" value={budgetIssues} href="/budget" tone={budgetIssues ? "alert" : "calm"} />
            : <HeroMetric icon="warning" label="Tickets prioritaires" value={urgent.length} href="/retours" tone={urgent.length ? "alert" : "calm"} />}
          <HeroMetric icon="users" label="Clients en gestion" value={producible.length} href="/clients" />
        </div>
      </section>

      {/*
        Validations en attente, juste sous l'en-tête.
        C'est le seul bloc d'où part une action vers le client — relancer — et
        il était relégué en bas de la colonne de droite, sous les shootings.
      */}
      <section className="section-card" id="validations">
        <div className="section-card-header">
          <div>
            <p className="eyebrow">Validation · semaine en cours et suivante</p>
            <h2 className="mt-1 font-semibold">Fiches en attente de validation client</h2>
          </div>
          <div className="flex items-center gap-2">
            {overdueSheets > 0 && <span className="badge bg-state-changes/10 text-state-changes-ink">{overdueSheets} en retard cette semaine</span>}
            <span className="badge bg-[#e8f2ff] text-[#0b5e9f]">{awaitingClient.length}</span>
            <Link href="/fiches" className="text-xs font-semibold text-[#0b63ad] hover:text-[#07487f]">Tout voir →</Link>
          </div>
        </div>
        {awaitingClient.length === 0 ? (
          <p className="px-5 py-6 text-center text-sm text-ink-faint">Aucune validation en attente.</p>
        ) : (
          /*
            Deux colonnes sur grand écran : sept fiches sur une seule colonne
            repoussaient le reste hors de l'écran. « Relancer » ouvre la fiche
            avec le message de rappel déjà prêt.
          */
          <ul className="grid divide-y divide-line xl:grid-cols-2 xl:divide-x 2xl:grid-cols-3">
            {awaitingShown.map((sheet) => {
              const client = sheet.clients as unknown as { name: string } | null;
              const deadline = sheet.validation_deadline_at ? deadlineState(new Date(sheet.validation_deadline_at)) : null;
              const contact = lastContact(sheet);
              // Rouge seulement là où la relance peut encore changer quelque chose.
              const urgent = sheetOverdue(sheet);
              return <li key={sheet.id} className="flex items-center gap-2 px-5 py-3 transition-colors hover:bg-[#f7fafe]">
                <Link href={`/fiches/${sheet.id}`} className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-3">
                    <strong className="truncate text-sm">{client?.name ?? "Client"}</strong>
                    <span className={`shrink-0 text-[11px] font-semibold ${urgent ? "text-state-changes-ink" : "text-ink-faint"}`}>{deadline?.label ?? `S${sheet.iso_week}`}</span>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-ink-faint">
                    Semaine {sheet.iso_week} · {sheetStatusLabel(sheet.status)}
                    {/*
                      Depuis quand le client n'a pas eu de nos nouvelles : sans
                      cette date, on relance à l'aveugle, parfois deux fois en
                      deux jours.
                    */}
                    {contact
                      ? ` · ${contact.relance ? "relancée" : "envoyée"} le ${dayTime.format(new Date(contact.at)).replace(", ", " à ").replace(":", " h ")}`
                      : " · jamais envoyée"}
                  </p>
                </Link>
                <Link
                  href={`/fiches/${sheet.id}?relance=1`}
                  className={`shrink-0 rounded-lg px-2.5 py-1.5 text-xs font-semibold ${urgent ? "bg-state-changes/10 text-state-changes-ink hover:bg-state-changes/20" : "bg-[#e8f2ff] text-[#0b5e9f] hover:bg-[#d8e9ff]"}`}
                >
                  Relancer
                </Link>
              </li>;
            })}
          </ul>
        )}
        {awaitingHidden > 0 && (
          <Link
            href="/fiches"
            className="block border-t border-line px-5 py-2.5 text-center text-xs font-semibold text-[#0b63ad] hover:bg-[#f7fafe]"
          >
            {awaitingHidden} autre{awaitingHidden > 1 ? "s" : ""} fiche{awaitingHidden > 1 ? "s" : ""} en attente — voir le planning →
          </Link>
        )}
      </section>

      <div className="dashboard-bottom grid gap-4">
        <section className="section-card">
          <div className="section-card-header">
            <div><p className="eyebrow">File d’intervention</p><h2 className="mt-1 font-semibold">Retours clients à traiter</h2></div>
            <Link href="/retours" className="text-xs font-semibold text-[#0b63ad] hover:text-[#07487f]">Tout voir →</Link>
          </div>
          {tickets.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-5 py-5 text-center"><span className="empty-state-icon"><Icon name="check" className="h-5 w-5"/></span><strong className="mt-2 text-sm">Tout est à jour</strong><p className="mt-1 text-xs text-ink-faint">Aucun retour client ne demande votre attention.</p></div>
          ) : (
            <ul className="divide-y divide-line">
              {ticketQueue.slice(0, 4).map((ticket) => {
                const client = ticket.clients as unknown as { name: string } | null;
                return <li key={ticket.id}><Link href={`/retours/${ticket.id}`} className="group grid gap-2 px-5 py-3 transition-colors hover:bg-[#f7fafe] sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                  <div className="flex min-w-0 items-center gap-3"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#e8f2ff] text-xs font-bold text-[#0b4f88]">{(client?.name ?? "CL").slice(0,2).toUpperCase()}</span><div className="min-w-0"><strong className="block truncate text-sm">{client?.name ?? "Client"}</strong><p className="mt-0.5 truncate text-xs text-ink-faint">{getTicketTypeDefinition(ticket.ticket_type).label} · {ticket.ticket_number}</p></div></div>
                  <div className="flex items-center gap-2 pl-[48px] sm:pl-0">{/*
                    Une priorité haute ou urgente pulse : dans une file où toutes
                    les lignes se ressemblent, celle qui presse doit se voir sans
                    qu'on lise chaque étiquette.
                  */}
                  {ticket.priority !== "normal" && (
                    <span className={`badge bg-state-changes/10 text-state-changes-ink ${
                      ticket.priority === "high" || ticket.priority === "urgent" ? "alert-pulse" : ""
                    }`}>
                      {ticketPriorityLabel(ticket.priority)}
                    </span>
                  )}<span className="badge bg-canvas text-ink-soft">{ticketStatusLabel(ticket.status)}</span><Icon name="arrow" className="h-4 w-4 text-ink-faint transition-transform group-hover:translate-x-0.5"/></div>
                </Link></li>;
              })}
            </ul>
          )}
        </section>

        {/*
          Ces encarts — santé, conseils, comptes rendus, shootings, événements —
          sont désormais derrière les boutons de la barre du haut, et n'existent
          qu'une fois, dans leur panneau. Les laisser aussi ici aurait dupliqué
          les identifiants de leurs champs.
        */}
      </div>
    </div>
  );
}

/**
 * Santé de l'agence, en encart.
 *
 * Le score ne vivait que dans Indicateurs : on ne le voyait qu'en allant le
 * chercher, donc rarement. L'accueil en montre l'essentiel — la note, ses
 * trois piliers et le geste qui rapporte le plus — et renvoie au détail pour
 * le reste. Rien n'est recalculé ici : chaque chiffre vient de
 * `readAgencyMetrics`, la lecture d'Indicateurs.
 */
function AgencyHealth({ metrics }: { metrics: AgencyMetrics }) {
  const { health } = metrics;
  const tone = healthTone(health.score);
  const next = topHealthAction(metrics.healthActions);

  return (
    <section className="section-card" aria-labelledby="agency-health-title">
      <div className="section-card-header">
        <div className="min-w-0">
          <p className="eyebrow">Score de santé · {metrics.periodLabel}</p>
          <h2 id="agency-health-title" className="mt-1 font-semibold">Santé de l’agence</h2>
        </div>
        {/* L'objectif prend la couleur du score : on sait d'un regard s'il est tenu. */}
        <span className={`badge shrink-0 insights-tone-${tone} bg-[var(--kpi-soft)] text-[var(--kpi-accent)]`}>
          Objectif {HEALTH_TARGET} %
        </span>
      </div>

      <div className="flex items-center gap-4 px-5 py-4">
        <ScoreRing value={health.score} label="santé" tone={tone} compact/>
        {/*
          Les piliers disent d'où vient la note. « non mesuré » plutôt qu'un
          zéro : une période sans commande interne n'est pas une agence lente.
        */}
        <ul className="min-w-0 flex-1 space-y-2.5">
          {health.pillars.map((pillar) => (
            <li key={pillar.key}>
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className="truncate text-ink-soft">{pillar.label}</span>
                <strong className={`shrink-0 ${pillar.percentage === null ? "font-medium text-ink-faint" : "text-ink"}`}>
                  {pillar.percentage === null ? "non mesuré" : `${pillar.percentage} %`}
                </strong>
              </div>
              <div className="progress-track mt-1 h-1.5" role="presentation">
                <span className="progress-fill" style={{ transform: `scaleX(${(pillar.percentage ?? 0) / 100})` }}/>
              </div>
            </li>
          ))}
        </ul>
      </div>

      {/*
        Un seul conseil, le plus payant. La liste complète est dans Indicateurs ;
        ici, une ligne suffit pour savoir par où commencer aujourd'hui.
      */}
      <div className="border-t border-line px-5 py-3">
        {health.score === null ? (
          <p className="text-xs text-ink-faint">Pas encore assez de données sur la période pour noter l’agence.</p>
        ) : next ? (
          <div className="min-w-0">
            <p className="text-[11px] text-ink-faint">Action la plus payante</p>
            <div className="mt-1 flex min-w-0 items-center gap-2">
              <span className="badge shrink-0 bg-[#e8f2ff] text-[#0b5e9f]">+{next.gain} pts</span>
              <strong className="min-w-0 truncate text-sm">{next.label}</strong>
            </div>
            <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-ink-soft">{next.advice}</p>
          </div>
        ) : (
          <p className="flex items-center gap-2 text-sm font-semibold">
            <Icon name="check" className="h-4 w-4 text-[#2bb981]"/>Objectif atteint
          </p>
        )}
      </div>

      <Link
        href="/indicateurs"
        className="block border-t border-line px-5 py-2.5 text-center text-xs font-semibold text-[#0b63ad] hover:bg-[#f7fafe]"
      >
        Voir le détail →
      </Link>
    </section>
  );
}

/**
 * Chiffre du bandeau, cliquable.
 *
 * `tone="alert"` cercle le compteur quand il porte quelque chose à faire : sur
 * huit chiffres alignés, celui qui appelle une action doit se distinguer sans
 * qu'on lise les huit libellés.
 */
function HeroMetric({ icon, label, value, href, detail, tone = "plain" }: {
  icon: string;
  label: string;
  value: number | string;
  href: string;
  detail?: string;
  tone?: "plain" | "alert" | "calm";
}) {
  return (
    <Link
      href={href}
      className={`flex items-center gap-2.5 rounded-2xl border p-3 backdrop-blur-sm transition-colors hover:bg-white/[.16] ${
        tone === "alert" ? "border-white/40 bg-white/[.16]" : "border-white/15 bg-white/[.09]"
      }`}
    >
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-white/15"><Icon name={icon} className="h-4 w-4"/></span>
      <div className="min-w-0">
        <p className="truncate text-[11px] text-white/65">{label}</p>
        <p className="mt-0.5 flex items-baseline gap-1.5">
          <span className="text-xl font-semibold tracking-[-.03em]">{value}</span>
          {detail && <span className="text-[10px] text-white/55">{detail}</span>}
        </p>
      </div>
    </Link>
  );
}
