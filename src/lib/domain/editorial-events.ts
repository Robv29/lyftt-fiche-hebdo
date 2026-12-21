import { nextDay, todayInParis } from "./client-lifecycle";
import { LYFTT_CLIENT_TYPES, type LyfttClientType } from "./hashtags";

/**
 * Les événements du calendrier éditorial, et les clients qu'ils concernent.
 *
 * Un restaurant qui découvre la Saint-Valentin le 10 février a perdu la
 * Saint-Valentin : il faut tourner, monter, faire valider, puis publier. Cet
 * agenda-là n'était nulle part — il vivait dans la tête de l'équipe, et c'est
 * toujours la même chose qui arrive à ce qui vit dans une tête : les années
 * chargées, il saute.
 *
 * Module pur : la liste des événements, leur date pour une année donnée, les
 * typologies qu'ils concernent, et le message prêt à envoyer. Il ne lit aucune
 * base et n'envoie rien.
 *
 * **La liste est volontairement locale et fixe.** Aucune IA, aucune API
 * extérieure : un calendrier commercial français ne bouge pas d'une année sur
 * l'autre, et une liste qu'on peut lire en entier est une liste qu'on peut
 * corriger. Ce qui manque s'ajoute ici, en une ligne.
 */

/**
 * Combien de jours à l'avance on prévient.
 *
 * Un mois, comme demandé : c'est le délai qui laisse tenir la chaîne complète
 * — décider, tourner, monter, faire valider, publier plusieurs fois. En deçà,
 * on ne prévient pas, on annonce une occasion manquée.
 */
export const EVENT_LEAD_DAYS = 30;

/**
 * Jours entre la décision et l'événement.
 *
 * C'est la date que le message demande au client : deux semaines pour tourner
 * et publier, sans quoi on tourne la veille et on publie le jour même.
 */
export const EVENT_DECISION_DAYS = 14;

export type EventDateRule =
  /** Date fixe : 14 février, 31 octobre. */
  | { kind: "fixe"; month: number; day: number }
  /** Le n-ième jour de la semaine du mois ; `nth: -1` pour le dernier. */
  | { kind: "jour"; month: number; weekday: number; nth: number }
  /** Pâques, ou un jour compté à partir de Pâques. */
  | { kind: "paques"; offset: number }
  /** Fête des mères française : voir `mothersDayFr`. */
  | { kind: "fete-meres" }
  /** Soldes d'hiver : deuxième mercredi de janvier, avancé s'il tombe trop tard. */
  | { kind: "soldes-hiver" }
  /** Soldes d'été : dernier mercredi de juin, avancé s'il tombe trop tard. */
  | { kind: "soldes-ete" };

export interface EditorialEvent {
  id: string;
  /** Le nom tel qu'on le dit. */
  label: string;
  rule: EventDateRule;
  /** Les typologies concernées. Vide = tous les clients en gestion. */
  types: readonly LyfttClientType[];
  /**
   * Ce qu'il y a à faire, écrit pour être lu par le client.
   *
   * **Toujours un verbe à l'infinitif** : la phrase du message est « c'est
   * l'occasion de … ». « les commandes » y donnait « l'occasion de les
   * commandes », et un message mal écrit coûte plus cher qu'un message absent.
   */
  angle: string;
  /**
   * Date indicative plutôt que certaine.
   *
   * Les soldes et la rentrée sont fixés chaque année par décret ou par le
   * calendrier scolaire, et varient selon les départements. Mieux vaut écrire
   * « vers le 8 janvier » que donner une date fausse avec aplomb.
   */
  approximate?: boolean;
}

/**
 * Le calendrier.
 *
 * Chaque entrée est un rendez-vous commercial que les clients de l'agence
 * vivent réellement : on y mange, on y achète, on y réserve. Les fêtes sans
 * conséquence sur un commerce n'y sont pas — une alerte qui ne sert à rien
 * apprend à ignorer les alertes.
 */
