import { type LyfttClientType } from "./hashtags";
import type { ShootingKind } from "./shootings";

/**
 * Le brief d'un shooting : la seule règle, pour l'écran, le PDF et la clôture.
 *
 * Le propriétaire a dicté le problème : « on a un onglet shooting où on peut
 * créer plein d'informations, mais personne ne les rentre jamais ». La réponse
 * n'est donc pas un formulaire de plus — c'en existe déjà un — mais un
 * **chemin de pensée** qui propose de la matière, qui compte ce qui doit sortir
 * du tournage, et qui refuse de se déclarer complet avant que le compte soit
 * atteint. « Ton travail, c'est de pousser le fait que ça soit très complet. »
 *
 * Module pur : ni réseau, ni base, ni `use client`. Les questions, les listes
 * de plans, les angles, le compte attendu, ce qui manque et le contenu du
 * récapitulatif imprimé vivent **ici et nulle part ailleurs** — c'est ce qui
 * permet que l'écran, le PDF du cadreur, l'e-mail de la réunion et la règle de
 * clôture ne puissent pas dire deux choses différentes du même brief.
 *
 * Ce qui n'est pas ici : les requêtes (`internal/shooting-brief-read.ts`), le
 * dessin du PDF (`pdf/shooting-brief-pdf.ts`), et l'écriture (l'action serveur
 * `shootings/brief-actions.ts`). Aucun montant n'entre dans ce module : un
 * brief se lit avant un tournage, pas avant une facture.
 */

// ---------------------------------------------------------------------------
// 1. Les deux familles de clients
// ---------------------------------------------------------------------------

/**
 * Deux façons de préparer un tournage, et c'est le propriétaire qui les décrit.
 *
 * « Il y a des clients typés restauration, où on va faire des films de salle,
 * de service, de cuisine, rien de très technique. Par contre il y a d'autres
 * clients, plus personal branding ou B2B, qui ont besoin de hooks, de thèmes
 * très précis, travaillés pour chaque vidéo et très impactants. »
 *
 * Le partage ne se fait donc pas sur le métier mais sur **ce qui porte le
 * récit** :
 *
 * - `lieu_recit` — le lieu raconte. Un restaurant, un bar, un club, un hôtel,
 *   une boutique, une boucherie : ce qui se passe est déjà là, le travail est
 *   la **couverture** — salle, service, cuisine, dressage, équipe, produit,
 *   ambiance, façade. On ne scénarise pas un coup de feu : on le couvre, et on
 *   monte. D'où une liste de plans à cocher, à réordonner, à compléter : plus
 *   vite remplie, et surtout plus proche du geste réel du cadreur.
 *
 * - `theme_hook` — il n'y a rien à filmer tant qu'on n'a rien écrit. Une
 *   voiture préparée, une cuisine posée, un jardin livré, un soin, un artisan,
 *   un designer, l'agence elle-même : le sujet n'existe pas sur place, il se
 *   construit — un angle, un hook dit en entier, une promesse. Chaque vidéo a
 *   le sien. « Rien à trouver sur place » est la règle de cette famille.
 *
 * La répartition est **déclarative** : une typologie, une famille. Un `switch`
 * dans un écran aurait fini par classer différemment selon la porte d'entrée.
 */
export const BRIEF_FAMILIES = ["lieu_recit", "theme_hook"] as const;
export type BriefFamily = (typeof BRIEF_FAMILIES)[number];

export const BRIEF_FAMILY_LABELS: Record<BriefFamily, string> = {
  lieu_recit: "Lieu & récit",
  theme_hook: "Thème & hook",
};

/** Ce que la famille attend, en une phrase, en tête du chemin de pensée. */
export const BRIEF_FAMILY_PURPOSE: Record<BriefFamily, string> = {
  lieu_recit:
    "Le lieu raconte déjà : le travail est la couverture. On coche les plans à ramener, on les met dans l’ordre du tournage, on en ajoute si le lieu le réclame.",
  theme_hook:
    "Rien ne se trouve sur place : chaque vidéo a son thème, son hook écrit en entier, son angle et sa promesse. C’est ce qu’on tourne, et c’est écrit avant de partir.",
};

/**
 * La famille de chaque typologie du référentiel (`hashtags.ts`).
 *
 * Exhaustif par construction : ajouter une typologie au référentiel ne compile
 * plus tant que sa famille n'est pas tranchée. C'est voulu — un client sans
 * famille aurait pris la plus légère par défaut, et serait parti en tournage
 * sans thème écrit.
 */
export const BRIEF_FAMILY_BY_CLIENT_TYPE: Record<LyfttClientType, BriefFamily> = {
  // Le lieu raconte : on couvre.
  restaurant: "lieu_recit",
  bar: "lieu_recit",
  boite_de_nuit: "lieu_recit",
  hotel: "lieu_recit",
  commerce: "lieu_recit",
  boucherie: "lieu_recit",
  // Le sujet s'écrit : un thème, un hook, une promesse par vidéo.
  automobile: "theme_hook",
  design: "theme_hook",
  artisan: "theme_hook",
  cuisiniste: "theme_hook",
  beaute: "theme_hook",
  loisirs: "theme_hook",
  paysagiste: "theme_hook",
  lyftt: "theme_hook",
};

