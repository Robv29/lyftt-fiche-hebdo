import {
  MEETING_STEPS,
  isMeetingClosed,
  meetingClientWeight,
  meetingProgress,
  meetingStep,
  type MeetingClientReview,
  type MeetingClosingInput,
  type MeetingProgress,
  type MeetingStepKey,
} from "./weekly-meeting";

/**
 * Le déroulé de la réunion : **un moment à l'écran, et ce qui mène au suivant**.
 *
 * L'onglet `/reunion` montre la réunion entière, de haut en bas : c'est la vue
 * d'ensemble, et elle reste. Ce module décrit l'autre usage, celui du lundi
 * 9 h — la réunion *tenue*, projetée sur un mur, un moment après l'autre, sans
 * que l'animateur ait à chercher quoi faire ensuite.
 *
 * Trois questions nouvelles se posaient, et elles sont des **règles**, pas des
 * détails d'affichage. Les laisser dans le composant, c'était accepter qu'un
 * deuxième écran les tranche un jour autrement :
 *
 * 1. **Où reprendre** quand on rouvre après une interruption. Déduit de l'état
 *    réel de la réunion — ce qui est posé en base —, jamais d'un compteur
 *    gardé dans le navigateur : un compteur mentirait dès que deux personnes
 *    ouvrent la réunion, ou qu'on recharge la page.
 * 2. **Ce que dit le bouton qui avance.** « Passer aux sujets » n'est pas la
 *    même promesse que « Il reste 2 briefs à finir » ni que « Passer — on y
 *    reviendra si le temps le permet », et c'est exactement ce que l'animateur
 *    lit avant de cliquer devant l'équipe.
 * 3. **Quel dossier vient ensuite** dans un moment qui traite les dossiers un
 *    par un. On ne fait pas défiler trente-sept lignes pendant une réunion :
 *    un dossier à l'écran, le suivant à un clic.
 *
 * **Les moments ne sont pas une quatrième liste d'étapes.** Les étapes de la
 * réunion restent les trois de `MEETING_STEPS`, déclarées là-bas, avec leur
 * `blocks`. Un moment est un *passage* dans ces étapes : `step` dit à laquelle
 * il appartient, et deux moments peuvent se partager la même étape — la revue
 * client et le côté équipe sont tous deux « la semaine passée ». Ce qui retient
 * la clôture n'est donc lu qu'à un endroit, et ce module n'en décide rien :
 * seuls les shootings bloquent, et c'est `meetingClosing` qui le dit.
 *
 * Module pur : ni réseau, ni base, ni `use client`. Il est rejoué côté
 * navigateur par la surface d'immersion, comme `meetingProgress` l'est déjà.
 */

// ---------------------------------------------------------------------------
// 1. Les moments, déclarés une fois
// ---------------------------------------------------------------------------

export const MEETING_RUN_STAGE_KEYS = [
  "mise_en_route",
  "clients",
  "equipe",
  "nouveaux_clients",
  "sujets",
  "shootings",
  "decisions",
  "cloture",
] as const;

export type MeetingRunStageKey = (typeof MEETING_RUN_STAGE_KEYS)[number];

export interface MeetingRunStageDeclaration {
  key: MeetingRunStageKey;
  /**
   * L'étape déclarée dont ce moment fait partie.
   *
   * Nulle pour la mise en route, les décisions et la clôture : ce ne sont pas
   * des étapes de la réunion, c'est ce qui l'ouvre et ce qui la ferme.
   */
  step: MeetingStepKey | null;
  /** Le titre du moment, lu en grand dans la salle. */
  label: string;
  /** Ce qu'on y fait, en une phrase. */
  purpose: string;
  /** Complète « Passer … » sur le bouton qui mène à ce moment. */
  toward: string;
  /**
   * Le nom de ce qui se compte ici, au singulier. Nul quand rien ne se compte :
   * la mise en route et la clôture ne sont pas un travail à abattre.
   */
  counted: string | null;
  /**
   * Le nom d'un dossier, quand le moment les traite un par un. Nul sinon — le
   * côté équipe tient en un écran, il n'a pas à se feuilleter.
   */
  folder: string | null;
}

