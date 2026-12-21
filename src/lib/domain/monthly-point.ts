import { todayInParis } from "./client-lifecycle";

/**
 * Le point mensuel d'un client : proposé, réservé, honoré — ou resté lettre
 * morte.
 *
 * Chaque mois, l'agence propose à ses clients en gestion un rendez-vous de
 * suivi avec Théo, par e-mail, avec un lien de réservation. Jusqu'ici l'affaire
 * s'arrêtait là : le clic partait chez le prestataire d'agenda et **rien ne
 * revenait**. Personne ne pouvait dire, un lundi matin, quels clients avaient
 * pris leur point ce mois-ci, ni lesquels étaient muets depuis trois mois — qui
 * est précisément le signal qu'un client décroche.
 *
 * Ce module ne tient que la règle. Il ne sait ni envoyer un e-mail, ni lire une
 * base : il dit dans quel état se trouve un point, comment cet état se raconte
 * en français, et à partir de quand un silence devient un sujet.
 *
 * **Un mois, un point.** La période est toujours le premier jour du mois, à
 * l'heure de Paris : deux réservations le même mois ne font pas deux points, et
 * un rendez-vous pris le 31 janvier pour le 2 février reste le point de janvier
 * — c'est le mois où on l'a proposé qui compte, pas celui où il tombe.
 */

export type MonthlyPointState =
  /**
   * Proposé par e-mail, sans réponse à ce jour.
   *
   * Cet état ne s'**enregistre** pas : la proposition est déjà consignée par la
   * campagne du bilan mensuel, dans `client_follow_up_emails`. Le redire ici
   * ferait deux vérités pour un seul fait, et c'est toujours la moins lue qui
   * finit par mentir. Il se déduit donc : une invitation partie ce mois-ci, et
   * aucune réservation.
   */
  | "propose"
  /** Le client a réservé un créneau. */
  | "reserve"
  /** Le rendez-vous a eu lieu. */
  | "honore"
  /** Réservé puis annulé : il faut reproposer. */
  | "annule";

export const MONTHLY_POINT_STATES: readonly MonthlyPointState[] = [
  "propose",
  "reserve",
  "honore",
  "annule",
];

/** D'où vient l'information : l'agenda, ou quelqu'un de l'équipe. */
export type MonthlyPointSource = "agenda" | "manuel";

/**
 * L'état du mois en cours.
 *
 * `proposed` vient de la campagne d'envoi, `points` de l'agenda et de l'équipe.
 * Rend `null` quand on n'a ni proposé ni rien constaté : ce client n'est pas
 * « sans réponse », on ne lui a simplement rien demandé.
 */
export function currentMonthlyPointState(
  points: readonly MonthlyPoint[],
  /**
   * Une invitation est-elle partie ce mois-ci ? `null` quand celui qui regarde
   * n'a pas le droit de le savoir : le commercial lit le portefeuille mais pas
   * les e-mails envoyés aux clients. Lui afficher « pas encore proposé » parce
   * que la table lui est fermée serait un mensonge produit par une permission.
   */
  proposed: boolean | null,
  today: string = todayInParis(),
): MonthlyPointState | null {
  const period = monthlyPointPeriod(today);
  const current = points.find((point) => point.period === period);
  if (current !== undefined) return current.state;
  return proposed === true ? "propose" : null;
}

export interface MonthlyPoint {
  /** Premier jour du mois concerné, `AAAA-MM-01`. */
  period: string;
  state: MonthlyPointState;
  /** Le créneau réservé, quand il y en a un. */
  scheduledFor: string | null;
  source: MonthlyPointSource;
}

/** Le mois auquel un point se rattache : celui où il est proposé. */
export function monthlyPointPeriod(today: string = todayInParis()): string {
  return `${today.slice(0, 7)}-01`;
}

/**
 * Le mot qui s'affiche, et il ne juge personne.
 *
 * « Sans réponse » et non « n'a pas répondu » : le client n'a rien à se
 * reprocher, c'est à l'agence de le relancer. La nuance paraît mince ; elle
 * décide du ton de toute la colonne.
 */
export const MONTHLY_POINT_WORDS: Record<MonthlyPointState, string> = {
  propose: "Sans réponse",
  reserve: "Réservé",
  honore: "Fait",
  annule: "Annulé",
};