/**
 * La famille d'un client, typologie inconnue comprise.
 *
 * Sans typologie lisible, on retient `theme_hook` : la plus exigeante. Un
 * dossier mal renseigné doit tomber du côté où l'on écrit les sujets, pas du
 * côté où une liste de plans cochée en trois clics suffit à passer.
 */
export function briefFamilyFor(clientType: LyfttClientType | null): BriefFamily {
  return clientType ? BRIEF_FAMILY_BY_CLIENT_TYPE[clientType] : "theme_hook";
}

/** L'unité comptée, selon la famille : un plan se coche, un thème s'écrit. */
export const BRIEF_UNITS: Record<BriefFamily, { one: string; many: string; written: string }> = {
  lieu_recit: { one: "plan", many: "plans", written: "cochés" },
  theme_hook: { one: "thème", many: "thèmes", written: "écrits" },
};

// ---------------------------------------------------------------------------
// 2. La matière du chemin de pensée
// ---------------------------------------------------------------------------

/** Un plan prêt à cocher, et ce qu'il faut en ramener. */
export interface ShotPreset {
  key: string;
  label: string;
  /** Ce que le cadreur doit obtenir, dit au cadreur. */
  hint: string;
}

/**
 * Les plans communs à tout tournage de lieu.
 *
 * Ils reviennent partout parce qu'ils manquent partout : sans façade on ne sait
 * pas où l'on est, sans plan de coupe le montage colle, et sans geste final la
 * vidéo s'arrête au lieu de finir.
 */
const SHOTS_COMMON: readonly ShotPreset[] = [
  { key: "facade", label: "Façade / enseigne", hint: "Situer le lieu en deux secondes, de jour comme allumé." },
  { key: "ensemble", label: "Vue d’ensemble intérieure", hint: "Un plan large tenu, caméra posée, pour ouvrir." },
  { key: "equipe", label: "L’équipe au travail", hint: "Des visages, des mains, un geste — jamais une pose." },
  { key: "produit", label: "Détail produit", hint: "Très près, lumière douce, le produit seul dans le cadre." },
  { key: "ambiance", label: "Ambiance / clients", hint: "Le lieu vivant. Accord oral avant de filmer des clients." },
  { key: "coupe", label: "Plans de coupe", hint: "Cinq ou six détails courts : c’est ce qui sauve le montage." },
  { key: "signature", label: "Le geste qui clôt", hint: "Le mouvement qu’on reconnaît : service, découpe, allumage." },
];

/**
 * Les plans propres à chaque typologie de la famille « lieu & récit ».
 *
 * Écrits dans le vocabulaire du métier, pas dans celui de l'agence : « coup de
 * feu », « dressage », « file d'entrée ». Une liste qu'on reconnaît se coche ;
 * une liste générique se saute.
 */
const SHOTS_BY_CLIENT_TYPE: Partial<Record<LyfttClientType, readonly ShotPreset[]>> = {
  restaurant: [
    { key: "salle", label: "La salle dressée", hint: "Avant le service, tables faites, lumière du lieu." },
    { key: "service", label: "Le service / coup de feu", hint: "Le rythme réel : passe, plats qui partent, salle qui remplit." },
    { key: "cuisine", label: "La cuisine", hint: "Feu, découpe, mains du chef. Casques et tabliers propres." },
    { key: "dressage", label: "Le dressage d’un plat", hint: "Du début à la fin, sans couper, puis le plat fini." },
    { key: "carte", label: "Deux ou trois plats de la carte", hint: "Ceux que le client veut vendre, pas ceux qui photographient bien." },
    { key: "terrasse", label: "Terrasse / extérieur", hint: "Si elle existe : c’est l’argument de la saison." },
  ],
  bar: [
    { key: "comptoir", label: "Le comptoir", hint: "Bouteilles, tireuse, verres : l’identité du lieu." },
    { key: "cocktail", label: "Une préparation en entier", hint: "Un cocktail ou un service pression, du geste au verre posé." },
    { key: "salle", label: "La salle qui se remplit", hint: "Deux moments : vide et propre, puis plein." },
    { key: "groupe", label: "Une tablée", hint: "Des gens qui trinquent, accord oral pris avant." },
    { key: "musique", label: "Musique / scène", hint: "Si programmation : l’artiste, le public, le son." },
  ],
  boite_de_nuit: [
    { key: "entree", label: "Entrée et file", hint: "L’attente, les videurs, l’enseigne : le début de la soirée." },
    { key: "dancefloor", label: "Le dancefloor plein", hint: "Au pic, pas à l’ouverture. Lumières comprises dans le cadre." },
    { key: "dj", label: "Le DJ en cabine", hint: "Mains, casque, public vu depuis la cabine." },
    { key: "bar", label: "Le bar en service", hint: "Les commandes qui partent, les verres qui s’alignent." },
    { key: "public", label: "Visages du public", hint: "Accord oral avant : une soirée se repartage, les visages aussi." },
  ],
  hotel: [
    { key: "accueil", label: "Accueil / réception", hint: "L’arrivée du client, telle qu’il la vit." },
    { key: "chambre", label: "Une chambre faite", hint: "Lumière naturelle, rideaux ouverts, lit impeccable." },
    { key: "bain", label: "La salle de bain", hint: "Le détail qui fait l’étoile : linge, robinetterie, produits." },
    { key: "petitdej", label: "Le petit-déjeuner", hint: "La table servie, puis les mains qui se servent." },
    { key: "exterieur", label: "Extérieur / vue", hint: "Ce qu’on ne peut pas reproduire ailleurs." },
    { key: "services", label: "Les services", hint: "Piscine, spa, bar, séminaire : ce qui se vend en plus." },
  ],
  commerce: [
    { key: "vitrine", label: "La vitrine", hint: "Ce que voit le passant, de face et en marchant." },
    { key: "rayons", label: "Les rayons / l’agencement", hint: "Un travelling lent : le client doit s’y retrouver." },
    { key: "conseil", label: "Le conseil au client", hint: "Le moment où le commerçant explique. C’est l’argument." },
    { key: "enmain", label: "Le produit en main", hint: "Pris, retourné, essayé : un produit qu’on touche se vend." },
    { key: "nouveautes", label: "Les nouveautés", hint: "Ce qui vient d’arriver, et que personne ne sait encore." },
  ],
  boucherie: [
    { key: "vitrine", label: "La vitrine remplie", hint: "Le matin, avant qu’elle se vide." },
    { key: "decoupe", label: "La découpe", hint: "Le geste au couteau, net, sans coupe au montage." },
    { key: "preparation", label: "Une préparation maison", hint: "Du produit brut au produit prêt à vendre." },
    { key: "produit", label: "Les pièces à mettre en avant", hint: "Celles que le boucher veut vendre cette semaine." },
    { key: "conseil", label: "Le conseil de cuisson", hint: "Le boucher parle : c’est la vidéo qui tourne le mieux." },
  ],
};