export const MEETING_RUN_STAGES: readonly MeetingRunStageDeclaration[] = [
  {
    key: "mise_en_route",
    step: null,
    label: "La semaine dernière",
    purpose: "Les mesures de la semaine, une par une, chacune avec sa lecture. Et les actions décidées la dernière fois.",
    toward: "à l’ouverture",
    counted: null,
    /*
     * Les mesures se passent une par une, comme les clients : le propriétaire
     * l'a demandé, et un mur de sept blocs se survole au lieu de se lire.
     *
     * Ces dossiers ne comptent pas dans l'avancement et ne retiennent jamais la
     * clôture : `counted` est nul, donc le moment est complet d'emblée et ne
     * bloque rien. Ce qui s'y coche — les actions de la réunion précédente —
     * appartient à cette réunion-là, pas à celle qu'on tient.
     */
    folder: "chiffre",
  },
  {
    key: "clients",
    step: "semaine_passee",
    label: "Client par client",
    purpose: "Un dossier à l’écran : les faits sont là, il reste à trancher. Chaque client reçoit son verdict — y compris ceux sans fiche.",
    toward: "aux clients",
    counted: "verdict",
    folder: "client",
  },
  {
    key: "equipe",
    step: "semaine_passee",
    label: "Côté équipe",
    purpose: "La charge est déjà mesurée : on n’écrit que ce qu’elle ne dit pas. Le seul moment resté libre.",
    toward: "à l’équipe",
    counted: "note",
    folder: null,
  },
  {
    /*
     * Avant les sujets, et c'est le point : un client que personne n'a encore
     * inscrit n'a ni sujet, ni tournage, ni fiche hebdomadaire. Posé après, il
     * serait ajouté une fois sa semaine déjà passée.
     *
     * Rien ne s'y compte et rien n'y est dû : la plupart des lundis, personne
     * n'est arrivé. Un compte à zéro sur un moment qui n'attend rien aurait
     * fait croire à du travail en retard.
     */
    key: "nouveaux_clients",
    step: null,
    label: "Un nouveau client ?",
    purpose: "Quelqu’un est arrivé cette semaine ? On l’inscrit en deux champs, le reste se remplira après.",
    toward: "aux nouveaux clients",
    counted: null,
    folder: null,
  },
  {
    key: "sujets",
    step: "sujets",
    label: "Les sujets de la semaine",
    purpose: "Client par client : ce qu’on raconte cette semaine, et comment on le tourne. Les deux s’écrivent ici.",
    toward: "aux sujets",
    counted: "sujet",
    folder: "sujet",
  },
  {
    key: "shootings",
    step: "shootings",
    label: "Les shootings de la semaine",
    purpose: "Chaque tournage, briefé avant d’y aller. Le cadreur part mercredi : ça ne se rattrape pas.",
    toward: "aux shootings",
    counted: "brief",
    folder: "shooting",
  },
  {
    key: "decisions",
    step: null,
    label: "Ce qu’on décide",
    purpose: "Un titre, un responsable, une échéance. Elles reviennent en ouverture lundi prochain.",
    toward: "aux décisions",
    counted: null,
    folder: null,
  },
  {
    key: "cloture",
    step: null,
    label: "Clôturer la réunion",
    purpose: "Le compte rendu part à l’équipe interne. Les absents sauront ce qui a été décidé.",
    toward: "à la clôture",
    counted: null,
    folder: null,
  },
];

export function meetingRunStage(key: MeetingRunStageKey): MeetingRunStageDeclaration {
  // Déclaration exhaustive : le moment existe, ou le type n'aurait pas compilé.
  return MEETING_RUN_STAGES.find((stage) => stage.key === key)!;
}

/** Le premier moment d'une étape déclarée : le fil du haut y saute. */
export function stageOfStep(step: MeetingStepKey): MeetingRunStageKey {
  return MEETING_RUN_STAGES.find((stage) => stage.step === step)!.key;
}

// ---------------------------------------------------------------------------
// 2. L'état du déroulé
// ---------------------------------------------------------------------------