/**
 * L'état d'un client sur le mois en cours, quand on n'a aucune ligne.
 *
 * Un client sans ligne n'est pas « sans réponse » : on ne lui a peut-être rien
 * proposé — il vient d'arriver, ou le mois commence. Dire « sans réponse »
 * reviendrait à lui reprocher un silence qu'on n'a pas provoqué.
 */
export const MONTHLY_POINT_NOT_PROPOSED = "Pas encore proposé";

/**
 * Ce qu'on écrit quand on ignore si l'invitation est partie.
 *
 * Une absence de réservation, elle, se constate dans tous les cas : c'est le
 * seul fait qu'on puisse affirmer sans lire les envois.
 */
export const MONTHLY_POINT_NO_BOOKING = "Aucune réservation";

/**
 * Depuis combien de mois ce client n'a pas pris son point.
 *
 * Compté sur les points **honorés ou réservés**, et pas sur les propositions :
 * envoyer douze e-mails sans jamais voir le client n'est pas un suivi. Rend
 * `null` quand on n'a jamais rien enregistré, parce qu'un dossier sans
 * historique n'est pas un dossier en retard — c'est un dossier qu'on vient
 * d'ouvrir, ou qui précède cette mesure.
 */
export function monthsWithoutPoint(
  points: readonly MonthlyPoint[],
  today: string = todayInParis(),
): number | null {
  const held = points
    .filter((point) => point.state === "reserve" || point.state === "honore")
    .map((point) => point.period)
    .sort();
  const last = held[held.length - 1];
  if (last === undefined) return null;
  return monthsBetween(last, monthlyPointPeriod(today));
}

/** Nombre de mois pleins entre deux premiers-du-mois. */
export function monthsBetween(from: string, to: string): number {
  const [fromYear, fromMonth] = from.split("-").map(Number);
  const [toYear, toMonth] = to.split("-").map(Number);
  return (toYear! - fromYear!) * 12 + (toMonth! - fromMonth!);
}

/**
 * À partir de quand un silence devient un sujet.
 *
 * Trois mois, et le chiffre est ici seul. Deux mois arrivent couramment — un
 * client en vacances, un mois chargé —, et en faire une alerte apprendrait à
 * l'ignorer. Trois mois sans jamais voir son client, c'est un client qu'on ne
 * connaît plus, et c'est la définition d'un dossier qui s'en va.
 */
export const MONTHLY_POINT_SILENCE_MONTHS = 3;

export function monthlyPointSilent(
  points: readonly MonthlyPoint[],
  today: string = todayInParis(),
): boolean {
  const months = monthsWithoutPoint(points, today);
  return months !== null && months >= MONTHLY_POINT_SILENCE_MONTHS;
}

/**
 * Depuis combien de mois d'affilée on propose ce point sans jamais le tenir.
 *
 * Ce n'est pas la même question que `monthsWithoutPoint`, et la différence est
 * tout l'intérêt. Celle-là compte le silence depuis le dernier point tenu, mois
 * creux compris — y compris ceux où l'agence n'a rien proposé. Celle-ci ne
 * compte que les mois où **on a demandé et où rien n'est venu**. Un client à qui
 * on n'a rien envoyé n'a rien manqué : le reproche serait pour nous.
 *
 * On s'arrête au mois dernier. Le mois en cours n'est pas fini : une invitation
 * partie le 2 ne devient pas un rendez-vous manqué le 5, et compter le mois en
 * cours ferait apparaître l'alerte le lendemain de l'envoi, chaque mois, pour
 * tout le monde.
 *
 * Un point réservé puis annulé compte comme manqué. Il faut le reproposer, et
 * c'est bien le rendez-vous qui n'a pas eu lieu.
 *
 * @param points Les points enregistrés, tous mois confondus.
 * @param proposedPeriods Les mois où une invitation est effectivement partie.
 */
export function monthlyPointMisses(
  points: readonly MonthlyPoint[],
  proposedPeriods: readonly string[],
  today: string = todayInParis(),
): number {
  const proposed = new Set(proposedPeriods.filter((period) => period >= MONTHLY_POINT_TRACKED_SINCE));
  const held = new Set(
    points
      .filter((point) => point.state === "reserve" || point.state === "honore")
      .map((point) => point.period),
  );

  let misses = 0;
  let period = previousPeriod(monthlyPointPeriod(today));
  while (proposed.has(period) && !held.has(period)) {
    misses += 1;
    period = previousPeriod(period);
  }
  return misses;
}