/**
 * La liste de plans proposée pour un client.
 *
 * Les plans du métier d'abord, les plans communs ensuite : on coche ce qui est
 * propre au lieu tant qu'on est concentré, et on finit par le socle.
 */
export function shotPresetsFor(clientType: LyfttClientType | null): ShotPreset[] {
  const own = (clientType ? SHOTS_BY_CLIENT_TYPE[clientType] : undefined) ?? [];
  return [...own, ...SHOTS_COMMON];
}

/** Un angle de thème, avec un hook écrit en entier pour montrer le niveau attendu. */
export interface ThemeAngle {
  key: string;
  label: string;
  /** Ce que l'angle cherche à provoquer chez celui qui regarde. */
  hint: string;
  /** Un hook réel, dit à voix haute. Le gabarit du niveau demandé. */
  hookExample: string;
}

/**
 * Les angles proposés à la famille « thème & hook ».
 *
 * Ils ne sont pas un menu décoratif : ils sont là pour qu'un thème ne se résume
 * jamais à un sujet (« parler de l'entretien »). Un angle dit *comment* on
 * entre dans le sujet, et le hook d'exemple dit à quel niveau d'écriture on
 * attend l'équipe — « très impactants », a demandé le propriétaire.
 */
export const THEME_ANGLES: readonly ThemeAngle[] = [
  {
    key: "avant_apres",
    label: "Avant / après",
    hint: "Montrer l’écart. Le plan de départ doit être filmé avant de toucher à quoi que ce soit.",
    hookExample: "Ce siège, le client voulait le changer. Regarde ce qu’il y avait dessous.",
  },
  {
    key: "savoir_faire",
    label: "Le geste qu’on ne voit jamais",
    hint: "Le détail technique qui justifie le prix, expliqué en dix secondes.",
    hookExample: "Si on saute cette étape, la peinture repart dans six mois.",
  },
  {
    key: "erreur_frequente",
    label: "L’erreur que tout le monde fait",
    hint: "Nommer une erreur courante, puis donner le bon geste.",
    hookExample: "Arrête de laver ta voiture en plein soleil. Je t’explique pourquoi.",
  },
  {
    key: "question_client",
    label: "La question qu’on nous pose tous les jours",
    hint: "Une vraie question de client, répondue sans détour.",
    hookExample: "« Combien de temps ça tient ? » On me la pose dix fois par semaine.",
  },
  {
    key: "coulisses",
    label: "Les coulisses",
    hint: "Ce qui se passe avant le résultat : préparation, atelier, choix du matériau.",
    hookExample: "Avant qu’une cuisine soit posée, il se passe trois semaines que personne ne voit.",
  },
  {
    key: "resultat_chiffre",
    label: "Le résultat en chiffres",
    hint: "Un chiffre vérifiable — durée, écart, quantité. Jamais un montant.",
    hookExample: "Quatre heures de travail. Une heure de séchage. Et ça change tout.",
  },
  {
    key: "portrait",
    label: "Portrait / prise de parole",
    hint: "Le dirigeant ou un membre de l’équipe, face caméra, sur un sujet qu’il maîtrise.",
    hookExample: "J’ai appris ce métier à seize ans. Voilà ce que je ferais différemment aujourd’hui.",
  },
  {
    key: "objection",
    label: "L’objection traitée",
    hint: "Prendre de front ce que le prospect pense sans le dire.",
    hookExample: "« C’est trop cher. » D’accord. Compare avec ce que tu paies deux fois.",
  },
  {
    key: "conseil_express",
    label: "Le conseil en trente secondes",
    hint: "Une astuce utile tout de suite, sans rien vendre.",
    hookExample: "Trente secondes pour savoir si ton entretien a été bien fait.",
  },
  {
    key: "nouveaute",
    label: "La nouveauté",
    hint: "Un service, un produit, un local : ce que les clients ne savent pas encore.",
    hookExample: "On vient de recevoir la machine qu’on attendait depuis un an.",
  },
];

