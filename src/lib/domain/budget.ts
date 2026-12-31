/**
 * Budget client : consommation des prestations jusqu'à la fin de gestion.
 *
 * Un budget de financement n'est pas reportable. L'enjeu n'est donc pas de
 * rester sous le plafond, mais de le consommer **entièrement** avant la date
 * de fin — un reliquat est de l'argent perdu pour le client, et une prestation
 * non vendue pour l'agence. Les alertes servent les deux sens : trop vite, et
 * le budget s'épuise avant la fin ; trop lentement, et il en restera.
 *
 * Tout est calculé, rien n'est stocké : un total figé en base se désynchronise
 * dès qu'une ligne est ajoutée ou une date modifiée.
 */

import type { MonthlyCadence } from "./planning";
import { isTrackingService, trackingServiceDefinitions } from "./monthly-tracking";

/**
 * Qui paie quoi.
 *
 * - `comptant` : tout est facturé au client, il n'y a pas d'enveloppe.
 * - `financement` : tout est pris sur l'enveloppe accordée.
 * - `hybride` : la gestion mensuelle est facturée, les prestations ponctuelles
 *   — shootings, site, stratégie — passent sur l'enveloppe.
 *
 * Une seule règle sépare les trois : ce qui est récurrent et ce qui ne l'est
 * pas. Le drapeau `billedDirectly` reste l'exception ligne à ligne.
 */
export type BillingMode = "comptant" | "financement" | "hybride";

export const BILLING_MODE_LABELS: Record<BillingMode, string> = {
  comptant: "Comptant",
  financement: "Financement",
  hybride: "Hybride",
};
export type ServiceBilling = "ponctuel" | "mensuel";

export interface ServiceDefinition {
  key: string;
  label: string;
  /** Regroupement commercial, repris de la carte LYFTT. */
  category: "entree" | "plat" | "dessert" | "sur_mesure";
  billing: ServiceBilling;
  /** Prix unitaire en centimes, hors taxes. */
  unitPriceCents: number;
  /** Ce que couvre une unité, affiché à côté du prix. */
  unitLabel: string;
  description: string;
}

/*
 * Catalogue LYFTT. Les tarifs publics de la carte sont volontairement doublés :
 * ceux-ci sont les tarifs réels, soit la moitié.
 *
 * Les prix sont **recopiés** sur chaque ligne au moment de l'ajout. Une
 * révision tarifaire ne doit jamais réécrire une addition déjà établie.
 */
/**
 * Clé des prestations libres, hors carte.
 *
 * Une ligne portant cette clé tient son libellé et son prix de la saisie, pas
 * du catalogue : c'est la seule du lot dont le tarif n'est pas prédéfini.
 */
export const CUSTOM_SERVICE_KEY = "sur_mesure";

export function isCustomService(serviceKey: string): boolean {
  return serviceKey === CUSTOM_SERVICE_KEY;
}

/**
 * Prestations dont le libellé et le prix viennent de la saisie, non du
 * catalogue : la ligne libre, et les produits de suivi mensuel.
 *
 * Prédicat distinct de `isCustomService`, et non son élargissement. Trois
 * comportements sont attachés à la *seule* ligne libre et doivent y rester :
 * le bouton « Client sans gestion RS », le choix « ponctuelle / récurrente »,
 * et la fréquence lue comme un nombre de fois dans l'année. Les élargir aurait
 * notamment rendu atteignable, depuis un produit de suivi, le passage en
 * prestation ponctuelle — qui retire de l'addition les mois de gestion d'un
 * client pourtant suivi.
 */
export function hasTypedPrice(serviceKey: string): boolean {
  return isCustomService(serviceKey) || isTrackingService(serviceKey) || serviceKey === CREATION_VISUEL_KEY;
}

/**
 * Prestation du catalogue dont seul le prix se saisit.
 *
 * Un visuel à l'unité n'a pas de tarif unique — une affiche n'est pas un menu
 * — mais il a un nom, et le redemander à chaque ajout ferait retaper
 * « Création de visuel » indéfiniment. Le libellé reste donc celui de la
 * carte, et se précise si on le souhaite.
 */
export const CREATION_VISUEL_KEY = "creation_visuel";

/** Le libellé vient-il de la saisie, et non du catalogue ? */
export function requiresTypedLabel(serviceKey: string): boolean {
  return isCustomService(serviceKey) || isTrackingService(serviceKey);
}

export const SERVICE_CATALOGUE: readonly ServiceDefinition[] = [
  {
    key: "strategie",
    label: "Stratégie de communication",
    category: "entree",
    billing: "ponctuel",
    unitPriceCents: 150_000,
    unitLabel: "la prestation",
    description: "Réflexion globale, positionnement, recommandations.",
  },
  {
    key: "shooting_express",
    label: "Shooting express",
    category: "entree",
    billing: "ponctuel",
    unitPriceCents: 22_500,
    unitLabel: "le shooting",
    description: "Format court, sur un point précis.",
  },
  {
    key: "shooting_demi",
    label: "Shooting ½ journée",
    category: "entree",
    billing: "ponctuel",
    unitPriceCents: 45_000,
    unitLabel: "le shooting",
    description: "Une demi-journée de prises de vue.",
  },
  {
    key: "shooting_jour",
    label: "Shooting 1 journée",
    category: "entree",
    billing: "ponctuel",
    unitPriceCents: 85_000,
    unitLabel: "le shooting",
    description: "Journée complète de prises de vue.",
  },
  {
    key: "site_one_page",
    label: "Site web one page",
    category: "entree",
    billing: "ponctuel",
    unitPriceCents: 125_000,
    unitLabel: "le site",
    description: "Site une page clé en main.",
  },
  {
    /*
     * Visuel vendu à l'unité, hors production hebdomadaire : une affiche, un
     * menu, une annonce. Tarif libre : la charge n'a rien de commun d'un
     * visuel à l'autre, et un tarif de carte se serait figé sur la ligne sans
     * qu'on puisse le corriger.
     */
    key: CREATION_VISUEL_KEY,
    label: "Création de visuel",
    category: "entree",
    billing: "ponctuel",
    // Prix saisi à l'ajout : ce zéro n'est qu'un défaut de formulaire.
    unitPriceCents: 0,
    unitLabel: "le visuel",
    description: "Visuel à l'unité : affiche, menu, annonce. Prix libre, à fixer à l'ajout.",
  },
  {
    key: "accompagnement",
    label: "Accompagnement stratégique personnalisé",
    category: "entree",
    billing: "ponctuel",
    unitPriceCents: 5_000,
    unitLabel: "la séance",
    description: "1 h en visio pour affiner la stratégie.",
  },

  {
    key: "post_photo",
    label: "Post photo",
    category: "plat",
    billing: "mensuel",
    unitPriceCents: 8_000,
    unitLabel: "par photo / semaine",
    description: "Tri, retouche, texte et hashtags.",
  },
  {
    key: "visuel",
    label: "Visuel",
    category: "plat",
    billing: "mensuel",
    unitPriceCents: 15_000,
    unitLabel: "par visuel / semaine",
    description: "Design, colorimétrie, légendes.",
  },
  {
    key: "video",
    label: "Vidéo / Reel",
    category: "plat",
    billing: "mensuel",
    unitPriceCents: 22_000,
    unitLabel: "par vidéo / semaine",
    description: "Montage, texte et hashtags.",
  },
  {
    key: "story",
    label: "Story",
    category: "plat",
    billing: "mensuel",
    unitPriceCents: 2_500,
    unitLabel: "par story / semaine",
    description: "Photo ou visuel, retouche rapide et appel à l'action.",
  },

  {
    key: "community",
    label: "Gestion de la communauté",
    category: "dessert",
    billing: "mensuel",
    unitPriceCents: 10_000,
    unitLabel: "par mois",
    description: "Messages, avis Google, republications.",
  },
  {
    key: "influenceurs",
    label: "Influenceurs",
    category: "dessert",
    billing: "mensuel",
    unitPriceCents: 15_000,
    unitLabel: "par mois",
    description: "Identification, négociation, suivi, analyse.",
  },
  {
    key: "reseau_supplementaire",
    label: "Réseau social supplémentaire",
    category: "dessert",
    billing: "mensuel",
    unitPriceCents: 4_000,
    unitLabel: "par réseau / mois",
    description: "Instagram est géré par défaut.",
  },
  {
    key: "maj_site",
    label: "Mise à jour du site web",
    category: "dessert",
    billing: "mensuel",
    unitPriceCents: 5_000,
    unitLabel: "par mois",
    description: "Texte, photo, maintenance.",
  },
  {
    key: "google_business",
    label: "Google My Business",
    category: "dessert",
    billing: "mensuel",
    unitPriceCents: 8_000,
    unitLabel: "par mois",
    description: "Articles, photos, réponses aux avis.",
  },
  /*
   * Produits de suivi mensuel, déclarés une fois pour toutes dans
   * `monthly-tracking` : catalogue, plafond de fréquence, tâche, historique et
   * invitations en découlent. Un troisième produit de la famille ne coûte
   * qu'une déclaration là-bas, et apparaît ici sans un mot de plus.
   */
  ...trackingServiceDefinitions(),
  /*
   * Ligne libre : tout ce que la carte ne prévoit pas.
   *
   * Contrairement aux autres entrées, son libellé et son prix ne sont pas
   * recopiés du catalogue mais saisis à l'ajout — le tarif nul ci-dessous
   * n'est qu'un défaut de formulaire, jamais un prix appliqué. La quantité s'y
   * lit comme une **fréquence sur l'année** : une prestation à 250 € revenant
   * quatre fois dans l'année pèse 1 000 € sur l'addition, ce que le calcul
   * existant produit déjà sans rien changer.
   */
  {
    key: CUSTOM_SERVICE_KEY,
    label: "Prestation sur mesure",
    category: "sur_mesure",
    billing: "ponctuel",
    unitPriceCents: 0,
    unitLabel: "fois par an",
    description: "Décrivez la prestation, fixez son prix et sa fréquence sur l'année.",
  },
];

