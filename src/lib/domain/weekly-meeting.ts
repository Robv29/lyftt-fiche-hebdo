import { fromZonedTime } from "date-fns-tz";
import { isoWeekStart } from "./deadline";
import type { WeekAssessment } from "./history";
import { PARIS_TIMEZONE, parisFields } from "./paris-time";
import { isoWeekIdentity, satisfactionSummary, type SatisfactionSummary } from "./planning";
import { briefShortfallLine } from "./shooting-brief";
import type { AppRole } from "./types";

/**
 * La réunion de production du lundi 9 h : une seule règle, pour l'onglet, la
 * pop-up, l'alerte de 14 h et le compte rendu.
 *
 * Le lundi matin est la seule réunion de la semaine : on y regarde la semaine
 * écoulée client par client *et* du côté de l'équipe, on y décide les sujets de
 * la semaine, et on y briefe les shootings qui tombent dedans. Théo animant
 * pour le groupe, **une seule personne remplit** — il n'y a donc aucun
 * formulaire par personne ici, et c'est une décision, pas un raccourci.
 *
 * Module pur : ni réseau, ni base, ni `use client`. C'est ce qui permet de
 * rejouer un lundi d'hiver, un lundi d'été et un mardi sans rien envoyer à
 * personne, et de tenir la promesse du dépôt — chaque règle à un seul endroit.
 *
 * Ce qui *n'est pas* ici : les requêtes (`weekly-meeting-scan.ts`), les phrases
 * des e-mails (`notifications/weekly-meeting-email.ts`), et les mesures de la
 * semaine passée, qui sont lues dans les modules qui les possèdent déjà —
 * `history.ts` pour ce qui a accroché, `late-publications.ts` pour les
 * publications non confirmées, `weekly-advice.ts` pour l'heure limite d'envoi,
 * `week-expectation.ts` pour ce qu'on attend d'un client. Aucune de ces mesures
 * n'est réécrite ici.
 */

// ---------------------------------------------------------------------------
// 1. Les deux moments du lundi
// ---------------------------------------------------------------------------

/** Lundi, en jour de semaine ISO. Les deux moments tombent le même jour. */
export const MEETING_WEEKDAY = 1;

/** L'heure de la réunion : lundi 9 h, heure de Paris. L'onglet passe au rouge. */
export const MEETING_HOUR = 9;

/** L'heure de l'escalade : lundi 14 h, heure de Paris. */
export const MEETING_ESCALATION_HOUR = 14;

/**
 * Fin du créneau où la tâche planifiée peut encore escalader (exclue).
 *
 * Même raisonnement que l'alerte du vendredi (`weekly-sheet-alert.ts`) : le
 * garde répond à « cette exécution a-t-elle le droit d'agir ? », jamais à
 * « est-il exactement 14 h ? ». Une tâche planifiée glisse, se rejoue, s'appelle
 * à la main, et un `=== 14` ferait disparaître l'alerte en silence — le pire
 * défaut possible pour une alerte. Après 18 h, la journée est finie et la
 * réunion de 9 h n'aura pas lieu : escalader n'aurait plus d'objet.
 *
 * Un seul e-mail part malgré le créneau large : c'est l'unicité de la ligne de
 * trace en base qui le garantit, jamais l'horloge.
 */
export const MEETING_ESCALATION_UNTIL_HOUR = 18;

/** Semaine ISO de la réunion, lue à l'heure de Paris. */
export interface MeetingWeek {
  isoYear: number;
  isoWeek: number;
  /** Lundi civil parisien, `YYYY-MM-DD`. C'est le jour de la réunion. */
  weekStart: string;
}

/**
 * Décalage de date civile, en UTC pour ne jamais croiser un changement d'heure.
 *
 * Même utilitaire que `late-publications.ts`, et pour la même raison : ajouter
 * sept jours à une date civile ne doit pas dépendre de la saison.
 */