export function themeAngle(key: string): ThemeAngle | null {
  return THEME_ANGLES.find((angle) => angle.key === key) ?? null;
}

/** Libellé d'un angle : la clé du référentiel, ou la saisie libre telle quelle. */
export function themeAngleLabel(key: string): string {
  return themeAngle(key)?.label ?? key.trim();
}

// ---------------------------------------------------------------------------
// 3. Le brief, et ce que l'application sait déjà
// ---------------------------------------------------------------------------

/** Bornes de saisie, tenues aux trois étages : champ, action serveur, base. */
export const BRIEF_LIMITS = {
  address: 400,
  accessNotes: 600,
  contactName: 120,
  contactPhone: 40,
  constraints: 1500,
  avoid: 1000,
  gearNotes: 1000,
  notes: 2000,
  themeTitle: 160,
  themeHook: 400,
  themeAngle: 120,
  themePromise: 300,
  themeNote: 300,
  photos: 2000,
  videos: 200,
  themes: 30,
} as const;

/**
 * Longueur minimale d'un hook pour être dit « écrit en entier ».
 *
 * Le propriétaire a été explicite : « des hooks à aller chercher », « rien à
 * trouver sur place ». Un hook est une phrase qu'on prononce ; « à voir » et
 * « accroche punchy » n'en sont pas. Vingt caractères ne font pas un bon hook,
 * mais ils écartent la case cochée pour la forme — et c'est tout ce qu'une
 * règle de longueur peut honnêtement faire.
 */
export const HOOK_MIN_LENGTH = 20;

/** Un thème, ou un plan coché : la même ligne, selon la famille. */
export interface ShootingBriefTheme {
  /** Identifiant stable côté écran — réordonner ne doit pas réécrire les clés. */
  id: string;
  /** Le sujet, ou le libellé du plan. */
  title: string;
  /** Famille « thème & hook » : la phrase dite en entier. */
  hook: string;
  /** Clé d'un angle du référentiel, ou une saisie libre. */
  angle: string;
  /** Ce que la vidéo promet à celui qui la regarde. */
  promise: string;
  /** Famille « lieu & récit » : la consigne de tournage de ce plan. */
  note: string;
}

export function emptyTheme(id: string, overrides: Partial<ShootingBriefTheme> = {}): ShootingBriefTheme {
  return { id, title: "", hook: "", angle: "", promise: "", note: "", ...overrides };
}

/** Le brief tel qu'il se saisit et tel qu'il se range. */
export interface ShootingBriefDraft {
  family: BriefFamily;
  /** Heure d'arrivée sur place, `HH:MM`. Ce n'est pas l'heure du rendez-vous client. */
  arrivalTime: string | null;
  address: string | null;
  /** Parking, étage, code, interphone : comment on entre. */
  accessNotes: string | null;
  contactName: string | null;
  contactPhone: string | null;
  /** Service en cours, zones interdites, bruit, personnes à ne pas filmer. */
  constraints: string | null;
  /** Ce que le client ne veut pas voir sortir. */
  avoid: string | null;
  /** Matériel et logistique : trépied, lumière, micro, batteries, cartes. */
  gearNotes: string | null;
  photosExpected: number | null;
  videosExpected: number | null;
  /** Date de livraison attendue, `AAAA-MM-JJ`. */
  deliveryOn: string | null;
  themes: readonly ShootingBriefTheme[];
  notes: string | null;
}

export function emptyBriefDraft(family: BriefFamily): ShootingBriefDraft {
  return {
    family,
    arrivalTime: null,
    address: null,
    accessNotes: null,
    contactName: null,
    contactPhone: null,
    constraints: null,
    avoid: null,
    gearNotes: null,
    photosExpected: null,
    videosExpected: null,
    deliveryOn: null,
    themes: [],
    notes: null,
  };
}

/**
 * Ce que l'application sait déjà du tournage, et qui sert à compter.
 *
 * Rien n'est recalculé ici : le rythme vendu vient de `client-formula.ts`, le
 * type de tournage et le lieu de la fiche du shooting, la date de la ligne de
 * budget. Le brief ne porte **aucun montant**, et ce contexte non plus.
 */
export interface ShootingBriefContext {
  clientName: string;
  /** Date civile du tournage, `AAAA-MM-JJ`. */
  date: string;
  clientType: LyfttClientType | null;
  kind: ShootingKind | null;
  /** Lieu déjà saisi sur la fiche du shooting, s'il l'est. */
  place: string | null;
  /** Responsable du tournage, côté agence. */
  leadName: string | null;
  /** Vidéos vendues par mois (rythme vendu). Sert de cible avant toute saisie. */
  monthlyVideos: number;
  /** Photos vendues par mois. Même usage. */
  monthlyPhotos: number;
}

// ---------------------------------------------------------------------------
// 4. Le compte attendu — « ton travail, c'est de pousser »
// ---------------------------------------------------------------------------

/**
 * Couverture minimale d'un tournage de lieu.
 *
 * « Peut-être qu'il y a 6 thèmes à sortir, peut-être 15, 20. » Six est le
 * plancher, et il est tenu par le montage : un film de salle se coupe à partir
 * de plusieurs séquences, et une seule vidéo livrée en demande déjà cinq ou six
 * plans distincts. Demander moins reviendrait à valider un tournage qui ne
 * donnera qu'une vidéo, sur un lieu qu'on ne revient pas filmer chaque semaine.
 */