export const CATEGORY_LABELS: Record<ServiceDefinition["category"], string> = {
  entree: "Prestations ponctuelles",
  plat: "Production hebdomadaire",
  dessert: "Accompagnement mensuel",
  sur_mesure: "Sur mesure",
};

export function findService(key: string): ServiceDefinition | undefined {
  return SERVICE_CATALOGUE.find((service) => service.key === key);
}

/**
 * Clé des lignes de production mensuelle.
 *
 * Ces lignes ne sont pas choisies dans le catalogue : elles sont inscrites
 * automatiquement dès qu'un mois de gestion est écoulé, au tarif du rythme
 * vendu à ce moment-là. Une fois posées, elles ne bougent plus — un
 * changement de formule ne réécrit pas les mois déjà facturés.
 */
export const MANAGEMENT_MONTH_KEY = "production_mensuelle";

export interface BudgetLine {
  id: string;
  serviceKey: string;
  label: string;
  billing: ServiceBilling;
  unitPriceCents: number;
  quantity: number;
  /** Nombre de mois d'engagement, pour une prestation mensuelle. */
  months: number | null;
  /** Date du shooting, ou date de mise à jour de la formule. */
  performedOn: string;
  /**
   * Prestation facturée au client plutôt que prise sur son enveloppe.
   *
   * Un organisme de financement peut refuser une prestation ; elle est alors
   * facturée directement. Elle ne consomme donc pas le budget, et rejoint le
   * circuit de facturation. Soit l'un, soit l'autre — jamais les deux.
   */
  billedDirectly?: boolean;
}

/** Montant d'une ligne. Une prestation mensuelle court sur son engagement. */
export function lineTotalCents(line: BudgetLine): number {
  const months = line.billing === "mensuel" ? Math.max(1, line.months ?? 1) : 1;
  return Math.round(line.unitPriceCents * line.quantity * months);
}

export function totalCents(lines: BudgetLine[]): number {
  return lines.reduce((total, line) => total + lineTotalCents(line), 0);
}

export function isManagementMonth(line: BudgetLine): boolean {
  return line.serviceKey === MANAGEMENT_MONTH_KEY;
}

/**
 * Prestation récurrente, réglée mois après mois.
 *
 * Les mois de gestion, et les mois des produits de suivi mensuel. C'est la
 * ligne de partage de l'hybride : le récurrent se facture au client, le
 * ponctuel part sur l'enveloppe. Un produit de suivi vendu 300 € par mois est
 * un abonnement, pas une prestation prise sur une enveloppe annuelle — et sans
 * cette lecture il aurait consommé l'enveloppe *sans* être facturé, ce qui
 * revenait à l'offrir.
 *
 * Aucune ligne existante ne porte ces clés : le comportement des dossiers en
 * cours est inchangé.
 */
export function isRecurringMonthly(line: BudgetLine): boolean {
  return isManagementMonth(line) || isTrackingService(line.serviceKey);
}

/** Lignes imputées sur l'enveloppe de financement. */
export function envelopeLines(lines: BudgetLine[], mode: BillingMode): BudgetLine[] {
  if (mode === "comptant") return [];
  const charged = lines.filter((line) => !line.billedDirectly);
  // En hybride, le récurrent est facturé : il ne touche pas l'enveloppe.
  return mode === "hybride" ? charged.filter((line) => !isRecurringMonthly(line)) : charged;
}

/**
 * Lignes à facturer.
 *
 * Au comptant, tout se facture — y compris la gestion mensuelle des réseaux,
 * qui est précisément la prestation récurrente à facturer chaque mois. En
 * financement, seules les prestations refusées par l'organisme le sont ; le
 * reste est pris sur l'enveloppe.
 */
export function billableLines(lines: BudgetLine[], mode: BillingMode): BudgetLine[] {
  /*
   * Une date du forfait à zéro euro est déjà payée dans la gestion mensuelle :
   * il n'y a rien à facturer. La laisser passer ouvrait un dossier « à faire »
   * pour chaque date calée d'avance, jusqu'à un an plus tard — et marquer l'un
   * d'eux « faite » verrouillait le mois, dont la gestion n'était alors jamais
   * inscrite. Vendue en plus, elle porte le tarif du catalogue et se facture.
   *
   * Seule la clé du forfait est écartée : c'est aussi la seule que la
   * suppression d'une facture ignore, et un shooting du catalogue tranché
   * « compris » reste lisible sur l'addition, comme avant.
   */
  const invoiceable = lines.filter((line) =>
    !(line.serviceKey === SHOOTING_FORFAIT_KEY && line.unitPriceCents === 0));
  if (mode === "comptant") return invoiceable;
  // En hybride, le récurrent se facture et le ponctuel part sur l'enveloppe.
  if (mode === "hybride") {
    return invoiceable.filter((line) => isRecurringMonthly(line) || line.billedDirectly);
  }
  return invoiceable.filter((line) => line.billedDirectly);
}