function shiftCivilDay(day: string, days: number): string {
  const result = new Date(`${day}T00:00:00Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

/**
 * La semaine de la réunion, pour un instant donné.
 *
 * Lue sur la date civile **parisienne** et non sur les champs UTC : le lundi à
 * 0 h 30 à Paris, il est encore dimanche en UTC, et la réunion serait rattachée
 * à la semaine précédente — donc à une ligne déjà clôturée, donc à un onglet
 * qui ne passe jamais au rouge. Exactement le défaut qu'`adviceWeek` corrige
 * dans `weekly-advice.ts`.
 */
export function meetingWeek(now: Date): MeetingWeek {
  const { year, week } = isoWeekIdentity(new Date(`${parisFields(now).day}T00:00:00Z`));
  return { isoYear: year, isoWeek: week, weekStart: isoWeekStart(year, week).toISOString().slice(0, 10) };
}

/** La semaine qu'on passe en revue : celle qui précède la réunion. */
export function reviewedWeek(weekStart: string): MeetingWeek {
  return weekOf(shiftCivilDay(weekStart, -7));
}

/**
 * La semaine dont on écrit les sujets.
 *
 * **La semaine suivante, et c'est le circuit de l'application qui le dit** : la
 * fiche se prépare dans la semaine N pour la semaine N+1, l'alerte du vendredi
 * 16 h porte sur « les fiches de la semaine prochaine » et l'échéance de
 * validation du client tombe le mardi de N+1. Ce qu'on décide le lundi matin,
 * c'est donc le contenu de N+1 — la fiche de la semaine en cours est déjà chez
 * le client depuis vendredi.
 *
 * Un seul endroit, pour que l'onglet, l'e-mail d'escalade et le compte rendu ne
 * puissent pas désigner deux semaines différentes.
 */
export function subjectWeek(weekStart: string): MeetingWeek {
  return weekOf(shiftCivilDay(weekStart, 7));
}

function weekOf(day: string): MeetingWeek {
  const { year, week } = isoWeekIdentity(new Date(`${day}T00:00:00Z`));
  return { isoYear: year, isoWeek: week, weekStart: isoWeekStart(year, week).toISOString().slice(0, 10) };
}

/** Dernier jour de la semaine de la réunion (dimanche), en date civile. */
export function weekEnd(weekStart: string): string {
  return shiftCivilDay(weekStart, 6);
}

/**
 * Instant où l'onglet passe au rouge et où la pop-up invite l'équipe :
 * lundi 9 h à Paris, résolu une fois côté serveur.
 *
 * Un **instant** et non une heure civile, parce que c'est le navigateur qui
 * décidera du moment : comparer `Date.now()` à cet instant ne dépend ni du
 * fuseau de l'appareil ni de la saison. Même choix qu'`adviceOpensAt`, et pour
 * la même raison — un décalage calculé à la main se trompe toujours d'une heure
 * fin octobre.
 */
export function meetingOpensAt(weekStart: string): Date {
  return parisInstant(weekStart, MEETING_HOUR);
}

/** Instant de l'escalade : lundi 14 h à Paris. */
export function meetingEscalatesAt(weekStart: string): Date {
  return parisInstant(weekStart, MEETING_ESCALATION_HOUR);
}

function parisInstant(day: string, hour: number): Date {
  return fromZonedTime(`${day}T${String(hour).padStart(2, "0")}:00:00`, PARIS_TIMEZONE);
}

/**
 * L'alerte doit-elle être visible ?
 *
 * Le lundi, à partir de 9 h, et le lundi seulement : le propriétaire a tranché
 * « MONDAY ONLY, pas de réunion quotidienne ». Une pastille qui reste rouge le
 * mardi est une pastille qu'on apprend à ignorer, et elle emporte les autres
 * avec elle — l'argument est déjà écrit dans la coquille pour les shootings.
 *
 * Ne dit rien de la clôture : c'est l'appelant qui croise cette réponse avec
 * l'état de la réunion. Garder les deux séparés permet de tester l'heure sans
 * base, et la base sans horloge.
 */
export function isMeetingAlertHour(now: Date): boolean {
  const { weekday, hour } = parisFields(now);
  return weekday === MEETING_WEEKDAY && hour >= MEETING_HOUR;
}

/**
 * Est-on le jour de la réunion ?
 *
 * Distinct de `isMeetingAlertHour`, et la nuance porte toute la pop-up : la
 * coquille décide du **jour** côté serveur, parce qu'elle seule connaît l'heure
 * de Paris ; l'île décide du **moment** côté navigateur, en comparant
 * `Date.now()` à l'instant d'ouverture. Une mise en page partagée n'est pas
 * re-rendue lors d'une navigation côté client — une décision d'heure prise au
 * serveur serait figée au dernier chargement, et l'onglet ouvert à 8 h 55 ne
 * verrait jamais 9 h arriver. C'est le défaut que la pop-up des conseils du
 * lundi avait déjà corrigé de cette façon.
 */
export function isMeetingDay(now: Date): boolean {
  return parisFields(now).weekday === MEETING_WEEKDAY;
}

/** Cette exécution planifiée a-t-elle le droit d'escalader ? */
export function isMeetingEscalationWindow(now: Date): boolean {
  const { weekday, hour } = parisFields(now);
  return weekday === MEETING_WEEKDAY
    && hour >= MEETING_ESCALATION_HOUR
    && hour < MEETING_ESCALATION_UNTIL_HOUR;
}

/**
 * Date civile parisienne du lundi : la clé de dédoublonnage de l'escalade.
 *
 * Lue à Paris et non en UTC, comme `alertDate` : le créneau est en milieu
 * d'après-midi, loin de la frontière de minuit, mais la clé d'unicité d'une
 * alerte ne doit pas dépendre de l'endroit où tourne la machine.
 */
export function escalationDate(now: Date): string {
  return parisFields(now).day;
}

// ---------------------------------------------------------------------------
// 2. L'état de la réunion
// ---------------------------------------------------------------------------

export const MEETING_STATUSES = ["a_remplir", "en_cours", "cloturee"] as const;
export type MeetingStatus = (typeof MEETING_STATUSES)[number];

export const MEETING_STATUS_LABELS: Record<MeetingStatus, string> = {
  a_remplir: "À remplir",
  en_cours: "En cours",
  cloturee: "Clôturée",
};

export function isMeetingStatus(value: unknown): value is MeetingStatus {
  return typeof value === "string" && (MEETING_STATUSES as readonly string[]).includes(value);
}

/**
 * La réunion est-elle faite ?
 *
 * Seule la clôture éteint l'alerte. « En cours » ne l'éteint pas : une réunion
 * commencée et abandonnée à 9 h 10 est exactement le cas que l'escalade de
 * 14 h doit rattraper.
 */
export function isMeetingClosed(status: MeetingStatus): boolean {
  return status === "cloturee";
}

/** L'alerte du lundi, croisement de l'heure et de l'état. */
export function meetingAlertActive(input: { now: Date; status: MeetingStatus | null }): boolean {
  if (input.status !== null && isMeetingClosed(input.status)) return false;
  return isMeetingAlertHour(input.now);
}

// ---------------------------------------------------------------------------
// 3. Le verdict par client
// ---------------------------------------------------------------------------

export const MEETING_VERDICTS = ["ca_roule", "a_surveiller", "probleme"] as const;
export type MeetingVerdict = (typeof MEETING_VERDICTS)[number];

export const MEETING_VERDICT_LABELS: Record<MeetingVerdict, string> = {
  ca_roule: "Ça roule",
  a_surveiller: "À surveiller",
  probleme: "Problème",
};

export function isMeetingVerdict(value: unknown): value is MeetingVerdict {
  return typeof value === "string" && (MEETING_VERDICTS as readonly string[]).includes(value);
}

/**
 * Ce verdict a-t-il sa place dans le compte rendu ?
 *
 * « Ça roule » n'y entre pas, et c'est la demande : un compte rendu qui liste
 * les quinze dossiers qui vont bien enterre les deux qui ne vont pas. On ne
 * garde donc que ce qui demande une suite.
 */
export function isReportedVerdict(verdict: MeetingVerdict): boolean {
  return verdict !== "ca_roule";
}

/**
 * Un verdict peut-il devenir une action ?
 *
 * « Problème », et lui seul : c'est ce qui fait la boucle du rituel — un
 * problème constaté un lundi est rouvert le lundi suivant avec son
 * responsable, ou il n'a jamais existé. « À surveiller » se regarde la semaine
 * d'après sans qu'on doive inventer une tâche à quelqu'un.
 */
export function verdictCallsForAction(verdict: MeetingVerdict): boolean {
  return verdict === "probleme";
}

// ---------------------------------------------------------------------------
// 4. Les étapes
// ---------------------------------------------------------------------------

/**
 * Les trois étapes de la réunion, déclarées une fois.
 *
 * L'étape `shootings` était la couture du premier lot ; elle est désormais
 * remplie : le brief de chaque tournage de la semaine s'y saisit, et un brief
 * incomplet retient la clôture. Aucune quatrième notion n'a été ajoutée — ni à
 * l'écran, ni à l'e-mail, ni à la règle de clôture.
 *
 * **Axées production**, et c'est un recadrage explicite du propriétaire : « le
 * but, c'est pas une réunion sur les chiffres, mais une réunion pour la
 * production, la qualité de réponse aux clients, et que ça facilite le
 * management de la production ». Les étapes ne commentent donc plus des
 * compteurs : elles nomment ce qu'il faut décider. La note de l'agence, la
 * satisfaction et tout indicateur financier restent dans `/indicateurs` et
 * n'entrent pas ici.
 *
 * **Et « on n'est pas obligé de tout traiter »** : chaque étape dit si elle
 * retient la clôture (`blocks`). Les trois le font.
 *
 * `purpose` et `says` ne sont pas décoratifs : ils sont le **contenu de
 * l'ordre du jour** envoyé par e-mail à 14 h. L'équipe est dans la salle, elle
 * n'ouvre pas forcément l'application, et c'est ce texte qui doit lui permettre
 * de mener la réunion. Les écrire ici, et non dans le gabarit du message,
 * garantit que l'onglet et l'e-mail disent la même chose.
 */
export const MEETING_STEP_KEYS = ["semaine_passee", "sujets", "shootings"] as const;
export type MeetingStepKey = (typeof MEETING_STEP_KEYS)[number];

export interface MeetingStepDeclaration {
  key: MeetingStepKey;
  /** Numéro affiché. L'ordre de la réunion est l'ordre de ce tableau. */
  position: number;
  label: string;
  /** Ce que l'étape cherche à obtenir, en une phrase. */
  purpose: string;
  /** Ce qu'on dit, point par point. C'est l'ordre du jour de l'e-mail. */
  says: readonly string[];
  /**
   * L'étape retient-elle la clôture ?
   *
   * Déclaré ici et lu par `meetingClosing` : l'écran, l'e-mail et le refus de
   * clôture ne peuvent donc pas s'accorder sur deux listes différentes de ce
   * qui bloque.
   */
  blocks: boolean;
}

export const MEETING_STEPS: readonly MeetingStepDeclaration[] = [
  {
    key: "semaine_passee",
    position: 1,
    label: "La semaine passée",
    purpose: "Ce qui demande une décision de production : réponses au client, fiches parties à temps, corrections qui se répètent, charge de chacun.",
    says: [
      "Les retours clients par motif, et surtout ceux qui reviennent d’une semaine sur l’autre chez le même client : c’est là qu’il y a une consigne à changer.",
      "Le délai de réponse aux corrections, les fiches parties à temps ou non, les publications confirmées ou non.",
      "La charge par personne : qui a rendu à l’heure, qui est en retard, ce qui a bloqué.",
      "Un verdict par client : chacun en reçoit un, y compris ceux dont aucune fiche n’est partie — c’est là qu’il y a le plus à dire. La note d’équipe reste libre.",
      "Chaque problème se transforme en action : un titre, un responsable, une date.",
    ],
    blocks: true,
  },
  {
    key: "sujets",
    position: 2,
    label: "Les sujets de la semaine",
    purpose: "Ce qu’on raconte pour chaque client dont la fiche se prépare cette semaine, et comment on le réalise.",
    says: [
      "Client par client, le sujet de la semaine préparée — il s’écrit ici, sans quitter la réunion, et c’est la consigne que la production lira.",
      "Puis comment le réaliser : l’angle, les plans, le ton. Un titre seul laisse le graphiste et le vidéaste inventer le reste — et ils inventeront autre chose que ce qui a été dit à voix haute.",
      "Les deux sont dus : un sujet sans son « comment faire » ne compte pas comme écrit, et retient la clôture.",
      "Quand la fiche de la semaine existe, le sujet va dessus. Quand elle reste à créer, il est gardé sur la réunion et reporté sur la fiche à sa création.",
      "Les envies déposées par les clients sur leur lien de validation : elles existent pour ce moment-là.",
      "Un client dont le rythme vendu ne prévoit rien cette semaine n’est pas dans la liste.",
    ],
    blocks: true,
  },
  {
    key: "shootings",
    position: 3,
    label: "Les shootings de la semaine",
    purpose: "Chaque tournage de la semaine, briefé avant d’y aller. Le cadreur part mercredi : c’est maintenant ou jamais.",
    says: [
      "Client, date, lieu : les tournages qui tombent dans la semaine.",
      "Le brief de chaque shooting se remplit dans la réunion, sans en sortir : heure d’arrivée, adresse et accès, interlocuteur et téléphone, contraintes, ce qu’il faut livrer.",
      "Puis les thèmes : une liste de plans à cocher pour un lieu qui raconte, un thème écrit avec son hook pour chaque vidéo sinon. Le compte attendu est affiché, et il se tient.",
      "Un shooting de la semaine sans brief complet empêche de clôturer la réunion, comme les deux étapes précédentes. Le PDF du cadreur se télécharge d’ici.",
    ],
    blocks: true,
  },
];

export function meetingStep(key: MeetingStepKey): MeetingStepDeclaration {
  // Déclaration exhaustive : l'étape existe, ou le type n'aurait pas compilé.
  return MEETING_STEPS.find((step) => step.key === key)!;
}

// ---------------------------------------------------------------------------
// 5. La semaine passée, client par client
// ---------------------------------------------------------------------------

/** Corrections d'un client dans la semaine, par type de demande. */
export interface MeetingCorrectionCount {
  /** Libellé du type, lu dans la typologie des tickets. Jamais réécrit ici. */
  label: string;
  count: number;
}

/**
 * Ce que l'application sait d'un client sur la semaine écoulée.
 *
 * Tout est **mesuré ailleurs** : `sentOnTime` se juge sur `sendCutoffFor`
 * (l'heure limite de l'alerte du vendredi), `assessment` est le verdict de
 * `buildWeekHistory`, `unconfirmedPublications` et `awaitingApproval`
 * viennent de `latePublications`. Cette interface ne fait que les rassembler
 * pour qu'une ligne de réunion tienne sur un écran.
 */
export interface MeetingClientFacts {
  clientId: string;
  clientName: string;
  /** Nulle quand aucune fiche n'existait pour la semaine passée. */
  sheet: {
    id: string;
    /** Instant d'envoi au client, nul si la fiche n'est jamais partie. */
    sentAt: string | null;
    /** Partie avant le vendredi 16 h qui précède la semaine. */
    sentOnTime: boolean;
    approved: boolean;
  } | null;
  corrections: readonly MeetingCorrectionCount[];
  correctionsTotal: number;
  /**
   * Les corrections de la semaine **d'avant**, par motif.
   *
   * Lues pour une seule question, et c'est une demande explicite : « ceux qui
   * reviennent d'une semaine sur l'autre chez le même client ». Un motif qui
   * revient n'est pas un incident, c'est une consigne à changer — et c'est la
   * seule façon de le voir. Vide quand la semaine d'avant n'a rien eu.
   */
  correctionsBefore: readonly MeetingCorrectionCount[];
  /**
   * La note du client sur la fiche de la semaine passée, et sa raison.
   *
   * Nulle quand le client n'a pas répondu — ce qui est le cas le plus fréquent
   * et qui ne doit pas se lire comme une mauvaise note.
   */
  rating: MeetingClientRating | null;
  /** Publications sorties et cochées : le dénominateur de la barre. */
  confirmedPublications: number;
  /**
   * Programmées mais sur une fiche jamais partie chez le client : ce n'est pas
   * un retard de publication, et sans cette tranche la barre ne totalise pas
   * les publications prévues.
   */
  publicationsNotSent: number;
  /** Publications dont la case « publié » est restée vide. */
  unconfirmedPublications: number;
  /** En retard aussi, mais la coche est grisée : le client n'a pas validé. */
  awaitingApproval: number;
  shootingsDelivered: number;
  shootingsPending: number;
  /** Corrections repartie chez le client : versions renvoyées dans la semaine. */
  correctionsResent: number;
  /**
   * Comptes rendus de suivi mensuel encore à remplir pour ce client.
   *
   * Gardé pour l'e-mail, **retiré de l'écran de la réunion** : c'est de
   * l'administratif mensuel, pas du pilotage de production hebdomadaire. Il ne
   * pèse plus dans l'ordre de passage non plus.
   */
  trackingReportsToFill: number;
  /** Ce qui a accroché, et de quel côté. Nul sans fiche. */
  assessment: WeekAssessment | null;
}

/** Une ligne de l'étape 1 : les faits, et ce que l'animateur en a dit. */
export interface MeetingClientReview extends MeetingClientFacts {
  verdict: MeetingVerdict | null;
  note: string | null;
}

function plural(count: number, singular: string, plural_?: string): string {
  return `${count} ${count > 1 ? (plural_ ?? `${singular}s`) : singular}`;
}

/**
 * Les faits d'un client en une phrase, pour l'e-mail et pour la liste.
 *
 * Factuelle et courte : c'est ce que l'équipe lit à voix haute dans la salle.
 * Rien n'est inventé — chaque membre de la phrase vient d'un champ mesuré, et
 * une semaine sans rien à dire le dit.
 */
export function meetingClientHeadline(facts: MeetingClientFacts): string {
  const parts: string[] = [];

  if (!facts.sheet) parts.push("aucune fiche la semaine passée");
  else if (!facts.sheet.sentAt) parts.push("fiche jamais envoyée");
  else if (!facts.sheet.sentOnTime) parts.push("fiche envoyée en retard");
  else parts.push("fiche envoyée à temps");

  if (facts.correctionsTotal > 0) {
    const types = facts.corrections.map((entry) => `${entry.label} ×${entry.count}`).join(", ");
    parts.push(`${plural(facts.correctionsTotal, "correction")} (${types})`);
  }
  if (facts.unconfirmedPublications > 0) {
    parts.push(`${plural(facts.unconfirmedPublications, "publication")} non confirmée${facts.unconfirmedPublications > 1 ? "s" : ""}`);
  }
  if (facts.awaitingApproval > 0) {
    parts.push(`${plural(facts.awaitingApproval, "publication")} en attente de validation`);
  }
  if (facts.shootingsPending > 0) parts.push(`${plural(facts.shootingsPending, "shooting")} à livrer`);

  return parts.join(" · ");
}

/**
 * Les motifs qui reviennent chez ce client, d'une semaine sur l'autre.
 *
 * Une correction isolée est un incident ; la même deux semaines de suite est
 * une consigne qui n'est pas passée. C'est la seule comparaison que la réunion
 * fait entre deux semaines, et elle existe pour produire une décision — pas
 * pour meubler une courbe. La typologie n'est pas réécrite : les libellés sont
 * ceux des types de tickets, tels que le scan les a lus.
 */
export interface MeetingCorrectionRepeat {
  label: string;
  /** Semaine passée en revue. */
  now: number;
  /** La semaine d'avant. */
  before: number;
}

export function repeatedClientCorrections(facts: MeetingClientFacts): MeetingCorrectionRepeat[] {
  const before = new Map(facts.correctionsBefore.map((entry) => [entry.label, entry.count]));
  return facts.corrections
    .flatMap((entry) => {
      const earlier = before.get(entry.label) ?? 0;
      return earlier > 0 ? [{ label: entry.label, now: entry.count, before: earlier }] : [];
    })
    .sort((first, second) => (second.now + second.before) - (first.now + first.before)
      || first.label.localeCompare(second.label, "fr"));
}

/**
 * Ordre de passage des clients : le plus accroché d'abord.
 *
 * Une réunion de neuf heures se tient debout : si elle est écourtée, elle doit
 * l'être par la fin. On met donc devant ce qui a le plus de motifs, puis le
 * nom pour que deux semaines de suite se lisent dans le même ordre.
 *
 * Le poids est rendu par `meetingClientWeight` et l'écran l'affiche : un tri
 * qui ne se dit pas se lit comme un désordre. Les comptes rendus de suivi n'y
 * pèsent plus — administratif mensuel, pas production de la semaine ; un motif
 * qui se répète, lui, pèse double, parce que c'est lui qui demande une
 * décision.
 */
export function byMeetingUrgency(first: MeetingClientFacts, second: MeetingClientFacts): number {
  return meetingClientWeight(second) - meetingClientWeight(first)
    || first.clientName.localeCompare(second.clientName, "fr");
}

export function meetingClientWeight(facts: MeetingClientFacts): number {
  const motifs = (facts.assessment?.lyftt.length ?? 0) + (facts.assessment?.client.length ?? 0);
  const repeats = repeatedClientCorrections(facts).length;
  return motifs * 10
    + repeats * 8
    + facts.correctionsTotal
    + facts.unconfirmedPublications
    + facts.shootingsPending
    + (facts.sheet && !facts.sheet.sentOnTime ? 5 : 0);
}

// ---------------------------------------------------------------------------
// 6. Les actions
// ---------------------------------------------------------------------------

export const MEETING_ACTION_STATUSES = ["a_faire", "faite"] as const;
export type MeetingActionStatus = (typeof MEETING_ACTION_STATUSES)[number];

export const MEETING_ACTION_STATUS_LABELS: Record<MeetingActionStatus, string> = {
  a_faire: "Pas faite",
  faite: "Faite",
};

export function isMeetingActionStatus(value: unknown): value is MeetingActionStatus {
  return typeof value === "string" && (MEETING_ACTION_STATUSES as readonly string[]).includes(value);
}

export interface MeetingAction {
  id: string;
  title: string;
  /** Responsable : un profil de l'équipe active, jamais un nom libre. */
  ownerId: string | null;
  ownerName: string | null;
  dueOn: string | null;
  status: MeetingActionStatus;
  clientId: string | null;
  clientName: string | null;
}

/** Une action en retard se dit, elle ne se devine pas à sa date. */
export function isActionOverdue(action: MeetingAction, today: string): boolean {
  return action.status === "a_faire" && Boolean(action.dueOn) && action.dueOn! < today;
}

// ---------------------------------------------------------------------------
// 7. Les shootings de la semaine
// ---------------------------------------------------------------------------

/**
 * Un tournage qui tombe dans la semaine de la réunion, et l'état de son brief.
 *
 * `briefComplete` et `briefMissing` sont décidés par la seule règle de
 * complétude (`shootingBriefComplete`, shooting-brief.ts), appelée à la lecture
 * par le scan. Rien n'est jugé ici : cette interface rassemble, et la clôture
 * en dessous ne fait que croiser.
 */
export interface MeetingShooting {
  /** Identifiant de la ligne de budget : c'est elle, le shooting. */
  lineId: string;
  clientId: string;
  clientName: string;
  /** Date civile du tournage. */
  date: string;
  label: string;
  place: string | null;
  kindLabel: string | null;
  cancelled: boolean;
  /** Le brief est rempli jusqu'au bout, thèmes compris. */
  briefComplete: boolean;
  /** Ce qui manque, en français, dans l'ordre du brief. Vide si complet. */
  briefMissing: readonly string[];
}

/**
 * Les shootings qui bloquent la clôture.
 *
 * Le propriétaire a tranché : « un shooting de la semaine sans brief complet
 * BLOQUE la clôture ». La couture laissée au premier lot est donc remplie, et
 * elle l'est **à un seul endroit** : ni la règle de clôture, ni l'écran, ni
 * l'action serveur n'ont bougé pour cela.
 *
 * Les tournages annulés n'en font pas partie : on ne briefe pas un shooting qui
 * n'a pas lieu. C'est la seule exception, et elle est un fait consigné sur la
 * fiche du shooting, pas une appréciation.
 */
export function shootingsBlockingClosure(shootings: readonly MeetingShooting[]): MeetingShooting[] {
  return shootings.filter((shooting) => !shooting.cancelled && !shooting.briefComplete);
}

/**
 * L'état du brief d'un shooting, en une ligne.
 *
 * Écrit une fois pour l'e-mail d'ordre du jour, le compte rendu et la ligne de
 * clôture : « brief complet », ou les premiers motifs. Le découpage lui-même
 * vient de `briefShortfallLine` — ce module ne réécrit aucune phrase du brief.
 */
export function meetingShootingBriefLabel(shooting: MeetingShooting): string {
  if (shooting.cancelled) return "annulé, pas de brief";
  return briefShortfallLine(shooting.briefMissing);
}

// ---------------------------------------------------------------------------
// 8. La clôture
// ---------------------------------------------------------------------------

export interface MeetingBlocker {
  /** Étape qui retient la clôture : l'écran y renvoie. */
  step: MeetingStepKey;
  /** Ce qui manque, dit à la personne qui clôt. */
  message: string;
  /**
   * Où aller le corriger, quand le motif désigne une chose précise.
   *
   * Un motif sans lien se cherche : « brief incomplet » devant l'équipe, un
   * lundi à 9 h, doit s'ouvrir d'un clic sur le brief concerné.
   */
  href?: string;
}

/**
 * L'écran du brief d'un shooting, **hors de la réunion**.
 *
 * Sortie facultative, gardée pour la fiche d'un shooting ajouté en cours de
 * semaine. Ce n'est plus l'adresse que la clôture donne : le brief se remplit
 * dans la réunion, et renvoyer sur un autre onglet pour lever un blocage était
 * exactement ce que le propriétaire refuse.
 */
export function shootingBriefHref(lineId: string): string {
  return `/shootings/${lineId}#brief`;
}

/**
 * Le brief d'un shooting **dans la page de la réunion**.
 *
 * Une ancre, pas une navigation : le panneau est à quelques centaines de
 * pixels, et l'identifiant est unique par tournage — deux briefs ouverts en
 * même temps portaient le même `#brief`, donc une ancre ambiguë.
 */
export function meetingShootingAnchor(lineId: string): string {
  return `#brief-${lineId}`;
}

export interface MeetingClosingInput {
  status: MeetingStatus;
  /** Les tournages de la semaine, et l'état de leur brief. */
  shootings: readonly MeetingShooting[];
  /** Clients passés en revue, et verdicts posés sur eux. */
  verdicts: { done: number; total: number };
  /** Sujets attendus la semaine préparée, et sujets écrits. */
  topics: { done: number; total: number };
}

/**
 * Les deux comptes de l'avancement, calculés une fois pour tous les lecteurs.
 *
 * L'écran, l'action de clôture et le compte rendu les calculaient chacun de
 * leur côté, avec la même expression recopiée. Une recopie de plus et l'un des
 * trois aurait compté les sujets autrement que les deux autres : la réunion
 * aurait alors affiché « complète » tout en refusant de se clore.
 */
export function meetingCounts(input: {
  reviews: readonly { verdict: MeetingVerdict | null }[];
  subjects: readonly {
    topic: string | null;
    meetingTopic: string | null;
    how?: string | null;
    meetingHow?: string | null;
  }[];
}): { verdicts: { done: number; total: number }; topics: { done: number; total: number } } {
  return {
    verdicts: {
      done: input.reviews.filter((review) => review.verdict !== null).length,
      total: input.reviews.length,
    },
    topics: {
      /*
       * Un sujet ne compte que s'il dit aussi **comment le faire**.
       *
       * C'est la demande, et elle change le sens de l'étape : un titre seul
       * laissait le graphiste et le vidéaste inventer l'angle, les plans et le
       * ton. Le sujet qui fait foi reste celui de la fiche, sinon celui de la
       * réunion — la consigne suit la même préséance, parce qu'elles voyagent
       * ensemble.
       */
      done: input.subjects.filter((subject) =>
        Boolean(subject.topic?.trim() || subject.meetingTopic?.trim())
        && Boolean(subject.how?.trim() || subject.meetingHow?.trim())).length,
      total: input.subjects.length,
    },
  };
}

/**
 * La réunion peut-elle être clôturée ?
 *
 * **Un seul endroit**, et c'est la demande : la condition des briefs de
 * shooting s'est ajoutée ici, et nulle part ailleurs. L'écran affiche `blockers`, l'action serveur
 * refuse sur `canClose`, l'e-mail de compte rendu ne part qu'après — tous
 * passent par cette fonction.
 *
 * **Les trois étapes bloquent, et c'est un retour en arrière assumé.**
 *
 * Les shootings d'abord, pour la raison qui n'a jamais changé : le motif nomme
 * ce qui manque sur ce tournage-là — pas « un brief est incomplet », mais
 * l'heure d'arrivée, le téléphone ou les trois thèmes qui restent à écrire,
 * avec l'ancre du panneau de la même page pour y aller. C'est le seul moment
 * de la semaine où toute l'équipe est là pour y répondre, et le cadreur part
 * mercredi.
 *
 * Les verdicts et les sujets ensuite, et c'est nouveau. Ils avaient été rendus
 * facultatifs sur décision du propriétaire — « on n'est pas obligé de tout
 * traiter pendant la réunion » —, et le raisonnement tenait : 37 clients
 * actifs entraient à l'étape 1, dont 22 sans aucune fiche la semaine passée.
 * La règle réclamait 37 clics, dont 22 sur des dossiers sans matière, et une
 * règle qu'on ne peut pas tenir s'apprend à se contourner.
 *
 * Deux choses ont changé depuis. Le portefeuille est passé à 23 clients
 * actifs, dont 5 sans fiche : le coût de la règle a presque diminué de moitié.
 * Et surtout, la réunion du 28 décembre s'est clôturée avec **un seul verdict
 * posé sur 23**, tous les sujets écrits et tous les briefs faits — exactement
 * ce que le caractère facultatif permettait. Le propriétaire a retranché :
 * cent pour cent, sans exception, y compris les clients sans fiche, parce que
 * c'est précisément là qu'il y a quelque chose à dire.
 *
 * La note d'équipe, elle, reste libre : elle ne se rattache à aucun client et
 * n'a pas de compte à atteindre.
 */
export function meetingClosing(input: MeetingClosingInput): {
  canClose: boolean;
  blockers: MeetingBlocker[];
} {
  const blockers: MeetingBlocker[] = [];

  if (isMeetingClosed(input.status)) {
    return { canClose: false, blockers: [{ step: "semaine_passee", message: "Réunion déjà clôturée." }] };
  }

  /*
   * L'ordre des motifs suit l'ordre de la réunion : celui qui clôt lit
   * d'abord ce qui s'est joué en premier, et remonte le fil comme il l'a vécu.
   */
  const verdictsLeft = Math.max(0, input.verdicts.total - input.verdicts.done);
  if (verdictsLeft > 0) {
    blockers.push({
      step: "semaine_passee",
      message: `${plural(verdictsLeft, "client")} sans verdict sur ${input.verdicts.total}.`,
    });
  }

  const topicsLeft = Math.max(0, input.topics.total - input.topics.done);
  if (topicsLeft > 0) {
    blockers.push({
      step: "sujets",
      message: `${plural(topicsLeft, "sujet")} à écrire sur ${input.topics.total}.`,
    });
  }

  for (const shooting of shootingsBlockingClosure(input.shootings)) {
    blockers.push({
      step: "shootings",
      message: `Shooting ${shooting.clientName} du ${shooting.date} — ${meetingShootingBriefLabel(shooting)}.`,
      href: meetingShootingAnchor(shooting.lineId),
    });
  }

  return { canClose: blockers.length === 0, blockers };
}

// ---------------------------------------------------------------------------
// 8 bis. L'avancement : où l'on en est, et ce qui reste
// ---------------------------------------------------------------------------

/** L'avancement d'une étape : ce qui est fait sur ce qui est attendu. */
export interface MeetingStepProgress {
  key: MeetingStepKey;
  position: number;
  label: string;
  done: number;
  total: number;
  /** 0 à 100. Vaut 100 quand rien n'est attendu : il n'y a rien à faire. */
  percentage: number;
  /** L'étape retient-elle la clôture ? */
  blocking: boolean;
  /** Ce qui reste, en une phrase courte. Vide quand l'étape est faite. */
  remaining: string;
}

/** Une note donnée par un client, avec ce qu'il a écrit à côté. */
export interface MeetingClientRating {
  /** Le score brut tel que le client l'a posé. */
  score: number;
  comment: string | null;
}

export interface MeetingProgress {
  steps: MeetingStepProgress[];
  /** Avancement global : une étape vaut une étape, quel que soit son volume. */
  percentage: number;
  canClose: boolean;
  blockers: MeetingBlocker[];
}

/**
 * Ce que dit la pastille d'état de la réunion.
 *
 * Écrit une fois : la phrase s'affiche dans le fil d'avancement et dans le
 * bandeau du plein écran, et les deux copies avaient déjà divergé sur l'accord
 * du pluriel. Deux phrases pour le même état, c'est un doute de plus dans la
 * salle.
 */
export function meetingClosingLabel(progress: MeetingProgress): string {
  if (progress.canClose) return "Clôture possible";
  const count = progress.blockers.length;
  return count > 1 ? `${count} points retiennent la clôture` : "1 point retient la clôture";
}

/**
 * L'avancement de la réunion, pour la barre de tête.
 *
 * **Une barre, pas un paragraphe** : rien, en haut de l'écran, ne disait où on
 * en était ni ce qui restait — les motifs n'apparaissaient qu'en bas, après
 * sept cartes. Une étape facultative compte quand même dans la barre : elle
 * mesure le travail de la réunion, pas la permission de clore. C'est
 * `blocking`, lu dans la déclaration des étapes, qui dit ce qui retient.
 *
 * Le global pondère chaque étape à l'identique : trente-sept verdicts ne
 * doivent pas écraser l'unique shooting qui, lui, empêche de clôturer.
 */
export function meetingProgress(input: MeetingClosingInput): MeetingProgress {
  const briefable = input.shootings.filter((shooting) => !shooting.cancelled);
  const briefed = briefable.filter((shooting) => shooting.briefComplete).length;

  const steps: MeetingStepProgress[] = [
    stepProgress("semaine_passee", input.verdicts.done, input.verdicts.total, (left) =>
      `${plural(left, "client")} sans verdict — retient la clôture`),
    stepProgress("sujets", input.topics.done, input.topics.total, (left) =>
      `${plural(left, "sujet")} à écrire — retient la clôture`),
    stepProgress("shootings", briefed, briefable.length, (left) =>
      `${plural(left, "brief")} à finir — retient la clôture`),
  ];

  const closing = meetingClosing(input);
  return {
    steps,
    percentage: Math.round(steps.reduce((total, step) => total + step.percentage, 0) / steps.length),
    canClose: closing.canClose,
    blockers: closing.blockers,
  };
}

function stepProgress(
  key: MeetingStepKey,
  done: number,
  total: number,
  remaining: (left: number) => string,
): MeetingStepProgress {
  const declaration = meetingStep(key);
  const left = Math.max(0, total - done);
  return {
    key,
    position: declaration.position,
    label: declaration.label,
    done,
    total,
    percentage: total === 0 ? 100 : Math.round((done / total) * 100),
    blocking: declaration.blocks,
    remaining: left === 0 ? "" : remaining(left),
  };
}

// ---------------------------------------------------------------------------
// 9. À qui part le compte rendu
// ---------------------------------------------------------------------------

/**
 * L'équipe interne, par rôle et jamais par adresse.
 *
 * Le compte rendu part à toute l'équipe — les absents doivent savoir ce qui a
 * été décidé —, graphistes et vidéastes compris : ce sont eux qui recevront les
 * actions. Le commercial n'y est pas : il ne produit rien, l'onglet lui est
 * fermé et la RLS ne lui montrerait aucune ligne. `observer` non plus : c'est
 * un rôle de lecture, pas un membre de la production.
 *
 * Par rôle, pour la raison écrite dans `leads.ts` : une adresse dans le code
 * tient jusqu'au premier départ, et l'envoi partirait dans le vide sans que
 * personne ne s'en aperçoive.
 */
export const MEETING_MINUTES_ROLES: readonly AppRole[] = [
  "super_admin",
  "production_manager",
  "community_manager",
  "graphic_designer",
  "video_editor",
];

// ---------------------------------------------------------------------------
// 10. Les chiffres de la semaine passée
// ---------------------------------------------------------------------------

/**
 * Le résumé de la semaine écoulée, en nombres.
 *
 * Une seule fonction pour l'écran et pour l'e-mail d'ordre du jour : deux
 * additions séparées auraient fini par annoncer deux semaines différentes dans
 * la salle et sur le téléphone. Chaque nombre porte son dénominateur à côté
 * (`clients`), parce que « 2 fiches en retard » ne veut rien dire sans le
 * nombre de fiches attendues.
 */
export interface MeetingTotals {
  clients: number;
  sheetsOnTime: number;
  sheetsLate: number;
  /** Aucune fiche, ou une fiche jamais envoyée : les deux se rattrapent pareil. */
  sheetsMissing: number;
  corrections: number;
  unconfirmedPublications: number;
  shootingsDelivered: number;
  shootingsPending: number;
  trackingReportsToFill: number;
  /** Clients sans aucun motif d'accroc, de part ni d'autre. */
  clean: number;
}

export function meetingTotals(facts: readonly MeetingClientFacts[]): MeetingTotals {
  const totals: MeetingTotals = {
    clients: facts.length,
    sheetsOnTime: 0,
    sheetsLate: 0,
    sheetsMissing: 0,
    corrections: 0,
    unconfirmedPublications: 0,
    shootingsDelivered: 0,
    shootingsPending: 0,
    trackingReportsToFill: 0,
    clean: 0,
  };

  for (const line of facts) {
    if (!line.sheet || !line.sheet.sentAt) totals.sheetsMissing += 1;
    else if (line.sheet.sentOnTime) totals.sheetsOnTime += 1;
    else totals.sheetsLate += 1;

    totals.corrections += line.correctionsTotal;
    totals.unconfirmedPublications += line.unconfirmedPublications;
    totals.shootingsDelivered += line.shootingsDelivered;
    totals.shootingsPending += line.shootingsPending;
    totals.trackingReportsToFill += line.trackingReportsToFill;
    if (line.assessment?.clean) totals.clean += 1;
  }

  return totals;
}

// ---------------------------------------------------------------------------
// 11. Le sujet de la semaine : laquelle des deux consignes fait foi
// ---------------------------------------------------------------------------

/**
 * Où s'écrit le sujet d'un client, et qui gagne quand les deux existent.
 *
 * Le défaut à corriger était net : un client dont la fiche de la semaine
 * préparée n'existe pas encore n'avait **aucun endroit où écrire** — l'écran
 * renvoyait au planning, et le sujet dicté à 9 h 05 était perdu. Lundi
 * prochain, c'est le cas de 100 % des clients de l'étape 2 : zéro fiche existe
 * sur la semaine préparée.
 *
 * La réunion garde donc sa propre consigne (`weekly_meeting_topics`), reportée
 * dans `weekly_sheets.topic` au moment où la fiche est créée. Deux écritures
 * possibles, donc une règle de préséance, et elle est ici :
 *
 * 1. **La fiche fait foi dès qu'elle existe.** C'est elle que la production
 *    lit avant de produire ; une consigne de réunion qui la contredirait
 *    serait la seconde version, celle que personne ne lit. Écrire à l'écran
 *    écrit alors sur la fiche, par l'action que le planning utilise déjà.
 * 2. **Tant qu'elle n'existe pas, la réunion fait foi**, et son texte sera
 *    reporté à la création.
 * 3. **Fiche refusée ou périmée** : plus rien ne s'écrit. La semaine ne sera
 *    pas produite, la consigne n'a plus d'objet — et c'est la même frontière
 *    que l'édition du contenu (`canEditSheetTopic`).
 *
 * Un seul champ à l'écran dans les trois cas, et le même geste. Quand la fiche
 * existe mais est encore vide, le texte de la réunion préremplit le champ : on
 * ne retape pas ce qui a été dit la semaine d'avant.
 */
export type MeetingTopicAuthority = "sheet" | "meeting" | "closed";

export interface MeetingTopicState {
  /** Qui fait foi, donc où l'écriture part. */
  authority: MeetingTopicAuthority;
  /** Ce que vaut le sujet aujourd'hui. Vide quand rien n'est écrit. */
  value: string;
  /**
   * Comment le réaliser, aujourd'hui. Vide quand rien n'est écrit.
   *
   * Sous la **même autorité** que le sujet, et jamais sous une autre : les
   * deux textes voyagent ensemble, s'enregistrent du même geste et se
   * reportent sur la fiche ensemble. Une autorité par champ aurait permis au
   * sujet de vivre sur la fiche pendant que sa consigne serait restée sur la
   * réunion — deux moitiés de consigne à deux endroits, et aucune complète.
   */
  how: string;
  /** Le sujet sera-t-il reporté sur la fiche à sa création ? */
  carriedOver: boolean;
  /** Vrai quand le champ ne s'écrit plus. */
  readOnly: boolean;
  /**
   * La consigne de réunion écartée parce que la fiche en porte une autre.
   * Affichée, jamais silencieuse : deux personnes ont écrit, elles doivent le
   * savoir. Nulle le reste du temps.
   */
  superseded: string | null;
  /** Ce qu'il faut dire sous le champ. Nul quand il n'y a rien à expliquer. */
  notice: string | null;
}

export function meetingTopicState(input: {
  /** La fiche de la semaine préparée existe-t-elle ? */
  sheetExists: boolean;
  sheetTopic: string | null;
  sheetHow?: string | null;
  /** `canEditSheetTopic` sur son statut. Sans fiche, sans objet. */
  sheetEditable: boolean;
  /** La consigne gardée sur la réunion. */
  meetingTopic: string | null;
  meetingHow?: string | null;
}): MeetingTopicState {
  const sheetTopic = (input.sheetTopic ?? "").trim();
  const meetingTopic = (input.meetingTopic ?? "").trim();
  const sheetHow = (input.sheetHow ?? "").trim();
  const meetingHow = (input.meetingHow ?? "").trim();

  if (!input.sheetExists) {
    return {
      authority: "meeting",
      value: meetingTopic,
      how: meetingHow,
      carriedOver: true,
      readOnly: false,
      superseded: null,
      notice: "La fiche de cette semaine reste à créer : le sujet est gardé sur la réunion et reporté dessus à sa création.",
    };
  }

  if (!input.sheetEditable) {
    return {
      authority: "closed",
      value: sheetTopic || meetingTopic,
      how: sheetHow || meetingHow,
      carriedOver: false,
      readOnly: true,
      superseded: sheetTopic && meetingTopic && sheetTopic !== meetingTopic ? meetingTopic : null,
      notice: "Fiche refusée ou périmée : son sujet n’est plus modifiable.",
    };
  }

  return {
    authority: "sheet",
    // Préremplissage, pas concurrence : ce qui s'enregistre part sur la fiche.
    value: sheetTopic || meetingTopic,
    how: sheetHow || meetingHow,
    carriedOver: false,
    readOnly: false,
    superseded: sheetTopic && meetingTopic && sheetTopic !== meetingTopic ? meetingTopic : null,
    notice: sheetTopic || !meetingTopic
      ? null
      : "Repris de la réunion : enregistrer l’écrit sur la fiche de la semaine.",
  };
}

/**
 * La semaine de la réunion qui prépare une fiche donnée.
 *
 * L'inverse de `subjectWeek` : la fiche de la semaine N a été décidée à la
 * réunion de N-1. C'est par là que la création d'une fiche retrouve la
 * consigne dictée le lundi.
 */
export function meetingWeekPreparing(sheetWeekStart: string): MeetingWeek {
  return weekOf(shiftCivilDay(sheetWeekStart, -7));
}

// ---------------------------------------------------------------------------
// 12. Les chiffres qui servent à décider
// ---------------------------------------------------------------------------

/** Ce qu'une personne a porté la semaine passée. */
export interface MeetingPersonLoad {
  /** Nul pour « non renseigné » : une commande sans personne connue. */
  key: string | null;
  name: string;
  orders: number;
  onTime: number;
  late: number;
  pending: number;
  overdue: number;
  /** Actions de réunion encore ouvertes sur son nom. */
  openActions: number;
  /** Dont celles dont l'échéance est passée. */
  overdueActions: number;
}

/**
 * La semaine passée, réduite à ce qui sert à décider.
 *
 * Trois familles, et pas une de plus : **la réponse au client** (délai,
 * corrections renvoyées, motifs qui se répètent), **le rythme** (fiches
 * parties à temps, publications confirmées), **la charge** (qui a rendu quoi,
 * qui est en retard). La note de l'agence et les indicateurs financiers n'y
 * sont pas, et c'est délibéré : ils vivent dans `/indicateurs`.
 *
 * La satisfaction, elle, y est — le propriétaire l'a demandée nommément. Elle
 * n'y entre pas comme un chiffre de tableau de bord mais comme la **seule
 * parole du client** de tout l'écran : la moyenne ne se montre jamais sans son
 * nombre de réponses, et les notes basses sont nommées, avec ce que le client
 * a écrit — une note basse sans sa raison ne se traite pas en réunion.
 *
 * `motifWeeks` est le nombre de semaines couvertes par `motifs` : un graphique
 * qui ne dit pas son `n` mène à une décision sur deux tickets. Sur les volumes
 * réels — deux tickets sur la semaine passée en revue — c'est la différence
 * entre une mesure et une anecdote.
 */
export interface MeetingReviewStats {
  clients: number;
  sheetsOnTime: number;
  sheetsLate: number;
  sheetsMissing: number;
  publicationsConfirmed: number;
  publicationsUnconfirmed: number;
  publicationsAwaiting: number;
  /** Prévues sur une fiche jamais partie : la quatrième tranche de la barre. */
  publicationsNotSent: number;
  correctionsTotal: number;
  /** Versions corrigées reparties chez le client dans la semaine. */
  correctionsResent: number;
  /** Les motifs, semaine passée et semaine d'avant, du plus fréquent au moins. */
  motifs: MeetingCorrectionRepeat[];
  motifWeeks: number;
  /** Les clients chez qui un motif revient : la liste qui demande une décision. */
  repeats: { clientName: string; repeats: MeetingCorrectionRepeat[] }[];
  load: MeetingPersonLoad[];
  /** La parole du client : moyenne, taux de réponse, et qui n'est pas content. */
  satisfaction: MeetingSatisfaction;
}

export interface MeetingSatisfaction extends SatisfactionSummary {
  /**
   * Les clients qui ont mis une note basse, nommés, avec leur commentaire.
   *
   * C'est la seule partie actionnable : une moyenne ne se rappelle pas, un nom
   * si. Classés du plus mécontent au moins.
   */
  unhappyClients: { clientName: string; score: number; comment: string | null }[];
}

/**
 * La satisfaction de la semaine passée, telle qu'on en parle en réunion.
 *
 * `eligible` compte les fiches **validées** par le client, pas les clients :
 * c'est le dénominateur que `satisfactionSummary` attend, et seul un client
 * qui a validé a pu noter. Le compter autrement ferait un taux de réponse
 * trompeusement bas.
 *
 * Une fiche notée y entre même si elle n'est plus marquée validée. Ce n'est pas
 * une précaution théorique : renvoyer une version chez le client remet
 * `approved_at` à nul alors que la note, elle, reste. Sans ce rattrapage,
 * l'écran annonçait « 1 réponse sur 0 fiche validée » et le taux de réponse
 * pouvait dépasser 100 %.
 *
 * « Mécontent » reprend le seuil déjà posé par `satisfactionSummary` — une note
 * au plancher. Deux définitions du mécontentement dans la même application,
 * c'est une réunion qui discute du seuil au lieu du client.
 */
function satisfactionOf(facts: readonly MeetingClientFacts[]): MeetingSatisfaction {
  const rated = facts.filter((fact) => fact.rating !== null);
  const summary = satisfactionSummary({
    scores: rated.map((fact) => fact.rating!.score),
    eligible: facts.filter((fact) => fact.sheet?.approved || fact.rating !== null).length,
  });
  const unhappyClients = rated
    .filter((fact) => fact.rating!.score <= 1)
    .map((fact) => ({
      clientName: fact.clientName,
      score: fact.rating!.score,
      comment: fact.rating!.comment,
    }))
    .sort((first, second) => first.score - second.score || first.clientName.localeCompare(second.clientName, "fr"));
  return { ...summary, unhappyClients };
}

export function meetingReviewStats(
  facts: readonly MeetingClientFacts[],
  input: {
    /** Charge par personne, mesurée par le module des commandes de production. */
    load: readonly MeetingPersonLoad[];
    /** Les actions encore ouvertes, pour les poser sur les mêmes personnes. */
    openActions: readonly MeetingAction[];
    today: string;
    /** Nombre de semaines lues pour les motifs. Deux aujourd'hui. */
    motifWeeks: number;
  },
): MeetingReviewStats {
  const stats: MeetingReviewStats = {
    clients: facts.length,
    sheetsOnTime: 0,
    sheetsLate: 0,
    sheetsMissing: 0,
    publicationsConfirmed: 0,
    publicationsUnconfirmed: 0,
    publicationsAwaiting: 0,
    publicationsNotSent: 0,
    correctionsTotal: 0,
    correctionsResent: 0,
    motifs: [],
    motifWeeks: input.motifWeeks,
    repeats: [],
    load: [],
    satisfaction: satisfactionOf(facts),
  };

  const motifs = new Map<string, MeetingCorrectionRepeat>();
  const bump = (label: string, week: "now" | "before", count: number) => {
    const entry = motifs.get(label) ?? { label, now: 0, before: 0 };
    entry[week] += count;
    motifs.set(label, entry);
  };

  for (const line of facts) {
    if (!line.sheet || !line.sheet.sentAt) stats.sheetsMissing += 1;
    else if (line.sheet.sentOnTime) stats.sheetsOnTime += 1;
    else stats.sheetsLate += 1;

    stats.publicationsConfirmed += line.confirmedPublications;
    stats.publicationsUnconfirmed += line.unconfirmedPublications;
    stats.publicationsAwaiting += line.awaitingApproval;
    stats.publicationsNotSent += line.publicationsNotSent;
    stats.correctionsTotal += line.correctionsTotal;
    stats.correctionsResent += line.correctionsResent;

    for (const entry of line.corrections) bump(entry.label, "now", entry.count);
    for (const entry of line.correctionsBefore) bump(entry.label, "before", entry.count);

    const repeats = repeatedClientCorrections(line);
    if (repeats.length > 0) stats.repeats.push({ clientName: line.clientName, repeats });
  }

  stats.motifs = [...motifs.values()]
    .sort((first, second) => (second.now + second.before) - (first.now + first.before)
      || first.label.localeCompare(second.label, "fr"));

  /*
   * Les actions ouvertes se posent sur la même ligne que les commandes : c'est
   * la charge réelle d'une personne un lundi matin, et séparer les deux
   * obligerait à lire deux listes pour savoir à qui confier la suivante.
   */
  const byKey = new Map<string | null, MeetingPersonLoad>(
    input.load.map((person) => [person.key, { ...person }]),
  );
  for (const action of input.openActions) {
    if (action.status !== "a_faire") continue;
    const key = action.ownerId ?? null;
    const person = byKey.get(key) ?? {
      key,
      name: action.ownerName ?? "Non renseigné",
      orders: 0, onTime: 0, late: 0, pending: 0, overdue: 0,
      openActions: 0, overdueActions: 0,
    };
    person.openActions += 1;
    if (isActionOverdue(action, input.today)) person.overdueActions += 1;
    byKey.set(key, person);
  }

  stats.load = [...byKey.values()]
    .filter((person) => person.orders > 0 || person.openActions > 0)
    .sort((first, second) => Number(first.key === null) - Number(second.key === null)
      || (second.overdue + second.overdueActions) - (first.overdue + first.overdueActions)
      || (second.orders + second.openActions) - (first.orders + first.openActions)
      || first.name.localeCompare(second.name, "fr"));

  return stats;
}

/** Le résumé en une ligne : « 12 clients · 9 fiches à temps · 2 en retard ». */
export function meetingTotalsLine(totals: MeetingTotals): string {
  const parts = [plural(totals.clients, "client")];
  if (totals.sheetsOnTime > 0) parts.push(`${totals.sheetsOnTime} fiche${totals.sheetsOnTime > 1 ? "s" : ""} envoyée${totals.sheetsOnTime > 1 ? "s" : ""} à temps`);
  if (totals.sheetsLate > 0) parts.push(`${totals.sheetsLate} en retard`);
  if (totals.sheetsMissing > 0) parts.push(`${totals.sheetsMissing} jamais envoyée${totals.sheetsMissing > 1 ? "s" : ""}`);
  if (totals.corrections > 0) parts.push(plural(totals.corrections, "correction"));
  if (totals.unconfirmedPublications > 0) {
    parts.push(`${plural(totals.unconfirmedPublications, "publication")} non confirmée${totals.unconfirmedPublications > 1 ? "s" : ""}`);
  }
  if (totals.shootingsPending > 0) parts.push(`${plural(totals.shootingsPending, "shooting")} à livrer`);
  if (totals.trackingReportsToFill > 0) {
    parts.push(`${plural(totals.trackingReportsToFill, "compte rendu", "comptes rendus")} à remplir`);
  }
  return parts.join(" · ");
}