export interface MeetingRunInput extends MeetingClosingInput {
  /** Verdicts posés, sur les clients passés en revue. */
  verdicts: { done: number; total: number };
  /** Sujets écrits, sur les clients attendus la semaine préparée. */
  topics: { done: number; total: number };
  /** Notes d'équipe écrites, sur les membres actifs. */
  teamNotes: { done: number; total: number };
  /** Décisions déjà posées dans cette réunion. */
  actions: number;
  /**
   * Ce qui a été posé **dans cette réunion**, moment par moment.
   *
   * À ne pas confondre avec les comptes ci-dessus : un sujet peut être écrit
   * depuis le planning, et un brief depuis la fiche du tournage, des jours
   * avant le lundi. Les compter comme « commencé ici » faisait ouvrir
   * l'immersion au milieu — et, briefs faits le vendredi, directement sur la
   * clôture : la réunion était sautée en entier.
   *
   * Seules des lignes rattachées à la réunion comptent : les verdicts, les
   * notes d'équipe, les sujets dictés en réunion. Les briefs n'ont pas de
   * rattachement de ce genre, donc `shootings` reste faux : rouvrir après
   * n'avoir fait que des briefs ramène au début, ce qui fait perdre un clic,
   * jamais une minute de travail.
   */
  startedHere: {
    clients: boolean;
    equipe: boolean;
    sujets: boolean;
    shootings: boolean;
  };
}

export interface MeetingRunStage extends MeetingRunStageDeclaration {
  done: number;
  total: number;
  /** Il ne reste rien à faire ici. Vrai aussi quand rien n'est attendu. */
  complete: boolean;
  /** Ce qui reste, en nombre. */
  left: number;
  /** Le moment retient-il la clôture ? Lu dans l'étape, jamais redécidé. */
  blocking: boolean;
  /** Facultatif : il se saute, et le bouton le dit. */
  optional: boolean;
  /** Ce qui reste, en une phrase courte. Vide quand il ne reste rien. */
  remaining: string;
}

export interface MeetingRun {
  stages: MeetingRunStage[];
  /** L'avancement des trois étapes déclarées. Règle inchangée. */
  progress: MeetingProgress;
  /** Le moment où reprendre, déduit de l'état réel de la réunion. */
  resume: MeetingRunStageKey;
}

/**
 * Le déroulé, à l'instant où on le regarde.
 *
 * L'avancement des trois étapes n'est pas recompté ici : il vient de
 * `meetingProgress`, et le compte des briefs en est **lu** — sans quoi l'écran
 * d'immersion et le fil de la vue d'ensemble pourraient annoncer deux nombres
 * de briefs différents dans la même salle.
 */
export function meetingRun(input: MeetingRunInput): MeetingRun {
  const progress = meetingProgress(input);
  const briefs = progress.steps.find((step) => step.key === "shootings")!;

  const counts: Record<MeetingRunStageKey, { done: number; total: number }> = {
    mise_en_route: { done: 0, total: 0 },
    clients: input.verdicts,
    equipe: input.teamNotes,
    nouveaux_clients: { done: 0, total: 0 },
    sujets: input.topics,
    shootings: { done: briefs.done, total: briefs.total },
    decisions: { done: input.actions, total: 0 },
    cloture: { done: 0, total: 0 },
  };

/**
 * Ce que chaque étape compte, et donc ce qui la retient.
 *
 * Déduit et non recopié : `MEETING_STEPS` dit *si* l'étape bloque, cette table
 * dit *quoi*. C'est l'exacte correspondance avec ce que `meetingProgress`
 * mesure — verdicts, sujets, briefs —, et une étape ne peut donc pas refuser
 * la clôture pour une quantité que son avancement ne compte pas.
 */
const STEP_COUNTED: Readonly<Record<MeetingStepKey, string>> = {
  semaine_passee: "verdict",
  sujets: "sujet",
  shootings: "brief",
};

  const stages = MEETING_RUN_STAGES.map((declaration) => {
    const { done, total } = counts[declaration.key];
    const left = Math.max(0, total - done);
    /*
     * Un moment retient la clôture quand son étape la retient **et** qu'il
     * porte ce que cette étape compte.
     *
     * Sans cette seconde condition, « Côté équipe » bloquerait : il appartient
     * à l'étape de la semaine passée, qui retient désormais la clôture, mais
     * il compte des notes — et la note d'équipe est restée libre, parce
     * qu'elle ne se rattache à aucun client et n'a pas de total à atteindre.
     * Le refus de clôture, lui, ne regarde que les verdicts.
     */
    const blocking = declaration.step !== null
      && meetingStep(declaration.step).blocks
      && declaration.counted === STEP_COUNTED[declaration.step];
    const optional = declaration.counted !== null && !blocking;
    return {
      ...declaration,
      done,
      total,
      left,
      complete: left === 0,
      blocking,
      optional,
      remaining: left === 0 || !declaration.counted
        ? ""
        : `${plural(left, declaration.counted)} ${blocking ? "à finir" : "sans réponse"}`,
    };
  });

  return { stages, progress, resume: resumeStage(input, stages) };
}