function addDays(date: string, days: number): string {
  const result = new Date(`${date}T00:00:00Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

/** Même jour, n mois plus tard. Un 31 tombe sur le dernier jour du mois visé. */
export function addMonths(date: string, months: number): string {
  const origin = new Date(`${date}T00:00:00Z`);
  const day = origin.getUTCDate();
  const shifted = new Date(Date.UTC(origin.getUTCFullYear(), origin.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, 0)).getUTCDate();
  shifted.setUTCDate(Math.min(day, lastDay));
  return shifted.toISOString().slice(0, 10);
}

/**
 * Part du mois restant à courir quand la gestion démarre.
 *
 * Le mois se découpe en quatre semaines de prestation. Une gestion qui
 * commence dans la deuxième semaine n'en couvre plus que trois : on ne
 * facture pas une semaine qui a déjà passé. Seul le premier mois est
 * concerné, les suivants étant entiers.
 */
export function monthStartFraction(date: string): number {
  const day = Number(date.slice(8, 10));
  if (!Number.isFinite(day) || day <= 7) return 1;
  if (day <= 14) return 0.75;
  if (day <= 21) return 0.5;
  return 0.25;
}

export interface ManagementMonth {
  /** Rang du mois de gestion, à partir de 1. */
  index: number;
  /** Jour où le mois est dû : c'est la date portée par la ligne. */
  dueOn: string;
  amountCents: number;
  /** Part du mois facturée : inférieure à 1 pour un démarrage en cours de mois. */
  fraction: number;
}

/** Premier jour du mois calendaire suivant celui d'une date. */
function firstOfNextMonth(date: string): string {
  const origin = new Date(`${date}T00:00:00Z`);
  return new Date(Date.UTC(origin.getUTCFullYear(), origin.getUTCMonth() + 1, 1))
    .toISOString().slice(0, 10);
}

/**
 * Mois de gestion dus à ce jour.
 *
 * La gestion se règle **d'avance et au début du mois calendaire**, pour tout le
 * monde : le 1er septembre ouvre septembre, quelle que soit la date à laquelle
 * le client a signé. Seul le premier mois fait exception — commencé en cours de
 * mois, il est facturé au prorata des semaines restantes, à la date de départ.
 *
 * Les mois couraient auparavant d'anniversaire à anniversaire : un client parti
 * le 21 juillet était facturé le 21 août, si bien que sa facture d'août
 * n'existait pas encore le 18. C'est le calendrier qui commande, pas la date de
 * signature.
 *
 * Le décompte s'arrête à la fin de gestion : un mois qui commencerait après
 * elle n'est jamais produit.
 */
export function dueManagementMonths(input: {
  contractStartDate: string | null;
  contractEndDate: string | null;
  monthlyCostCents: number;
  today: string;
  /*
   * Pause de gestion. Rien n'est produit pendant, donc rien n'est facturé :
   * l'application inscrivait le mois plein tarif, sur un écran budget qui
   * venait précisément de masquer le client.
   */
  pauseStartDate?: string | null;
  pauseEndDate?: string | null;
}): ManagementMonth[] {
  if (!input.contractStartDate || input.monthlyCostCents <= 0) return [];

  /*
   * Un mois tombe dans la pause si sa date d'échéance y tombe. La pause est
   * bornes incluses, comme partout ailleurs dans l'application — c'est déjà la
   * règle de `clientLifecycle`, et deux définitions de « en pause » finiraient
   * par se contredire.
   *
   * Une pause sans date de fin suspend indéfiniment : tant qu'on n'a pas dit
   * quand le client reprend, on ne lui facture rien.
   */
  const paused = (dueOn: string) => {
    if (!input.pauseStartDate || dueOn < input.pauseStartDate) return false;
    return !input.pauseEndDate || dueOn <= input.pauseEndDate;
  };

  const limit = input.contractEndDate && input.contractEndDate < input.today
    ? input.contractEndDate
    : input.today;

  const months: ManagementMonth[] = [];
  // Premier mois : entamé, donc au prorata, et daté du jour de départ.
  const firstFraction = monthStartFraction(input.contractStartDate);
  if (input.contractStartDate <= limit && !paused(input.contractStartDate)) {
    months.push({
      index: 1,
      dueOn: input.contractStartDate,
      fraction: firstFraction,
      amountCents: Math.round(input.monthlyCostCents * firstFraction),
    });
  }

  // Puis le 1er de chaque mois suivant, en entier.
  let dueOn = firstOfNextMonth(input.contractStartDate);
  // Une gestion de plusieurs années reste bornée : 120 mois suffisent.
  for (let index = 2; index <= 120; index += 1) {
    if (dueOn > limit) break;
    /*
     * Le rang du mois continue d'avancer pendant la pause : « mois 7 » reste
     * le septième mois de la relation, pas le septième mois facturé. Décaler
     * le compteur rendrait les libellés incomparables d'un client à l'autre.
     */
    if (!paused(dueOn)) {
      months.push({ index, dueOn, fraction: 1, amountCents: input.monthlyCostCents });
    }
    dueOn = firstOfNextMonth(dueOn);
  }
  return months;
}

/**
 * Forfait de base de la gestion des réseaux sociaux.
 *
 * Il couvre ce qui ne dépend pas du volume produit : pilotage du compte,
 * échanges, suivi. Toute gestion le porte, même sans publication vendue.
 */
export const BASE_MONTHLY_FEE_CENTS = 5_000;

/**
 * Coût mensuel qu'implique le rythme vendu au client.
 *
 * La fiche client exprime des volumes **mensuels** ; le catalogue, des prix
 * par unité **hebdomadaire**. Quatre semaines par mois, comme la répartition
 * du planning, pour que les deux écrans racontent la même chose. Le forfait
 * de base s'ajoute par-dessus.
 */
/**
 * Forfait de base d'un client, tel qu'il est rangé dans ses réglages.
 *
 * `null` quand rien n'est saisi : c'est le forfait ordinaire qui s'applique.
 * Une valeur négative ou illisible est traitée comme absente — mieux vaut le
 * tarif courant qu'un montant fantaisiste inscrit à l'addition.
 */
export function parseBaseFee(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return Math.round(value);
}

export function cadenceMonthlyCostCents(
  cadence: MonthlyCadence,
  shooting?: ShootingPlan | null,
  custom?: CustomMonthlyService | null,
  /*
   * Forfait de base négocié pour ce client.
   *
   * Il vaut 50 € pour tout le monde ; une exception se saisit sur la fiche
   * client plutôt que de se déduire du rythme. Une agence facture parfois une
   * demi-base à un petit compte : cela se décide, cela ne se calcule pas.
   */
  baseFeeCents?: number | null,
): number {
  const perWeek = (monthly: number | undefined) => Math.max(0, Number(monthly ?? 0)) / 4;
  const base = typeof baseFeeCents === "number" && Number.isFinite(baseFeeCents) && baseFeeCents >= 0
    ? Math.round(baseFeeCents)
    : BASE_MONTHLY_FEE_CENTS;
  return base + Math.round(
    perWeek(cadence.photo) * priceOf("post_photo")
    + perWeek(cadence.video) * priceOf("video")
    + perWeek(cadence.story) * priceOf("story")
    + perWeek(cadence.visual) * priceOf("visuel"),
  ) + shootingMonthlyCostCents(shooting ?? null)
    + Math.max(0, custom?.priceCents ?? 0);
}

/**
 * Prestation sur mesure vendue dans la formule mensuelle.
 *
 * La carte ne couvre que des prestations prévues ; ce qui est négocié en plus —
 * un post LinkedIn une semaine sur deux, une newsletter — n'avait pas de place
 * dans la formule et n'entrait donc ni dans le coût mensuel, ni dans les mois de
 * gestion inscrits à l'addition.
 *
 * Une seule par client, comme le forfait shooting : ce qui se cumule au-delà
 * relève des lignes ponctuelles de l'addition.
 */
export interface CustomMonthlyService {
  label: string;
  priceCents: number;
}

export function parseCustomMonthly(value: unknown): CustomMonthlyService | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as { label?: unknown; priceCents?: unknown };
  const label = typeof raw.label === "string" ? raw.label.trim() : "";
  const priceCents = Math.round(Number(raw.priceCents));
  // Sans nom, la ligne serait illisible sur une facture ; sans prix, elle ne
  // change rien. Dans les deux cas il n'y a pas de prestation à retenir.
  if (!label || !Number.isFinite(priceCents) || priceCents <= 0) return null;
  return { label, priceCents };
}

/**
 * Shooting vendu dans la formule : un shooting de X heures tous les N mois.
 *
 * Son prix est lissé sur la période — un shooting à 450 € tous les quatre mois
 * se paie 112,50 € par mois. Il entre ainsi dans le coût mensuel de la
 * gestion, donc dans l'enveloppe d'un financement, la facture d'un comptant
 * et la gestion facturée d'un hybride, sans traitement particulier.
 */
export interface ShootingPlan {
  /** Prestation du catalogue : express, demi-journée ou journée. */
  serviceKey: "shooting_express" | "shooting_demi" | "shooting_jour";
  /** Un shooting tous les N mois. */
  everyMonths: number;
}

export const SHOOTING_PLAN_SERVICES = [
  "shooting_express",
  "shooting_demi",
  "shooting_jour",
] as const;

/** Clé des lignes posées quand un shooting du forfait est réalisé. */
export const SHOOTING_FORFAIT_KEY = "shooting_forfait";

/**
 * Toute ligne qui atteste d'un shooting, quelle que soit sa provenance.
 *
 * Un shooting s'inscrit de deux façons : par le bouton « Date calée », qui pose
 * une ligne `shooting_forfait`, ou depuis l'écran budget, en choisissant la
 * prestation dans le catalogue. Le rappel ne regardait que la première, et
 * réclamait donc un shooting à des clients qui en avaient déjà eu trois —
 * inscrits, mais sous l'autre nom.
 */
export function isShootingLine(serviceKey: string): boolean {
  return serviceKey === SHOOTING_FORFAIT_KEY
    || (SHOOTING_PLAN_SERVICES as readonly string[]).includes(serviceKey);
}

/** Clés reconnues comme un shooting réalisé, pour les requêtes. */
export const SHOOTING_LINE_KEYS: readonly string[] = [
  SHOOTING_FORFAIT_KEY,
  ...SHOOTING_PLAN_SERVICES,
];

/**
 * Tarif catalogue d'une ligne de shooting.
 *
 * `shooting_forfait` n'est pas une prestation du catalogue : c'est la trace
 * d'une date calée, dont le tarif réel dépend du forfait vendu au client. Le
 * chercher au catalogue renvoyait `undefined`, donc zéro — et requalifier un
 * shooting en « vendu en plus » l'inscrivait à 0 €, en annonçant à l'écran
 * qu'il était facturé. Le forfait du client est donc indispensable ici.
 *
 * Renvoie `null` quand le prix ne peut pas être établi, pour que l'appelant
 * refuse plutôt que d'écrire un zéro qui passe pour une décision.
 */
export function shootingLinePriceCents(
  serviceKey: string,
  plan: ShootingPlan | null,
): number | null {
  if (!isShootingLine(serviceKey)) return null;

  const key = serviceKey === SHOOTING_FORFAIT_KEY ? plan?.serviceKey : serviceKey;
  if (!key) return null;

  const price = findService(key)?.unitPriceCents;
  return typeof price === "number" ? price : null;
}

export function shootingMonthlyCostCents(plan: ShootingPlan | null): number {
  if (!plan || !Number.isInteger(plan.everyMonths) || plan.everyMonths < 1) return 0;
  const price = findService(plan.serviceKey)?.unitPriceCents ?? 0;
  return Math.round(price / plan.everyMonths);
}

/**
 * Lecture d'un forfait shooting venu des réglages du client.
 *
 * Les réglages sont un texte JSON libre : une valeur incomplète ou fantaisiste
 * ne doit pas faire tomber un écran de budget. Tout ce qui n'est pas un forfait
 * exploitable devient l'absence de forfait.
 */
export function parseShootingPlan(value: unknown): ShootingPlan | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as { serviceKey?: unknown; everyMonths?: unknown };
  const serviceKey = SHOOTING_PLAN_SERVICES.find((key) => key === raw.serviceKey);
  const everyMonths = Number(raw.everyMonths);
  if (!serviceKey) return null;
  if (!Number.isInteger(everyMonths) || everyMonths < 1 || everyMonths > 24) return null;
  return { serviceKey, everyMonths };
}

/** Formulation du forfait, telle qu'elle a été vendue. */
export function shootingPlanSummary(plan: ShootingPlan): string {
  const label = findService(plan.serviceKey)?.label ?? "Shooting";
  const rhythm = plan.everyMonths === 1 ? "chaque mois" : `tous les ${plan.everyMonths} mois`;
  return `${label} ${rhythm}`;
}

/** Nombre de shootings que le forfait représente sur une année. */
export function shootingsPerYear(plan: ShootingPlan): number {
  if (plan.everyMonths < 1) return 0;
  return Math.round((12 / plan.everyMonths) * 10) / 10;
}

export interface ShootingSchedule {
  /** Date à laquelle le prochain shooting devrait avoir lieu. */
  dueOn: string;
  /** Un mois avant : le moment de le caler avec le client. */
  remindFrom: string;
  /** Le rappel est-il actif à la date donnée ? */
  remindNow: boolean;
  /** L'échéance est-elle dépassée sans shooting calé ? */
  overdue: boolean;
}

/**
 * Cycle de planification du shooting.
 *
 * Le prochain shooting se déduit du dernier réalisé — ou du début de gestion
 * s'il n'y en a pas encore eu — plus la période. Le rappel s'ouvre un mois
 * avant l'échéance : c'est le délai qu'il faut pour trouver une date avec le
 * client.
 */
export function shootingSchedule(input: {
  plan: ShootingPlan | null;
  lastDoneOn: string | null;
  contractStartDate: string | null;
  today: string;
}): ShootingSchedule | null {
  if (!input.plan) return null;
  const anchor = input.lastDoneOn ?? input.contractStartDate;
  if (!anchor) return null;

  const dueOn = addMonths(anchor, input.plan.everyMonths);
  /*
   * Un mois d'avance sur un forfait mensuel, c'est un rappel permanent : il
   * s'ouvrirait le jour même du shooting précédent. Le délai ne dépasse donc
   * jamais la moitié de la période.
   */
  const remindFrom = input.plan.everyMonths >= 2
    ? addMonths(dueOn, -1)
    : addDays(dueOn, -15);
  return {
    dueOn,
    remindFrom,
    remindNow: input.today >= remindFrom,
    overdue: input.today > dueOn,
  };
}

/**
 * Où en est le cycle du forfait : l'échéance, et la date calée qui y répond.
 *
 * Seule une date du cycle en cours compte comme calée. Une date posée d'avance
 * pour le cycle suivant — à la création du client, sur un an — ne couvre pas
 * celui-ci : si l'on annule la prochaine, la prendre pour elle ferait sauter un
 * shooting vendu sans que personne ne le voie.
 *
 * L'écran et les actions passent tous deux par ici : le tableau de bord montre
 * une date, et « Modifier » ou « Annuler » doivent agir sur celle-là.
 */
export function shootingCycle(input: {
  plan: ShootingPlan | null;
  /** Dates des shootings non annulés, dans n'importe quel ordre. */
  dates: readonly string[];
  contractStartDate: string | null;
  today: string;
}): { schedule: ShootingSchedule | null; plannedOn: string | null; followingOn: string | null } {
  const sorted = [...input.dates].sort();
  const lastDoneOn = [...sorted].reverse().find((date) => date <= input.today) ?? null;
  const upcoming = sorted.filter((date) => date > input.today);
  const schedule = shootingSchedule({
    plan: input.plan,
    lastDoneOn,
    contractStartDate: input.contractStartDate,
    today: input.today,
  });

  /*
   * Une date répond à l'échéance la plus proche. Au-delà d'une demi-période,
   * elle est plus près de l'échéance suivante : elle lui appartient, et celle
   * en cours reste à caler. Borner à une période entière laissait une date
   * posée d'avance couvrir deux cycles dès qu'on annulait la précédente.
   *
   * Une échéance dépassée se compte depuis aujourd'hui : une date calée en
   * retard répond encore au shooting en souffrance.
   */
  const next = upcoming[0] ?? null;
  const halfPeriodDays = input.plan ? Math.floor((input.plan.everyMonths * 30.44) / 2) : 0;
  const inCycle = next !== null && (schedule
    ? next < addDays(schedule.dueOn > input.today ? schedule.dueOn : input.today, halfPeriodDays)
    : true);
  const plannedOn = inCycle ? next : null;
  return {
    schedule,
    plannedOn,
    followingOn: plannedOn ? (upcoming[1] ?? null) : next,
  };
}

/** Horizon du calendrier proposé à la création : une année de gestion. */
export const SHOOTING_PLANNING_HORIZON_MONTHS = 12;
/** Plafond de dates inscrites d'un coup : un shooting mensuel sur deux ans. */
export const MAX_PLANNED_SHOOTINGS = 24;

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/**
 * Calendrier des shootings proposé dès la création du client.
 *
 * Le premier shooting se choisit ; les suivants tombent au rythme vendu, sur
 * un an. Chaque date se compte depuis la première et non depuis la précédente :
 * enchaîner les décalages ferait glisser un 31 vers le 28 pour de bon.
 */
export function proposeShootingDates(input: {
  plan: ShootingPlan | null;
  firstOn: string | null;
  horizonMonths?: number;
}): string[] {
  if (!input.plan || !input.firstOn || !isCalendarDate(input.firstOn)) return [];
  const every = input.plan.everyMonths;
  if (!Number.isInteger(every) || every < 1) return [];

  const end = addMonths(input.firstOn, input.horizonMonths ?? SHOOTING_PLANNING_HORIZON_MONTHS);
  const dates: string[] = [];
  for (let index = 0; dates.length < MAX_PLANNED_SHOOTINGS; index += 1) {
    const date = addMonths(input.firstOn, index * every);
    if (date >= end) break;
    dates.push(date);
  }
  return dates;
}

/**
 * Dates de shooting saisies à la création, telles qu'elles seront inscrites.
 *
 * Une date passée est refusée : au budget, un shooting daté d'hier se lit
 * comme réalisé, et ce n'est pas ce qu'on déclare en signant un client.
 */
export function plannedShootingDates(
  raw: readonly unknown[],
  input: { plan: ShootingPlan | null; today: string },
): { ok: true; dates: string[] } | { ok: false; message: string } {
  const values = raw
    .filter((value): value is string => typeof value === "string")
    .map((value) => value.trim())
    .filter(Boolean);
  if (values.length === 0) return { ok: true, dates: [] };

  if (!input.plan) {
    return { ok: false, message: "Des dates de shooting sont saisies sans shooting vendu dans la formule." };
  }
  if (values.some((value) => !isCalendarDate(value))) {
    return { ok: false, message: "Une date de shooting est invalide." };
  }

  const dates = [...new Set(values)].sort();
  if (dates.length < values.length) {
    return { ok: false, message: "Deux shootings sont calés le même jour." };
  }
  if (dates.length > MAX_PLANNED_SHOOTINGS) {
    return { ok: false, message: `${MAX_PLANNED_SHOOTINGS} dates de shooting au maximum.` };
  }
  if (dates[0] < input.today) {
    return { ok: false, message: "Une date de shooting est déjà passée." };
  }
  return { ok: true, dates };
}

/**
 * Ligne de budget d'une date de shooting du forfait.
 *
 * À zéro euro : le forfait est déjà payé mois par mois dans la gestion, le
 * compter une seconde fois à sa réalisation doublerait la facture. Une seule
 * fabrique pour la date calée depuis le rappel et pour celles calées à la
 * création : deux écritures de la même ligne finiraient par diverger.
 *
 * « Compris au forfait » reste à trancher : c'est une décision de facturation,
 * réservée à la direction, prise une fois le shooting tourné — le forfait a pu
 * changer d'ici là.
 */
export function shootingForfaitLineRow(input: {
  clientId: string;
  plan: ShootingPlan;
  performedOn: string;
  note: string;
  createdBy: string;
}) {
  return {
    client_id: input.clientId,
    service_key: SHOOTING_FORFAIT_KEY,
    label: `${findService(input.plan.serviceKey)?.label ?? "Shooting"} du forfait`,
    billing: "ponctuel" as const,
    unit_price_cents: 0,
    quantity: 1,
    months: null,
    performed_on: input.performedOn,
    note: input.note,
    created_by: input.createdBy,
  };
}

function priceOf(key: string): number {
  return findService(key)?.unitPriceCents ?? 0;
}

/** Mois pleins restants entre deux dates civiles, jamais négatif. */
export function monthsBetween(from: string, to: string): number {
  const start = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 0;
  const days = (end.getTime() - start.getTime()) / 86_400_000;
  return Math.max(0, days / 30.44);
}

/**
 * Mois de gestion restant à facturer d'ici la fin.
 *
 * La facturation tombe à date fixe, pas au prorata : entre le 11 août et le
 * 30 novembre il reste trois échéances — 4 septembre, 4 octobre, 4 novembre —
 * et non 3,6 mois. Projeter sur une fraction de mois donnait un reliquat et un
 * rythme à tenir faux de près de 20 %.
 */
export function monthsRemainingToBill(input: {
  contractStartDate: string | null;
  contractEndDate: string | null;
  today: string;
}): number {
  if (!input.contractEndDate) return 0;
  if (!input.contractStartDate) {
    // Sans date de début, aucune échéance connue : on retombe sur la durée.
    return monthsBetween(input.today, input.contractEndDate);
  }

  /*
   * Le mois de démarrage est une échéance comme les autres.
   *
   * La boucle partait du 1er du mois suivant, ce qui convient tant que la
   * gestion a commencé. Mais pour un contrat signé et pas encore démarré, la
   * première échéance — celle du jour de départ, au prorata — restait hors du
   * compte : la projection perdait un mois entier, et le rythme conseillé
   * s'en trouvait surévalué d'environ 9 %.
   */
  let count = input.contractStartDate > input.today
    && input.contractStartDate <= input.contractEndDate ? 1 : 0;
  // Les échéances suivantes tombent le 1er de chaque mois, comme la facturation.
  let dueOn = firstOfNextMonth(input.contractStartDate);
  for (let index = 1; index <= 120; index += 1) {
    if (dueOn > input.contractEndDate) break;
    if (dueOn > input.today) count += 1;
    dueOn = firstOfNextMonth(dueOn);
  }
  return count;
}

/**
 * Écart entre les mois attendus et ceux déjà inscrits.
 *
 * Rend la synchronisation idempotente et auto-corrective : ce qui manque est
 * ajouté, ce qui ne devrait plus exister est retiré.
 */
export function reconcileManagementMonths(
  expected: ManagementMonth[],
  existing: { id: string; performedOn: string; amountCents: number }[],
  options: {
    /**
     * Mois dont la facture est établie ou prélevée, au format `AAAA-MM-01`.
     *
     * Ils sont intouchables. Une facture partie chez le client est un fait :
     * la recalculer au tarif du jour ferait diverger l'addition affichée de ce
     * qui a réellement été prélevé, et la correction d'une règle réécrirait
     * trois ans de comptabilité.
     */
    lockedMonths?: readonly string[];
  } = {},
): { toInsert: ManagementMonth[]; toUpdate: ManagementMonthUpdate[]; staleIds: string[] } {
  const locked = new Set(options.lockedMonths ?? []);
  const isLocked = (date: string) => locked.has(`${date.slice(0, 7)}-01`);

  const expectedDates = new Set(expected.map((month) => month.dueOn));
  const byDate = new Map(expected.map((month) => [month.dueOn, month]));
  const present = existing.filter((row) => expectedDates.has(row.performedOn));
  const presentDates = new Set(present.map((row) => row.performedOn));

  /*
   * Le montant compte autant que la date.
   *
   * La réconciliation ne regardait que les dates : un mois déjà inscrit était
   * laissé tel quel, quel que soit le prix qu'il portait. Vendre deux vidéos
   * de plus, ou retirer un forfait shooting, ne touchait donc pas les mois en
   * cours — l'addition restait à l'ancien tarif sans que rien ne le dise.
   *
   * Les mois dont la facture est établie ou prélevée restent hors de portée :
   * ce qui est parti chez le client est un fait, pas une valeur à recalculer.
   */
  const toUpdate: ManagementMonthUpdate[] = [];
  for (const row of present) {
    if (isLocked(row.performedOn)) continue;
    const month = byDate.get(row.performedOn)!;
    if (row.amountCents === month.amountCents) continue;
    toUpdate.push({ id: row.id, month });
  }

  return {
    toInsert: expected.filter((month) => !presentDates.has(month.dueOn) && !isLocked(month.dueOn)),
    toUpdate,
    staleIds: existing
      .filter((row) => !expectedDates.has(row.performedOn) && !isLocked(row.performedOn))
      .map((row) => row.id),
  };
}

/** Ligne de mois déjà inscrite dont le montant ne suit plus la formule. */
export interface ManagementMonthUpdate {
  id: string;
  month: ManagementMonth;
}

/*
 * Un dépassement est une erreur à corriger : rouge. Un reliquat est un manque
 * à gagner, ennuyeux mais sans rien de cassé, et il reste du temps pour le
 * rattraper : rouge sourd.
 */
export type BudgetAlertLevel = "critique" | "attention" | "reliquat" | "info";

export interface BudgetAlert {
  level: BudgetAlertLevel;
  title: string;
  detail: string;
}

export interface BudgetInput {
  billingMode: BillingMode;
  annualBudgetCents: number;
  lines: BudgetLine[];
  cadence: MonthlyCadence;
  /** Shooting vendu dans la formule, lissé sur sa période. */
  shooting?: ShootingPlan | null;
  /** Prestation sur mesure vendue dans la formule mensuelle. */
  customMonthly?: CustomMonthlyService | null;
  /** Forfait de base négocié, s'il diffère du tarif courant. */
  baseFeeCents?: number | null;
  /*
   * Faux pour une prestation ponctuelle. Absent vaut gestion : c'est le cas
   * de tous les clients historiques. Mais tout appelant passe par
   * `clientFormula`, qui le renseigne toujours.
   */
  managed?: boolean;
  /** Début de gestion, repris de la fiche client. */
  contractStartDate: string | null;
  /** Fin de gestion, reprise de la fiche client. */
  contractEndDate: string | null;
  /**
   * Le RIB du client est-il déposé ?
   *
   * Dès qu'une part est facturée au client — comptant, ou gestion mensuelle
   * d'un hybride — le prélèvement suppose un RIB. Son absence n'empêche rien,
   * elle se signale : c'est la facturation qui se bloquerait plus tard.
   */
  ribOnFile?: boolean;
  today: string;
}

export interface BudgetSummary {
  applicable: boolean;
  budgetCents: number;
  /** Total de l'addition, mois de gestion compris. */
  lineCents: number;
  /** Part des mois de gestion déjà inscrits. */
  recurringConsumedCents: number;
  /** Mois écoulés depuis le début de gestion. */
  monthsElapsed: number;
  consumedCents: number;
  remainingCents: number;
  /** Part du budget déjà engagée, bornée à 100 pour l'affichage. */
  consumedPercentage: number;
  monthlyCadenceCostCents: number;
  monthsRemaining: number;
  /** Consommation prévue à la date de fin si le rythme actuel se poursuit. */
  projectedCents: number;
  /** Écart à la fin : positif = reliquat perdu, négatif = dépassement. */
  projectedGapCents: number;
  /** Budget mensuel qu'il faudrait tenir pour tout consommer. */
  targetMonthlyCents: number;
  alerts: BudgetAlert[];
}

export function budgetSummary(input: BudgetInput): BudgetSummary {
  // Une prestation facturée à part ne touche pas à l'enveloppe.
  const charged = envelopeLines(input.lines, input.billingMode);
  const lineCents = totalCents(charged);
  const budgetCents = Math.max(0, input.annualBudgetCents);
  /*
   * Un client ponctuel n'a pas de coût mensuel : le forfait de base de 50 €
   * s'ajoutant même à rythme nul, le calcul lui en aurait prêté un. Ce zéro
   * éteint du même coup les alertes de gestion — date de début manquante,
   * rythme, reliquat — sans objet pour un one-shot.
   */
  const managed = input.managed !== false;
  const monthlyCadenceCostCents = managed
    ? cadenceMonthlyCostCents(
      input.cadence,
      input.shooting ?? null,
      input.customMonthly ?? null,
      input.baseFeeCents ?? null,
    )
    : 0;

  /*
   * Chaque mois de gestion écoulé est inscrit à l'addition dès qu'il s'achève.
   * Le consommé se lit donc entièrement dans les lignes — rien n'est ajouté
   * par-dessus, sans quoi la production serait comptée deux fois.
   */
  const recurringConsumedCents = charged
    /*
     * Tout le récurrent, mois de gestion et produits de suivi mensuel. Ne
     * compter que la gestion aurait rangé un abonnement mensuel dans les
     * « prestations ponctuelles » du panneau de synthèse, qui se déduit de ce
     * total. Aucune ligne existante ne porte les clés de suivi : le chiffre
     * affiché aux dossiers en cours est inchangé.
     */
    .filter(isRecurringMonthly)
    .reduce((total, line) => total + lineTotalCents(line), 0);
  const consumedCents = lineCents;

  const measuredUpTo = input.contractEndDate && input.today > input.contractEndDate
    ? input.contractEndDate
    : input.today;
  const monthsElapsed = input.contractStartDate
    ? monthsBetween(input.contractStartDate, measuredUpTo)
    : 0;

  /*
   * Le RIB manquant se signale dans les deux modes qui prélèvent le client,
   * y compris au comptant où il n'y a pourtant aucune enveloppe à suivre :
   * c'est le seul écran où l'on regarde l'argent de ce client.
   */
  const ribAlerts: BudgetAlert[] = [];
  if (input.billingMode !== "financement" && input.ribOnFile === false) {
    ribAlerts.push({
      level: "critique",
      title: "RIB manquant",
      detail: input.billingMode === "comptant"
        ? "Ce client est facturé au comptant : sans RIB déposé, aucun prélèvement "
          + "ne peut être mis en place. Déposez-le sur cet écran."
        : "En hybride, la gestion mensuelle est prélevée au client : sans RIB "
          + "déposé, la facturation restera bloquée. Déposez-le sur cet écran.",
    });
  }

  // Un client comptant est facturé à la prestation : aucun plafond à suivre.
  if (input.billingMode === "comptant") {
    return {
      applicable: false,
      budgetCents: 0,
      lineCents,
      recurringConsumedCents,
      monthsElapsed,
      consumedCents,
      remainingCents: 0,
      consumedPercentage: 0,
      monthlyCadenceCostCents,
      monthsRemaining: 0,
      projectedCents: consumedCents,
      projectedGapCents: 0,
      targetMonthlyCents: 0,
      alerts: ribAlerts,
    };
  }

  const remainingCents = budgetCents - consumedCents;
  const monthsRemaining = monthsRemainingToBill({
    contractStartDate: input.contractStartDate,
    contractEndDate: input.contractEndDate,
    today: input.today,
  });
  /*
   * Seul un financement complet voit son enveloppe grignotée par la production
   * récurrente. En hybride, celle-ci est facturée au client : l'enveloppe ne
   * bouge que si l'on y place des prestations ponctuelles.
   */
  const recurringDrainsEnvelope = input.billingMode === "financement";
  const projectedCents = consumedCents
    + (recurringDrainsEnvelope ? monthlyCadenceCostCents * monthsRemaining : 0);
  const targetMonthlyCents = monthsRemaining > 0
    ? Math.round(remainingCents / monthsRemaining)
    : 0;

  const alerts: BudgetAlert[] = [...ribAlerts];

  /*
   * En hybride, la gestion mensuelle est facturée à part et ne consomme pas
   * l'enveloppe : celle-ci ne porte que du ponctuel, dont le rythme ne se
   * déduit d'aucune date de fin. L'alerte n'aurait rien à signaler.
   */
  if (managed && !input.contractEndDate && input.billingMode !== "hybride") {
    alerts.push({
      level: "critique",
      title: "Date de fin de gestion manquante",
      detail:
        "Sans date de fin, impossible de savoir en combien de temps ce budget "
        + "doit être consommé : ni le rythme ni le reliquat ne peuvent être calculés. "
        + "Renseignez-la sur la fiche client.",
    });
  }

  if (!input.contractStartDate && monthlyCadenceCostCents > 0) {
    alerts.push({
      level: "attention",
      title: "Date de début de gestion manquante",
      detail:
        "La production déjà livrée n'est donc pas décomptée du budget : le "
        + "restant affiché est surévalué. Renseignez-la sur la fiche client.",
    });
  }

  if (budgetCents === 0) {
    alerts.push({
      level: "critique",
      title: "Budget non renseigné",
      detail: "Indiquez le budget de financement accordé à ce client.",
    });
  }

  if (budgetCents > 0 && remainingCents < 0) {
    alerts.push({
      level: "critique",
      title: "Budget dépassé",
      detail: `Les prestations engagées dépassent le budget de ${formatEuros(-remainingCents)}.`,
    });
  }

  if (input.contractEndDate && budgetCents > 0 && monthsRemaining > 0) {
    const gap = projectedCents - budgetCents;
    const tolerance = Math.max(budgetCents * 0.05, 5_000);

    if (gap > tolerance && recurringDrainsEnvelope) {
      alerts.push({
        level: "attention",
        title: "Rythme trop élevé pour la durée restante",
        detail:
          `Au rythme actuel de ${formatEuros(monthlyCadenceCostCents)} par mois, le budget `
          + `sera dépassé de ${formatEuros(gap)} d'ici le ${formatDay(input.contractEndDate)}. `
          + `Tenez ${formatEuros(targetMonthlyCents)} par mois pour rester dans l'enveloppe.`,
      });
    } else if (gap < -tolerance) {
      alerts.push({
        level: "reliquat",
        title: "Budget non consommé à la fin",
        detail:
          `Au rythme actuel, il restera ${formatEuros(-gap)} au `
          + `${formatDay(input.contractEndDate)}. Ce reliquat est perdu : ajoutez des `
          + `prestations, ou montez le rythme à ${formatEuros(targetMonthlyCents)} par mois.`,
      });
    } else if (remainingCents >= 0) {
      /*
       * L'écart annoncé était un zéro littéral, quel que soit l'écart réel :
       * l'alerte disait « à 0 € près » sur un reliquat de plusieurs centaines
       * d'euros, tant qu'il tenait dans la tolérance.
       *
       * Et elle s'affichait même sur une enveloppe déjà dépassée, à côté de
       * l'alerte « Budget dépassé » : le même écran annonçait la casse et la
       * bonne santé. Un budget dans le rouge n'a pas de trajectoire cohérente.
       */
      alerts.push({
        level: "info",
        title: "Trajectoire cohérente",
        detail:
          `Le rythme actuel consomme le budget à ${formatEuros(Math.abs(gap))} près d'ici le `
          + `${formatDay(input.contractEndDate)}.`,
      });
    }
  }

  return {
    applicable: true,
    budgetCents,
    lineCents,
    recurringConsumedCents,
    monthsElapsed,
    consumedCents,
    remainingCents,
    consumedPercentage: budgetCents === 0
      ? 0
      : Math.min(100, Math.round((consumedCents / budgetCents) * 100)),
    monthlyCadenceCostCents,
    monthsRemaining,
    projectedCents,
    projectedGapCents: projectedCents - budgetCents,
    targetMonthlyCents,
    alerts,
  };
}

