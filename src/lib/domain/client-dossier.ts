import { type ClientKind } from "./client-lifecycle";

/**
 * Le dossier d'un client est-il complet, et sinon **que manque-t-il** ?
 *
 * Le propriétaire a demandé qu'un client arrivé en cours de semaine puisse être
 * ajouté en deux champs, pendant la réunion : « le nom de client, le rythme à la
 * limite, c'est tout. Et ensuite ça mettra un point rouge dans le côté client
 * pour que du coup le chef de projet vienne remplir complètement la fiche. »
 *
 * ## Pourquoi une règle, et pas une colonne « incomplet »
 *
 * Une colonne aurait été une seconde vérité : elle se serait mise à mentir le
 * jour où quelqu'un remplit la fiche sans passer par l'écran qui éteint le
 * drapeau — et c'est exactement ce qui arrive sur une fiche à vingt champs,
 * remplie en plusieurs fois. L'incomplétude **se déduit des champs vides** : elle
 * ne peut donc pas diverger de ce qu'on lit sur la fiche. Aucune migration n'est
 * nécessaire, et il n'y a rien à maintenir en cohérence.
 *
 * ## Ce que « complet » veut dire
 *
 * Exactement ce que le formulaire d'onboarding exige, et rien de plus : si un
 * champ n'est pas requis à la création, l'exiger ici allumerait un point rouge
 * que personne ne peut éteindre — et une pastille qu'on ne peut pas éteindre
 * s'apprend à ignorer, en emportant les autres avec elle. Le site internet est
 * donc absent de cette liste, puisqu'il est facultatif depuis peu.
 *
 * Les attentes diffèrent selon la nature du client : une prestation ponctuelle
 * n'a ni rythme, ni jours de publication, ni groupe WhatsApp — les lui réclamer
 * reviendrait à lui prêter une gestion qu'elle n'a pas.
 *
 * Module pur : ni réseau, ni base, ni `use client`.
 */

/** Ce que la fiche d'un client porte, vu d'ici. Rien d'autre n'est lu. */
export interface ClientDossierRow {
  kind: ClientKind;
  /** Vrai dès qu'un fichier de logo est rangé. */
  hasLogo: boolean;
  /** Nombre de contacts enregistrés. */
  contactCount: number;
  /** Vrai quand un community manager est rattaché au dossier. */
  hasManager: boolean;
  /** Nom du groupe WhatsApp, tel qu'il est rangé sur la fiche. */
  whatsappGroup: string | null;
  /** Réglages du client, déjà décodés depuis `notes`. */
  settings: ClientDossierSettings;
}

/** Les réglages utiles à la complétude, et uniquement ceux-là. */
export interface ClientDossierSettings {
  clientType?: unknown;
  activity?: unknown;
  city?: unknown;
  postalCode?: unknown;
  audience?: unknown;
  tone?: unknown;
  keywords?: unknown;
  customHashtags?: unknown;
  defaultNetworks?: unknown;
  publicationWeekdays?: unknown;
  monthlyCadence?: { photo?: unknown; video?: unknown; story?: unknown; visual?: unknown } | null;
  prestationPonctuelle?: unknown;
  /**
   * Rythme annoncé à l'ajout express, en publications par mois.
   *
   * Ce n'est **pas** le rythme vendu : c'est ce que la personne a dit en
   * réunion, avant que quiconque sache comment il se répartit entre photos,
   * vidéos, stories et visuels. Le garder à part est le point : il renseigne le
   * chef de projet sans se faire passer pour une formule — un rythme réparti au
   * hasard aurait alimenté les fiches hebdomadaires et le brief de shooting avec
   * un chiffre que personne n'a vendu.
   */
  announcedMonthlyPublications?: unknown;
}

/** Réglages lus depuis le texte JSON de `clients.notes`, sans jamais lever. */
export function parseDossierSettings(notes: string | null): ClientDossierSettings {
  try {
    const parsed = typeof notes === "string" ? JSON.parse(notes) : {};
    if (!parsed || typeof parsed !== "object") return {};
    const row = parsed as Record<string, unknown>;
    const brand = row.brandProfile && typeof row.brandProfile === "object"
      ? (row.brandProfile as Record<string, unknown>)
      : {};
    return {
      clientType: brand.clientType,
      activity: brand.activity,
      city: brand.city,
      postalCode: brand.postalCode,
      audience: brand.audience,
      tone: brand.tone,
      keywords: brand.keywords,
      customHashtags: row.customHashtags,
      defaultNetworks: row.defaultNetworks,
      publicationWeekdays: row.publicationWeekdays,
      monthlyCadence: (row.monthlyCadence ?? null) as ClientDossierSettings["monthlyCadence"],
      prestationPonctuelle: row.prestationPonctuelle,
      announcedMonthlyPublications: row.announcedMonthlyPublications,
    };
  } catch {
    return {};
  }
}