export const EDITORIAL_EVENTS: readonly EditorialEvent[] = [
  {
    id: "galette",
    label: "Galette des rois",
    rule: { kind: "fixe", month: 1, day: 6 },
    types: ["boucherie", "commerce", "restaurant"],
    angle: "montrer la galette et ouvrir les commandes",
  },
  {
    id: "soldes-hiver",
    label: "Soldes d’hiver",
    rule: { kind: "soldes-hiver" },
    types: ["commerce", "design", "cuisiniste", "beaute"],
    angle: "annoncer les premières pièces soldées, avant que tout le monde le fasse le même matin",
    approximate: true,
  },
  {
    id: "chandeleur",
    label: "Chandeleur",
    rule: { kind: "fixe", month: 2, day: 2 },
    types: ["restaurant", "commerce"],
    angle: "filmer la pâte à la poêle : c’est le genre de plan qui tourne tout seul",
  },
  {
    id: "saint-valentin",
    label: "Saint-Valentin",
    rule: { kind: "fixe", month: 2, day: 14 },
    types: ["restaurant", "bar", "beaute", "hotel", "commerce", "design"],
    angle: "présenter l’offre du soir ou l’idée de cadeau, et ouvrir les réservations",
  },
  {
    id: "journee-femmes",
    label: "Journée internationale des droits des femmes",
    rule: { kind: "fixe", month: 3, day: 8 },
    types: ["beaute", "commerce"],
    angle: "donner la parole aux femmes de l’équipe, sans en faire une promotion",
  },
  {
    id: "printemps",
    label: "Arrivée du printemps",
    rule: { kind: "fixe", month: 3, day: 20 },
    types: ["paysagiste", "commerce", "design", "cuisiniste", "restaurant"],
    angle: "montrer la terrasse, le jardin ou la collection qui change de saison",
  },
  {
    id: "paques",
    label: "Pâques",
    rule: { kind: "paques", offset: 0 },
    types: ["restaurant", "boucherie", "commerce", "hotel", "loisirs"],
    angle: "annoncer le menu du dimanche, les commandes à passer ou la chasse aux œufs",
  },
  {
    id: "premier-mai",
    label: "1er mai",
    rule: { kind: "fixe", month: 5, day: 1 },
    types: ["commerce", "paysagiste", "restaurant", "artisan"],
    angle: "dire ce qui est ouvert, ce qui est fermé, et le muguet s’il y en a",
  },
  {
    id: "fete-meres",
    label: "Fête des mères",
    rule: { kind: "fete-meres" },
    types: ["restaurant", "beaute", "commerce", "boucherie", "design", "hotel"],
    angle: "proposer l’idée de cadeau ou la table du dimanche, assez tôt pour qu’elle soit réservée",
  },
  {
    id: "fete-peres",
    label: "Fête des pères",
    rule: { kind: "jour", month: 6, weekday: 7, nth: 3 },
    types: ["restaurant", "commerce", "boucherie", "artisan", "automobile"],
    angle: "montrer l’idée de cadeau en situation, plutôt qu’en vitrine",
  },
  {
    id: "fete-musique",
    label: "Fête de la musique",
    rule: { kind: "fixe", month: 6, day: 21 },
    types: ["bar", "restaurant", "boite_de_nuit"],
    angle: "annoncer la programmation de la soirée, avec l’heure et le nom des artistes",
  },
  {
    id: "soldes-ete",
    label: "Soldes d’été",
    rule: { kind: "soldes-ete" },
    types: ["commerce", "design", "cuisiniste", "beaute"],
    angle: "annoncer les premières pièces soldées, et ce qu’il reste en taille",
    approximate: true,
  },
  {
    id: "vacances-ete",
    label: "Début des vacances d’été",
    rule: { kind: "fixe", month: 7, day: 5 },
    types: ["hotel", "loisirs", "restaurant", "bar"],
    angle: "donner les horaires d’été, les disponibilités qui restent, et ce qu’on vient chercher ici en juillet",
    approximate: true,
  },
  {
    id: "rentree",
    label: "Rentrée",
    rule: { kind: "fixe", month: 9, day: 1 },
    // La formation y a sa place : septembre est le mois où les plans de
    // formation et les budgets d'accompagnement se décident pour l'année.
    types: ["commerce", "restaurant", "loisirs", "beaute", "artisan", "cuisiniste", "formation"],
    angle: "reprendre la parole : nouveaux horaires, nouveautés, et ce qui a changé cet été",
    approximate: true,
  },
  {
    id: "halloween",
    label: "Halloween",
    rule: { kind: "fixe", month: 10, day: 31 },
    types: ["bar", "boite_de_nuit", "restaurant", "loisirs", "commerce"],
    angle: "montrer la soirée, la décoration ou la carte du jour — c’est un événement très visuel",
  },
  {
    id: "beaujolais",
    label: "Beaujolais nouveau",
    rule: { kind: "jour", month: 11, weekday: 4, nth: 3 },
    types: ["bar", "restaurant"],
    angle: "annoncer l’heure d’ouverture et ce qu’on sert avec",
  },
  {
    id: "black-friday",
    label: "Black Friday",
    rule: { kind: "jour", month: 11, weekday: 5, nth: 4 },
    types: ["commerce", "cuisiniste", "beaute", "design", "automobile", "loisirs"],
    angle: "décider maintenant s’il y a une offre, et laquelle : c’est la semaine la plus encombrée de l’année",
  },
  {
    id: "noel",
    label: "Noël",
    rule: { kind: "fixe", month: 12, day: 25 },
    // Aucun métier n'y échappe : horaires, commandes, fermeture, cadeaux.
    types: [],
    angle: "annoncer les commandes, les horaires de fin d’année et les dates de fermeture",
  },
  {
    id: "reveillon",
    label: "Réveillon du 31",
    rule: { kind: "fixe", month: 12, day: 31 },
    types: ["restaurant", "bar", "boite_de_nuit", "hotel"],
    angle: "présenter le menu ou la soirée, et ouvrir les réservations",
  },
];