/**
 * Montant en euros, centimes affichés seulement s'il y en a.
 *
 * L'arrondi à l'euro rendait les centimes invisibles partout : une prestation
 * saisie à 249,90 € était bien enregistrée au centime, mais s'affichait
 * « 250 € » — au point de faire croire que le champ les refusait. Un total de
 * plusieurs lignes pouvait dériver de quelques euros sans que rien ne
 * l'explique à l'écran.
 *
 * Les montants ronds — l'immense majorité de la carte — gardent leur écriture
 * courte : « 350 € », pas « 350,00 € ».
 */
export function formatEuros(cents: number): string {
  const rounded = Math.round(cents);
  const whole = rounded % 100 === 0;
  return new Intl.NumberFormat("fr-FR", {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(rounded / 100);
}

function formatDay(date: string): string {
  return new Intl.DateTimeFormat("fr-FR", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
}

/**
 * Malus appliqué au score de pilotage pour les budgets mal tenus.
 *
 * Un score qui ne regarde que la relation client raconte une moitié de
 * l'histoire : une agence peut valider vite et bien tout en pilotant ses
 * enveloppes à l'aveugle. Chaque dossier en défaut retire des points, dans la
 * limite d'un tiers du score — le reste du travail continue de compter.
 */
export function budgetPenalty(input: {
  clientsWithIssue: number;
  clientsTotal: number;
}): number {
  if (input.clientsTotal <= 0 || input.clientsWithIssue <= 0) return 0;
  const share = Math.min(1, input.clientsWithIssue / input.clientsTotal);
  return Math.round(share * 33);
}

/**
 * Un shooting est-il compris dans le forfait, ou vendu en plus ?
 *
 * Le forfait donne droit à **un shooting par période**. Le premier inscrit dans
 * une période est celui du forfait : il est déjà payé par le lissage mensuel,
 * le compter une seconde fois doublerait la facture. Tout shooting suivant dans
 * la même période a été vendu en plus, et doit partir au tarif du catalogue.
 *
 * La règle ne repose donc sur la mémoire de personne : c'est la période qui
 * tranche, et la saisie n'a plus qu'à confirmer.
 */
export interface ShootingClassification {
  /** Rang de la période depuis le début de gestion, à partir de 1. */
  periodIndex: number;
  /** Premier jour de la période concernée. */
  periodStart: string;
  /** Dernier jour inclus de la période. */
  periodEnd: string;
  /** Position du shooting dans sa période, à partir de 1. */
  rankInPeriod: number;
  /** Proposition : le premier de la période est compris, les autres sont vendus en plus. */
  suggestedIncluded: boolean;
}

/**
 * Classement de chaque shooting dans le cycle du forfait.
 *
 * Les périodes se posent depuis le début de gestion, d'anniversaire en
 * anniversaire : un shooting fait le 3 août appartient à la période ouverte le
 * 23 juillet, quelle que soit la date à laquelle le précédent a eu lieu. Compter
 * depuis le dernier shooting réalisé ferait dériver les périodes à chaque écart.
 */
export function classifyShootings(input: {
  plan: ShootingPlan | null;
  contractStartDate: string | null;
  /** Dates des shootings inscrits, dans n'importe quel ordre. */
  dates: readonly string[];
}): Map<string, ShootingClassification> {
  const result = new Map<string, ShootingClassification>();
  if (!input.plan || !input.contractStartDate) return result;

  const seenByPeriod = new Map<number, number>();
  for (const date of [...input.dates].sort()) {
    if (date < input.contractStartDate) continue;
    /*
     * Rang de la période : on avance de forfait en forfait jusqu'à contenir la
     * date. Une gestion de plusieurs années reste bornée.
     */
    let index = 1;
    let periodStart = input.contractStartDate;
    let periodEnd = addMonths(periodStart, input.plan.everyMonths);
    while (date >= periodEnd && index <= 240) {
      index += 1;
      periodStart = periodEnd;
      periodEnd = addMonths(periodStart, input.plan.everyMonths);
    }

    const rank = (seenByPeriod.get(index) ?? 0) + 1;
    seenByPeriod.set(index, rank);
    result.set(date, {
      periodIndex: index,
      periodStart,
      // La fin est le jour précédant l'ouverture de la période suivante.
      periodEnd: addDays(periodEnd, -1),
      rankInPeriod: rank,
      suggestedIncluded: rank === 1,
    });
  }

  return result;
}

/** Ce qu'un forfait a consommé et ce qu'il a fait facturer en plus. */
export interface ShootingTally {
  included: number;
  extra: number;
  extraCents: number;
  /** Shootings dont personne n'a encore dit s'ils étaient compris ou vendus. */
  pending: number;
}

/**
 * Shootings qu'il est encore temps de classer.
 *
 * Un shooting dont la facture du mois est partie n'est plus classable : le
 * requalifier changerait un montant déjà transmis, voire déjà prélevé. La
 * note pénalisait pourtant ces dossiers-là indéfiniment, sans qu'aucun geste
 * puisse les corriger — c'est la même règle qu'ailleurs dans l'application,
 * où un retard ne se signale que tant qu'on peut encore y faire quelque chose.
 *
 * Les shootings d'un mois figé sortent donc du compte **des deux côtés** :
 * ceux qui sont classés comme ceux qui ne le sont pas. Ne retirer que les
 * seconds gonflerait la note en gardant les anciens succès et en effaçant les
 * anciens oublis.
 */
export function countableShootings<T extends BudgetLine>(
  lines: readonly T[],
  options: {
    isSettledMonth: (performedOn: string) => boolean;
    /*
     * Date à partir de laquelle le tri est noté. Ce qui a été tourné avant
     * sort du calcul : le retard accumulé ne se rattrape pas en une fois, et
     * une note qu'on ne peut pas remonter cesse d'être un objectif.
     *
     * Ces shootings restent listés dans l'onglet Shootings — ils portent de
     * vraies prestations à facturer. C'est la note qui les ignore, pas
     * l'application.
     */
    since?: string | null;
    /*
     * Dernier jour noté, en général aujourd'hui. Une date calée à l'avance
     * n'a pas encore été tournée : elle n'a rien à trier.
     */
    until?: string | null;
  },
): T[] {
  return lines.filter((line) => {
    if (!isShootingLine(line.serviceKey)) return true;
    if (options.isSettledMonth(line.performedOn)) return false;
    if (options.since && line.performedOn < options.since) return false;
    if (options.until && line.performedOn > options.until) return false;
    return true;
  });
}

/**
 * Premier jour où le tri des shootings compte dans la note.
 *
 * Fixé au jour où la règle a été posée, et non calculé par rapport à
 * aujourd'hui : une fenêtre glissante ferait ressortir un shooting du calcul
 * en vieillissant, et la note baisserait toute seule sans que personne n'ait
 * rien fait.
 */
export const SHOOTING_SCORING_FROM = "2026-09-08";

/**
 * Shooting dont il reste à dire s'il était compris au forfait ou vendu en plus.
 *
 * Seulement une fois tourné : une date calée d'avance n'a rien à trancher, et
 * la compter ferait de chaque client signé avec son calendrier un dossier à
 * régulariser des mois avant son premier shooting.
 */
export function awaitsShootingDecision(
  line: { serviceKey: string; performedOn: string; forfaitIncluded?: boolean | null },
  today: string,
): boolean {
  return isShootingLine(line.serviceKey)
    && (line.forfaitIncluded === null || line.forfaitIncluded === undefined)
    && line.performedOn <= today;
}

export function shootingTally(
  lines: readonly (BudgetLine & { forfaitIncluded?: boolean | null })[],
  /* Sans date, toutes les lignes non tranchées comptent, même à venir. */
  today?: string | null,
): ShootingTally {
  const shootings = lines.filter((line) => isShootingLine(line.serviceKey));
  const extras = shootings.filter((line) => line.forfaitIncluded === false);
  return {
    included: shootings.filter((line) => line.forfaitIncluded === true).length,
    extra: extras.length,
    extraCents: extras.reduce((total, line) => total + lineTotalCents(line), 0),
    pending: shootings.filter((line) => today
      ? awaitsShootingDecision(line, today)
      : line.forfaitIncluded === null || line.forfaitIncluded === undefined).length,
  };
}