function filled(value: unknown, min = 1): boolean {
  return typeof value === "string" && value.trim().length >= min;
}

function filledList(value: unknown, min = 1): boolean {
  return Array.isArray(value) && value.filter((entry) => filled(entry)).length >= min;
}

/**
 * Ce qui manque au dossier, **en français et dans l'ordre où on le remplit**.
 *
 * Une liste de motifs, jamais un booléen seul : « fiche incomplète » n'a jamais
 * fait remplir une fiche — c'est le même raisonnement que pour le brief d'un
 * shooting, et les deux écrans se lisent le lundi matin.
 */
export function clientDossierGaps(row: ClientDossierRow): string[] {
  const gaps: string[] = [];
  const settings = row.settings;

  if (row.contactCount <= 0) gaps.push("le contact du client");
  if (!row.hasLogo) gaps.push("son logo");
  if (!filled(settings.activity, 2)) gaps.push("son activité");
  if (!filled(settings.city, 2)) gaps.push("sa ville");
  if (!filled(settings.postalCode, 5)) gaps.push("son code postal");
  if (!filled(settings.clientType)) gaps.push("sa typologie");

  if (row.kind === "ponctuel") {
    if (!filled(settings.prestationPonctuelle, 3)) gaps.push("la prestation vendue");
    return gaps;
  }

  if (!row.hasManager) gaps.push("son community manager référent");
  if (!filled(settings.audience, 3)) gaps.push("sa clientèle cible");
  if (!filled(settings.tone)) gaps.push("son ton de communication");
  if (!filled(settings.keywords, 3)) gaps.push("ses mots-clés");
  if (!filledList(settings.customHashtags, 5)) gaps.push("ses 5 hashtags");
  if (!filledList(settings.defaultNetworks)) gaps.push("ses réseaux");
  if (!Array.isArray(settings.publicationWeekdays) || settings.publicationWeekdays.length === 0) {
    gaps.push("ses jours de publication");
  }
  if (!cadenceSold(settings)) gaps.push("son rythme mensuel vendu");
  if (!filled(row.whatsappGroup, 2)) gaps.push("son groupe WhatsApp");

  return gaps;
}

/** Au moins une prestation vendue par mois : sinon il n'y a rien à produire. */
function cadenceSold(settings: ClientDossierSettings): boolean {
  const cadence = settings.monthlyCadence;
  if (!cadence || typeof cadence !== "object") return false;
  return [cadence.photo, cadence.video, cadence.story, cadence.visual]
    .some((count) => Number(count) > 0);
}

export function clientDossierComplete(row: ClientDossierRow): boolean {
  return clientDossierGaps(row).length === 0;
}

/**
 * Ce qui manque, en une ligne courte — pour la carte du client et la pastille.
 *
 * Trois motifs au plus, et le compte des autres : une phrase tronquée en
 * silence laisse croire que tout est dit. Même règle que `briefShortfallLine`.
 */
export function clientDossierLine(gaps: readonly string[]): string {
  if (gaps.length === 0) return "Fiche complète";
  const shown = gaps.slice(0, 3);
  const rest = gaps.length - shown.length;
  return `Fiche à compléter : il manque ${shown.join(", ")}`
    + (rest > 0 ? `, et ${rest} autre${rest > 1 ? "s" : ""} point${rest > 1 ? "s" : ""}` : "");
}

/**
 * Le rythme annoncé à l'ajout express, en publications par mois.
 *
 * Rendu `null` quand rien n'a été dit, ou quand ce qui a été rangé n'est pas un
 * nombre exploitable : un réglage fantaisiste ne doit pas afficher
 * « NaN publications par mois » sur la carte d'un client.
 */
export function announcedRhythm(settings: ClientDossierSettings): number | null {
  const value = Number(settings.announcedMonthlyPublications);
  if (!Number.isInteger(value) || value <= 0 || value > 93) return null;
  return value;
}

/** « 8 publications par mois, répartition à préciser ». */
export function announcedRhythmLine(settings: ClientDossierSettings): string | null {
  const value = announcedRhythm(settings);
  if (value === null) return null;
  return `${value} publication${value > 1 ? "s" : ""} par mois annoncée${value > 1 ? "s" : ""}, répartition à préciser`;
}

/** Plafond de l'ajout express : au-delà, c'est une saisie à vérifier. */
export const ANNOUNCED_RHYTHM_MAX = 93;