export const LIEU_COVERAGE_FLOOR = 6;

/** Plafond de bon sens : au-delà, ce n'est plus un brief, c'est un planning. */
export const THEME_COUNT_CAP = BRIEF_LIMITS.themes;

/**
 * Combien de thèmes (ou de plans) ce tournage doit sortir.
 *
 * **Le compte se dérive de ce qui doit sortir du tournage**, et c'est la demande
 * du propriétaire : le nombre de vidéos à livrer. Une vidéo sans thème écrit est
 * une vidéo qu'on improvisera sur place, donc exactement ce que ce brief existe
 * pour empêcher.
 *
 * Trois cas, dans cet ordre :
 *
 * 1. **Les vidéos à livrer sont saisies** : c'est le compte. En famille
 *    « thème & hook » il n'est **pas gonflé** — demander huit thèmes pour quatre
 *    vidéos apprendrait à l'équipe à remplir des cases pour pouvoir clore, et le
 *    brief deviendrait ce qu'il remplace. En famille « lieu & récit », le
 *    plancher de couverture s'applique : on ne monte pas un film de service avec
 *    deux plans.
 * 2. **Rien n'est encore saisi** : le rythme vendu sert de cible (un shooting
 *    couvre le mois). L'équipe voit donc un objectif dès l'ouverture du brief,
 *    au lieu d'un zéro qui n'engage à rien.
 * 3. **Tournage photo** (aucune vidéo, des photos) : les photos répondent du
 *    compte — un sujet par dizaine de photos, trois au minimum. Sans quoi un
 *    shooting photo passerait sans qu'aucun sujet soit écrit.
 */
export function expectedThemeCount(input: {
  family: BriefFamily;
  videosExpected: number | null;
  photosExpected: number | null;
  monthlyVideos: number;
}): number {
  const videos = input.videosExpected ?? (input.monthlyVideos > 0 ? input.monthlyVideos : 0);
  const photos = input.photosExpected ?? 0;

  let expected = input.family === "lieu_recit"
    ? Math.max(videos, LIEU_COVERAGE_FLOOR)
    : Math.max(videos, 1);

  // Tournage photo : les photos portent le compte, faute de vidéos.
  if (videos === 0 && photos > 0) {
    expected = Math.max(expected, Math.min(10, Math.max(3, Math.ceil(photos / 10))));
  }

  return Math.min(expected, THEME_COUNT_CAP);
}

/** Un thème compte-t-il ? Un titre vide n'est pas un thème. */
export function isThemeFilled(theme: ShootingBriefTheme, family: BriefFamily): boolean {
  if (theme.title.trim().length < 3) return false;
  if (family === "lieu_recit") return true;
  return theme.hook.trim().length >= HOOK_MIN_LENGTH
    && theme.angle.trim().length > 0
    && theme.promise.trim().length >= 5;
}

/** Thèmes effectivement sortis du chemin de pensée. */
export function filledThemeCount(brief: ShootingBriefDraft): number {
  return brief.themes.filter((theme) => isThemeFilled(theme, brief.family)).length;
}

/**
 * « 6 thèmes attendus, 3 écrits » — la phrase du propriétaire, à la lettre.
 *
 * Elle est au même endroit pour l'écran, pour le PDF et pour l'e-mail : c'est
 * le compteur qui pousse, et deux formulations auraient affaibli les deux.
 */
export function briefProgressLabel(brief: ShootingBriefDraft, expected: number): string {
  const unit = BRIEF_UNITS[brief.family];
  const filled = filledThemeCount(brief);
  return `${expected} ${expected > 1 ? unit.many : unit.one} attendu${expected > 1 ? "s" : ""}, ${filled} ${unit.written}`;
}

/**
 * La phrase qui pousse, juste sous le compteur.
 *
 * Elle ne reproche rien et ne félicite pas : elle dit ce qu'il reste, et
 * pourquoi ça compte au moment où on part. Un message qui fait la morale finit
 * ignoré — le même raisonnement que pour l'e-mail du lundi 14 h.
 */
export function briefPushLine(brief: ShootingBriefDraft, expected: number): string {
  const unit = BRIEF_UNITS[brief.family];
  const missing = Math.max(0, expected - filledThemeCount(brief));

  if (missing > 0) {
    return brief.family === "lieu_recit"
      ? `Il en manque ${missing}. Un plan non coché est un plan qu’on ne ramène pas : on coupe au montage, on ne rattrape pas un plan manquant.`
      : `Il en manque ${missing}. Un thème non écrit est un thème qu’on cherchera sur place, caméra à la main.`;
  }

  return brief.family === "lieu_recit"
    ? "Couverture atteinte. Ajoutez-en si le lieu le permet : du rab au montage ne coûte rien, un plan manquant coûte un retour."
    : `Compte atteint. Ajoutez-en si le tournage le permet — un ${unit.one} de plus se garde pour la semaine suivante.`;
}

/**
 * Le rythme vendu, en clair, à côté du compteur.
 *
 * « La formule vendue » fait partie de la matière que le propriétaire veut
 * sous les yeux de l'équipe : un client à huit vidéos par mois ne se briefe pas
 * comme un client à deux. C'est une phrase, jamais un montant — le rythme dit
 * ce qu'on doit produire, pas ce qu'il coûte.
 */
