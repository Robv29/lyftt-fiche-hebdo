/**
 * L'échelle d'état : **rouge vif, rouge sourd, vert, gris — déclarés une fois**.
 *
 * Le propriétaire a demandé de la couleur partout où il y a un état : verdict
 * d'un client, complétude d'un brief, action en retard, fiche en retard. Avant
 * ce module, quatre endroits la redécidaient chacun à sa façon — les styles de
 * verdict de la revue client, le même barème réécrit en ternaire pour la
 * lecture seule, la pastille bicolore de l'étape 3, celle du brief —, et l'un
 * d'eux codait la teinte d'échéance en dur (`#972835`) faute de jeton. Résultat : « aucun
 * tournage » s'affichait en vert, c'est-à-dire « briefs faits ».
 *
 * Donc : **une échelle, quatre niveaux, un seul fichier**. Les couleurs sont
 * les jetons déjà déclarés dans `tailwind.config.ts` — `state.approved`,
 * `state.progress` (la teinte d'échéance qui existait et ne servait nulle part),
 * `state.changes`, `state.pending`. Aucune teinte nouvelle n'est inventée ici.
 *
 * **Un état ne se dit jamais par la seule couleur.** Chaque niveau porte un
 * mot (`word`) et une icône (`icon`) de la maison : c'est l'exigence
 * d'accessibilité du dépôt, et c'est aussi ce qui rend l'écran lisible sur un
 * vidéoprojecteur délavé un lundi matin. Les composants doivent rendre l'un ou
 * l'autre, jamais la pastille nue.
 *
 * Module pur : ni réseau, ni base, ni `use client`. Les classes sont des
 * chaînes Tailwind, donc littérales — Tailwind n'analyse que ce qu'il lit dans
 * le source, et une classe composée à l'exécution ne serait jamais générée.
 */

export const SIGNAL_LEVELS = ["ok", "watch", "alert", "neutral"] as const;

/**
 * - `ok` : rien à décider, ça tient.
 * - `watch` : à regarder la semaine prochaine, sans action.
 * - `alert` : il faut décider quelque chose aujourd'hui.
 * - `neutral` : rien à juger — aucune donnée, hors périmètre, sans objet. Gris
 *   et non vert : c'est précisément la confusion que « aucun tournage » en vert
 *   provoquait.
 */
export type SignalLevel = (typeof SIGNAL_LEVELS)[number];

export interface SignalStyle {
  /** Le mot de l'état. Obligatoire à l'écran : la couleur ne suffit pas. */
  word: string;
  /** Icône de `components/Icon`, pour la même raison. */
  icon: "check" | "clock" | "warning" | "arrow";
  /** Pastille `.badge` : fond tramé et texte. */
  badge: string;
  /** Texte seul, quand la pastille serait de trop. */
  text: string;
  /** Encadré : bordure et fond, pour un bloc d'état. */
  panel: string;
  /** Remplissage d'une barre de progression. */
  bar: string;
  /** Fond de la piste d'une barre. */
  track: string;
}

export const SIGNAL_SCALE: Record<SignalLevel, SignalStyle> = {
  ok: {
    word: "ça tient",
    icon: "check",
    badge: "bg-state-approved/10 text-state-approved-ink",
    text: "text-state-approved-ink",
    panel: "border-state-approved/40 bg-state-approved/5",
    bar: "bg-state-approved",
    track: "bg-state-approved/15",
  },
  watch: {
    word: "à surveiller",
    icon: "clock",
    badge: "bg-state-progress/10 text-state-progress-ink",
    text: "text-state-progress-ink",
    panel: "border-state-progress/40 bg-state-progress/5",
    bar: "bg-state-progress",
    track: "bg-state-progress/15",
  },
  alert: {
    word: "à traiter",
    icon: "warning",
    badge: "bg-state-changes/10 text-state-changes-ink",
    text: "text-state-changes-ink",
    panel: "border-state-changes/40 bg-state-changes/5",
    bar: "bg-state-changes",
    track: "bg-state-changes/15",
  },
  neutral: {
    word: "sans objet",
    icon: "arrow",
    badge: "bg-canvas text-ink-soft",
    text: "text-ink-soft",
    panel: "border-line bg-canvas",
    bar: "bg-state-pending",
    track: "bg-[#e8edf4]",
  },
};

export function signalStyle(level: SignalLevel): SignalStyle {
  return SIGNAL_SCALE[level];
}

/**
 * Un compte de choses à traiter, en niveau.
 *
 * Zéro est vert, et au-delà c'est rouge sourd puis rouge vif : `alertAt` dit où le
 * nombre cesse d'être un détail. Un seul barème pour les actions en retard,
 * les fiches jamais envoyées et les publications non confirmées — sinon
 * « 2 » serait rouge sourd ici et rouge vif trois cartes plus bas.
 */
export function countSignal(count: number, alertAt = 1): SignalLevel {
  if (count <= 0) return "ok";
  return count >= alertAt ? "alert" : "watch";
}

/**
 * Une part de bonnes nouvelles, en niveau.
 *
 * `total` à zéro rend `neutral` : rien n'a été mesuré, et une barre vide à
 * 100 % se lirait « parfait ». C'est la même précaution que l'anneau de score,
 * qui affiche « — » plutôt qu'un zéro.
 */
export function rateSignal(good: number, total: number, okAt = 90, watchAt = 60): SignalLevel {
  if (total <= 0) return "neutral";
  const rate = (good / total) * 100;
  if (rate >= okAt) return "ok";
  return rate >= watchAt ? "watch" : "alert";
}

/** Part en pourcentage, bornée, pour une barre. `total` nul vaut zéro. */
export function sharePercent(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((part / total) * 100)));
}