/**
 * Où reprendre, et pourquoi ce n'est pas « la première étape non finie ».
 *
 * Deux moments sur quatre ne seront **jamais** finis un lundi matin : trente-
 * sept verdicts et douze sujets sont facultatifs, et le propriétaire a tranché
 * — « on n'est pas obligé de tout traiter pendant la réunion ». Reprendre au
 * premier moment incomplet ramènerait donc toujours à la revue client, y
 * compris à celui qui vient de finir les briefs : l'immersion rouverte à
 * 9 h 40 effacerait quarante minutes de réunion.
 *
 * Donc : on reprend **au moment le plus avancé où quelque chose a été posé
 * pendant cette réunion**, et au suivant quand celui-là est fini. Rien de
 * posé, c'est que la réunion commence : on ouvre sur la semaine dernière.
 *
 * « Pendant cette réunion » n'est pas un détail : un sujet écrit depuis le
 * planning et un brief rempli depuis la fiche du tournage remplissent les
 * mêmes compteurs sans que personne ne se soit assis. S'y fier ouvrait
 * l'immersion au milieu, ou à la fin.
 */
/**
 * Ce moment a-t-il été entamé pendant cette réunion ?
 *
 * Écrit en toutes lettres plutôt qu'en indexant `startedHere` : seuls quatre
 * moments se comptent, et un cinquième ajouté un jour doit faire échouer la
 * compilation ici, pas répondre « non » en silence.
 */
function startedHereOf(input: MeetingRunInput, key: MeetingRunStageKey): boolean {
  switch (key) {
    case "clients":
      return input.startedHere.clients;
    case "equipe":
      return input.startedHere.equipe;
    case "sujets":
      return input.startedHere.sujets;
    case "shootings":
      return input.startedHere.shootings;
    case "mise_en_route":
    case "nouveaux_clients":
    case "decisions":
    case "cloture":
      return false;
  }
}

function resumeStage(input: MeetingRunInput, stages: readonly MeetingRunStage[]): MeetingRunStageKey {
  if (isMeetingClosed(input.status)) return "cloture";

  const work = stages.filter((stage) => stage.counted !== null);
  const started = work.filter((stage) => startedHereOf(input, stage.key));
  const furthest = started[started.length - 1] ?? null;

  if (!furthest) {
    /*
     * Une action peut naître pendant la revue client — « problème » ouvre le
     * formulaire juste dessous. Son existence ne dit donc pas qu'on en est aux
     * décisions : on repart du premier moment qui demande encore quelque chose.
     */
    if (input.actions > 0) return work.find((stage) => !stage.complete)?.key ?? "decisions";
    return "mise_en_route";
  }

  if (!furthest.complete) return furthest.key;

  const after = work.slice(work.indexOf(furthest) + 1).find((stage) => !stage.complete);
  return after?.key ?? "decisions";
}

// ---------------------------------------------------------------------------
// 3. Ce que dit le bouton qui avance
// ---------------------------------------------------------------------------

/** Un dossier du moment en cours : traité, ou pas encore. */
export interface MeetingFolder {
  key: string;
  /** Ce dossier a reçu ce qu'on lui demandait. */
  done: boolean;
}

export interface MeetingAdvance {
  /** Ce que dit le bouton. Vide quand il n'y a plus rien après. */
  label: string;
  /** Le dossier suivant dans le moment en cours, ou nul. */
  folder: number | null;
  /** Le moment suivant, quand le bouton quitte celui-ci. Nul sinon. */
  stage: MeetingRunStageKey | null;
  /** On quitte un moment facultatif sans l'avoir fini. */
  skipping: boolean;
}