export function briefFormulaLine(cadence: {
  photos?: number;
  videos?: number;
  stories?: number;
  visuals?: number;
}): string {
  const parts: string[] = [];
  const push = (count: number | undefined, one: string, many: string) => {
    if (typeof count === "number" && count > 0) parts.push(`${count} ${count > 1 ? many : one}`);
  };
  push(cadence.photos, "photo", "photos");
  push(cadence.videos, "vidéo", "vidéos");
  push(cadence.visuals, "visuel", "visuels");
  push(cadence.stories, "story", "stories");
  return parts.length > 0 ? `${parts.join(", ")} par mois` : "aucun rythme mensuel vendu";
}

// ---------------------------------------------------------------------------
// 5. La complétude — une règle, et ce qui manque, dit en français
// ---------------------------------------------------------------------------

/** Les parties du brief, pour que l'écran puisse ouvrir la bonne étape. */
export const BRIEF_FIELDS = [
  "arrivalTime",
  "address",
  "accessNotes",
  "contactName",
  "contactPhone",
  "constraints",
  "photosExpected",
  "videosExpected",
  "deliveryOn",
  "themes",
] as const;
export type BriefField = (typeof BRIEF_FIELDS)[number];

/** Étapes du chemin de pensée : un champ manquant renvoie à la bonne. */
export const BRIEF_STEPS = ["lieu", "contraintes", "livrables", "themes"] as const;
export type BriefStep = (typeof BRIEF_STEPS)[number];

export const BRIEF_STEP_LABELS: Record<BriefStep, string> = {
  lieu: "Où, quand, avec qui",
  contraintes: "Ce qui contraint",
  livrables: "Ce qui doit sortir",
  themes: "Les thèmes",
};

const FIELD_STEP: Record<BriefField, BriefStep> = {
  arrivalTime: "lieu",
  address: "lieu",
  accessNotes: "lieu",
  contactName: "lieu",
  contactPhone: "lieu",
  constraints: "contraintes",
  photosExpected: "livrables",
  videosExpected: "livrables",
  deliveryOn: "livrables",
  themes: "themes",
};

export function briefStepOf(field: BriefField): BriefStep {
  return FIELD_STEP[field];
}

/** Ce qui manque : le champ, l'étape où le remplir, et la phrase à lire. */
export interface BriefGap {
  field: BriefField;
  step: BriefStep;
  reason: string;
}

export interface BriefCompleteness {
  complete: boolean;
  /** Ce qui manque, dans l'ordre du chemin de pensée. Vide si complet. */
  missing: BriefGap[];
  expectedThemes: number;
  filledThemes: number;
}

function blank(value: string | null, min = 1): boolean {
  return (value ?? "").trim().length < min;
}

/**
 * Le brief est-il complet, et sinon que manque-t-il ?
 *
 * **Une liste de motifs, jamais un booléen seul** : « brief incomplet » n'a
 * jamais fait remplir un brief. L'écran affiche ces phrases, l'e-mail de la
 * réunion les reprend, le PDF les imprime en tête s'il est tiré trop tôt, et la
 * clôture du lundi les sert à l'animateur, shooting par shooting. Un seul
 * endroit les écrit.
 *
 * **Ce qui bloque** est ce sans quoi le cadreur ne peut pas travailler : l'heure
 * d'arrivée, l'adresse et l'accès, l'interlocuteur et son téléphone, les
 * contraintes du lieu, les deux comptes à livrer, la date de livraison, et les
 * thèmes jusqu'au compte attendu.
 *
 * **Ce qui ne bloque pas**, et c'est délibéré : « ce que le client veut
 * éviter », le matériel et les notes libres. Ils sont souvent vides pour de
 * bonnes raisons, et trois champs qu'on remplit par « rien » apprennent à
 * remplir tous les autres de la même façon. Les contraintes, elles, bloquent :
 * « personne à ne pas filmer » est une information qu'on ne découvre pas sur
 * place, et « aucune » y est une réponse valable — mais elle doit être écrite
 * par quelqu'un.
 */
