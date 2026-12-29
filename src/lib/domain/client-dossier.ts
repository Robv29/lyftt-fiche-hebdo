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
  /**
   * Premier jour de la gestion, tel qu'il est rangé sur la fiche.
   *
   * Sans date de fin ici : une gestion sans terme est la normale, pas un
   * manque. La réclamer apprendrait à fermer l'alerte sur les dossiers qui
   * n'en ont légitimement pas.
   */
  contractStartDate: string | null;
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
 * Un manque du dossier, avec de quoi le corriger.
 *
 * Le libellé seul disait **quoi** manquait ; il ne disait ni où le remplir, ni
 * à quoi ça sert, ni ce qu'on attend comme réponse. On ouvrait alors un écran
 * de huit sections pour chercher un champ dont on ne connaissait pas le nom —
 * et le plus souvent on refermait sans rien remplir.
 *
 * `field` est l'identifiant du champ dans l'écran de modification : c'est lui
 * qui permet au guide d'y conduire au lieu de le décrire.
 */
export interface DossierGap {
  /** Clé stable : le libellé peut être réécrit, pas elle. */
  key: DossierGapKey;
  /** Le manque, en français, tel qu'il se lit dans une phrase. */
  label: string;
  /**
   * `id` du champ dans l'écran de modification du client.
   *
   * Vide quand le manque ne se corrige pas sur cet écran : le guide affiche
   * alors l'étape sans bouton, plutôt que de proposer une marche dans le vide.
   */
  field: string;
  /** La section de l'écran où il se trouve, pour celui qui cherche à l'œil. */
  section: string;
  /** Ce qui ne marche pas tant que c'est vide. Jamais une menace vague. */
  why: string;
  /** Un exemple de réponse juste, pris chez un vrai métier. */
  example: string;
}

export type DossierGapKey =
  | "contact" | "logo" | "activite" | "ville" | "code_postal" | "typologie"
  | "prestation" | "date_debut" | "manager" | "clientele" | "ton" | "mots_cles" | "hashtags"
  | "reseaux" | "jours" | "rythme" | "whatsapp";

/**
 * Le catalogue des manques : une entrée par clé, et c'est la seule.
 *
 * `clientDossierGaps` en dérive ses libellés, le guide y lit où aller. Deux
 * listes auraient divergé au premier champ renommé, et c'est le guide — celui
 * qu'on suit sans réfléchir — qui aurait conduit au mauvais endroit.
 */