/**
 * Le bouton qui avance : **une seule fonction, quatre phrases**.
 *
 * C'est le cœur de la demande — « chaque étape mène à la suivante » — et c'est
 * pour cela que le libellé est une règle et non une chaîne posée dans le
 * composant. Dans l'ordre où les cas se présentent :
 *
 * - **dans un moment à dossiers**, tant qu'il en reste un à voir : « Client
 *   suivant · 5 sur 12 ». On ne quitte pas le moment, on tourne la page ;
 * - **avant la clôture** : « Clôturer la réunion ». Le bouton ne clôt pas, il
 *   mène au moment où l'on clôt — la clôture, elle, a sa propre règle et son
 *   propre refus ;
 * - **au sortir d'un moment qui retient la clôture et qui n'est pas fini** :
 *   « Il reste 2 briefs à finir ». Le bouton avance quand même, et c'est
 *   volontaire : seule la clôture est retenue, pas le déroulé. Dire le reste
 *   évite de le découvrir au moment de clore, devant l'équipe ;
 * - **au sortir d'un moment facultatif non fini** : « Passer — on y reviendra
 *   si le temps le permet ». C'est la phrase du propriétaire, et elle est le
 *   contraire d'un reproche ;
 * - sinon : « Passer aux sujets », du nom du moment qui vient.
 */
export function meetingAdvance(input: {
  run: MeetingRun;
  stage: MeetingRunStageKey;
  /** Les dossiers du moment en cours, dans l'ordre. Vide hors moment à dossiers. */
  folders: readonly MeetingFolder[];
  /** Le dossier à l'écran, en index. */
  cursor: number;
}): MeetingAdvance {
  const stage = input.run.stages.find((entry) => entry.key === input.stage)!;
  const nextStage = nextStageKey(input.stage);

  if (stage.folder && input.folders.length > 0) {
    const folder = nextFolder(input.folders, input.cursor);
    if (folder !== null) {
      return {
        label: `${capitalize(stage.folder)} suivant · ${folder + 1} sur ${input.folders.length}`,
        folder,
        stage: null,
        skipping: false,
      };
    }
  }

  if (nextStage === null) return { label: "", folder: null, stage: null, skipping: false };

  if (nextStage === "cloture") {
    return { label: "Clôturer la réunion", folder: null, stage: nextStage, skipping: false };
  }

  if (!stage.complete && stage.blocking) {
    return { label: `Il reste ${stage.remaining}`, folder: null, stage: nextStage, skipping: false };
  }

  if (!stage.complete && stage.optional) {
    return {
      label: "Passer — on y reviendra si le temps le permet",
      folder: null,
      stage: nextStage,
      skipping: true,
    };
  }

  return {
    label: `Passer ${meetingRunStage(nextStage).toward}`,
    folder: null,
    stage: nextStage,
    skipping: false,
  };
}

/** Le moment qui précède, pour revenir d'un clic ou d'une flèche. */
export function previousStageKey(key: MeetingRunStageKey): MeetingRunStageKey | null {
  const index = MEETING_RUN_STAGE_KEYS.indexOf(key);
  return index > 0 ? MEETING_RUN_STAGE_KEYS[index - 1] : null;
}

/** Le moment qui suit. Nul à la clôture : la réunion s'y termine. */
export function nextStageKey(key: MeetingRunStageKey): MeetingRunStageKey | null {
  const index = MEETING_RUN_STAGE_KEYS.indexOf(key);
  return index < MEETING_RUN_STAGE_KEYS.length - 1 ? MEETING_RUN_STAGE_KEYS[index + 1] : null;
}

// ---------------------------------------------------------------------------
// 4. Quel dossier vient ensuite
// ---------------------------------------------------------------------------

/**
 * Le dossier suivant : **celui qui demande encore quelque chose**, d'abord.
 *
 * Un lundi matin, les dossiers ne se feuillettent pas dans l'ordre d'un
 * classeur : on saute ceux qu'on vient de traiter. La règle est donc le
 * prochain dossier qui attend une réponse ; quand tout ce qui suit est traité,
 * c'est le suivant tout court — on garde le droit de relire —, et quand il n'y
 * a plus rien après, c'est que le moment est fini et que le bouton doit changer
 * de phrase.
 */