export function shootingBriefComplete(
  brief: ShootingBriefDraft,
  context: ShootingBriefContext,
): BriefCompleteness {
  const missing: BriefGap[] = [];
  const add = (field: BriefField, reason: string) => missing.push({ field, step: FIELD_STEP[field], reason });

  if (blank(brief.arrivalTime)) add("arrivalTime", "Heure d’arrivée sur place à renseigner.");
  if (blank(brief.address, 5)) add("address", "Adresse complète du tournage à renseigner.");
  if (blank(brief.accessNotes, 3)) {
    add("accessNotes", "Accès à préciser : parking, étage, code ou interphone.");
  }
  if (blank(brief.contactName, 2)) add("contactName", "Interlocuteur sur place à nommer.");
  if (blank(brief.contactPhone, 6)) {
    add("contactPhone", "Téléphone de l’interlocuteur à renseigner : sur place, c’est le seul recours.");
  }
  if (blank(brief.constraints, 3)) {
    add(
      "constraints",
      "Contraintes sur place à écrire : horaires de service, zones interdites, bruit, personnes à ne pas filmer. « Aucune » est une réponse, mais elle doit être écrite.",
    );
  }

  if (brief.photosExpected === null) {
    add("photosExpected", "Nombre de photos à livrer à renseigner (0 si le tournage est vidéo seule).");
  }
  if (brief.videosExpected === null) {
    add("videosExpected", "Nombre de vidéos à livrer à renseigner (0 si le tournage est photo seule).");
  }
  if (blank(brief.deliveryOn)) add("deliveryOn", "Date de livraison attendue à renseigner.");

  const expectedThemes = expectedThemeCount({
    family: brief.family,
    videosExpected: brief.videosExpected,
    photosExpected: brief.photosExpected,
    monthlyVideos: context.monthlyVideos,
  });
  const filledThemes = filledThemeCount(brief);
  const unit = BRIEF_UNITS[brief.family];

  if (filledThemes < expectedThemes) {
    const short = expectedThemes - filledThemes;
    add(
      "themes",
      `${briefProgressLabel(brief, expectedThemes)} : il en manque ${short}.`,
    );
  }

  /*
   * Les thèmes commencés mais incomplets sont nommés un par un : « thème 2 : le
   * hook reste à écrire en entier » se corrige, « des thèmes sont incomplets »
   * se contourne. Trois au plus, pour que la liste reste lisible devant
   * l'équipe — le reste se compte.
   */
  const started = brief.themes
    .map((theme, index) => ({ theme, position: index + 1 }))
    .filter((entry) => entry.theme.title.trim().length > 0 && !isThemeFilled(entry.theme, brief.family));

  for (const entry of started.slice(0, 3)) {
    add("themes", `${capitalize(unit.one)} ${entry.position} (${entry.theme.title.trim()}) : ${themeGapReason(entry.theme, brief.family)}`);
  }
  if (started.length > 3) {
    add("themes", `Et ${started.length - 3} autre${started.length - 3 > 1 ? "s" : ""} ${started.length - 3 > 1 ? unit.many : unit.one} commencé${started.length - 3 > 1 ? "s" : ""} et laissé${started.length - 3 > 1 ? "s" : ""} en route.`);
  }

  return { complete: missing.length === 0, missing, expectedThemes, filledThemes };
}

/** Ce qui manque à un thème commencé, dit en une phrase. */
export function themeGapReason(theme: ShootingBriefTheme, family: BriefFamily): string {
  if (theme.title.trim().length < 3) return "le titre est trop court pour dire de quoi on parle.";
  if (family === "lieu_recit") return "rien ne manque.";

  const gaps: string[] = [];
  if (theme.hook.trim().length < HOOK_MIN_LENGTH) gaps.push("le hook reste à écrire en entier");
  if (theme.angle.trim().length === 0) gaps.push("l’angle reste à choisir");
  if (theme.promise.trim().length < 5) gaps.push("la promesse reste à dire");
  return gaps.length > 0 ? `${gaps.join(", ")}.` : "rien ne manque.";
}

function capitalize(value: string): string {
  return value.length === 0 ? value : `${value[0]!.toLocaleUpperCase("fr")}${value.slice(1)}`;
}

/**
 * Ce qui manque, en une ligne courte — pour l'e-mail et pour la ligne de
 * clôture, qui n'ont pas la place d'une liste.
 *
 * « brief complet », ou les trois premiers motifs. Le compte des autres est
 * donné : une phrase tronquée en silence laisse croire que tout est dit.
 */
export function briefShortfallLine(missing: readonly string[]): string {
  if (missing.length === 0) return "brief complet";
  const shown = missing.slice(0, 3).map((reason) => reason.replace(/\.$/, "").toLocaleLowerCase("fr"));
  const rest = missing.length - shown.length;
  return `brief incomplet : ${shown.join(" · ")}${rest > 0 ? ` · et ${rest} autre${rest > 1 ? "s" : ""} point${rest > 1 ? "s" : ""}` : ""}`;
}

/**
 * Thèmes déjà utilisés chez ce client, normalisés pour la comparaison.
 *
 * Sert à **ne pas se répéter** — la demande du propriétaire. Comparaison sans
 * accents ni casse : « Avant/après jantes » et « avant apres jantes » sont le
 * même sujet.
 */
