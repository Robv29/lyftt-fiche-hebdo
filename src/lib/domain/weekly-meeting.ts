import { fromZonedTime } from "date-fns-tz";
import { isoWeekStart } from "./deadline";
import type { WeekAssessment } from "./history";
import { PARIS_TIMEZONE, parisFields } from "./paris-time";
import { isoWeekIdentity } from "./planning";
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
}

export const MEETING_STEPS: readonly MeetingStepDeclaration[] = [
  {
    key: "semaine_passee",
    position: 1,
    label: "La semaine passée",
    purpose: "Ce qui a bien marché et ce qui a accroché, client par client, puis du côté de l’équipe.",
    says: [
      "Pour chaque client : la fiche est-elle partie à temps, quelles corrections sont arrivées et de quel type, les publications sont-elles confirmées, les shootings livrés.",
      "Un verdict par client : ça roule, à surveiller, problème — et une phrase si elle sert.",
      "Côté équipe : charge de chacun, retards, ce qui a bloqué.",
      "Chaque problème se transforme en action : un titre, un responsable, une date.",
    ],
  },
  {
    key: "sujets",
    position: 2,
    label: "Les sujets de la semaine",
    purpose: "Ce qu’on raconte pour chaque client dont la fiche se prépare cette semaine.",
    says: [
      "Client par client, le sujet de la semaine préparée — il s’écrit dans la fiche, c’est la consigne que la production lira.",
      "Les envies déposées par les clients sur leur lien de validation : elles existent pour ce moment-là.",
      "Un client dont le rythme vendu ne prévoit rien cette semaine n’est pas dans la liste.",
    ],
  },
  {
    key: "shootings",
    position: 3,
    label: "Les shootings de la semaine",
    purpose: "Chaque tournage de la semaine, briefé avant d’y aller.",
    says: [
      "Client, date, lieu : les tournages qui tombent dans la semaine.",
      "Le brief de chaque shooting se remplit ici : heure d’arrivée, adresse et accès, interlocuteur et téléphone, contraintes, ce qu’il faut livrer.",
      "Puis les thèmes : une liste de plans à cocher pour un lieu qui raconte, un thème écrit avec son hook pour chaque vidéo sinon. Le compte attendu est affiché, et il se tient.",
      "Un shooting de la semaine sans brief complet empêche de clôturer la réunion. Le PDF du cadreur se télécharge d’ici.",
    ],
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
  /** Publications dont la case « publié » est restée vide. */
  unconfirmedPublications: number;
  /** En retard aussi, mais la coche est grisée : le client n'a pas validé. */
  awaitingApproval: number;
  shootingsDelivered: number;
  shootingsPending: number;
  /** Comptes rendus de suivi mensuel encore à remplir pour ce client. */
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
  if (facts.shootingsDelivered > 0) parts.push(`${plural(facts.shootingsDelivered, "shooting")} livré${facts.shootingsDelivered > 1 ? "s" : ""}`);
  if (facts.shootingsPending > 0) parts.push(`${plural(facts.shootingsPending, "shooting")} à livrer`);
  if (facts.trackingReportsToFill > 0) {
    parts.push(`${plural(facts.trackingReportsToFill, "compte rendu", "comptes rendus")} à remplir`);
  }

  return parts.join(" · ");
}

/**
 * Ordre de passage des clients : le plus accroché d'abord.
 *
 * Une réunion de neuf heures se tient debout : si elle est écourtée, elle doit
 * l'être par la fin. On met donc devant ce qui a le plus de motifs, puis le
 * nom pour que deux semaines de suite se lisent dans le même ordre.
 */
export function byMeetingUrgency(first: MeetingClientFacts, second: MeetingClientFacts): number {
  return weightOf(second) - weightOf(first) || first.clientName.localeCompare(second.clientName, "fr");
}

function weightOf(facts: MeetingClientFacts): number {
  const motifs = (facts.assessment?.lyftt.length ?? 0) + (facts.assessment?.client.length ?? 0);
  return motifs * 10
    + facts.correctionsTotal
    + facts.unconfirmedPublications
    + facts.shootingsPending
    + facts.trackingReportsToFill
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

/** L'écran du brief d'un shooting, depuis n'importe où. */
export function shootingBriefHref(lineId: string): string {
  return `/shootings/${lineId}#brief`;
}

export interface MeetingClosingInput {
  status: MeetingStatus;
  /** Les lignes de l'étape 1, verdicts compris. */
  reviews: readonly MeetingClientReview[];
  shootings: readonly MeetingShooting[];
}

/**
 * La réunion peut-elle être clôturée ?
 *
 * **Un seul endroit**, et c'est la demande : la condition des briefs de
 * shooting s'est ajoutée ici, et nulle part ailleurs. L'écran affiche `blockers`, l'action serveur
 * refuse sur `canClose`, l'e-mail de compte rendu ne part qu'après — tous
 * passent par cette fonction.
 *
 * Deux conditions aujourd'hui :
 *
 * 1. **Un verdict par client passé en revue.** C'est la seule chose que la
 *    réunion produit qui ne se déduit d'aucune donnée : sans elle, la ligne de
 *    la semaine ne dit rien de plus qu'un tableau de bord, et le compte rendu
 *    part vide. Les faits sont préremplis précisément pour que poser le verdict
 *    coûte un clic.
 * 2. **Les shootings de la semaine sont briefés.** Un tournage sans brief
 *    complet retient la clôture, et le motif nomme ce qui manque sur ce
 *    tournage-là — pas « un brief est incomplet », mais l'heure d'arrivée, le
 *    téléphone ou les trois thèmes qui restent à écrire, avec le lien pour y
 *    aller. C'est la décision du propriétaire, et c'est le seul moment de la
 *    semaine où toute l'équipe est là pour y répondre.
 *
 * Ce qui n'y est volontairement pas : les sujets. Un client peut légitimement
 * n'avoir aucun sujet arrêté le lundi matin — la fiche de la semaine préparée
 * n'existe pas toujours encore —, et bloquer là-dessus apprendrait à l'équipe à
 * écrire n'importe quoi pour pouvoir clore.
 */
export function meetingClosing(input: MeetingClosingInput): {
  canClose: boolean;
  blockers: MeetingBlocker[];
} {
  const blockers: MeetingBlocker[] = [];

  if (isMeetingClosed(input.status)) {
    return { canClose: false, blockers: [{ step: "semaine_passee", message: "Réunion déjà clôturée." }] };
  }

  const missing = input.reviews.filter((review) => review.verdict === null);
  if (missing.length > 0) {
    const names = missing.slice(0, 4).map((review) => review.clientName).join(", ");
    const rest = missing.length - Math.min(missing.length, 4);
    blockers.push({
      step: "semaine_passee",
      message: `Verdict manquant sur ${plural(missing.length, "client")} : ${names}${rest > 0 ? ` et ${rest} autre${rest > 1 ? "s" : ""}` : ""}.`,
    });
  }

  for (const shooting of shootingsBlockingClosure(input.shootings)) {
    blockers.push({
      step: "shootings",
      message: `Shooting ${shooting.clientName} du ${shooting.date} — ${meetingShootingBriefLabel(shooting)}.`,
      href: shootingBriefHref(shooting.lineId),
    });
  }

  return { canClose: blockers.length === 0, blockers };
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