/**
 * Ce moment est-il déjà atteint, et donc ouvrable d'un clic ?
 *
 * **La navigation est linéaire, et c'est une demande.** Les onglets de
 * l'en-tête permettaient d'atteindre n'importe quel moment : l'étape des
 * mesures — « La semaine dernière » — se sautait donc d'un clic, alors qu'elle
 * est la seule à ne rien attendre et que personne ne la réclame à la clôture.
 * Elle se survolait, et la réunion commençait aux sujets.
 *
 * Ne sont ouverts que les moments déjà atteints : tout ce qui est derrière,
 * plus celui où l'on se tient. On avance par le bouton, qui fait passer par
 * chaque dossier — y compris les cartes de mesures, que `nextFolder` fait
 * défiler une à une même lorsqu'elles n'attendent aucune réponse.
 *
 * Revenir en arrière reste libre : interdire la marche arrière empêcherait de
 * corriger un verdict, ce qui est l'inverse du but.
 */
export function meetingStageReached(
  furthest: MeetingRunStageKey,
  key: MeetingRunStageKey,
): boolean {
  return MEETING_RUN_STAGE_KEYS.indexOf(key) <= MEETING_RUN_STAGE_KEYS.indexOf(furthest);
}

/** Le plus avancé des deux moments, pour ne jamais reculer la borne atteinte. */
export function meetingFurthestStage(
  furthest: MeetingRunStageKey,
  key: MeetingRunStageKey,
): MeetingRunStageKey {
  return meetingStageReached(furthest, key) ? furthest : key;
}

export function nextFolder(folders: readonly MeetingFolder[], cursor: number): number | null {
  for (let index = cursor + 1; index < folders.length; index += 1) {
    if (!folders[index].done) return index;
  }
  return cursor + 1 < folders.length ? cursor + 1 : null;
}

/**
 * Le dossier sur lequel on ouvre un moment : le premier qui attend une
 * réponse, et le premier tout court quand il n'en reste aucun.
 */
export function firstPendingFolder(folders: readonly MeetingFolder[]): number {
  const index = folders.findIndex((folder) => !folder.done);
  return index === -1 ? 0 : index;
}

/**
 * Les dossiers clients, dans l'ordre où on les traite.
 *
 * Ce qui a accroché la semaine passée d'abord — c'est déjà le tri de la vue
 * d'ensemble, qui replie les dossiers sans accroc —, le reste ensuite. La
 * règle est ici, et les deux écrans la lisent : sans cela, l'immersion
 * présenterait les trente-sept clients dans un ordre, et le repli de la vue
 * d'ensemble dans un autre.
 *
 * Un dossier déjà tranché reste dans les « accrochés » : il a reçu un verdict,
 * donc quelqu'un l'a jugé digne d'être dit.
 */
export function splitMeetingClients(reviews: readonly MeetingClientReview[]): {
  pressing: MeetingClientReview[];
  quiet: MeetingClientReview[];
} {
  const pressing = reviews.filter((line) => meetingClientWeight(line) > 0 || line.verdict !== null);
  const pressingIds = new Set(pressing.map((line) => line.clientId));
  return { pressing, quiet: reviews.filter((line) => !pressingIds.has(line.clientId)) };
}

// ---------------------------------------------------------------------------

function plural(count: number, singular: string): string {
  return `${count} ${singular}${count > 1 ? "s" : ""}`;
}

function capitalize(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

/*
 * Garde-fou de déclaration : chaque étape déclarée est traversée par au moins
 * un moment. Si une quatrième étape apparaît dans `MEETING_STEPS` sans moment
 * pour la tenir, l'immersion la sauterait en silence — et c'est exactement le
 * genre de trou qu'un lundi à 9 h ne pardonne pas.
 */
export function stepsWithoutStage(): MeetingStepKey[] {
  return MEETING_STEPS
    .filter((step) => !MEETING_RUN_STAGES.some((stage) => stage.step === step.key))
    .map((step) => step.key);
}