export function normalizeThemeTitle(title: string): string {
  return title
    .trim()
    .toLocaleLowerCase("fr")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Les thèmes de ce brief déjà tournés chez ce client.
 *
 * **Un avertissement, jamais un blocage**, et seulement en famille
 * « thème & hook » : un plan de salle se refilme chaque trimestre, c'est
 * normal ; un hook déjà publié ne se republie pas. Bloquer sur une
 * ressemblance aurait fait renommer les thèmes pour passer, ce qui ne
 * supprime pas la répétition — ça la cache.
 */
export function repeatedThemes(
  brief: ShootingBriefDraft,
  previousTitles: readonly string[],
): string[] {
  if (brief.family !== "theme_hook") return [];
  const seen = new Set(previousTitles.map(normalizeThemeTitle).filter(Boolean));
  return brief.themes
    .filter((theme) => theme.title.trim().length > 0 && seen.has(normalizeThemeTitle(theme.title)))
    .map((theme) => theme.title.trim());
}

// ---------------------------------------------------------------------------
// 6. Le récapitulatif — ce que le cadreur emporte
// ---------------------------------------------------------------------------

/**
 * « Un vrai récapitulatif, presque un récapitulatif PDF à imprimer pour le
 * cadreur, pour qu'il le prenne et l'amène avec lui sur chaque tournage. »
 *
 * Le **contenu** du récapitulatif est décidé ici, pas dans le générateur de
 * PDF : l'ordre des blocs, les libellés, ce qui s'affiche quand un champ est
 * vide. Le module PDF ne fait que dessiner ce que cette fonction rend — c'est
 * ce qui permet de tester, sans produire un seul octet, que la feuille du
 * cadreur porte bien l'adresse, le téléphone et les hooks.
 *
 * Aucun montant : ni le prix du shooting, ni le forfait, ni le budget du
 * client n'entrent dans ce récapitulatif, et le générateur n'a donc aucun
 * champ d'où en tirer un.
 */
export interface BriefRecapField {
  label: string;
  value: string;
}

export interface BriefRecapSection {
  title: string;
  fields?: BriefRecapField[];
  /** Lignes libres : un plan, un thème avec son hook, une note. */
  lines?: string[];
}

export interface BriefRecap {
  title: string;
  subtitle: string;
  /** Rempli quand le brief est tiré avant d'être complet. */
  missing: string[];
  sections: BriefRecapSection[];
}

const RECAP_DAY = new Intl.DateTimeFormat("fr-FR", {
  weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
});

/** « jeudi 17 décembre 2026 ». Rend la date brute si elle est illisible. */
export function briefDayLabel(day: string): string {
  const parsed = new Date(`${day}T12:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? day : RECAP_DAY.format(parsed);
}

function value(raw: string | null, fallback = "à préciser"): string {
  const trimmed = (raw ?? "").trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

export function buildBriefRecap(
  brief: ShootingBriefDraft,
  context: ShootingBriefContext,
): BriefRecap {
  const completeness = shootingBriefComplete(brief, context);
  const unit = BRIEF_UNITS[brief.family];

  const counts: BriefRecapField[] = [
    { label: "Photos à livrer", value: brief.photosExpected === null ? "à préciser" : String(brief.photosExpected) },
    { label: "Vidéos à livrer", value: brief.videosExpected === null ? "à préciser" : String(brief.videosExpected) },
    { label: "Livraison attendue", value: brief.deliveryOn ? briefDayLabel(brief.deliveryOn) : "à préciser" },
    {
      label: unit.many.replace(/^./, (first) => first.toLocaleUpperCase("fr")),
      value: `${completeness.filledThemes} ${unit.written} sur ${completeness.expectedThemes} attendu${completeness.expectedThemes > 1 ? "s" : ""}`,
    },
  ];

  const themeLines = brief.themes
    .filter((theme) => theme.title.trim().length > 0)
    .map((theme, index) => {
      const position = `${index + 1}. ${theme.title.trim()}`;
      if (brief.family === "lieu_recit") {
        const note = theme.note.trim();
        return note ? `${position} — ${note}` : position;
      }
      const parts = [position];
      if (theme.angle.trim()) parts.push(`   Angle : ${themeAngleLabel(theme.angle)}`);
      parts.push(`   Hook : ${value(theme.hook, "à écrire")}`);
      if (theme.promise.trim()) parts.push(`   Promesse : ${theme.promise.trim()}`);
      if (theme.note.trim()) parts.push(`   Note : ${theme.note.trim()}`);
      return parts.join("\n");
    });

  const sections: BriefRecapSection[] = [
    {
      title: "Sur place",
      fields: [
        { label: "Arrivée", value: value(brief.arrivalTime, "heure à préciser") },
        { label: "Adresse", value: value(brief.address) },
        { label: "Accès", value: value(brief.accessNotes) },
        { label: "Interlocuteur", value: value(brief.contactName) },
        { label: "Téléphone", value: value(brief.contactPhone) },
        { label: "Responsable agence", value: value(context.leadName, "—") },
      ],
    },
    {
      title: "Contraintes",
      lines: [
        `Sur place : ${value(brief.constraints, "à écrire avant de partir")}`,
        `À éviter : ${value(brief.avoid, "rien de signalé")}`,
        `Matériel et logistique : ${value(brief.gearNotes, "rien de signalé")}`,
      ],
    },
    { title: "Ce qui doit sortir", fields: counts },
    {
      title: brief.family === "lieu_recit" ? "Les plans à ramener" : "Les thèmes, un par vidéo",
      lines: themeLines.length > 0 ? themeLines : ["Aucun " + unit.one + " écrit : le tournage part sans feuille de route."],
    },
    {
      title: "Notes libres",
      lines: [value(brief.notes, "—")],
    },
  ];

  return {
    title: `Brief shooting — ${context.clientName}`,
    subtitle: [
      briefDayLabel(context.date),
      context.kind ? KIND_LABELS[context.kind] : null,
      BRIEF_FAMILY_LABELS[brief.family],
    ].filter(Boolean).join(" · "),
    missing: completeness.missing.map((gap) => gap.reason),
    sections,
  };
}

const KIND_LABELS: Record<ShootingKind, string> = {
  photo: "Photo",
  video: "Vidéo",
  photo_video: "Photo et vidéo",
};

/**
 * Nom du fichier PDF : le client et la date, et rien d'autre.
 *
 * Le cadreur en a trois sur son téléphone le même mois : « brief.pdf » ne lui
 * sert à rien. Réduit à l'ASCII — un accent ou une apostrophe dans un en-tête
 * `Content-Disposition` se négocie mal selon le navigateur.
 */
export function briefPdfFileName(clientName: string, date: string): string {
  const slug = clientName
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase()
    .slice(0, 40);
  return `brief-${slug || "shooting"}-${date}.pdf`;
}