/** Le premier du mois précédent. */
function previousPeriod(period: string): string {
  const [year, month] = period.split("-").map(Number);
  const shifted = month! === 1 ? { year: year! - 1, month: 12 } : { year: year!, month: month! - 1 };
  return `${shifted.year}-${String(shifted.month).padStart(2, "0")}-01`;
}

/**
 * Le premier mois dont l'absence de réservation veut dire quelque chose.
 *
 * Avant, l'invitation mensuelle portait un lien **Calendly**, et rien ne
 * revenait : le clic partait chez le prestataire et l'app n'en savait rien.
 * Soixante-huit invitations sont parties entre le 5 octobre et le 5 décembre
 * 2026 sans qu'une seule réservation soit enregistrée — non pas parce que
 * personne n'a réservé, mais parce que personne ne pouvait le savoir.
 *
 * Le lien est passé sur Cal.com le 18 décembre 2026, en même temps que le
 * webhook qui ramène les réservations (`/api/rendez-vous/cal`). La première
 * invitation dont le silence se constate vraiment est donc celle de janvier
 * 2027.
 *
 * Sans ce plancher, l'alerte accuserait tout le portefeuille dès son premier
 * jour, pour une faute qui n'est pas celle des clients. Une alerte qui se
 * trompe sur vingt-deux dossiers n'est pas une alerte prudente : c'est une
 * alerte qu'on apprend à fermer, et qui ne servira plus le jour où elle aura
 * raison.
 *
 * Ce plancher se retire le jour où l'historique Calendly sera repris — pas
 * avant.
 */
export const MONTHLY_POINT_TRACKED_SINCE = "2027-01-01";

/**
 * À partir de combien de points manqués on alerte.
 *
 * Deux, parce que Robin l'a demandé ainsi, et la demande se tient : un mois
 * sauté arrive à tout le monde — un déplacement, une semaine chargée —, mais
 * deux invitations de suite sans réponse ne sont plus un contretemps, c'est une
 * habitude qui s'installe. C'est aussi le dernier moment où un coup de fil
 * suffit encore.
 *
 * À ne pas confondre avec `MONTHLY_POINT_SILENCE_MONTHS`, qui vaut trois : ce
 * seuil-là marque un dossier qu'on ne connaît plus, et il se compte autrement.
 * Les deux coexistent parce qu'ils ne disent pas la même chose — celui-ci
 * appelle une relance, l'autre un constat.
 */
export const MONTHLY_POINT_MISS_ALERT = 2;

export function monthlyPointMissedTwice(
  points: readonly MonthlyPoint[],
  proposedPeriods: readonly string[],
  today: string = todayInParis(),
): boolean {
  return monthlyPointMisses(points, proposedPeriods, today) >= MONTHLY_POINT_MISS_ALERT;
}

/**
 * Ce que dit l'alerte, et elle ne met personne en cause.
 *
 * « Sans réponse » comme ailleurs dans ce module : le client n'a pas refusé, il
 * n'a pas répondu, et c'est à nous de reprendre contact.
 */
export function monthlyPointMissLine(misses: number): string {
  if (misses <= 1) return "1 invitation sans réponse";
  return `${misses} invitations sans réponse, de suite`;
}

/**
 * Ce qu'on lit sur la carte du client, en une ligne.
 *
 * Toujours la même construction : où en est le mois en cours, puis depuis quand
 * on ne l'a pas vu quand ça fait longtemps. Les deux ensemble, parce que
 * « Sans réponse » seul ne dit pas si c'est la première fois ou la cinquième.
 */
export function monthlyPointLine(
  points: readonly MonthlyPoint[],
  proposed: boolean | null,
  today: string = todayInParis(),
): string {
  const state = currentMonthlyPointState(points, proposed, today);
  const head = state === null
    ? (proposed === null ? MONTHLY_POINT_NO_BOOKING : MONTHLY_POINT_NOT_PROPOSED)
    : MONTHLY_POINT_WORDS[state];
  const months = monthsWithoutPoint(points, today);

  if (months === null) {
    return state === null && proposed !== null ? head : `${head} ce mois-ci`;
  }
  if (months <= 0) return `${head} ce mois-ci`;
  return `${head} ce mois-ci · pas de point depuis ${months} mois`;
}