/* ------------------------------------------------------------------ dates */

function iso(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Jour de la semaine, 1 = lundi … 7 = dimanche, comme partout dans l'app. */
export function weekdayOf(date: string): number {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

/** Nombre de jours du mois, sans dépendre du fuseau. */
function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Le n-ième `weekday` du mois ; `nth: -1` rend le dernier. */
function nthWeekday(year: number, month: number, weekday: number, nth: number): string {
  if (nth < 0) {
    for (let day = daysInMonth(year, month); day >= 1; day -= 1) {
      if (weekdayOf(iso(year, month, day)) === weekday) return iso(year, month, day);
    }
    return iso(year, month, daysInMonth(year, month));
  }
  let seen = 0;
  for (let day = 1; day <= daysInMonth(year, month); day += 1) {
    if (weekdayOf(iso(year, month, day)) !== weekday) continue;
    seen += 1;
    if (seen === nth) return iso(year, month, day);
  }
  return iso(year, month, daysInMonth(year, month));
}

/**
 * Dimanche de Pâques, par l'algorithme de Meeus pour le calendrier grégorien.
 *
 * Calculé plutôt que tabulé : une table se périme, et personne ne pense à la
 * rallonger avant l'année où elle manque.
 */
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return iso(year, month, day);
}

/**
 * Exporté pour les événements locaux, qui comptent la même date limite.
 *
 * Deux façons de reculer de quatorze jours finiraient par ne plus tomber le
 * même jour — c'est la seule raison pour laquelle cette fonction sort d'ici.
 */
export function addDays(date: string, days: number): string {
  let result = date;
  for (let step = 0; step < Math.abs(days); step += 1) {
    result = days > 0 ? nextDay(result) : previousDay(result);
  }
  return result;
}

function previousDay(date: string): string {
  const at = new Date(`${date}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() - 1);
  return at.toISOString().slice(0, 10);
}

/**
 * Fête des mères, règle française.
 *
 * Dernier dimanche de mai — **sauf** si la Pentecôte tombe ce jour-là, auquel
 * cas elle est reportée au premier dimanche de juin. Le cas se produit environ
 * une année sur cinq : l'ignorer donnerait une date fausse sans prévenir.
 */
export function mothersDayFr(year: number): string {
  const lastMay = nthWeekday(year, 5, 7, -1);
  const pentecost = addDays(easterSunday(year), 49);
  if (lastMay !== pentecost) return lastMay;
  return nthWeekday(year, 6, 7, 1);
}

/**
 * Soldes d'hiver : deuxième mercredi de janvier, ramené au premier s'il tombe
 * après le 12. Les dates réelles sont fixées par décret et varient selon les
 * départements : l'événement est marqué comme indicatif.
 */
function winterSales(year: number): string {
  const second = nthWeekday(year, 1, 3, 2);
  return Number(second.slice(8, 10)) > 12 ? nthWeekday(year, 1, 3, 1) : second;
}

/** Soldes d'été : dernier mercredi de juin, ramené à l'avant-dernier après le 28. */
function summerSales(year: number): string {
  const last = nthWeekday(year, 6, 3, -1);
  return Number(last.slice(8, 10)) > 28 ? addDays(last, -7) : last;
}

/** La date de l'événement pour une année donnée. */
export function eventDate(event: EditorialEvent, year: number): string {
  switch (event.rule.kind) {
    case "fixe":
      return iso(year, event.rule.month, event.rule.day);
    case "jour":
      return nthWeekday(year, event.rule.month, event.rule.weekday, event.rule.nth);
    case "paques":
      return addDays(easterSunday(year), event.rule.offset);
    case "fete-meres":
      return mothersDayFr(year);
    case "soldes-hiver":
      return winterSales(year);
    case "soldes-ete":
      return summerSales(year);
  }
}

/** Jours pleins entre deux dates ISO. */
export function daysBetween(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  return Math.round((end - start) / 86_400_000);
}

export interface UpcomingEvent {
  event: EditorialEvent;
  /** Date de l'événement, dans l'année où il tombe. */
  date: string;
  /** Jours restants, zéro le jour même. */
  daysUntil: number;
  /** Date limite pour décider, jamais dans le passé. */
  decideBy: string;
}

/**
 * Les événements à préparer, du plus proche au plus lointain.
 *
 * Regarde l'année en cours **et la suivante** : sans quoi, chaque 1er décembre,
 * la galette des rois et les soldes d'hiver disparaîtraient de l'écran jusqu'au
 * 1er janvier — c'est-à-dire précisément pendant le mois où il faut les
 * préparer.
 */
export function upcomingEvents(
  today: string = todayInParis(),
  leadDays: number = EVENT_LEAD_DAYS,
): UpcomingEvent[] {
  const year = Number(today.slice(0, 4));
  const found: UpcomingEvent[] = [];

  for (const event of EDITORIAL_EVENTS) {
    for (const candidate of [year, year + 1]) {
      const date = eventDate(event, candidate);
      const daysUntil = daysBetween(today, date);
      if (daysUntil < 0 || daysUntil > leadDays) continue;
      const decideBy = daysUntil <= EVENT_DECISION_DAYS ? today : addDays(date, -EVENT_DECISION_DAYS);
      found.push({ event, date, daysUntil, decideBy });
    }
  }

  return found.sort((first, second) => first.daysUntil - second.daysUntil || first.event.id.localeCompare(second.event.id));
}

/**
 * Cet événement concerne-t-il cette typologie ?
 *
 * Une fiche sans typologie ne concerne rien : on ne sait pas à quel métier on
 * parlerait. Les dossiers qu'on ne sollicite jamais — l'agence elle-même, un
 * compte d'essai, un client qui a demandé le silence — ne se reconnaissent
 * **pas** à leur typologie : dans les faits, la typologie de l'agence est celle
 * d'un de ses clients, et inversement. C'est le réglage par dossier qui tranche,
 * à la lecture, et non cette règle.
 */
export function eventConcerns(event: EditorialEvent, type: LyfttClientType | null): boolean {
  if (type === null) return false;
  return event.types.length === 0 || event.types.includes(type);
}

/* --------------------------------------------------------------- message */

const LONG_DATE = new Intl.DateTimeFormat("fr-FR", {
  weekday: "long", day: "numeric", month: "long", timeZone: "UTC",
});

const SHORT_DATE = new Intl.DateTimeFormat("fr-FR", {
  day: "numeric", month: "long", timeZone: "UTC",
});

export function formatEventDate(date: string, approximate = false): string {
  const written = LONG_DATE.format(new Date(`${date}T00:00:00Z`));
  return approximate ? `autour du ${SHORT_DATE.format(new Date(`${date}T00:00:00Z`))}` : `le ${written}`;
}

/**
 * « de montrer », mais « d’annoncer ».
 *
 * L'élision devant une voyelle : sans elle, la phrase la plus visible du
 * message — celle que le client lit en premier — porte une faute de français.
 */
export function elide(word: string): string {
  return /^[aàâeéèêiîoôuûyh]/i.test(word.trim()) ? "d’" : "de ";
}

export function typeLabel(type: LyfttClientType | null): string | null {
  return LYFTT_CLIENT_TYPES.find((entry) => entry.id === type)?.label ?? null;
}

/**
 * Le message à copier, puis à envoyer au client.
 *
 * Copié-collé et non envoyé : c'est une proposition commerciale adressée à un
 * client, pas une notification. Elle part de la main de quelqu'un, qui l'aura
 * relue — et qui saura, lui, que ce client a fermé en août ou qu'il déteste
 * Halloween.
 *
 * Aucun montant n'y figure, jamais : ni ici, ni dans la réunion, ni dans le
 * brief. Ce que coûte une opération se discute de vive voix.
 */
export function eventClientMessage(input: {
  upcoming: UpcomingEvent;
  clientName: string;
}): string {
  const { upcoming, clientName } = input;
  const when = formatEventDate(upcoming.date, upcoming.event.approximate);
  /*
   * Sous deux semaines, la date limite est aujourd'hui même : écrire « avant le
   * 18 décembre » dans un message envoyé le 18 décembre ferait passer l'agence
   * pour une machine. On dit alors ce qui est vrai — c'est maintenant.
   */
  const urgent = upcoming.daysUntil <= EVENT_DECISION_DAYS;
  const deadline = urgent
    ? "dites-nous vite"
    : `dites-nous avant le ${SHORT_DATE.format(new Date(`${upcoming.decideBy}T00:00:00Z`))}`;
  /*
   * « Hello ! », sans prénom et sans signature.
   *
   * Le message se copie dans la conversation déjà ouverte avec le client —
   * WhatsApp, le plus souvent. Un prénom y est redondant (on sait à qui on
   * écrit) et devient faux dès qu'un groupe compte deux personnes ; une
   * signature, dans un fil où le nom de l'agence est en haut de l'écran, donne
   * le ton d'un publipostage. Ce qui reste est ce qu'on dirait de vive voix.
   */
  return [
    "Hello !",
    "",
    `${upcoming.event.label}, c’est ${when} — dans ${upcoming.daysUntil} jour${upcoming.daysUntil > 1 ? "s" : ""}.`,
    "",
    `Pour ${clientName}, c’est l’occasion ${elide(upcoming.event.angle)}${upcoming.event.angle}.`,
    "",
    `Si vous voulez qu’on le prépare, ${deadline} ce que vous souhaitez mettre en avant : on cale le tournage et les publications derrière.`,
  ].join("\n");
}