const GAP_CATALOGUE: Readonly<Record<DossierGapKey, Omit<DossierGap, "key">>> = {
  contact: {
    label: "le contact du client",
    field: "edit-first-c0",
    section: "Contacts",
    why: "Sans contact, personne ne reçoit le planning ni les fiches : le client ne voit rien de ce qu’on prépare.",
    example: "Prénom, nom, téléphone et e-mail de la personne qui valide — pas l’adresse générale contact@.",
  },
  logo: {
    label: "son logo",
    field: "edit-client-logo",
    section: "Identité",
    why: "Le logo sort sur le planning client et en en-tête du PDF remis au cadreur.",
    example: "Un PNG à fond transparent, pris sur le site du client ou demandé dans le groupe WhatsApp.",
  },
  activite: {
    label: "son activité",
    field: "edit-activity",
    section: "Marque",
    why: "L’activité nourrit les propositions de sujets et les hashtags de métier.",
    example: "« Restaurant de cuisine provençale, 40 couverts, terrasse l’été »",
  },
  ville: {
    label: "sa ville",
    field: "edit-city",
    section: "Marque",
    why: "La ville sert aux hashtags locaux et au regroupement des tournages par secteur.",
    example: "« Narbonne » — la ville où le client reçoit, pas celle de son siège.",
  },
  code_postal: {
    label: "son code postal",
    field: "edit-postal",
    section: "Marque",
    why: "Le code postal place le client sur la carte des implantations et groupe les tournages d’une même tournée.",
    example: "« 11100 » — cinq chiffres, celui de l’adresse où l’on tourne.",
  },
  typologie: {
    label: "sa typologie",
    field: "edit-client-type",
    section: "Typologie et hashtags",
    why: "La typologie choisit la bibliothèque de hashtags, la famille de brief de tournage et les événements du calendrier qu’on lui propose.",
    example: "« Restaurant & brasserie » pour une brasserie, « Commerce local » pour une boutique.",
  },
  prestation: {
    label: "la prestation vendue",
    /*
     * Aucun champ : la prestation d'un client ponctuel se saisit à la création
     * et ne se modifie nulle part ensuite. Le guide le dit au lieu de conduire
     * vers un champ qui n'existe pas — une marche dans le vide fait plus de
     * mal qu'un manque signalé.
     */
    field: "",
    section: "À la création du dossier (non modifiable ensuite)",
    why: "Sans prestation écrite, personne ne sait ce qui a été vendu ni quand le travail est fini.",
    example: "« Shooting photo d’une demi-journée, 25 photos retouchées livrées sous 10 jours »",
  },
  date_debut: {
    label: "sa date de début de gestion",
    /*
     * Pas de bouton : ce champ ne vit pas sur l'écran de modification, mais
     * sur la ligne du client dans la liste. Le guide affiche donc l'étape
     * sans marche à suivre plutôt que de conduire à un champ absent.
     */
    field: "",
    section: "Liste des clients, ligne du client",
    why: "Sans elle, le dossier compte comme actif dès sa création : il réclame une fiche chaque semaine, et son budget ne se décompte sur aucune période.",
    example: "Le premier jour du contrat, pas celui de la signature : un contrat signé le 18 décembre pour janvier commence le 1ᵉʳ janvier.",
  },
  manager: {
    label: "son community manager référent",
    field: "edit-manager",
    section: "Identité",
    why: "Sans référent, la fiche hebdomadaire n’a pas d’auteur : elle n’apparaît dans la charge de personne.",
    example: "Celui qui écrit ses publications chaque semaine, pas celui qui a signé le client.",
  },
  clientele: {
    label: "sa clientèle cible",
    field: "edit-audience",
    section: "Marque",
    why: "La clientèle cible oriente le ton des textes et le choix des sujets proposés.",
    example: "« Familles et couples du bassin, 30-60 ans, qui sortent le week-end »",
  },
  ton: {
    label: "son ton de communication",
    field: "edit-tone",
    section: "Marque",
    why: "Le ton est repris dans les textes des publications : sans lui, chacun écrit au sien.",
    example: "« Chaleureux et proche » pour un bistrot de quartier, « Premium et élégant » pour un hôtel.",
  },
  mots_cles: {
    label: "ses mots-clés",
    field: "edit-keywords",
    section: "Marque",
    why: "Les produits et services nommés ici deviennent les sujets qu’on propose au tournage.",
    example: "« burrata, plancha, menu du midi, terrasse ombragée, brunch du dimanche »",
  },
  hashtags: {
    label: "ses 5 hashtags",
    field: "edit-hashtag-0",
    section: "Typologie et hashtags",
    why: "Ces cinq-là partent sous chaque publication, en plus de ceux du métier et de la ville.",
    example: "Le nom du client, son quartier, sa spécialité : #lecomptoirdumarche #narbonne #cuisinemaison",
  },
  reseaux: {
    label: "ses réseaux",
    field: "edit-networks",
    section: "Réseaux et publication",
    why: "Les réseaux cochés décident où chaque publication part : aucun coché, aucune destination.",
    example: "Instagram et Facebook pour la plupart ; ajoutez TikTok seulement si le client y publie vraiment.",
  },
  jours: {
    label: "ses jours de publication",
    field: "edit-days",
    section: "Réseaux et publication",
    why: "Les jours de publication construisent le planning de la semaine : sans eux, les dates sont à poser à la main.",
    example: "Mardi et vendredi pour deux publications par semaine.",
  },
  rythme: {
    label: "son rythme mensuel vendu",
    field: "edit-photo",
    section: "Rythme vendu",
    why: "Le rythme vendu fixe ce qu’on doit produire chaque mois, les quantités proposées au tournage, et ce que la fiche attend.",
    example: "4 photos, 2 vidéos, 8 stories : ce qui est écrit au contrat, pas ce qu’on a fait le mois dernier.",
  },
  whatsapp: {
    label: "son groupe WhatsApp",
    field: "edit-whatsapp",
    section: "Validation et WhatsApp",
    why: "Le nom exact du groupe permet de retrouver la conversation où les validations sont demandées.",
    example: "Recopiez le nom affiché dans WhatsApp : « LYFTT × Le Comptoir » — sans numéro ni lien d’invitation.",
  },
};

/**
 * Ce qui manque au dossier, **dans l'ordre où on le remplit**.
 *
 * Une liste de motifs, jamais un booléen seul : « fiche incomplète » n'a jamais
 * fait remplir une fiche — c'est le même raisonnement que pour le brief d'un
 * shooting, et les deux écrans se lisent le lundi matin.
 */
export function dossierGaps(row: ClientDossierRow): DossierGap[] {
  const keys: DossierGapKey[] = [];
  const settings = row.settings;

  if (row.contactCount <= 0) keys.push("contact");
  if (!row.hasLogo) keys.push("logo");
  if (!filled(settings.activity, 2)) keys.push("activite");
  if (!filled(settings.city, 2)) keys.push("ville");
  if (!filled(settings.postalCode, 5)) keys.push("code_postal");
  if (!filled(settings.clientType)) keys.push("typologie");

  if (row.kind === "ponctuel") {
    if (!filled(settings.prestationPonctuelle, 3)) keys.push("prestation");
    return keys.map(describeGap);
  }

  /*
   * La date de début avant le reste de la gestion, parce qu'elle commande le
   * reste : tant qu'elle manque, `clientLifecycle` ne peut pas dire si la
   * gestion a commencé, et le dossier tombe dans « actif » par défaut.
   */
  if (!filled(row.contractStartDate, 10)) keys.push("date_debut");
  if (!row.hasManager) keys.push("manager");
  if (!filled(settings.audience, 3)) keys.push("clientele");
  if (!filled(settings.tone)) keys.push("ton");
  if (!filled(settings.keywords, 3)) keys.push("mots_cles");
  if (!filledList(settings.customHashtags, 5)) keys.push("hashtags");
  if (!filledList(settings.defaultNetworks)) keys.push("reseaux");
  if (!Array.isArray(settings.publicationWeekdays) || settings.publicationWeekdays.length === 0) {
    keys.push("jours");
  }
  if (!cadenceSold(settings)) keys.push("rythme");
  if (!filled(row.whatsappGroup, 2)) keys.push("whatsapp");

  return keys.map(describeGap);
}

function describeGap(key: DossierGapKey): DossierGap {
  return { key, ...GAP_CATALOGUE[key] };
}

/** Les mêmes manques, réduits à leur libellé : la pastille et les cartes. */
export function clientDossierGaps(row: ClientDossierRow): string[] {
  return dossierGaps(row).map((gap) => gap.label);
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
