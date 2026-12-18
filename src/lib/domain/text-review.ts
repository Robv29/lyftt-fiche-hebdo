/**
 * Relecture des textes de publication.
 *
 * Ce que le navigateur fait déjà : souligner les mots inconnus de son
 * dictionnaire. Ce qu'il ne fait pas, et qui se voit pourtant sur un compte
 * client : l'espace manquante avant un point d'exclamation, l'apostrophe droite
 * au milieu d'un texte qui en porte des courbes, le mot écrit deux fois, les
 * trois points tapés à la main, la phrase qui commence en minuscule.
 *
 * **Aucun service extérieur.** Le texte d'un client ne sort pas de l'agence
 * pour aller se faire corriger ailleurs : les règles sont ici, lisibles, et
 * c'est aussi ce qui permet de les tester.
 *
 * **Deux promesses, et elles font tout l'intérêt :**
 *
 * 1. Rien n'est corrigé sans qu'on le demande. La relecture signale ; la
 *    correction est un geste, jamais un effet de bord de la frappe.
 * 2. Ce qui est annoncé réparable l'est vraiment. Une correction automatique qui
 *    abîme un texte coûte plus cher que dix fautes signalées — d'où les règles
 *    écartées (les majuscules d'un nom de marque, l'accord des participes) : on
 *    ne corrige que ce qui ne peut pas se tromper.
 */

export type ReviewSeverity =
  /** Une faute : le mot est faux. */
  | "faute"
  /** La typographie française : espaces, apostrophes, points de suspension. */
  | "typographie"
  /** Ni faux ni mal composé, mais à relire : les majuscules criées. */
  | "style";

export interface TextFinding {
  /** Clé stable de la règle : le libellé peut être réécrit, pas elle. */
  rule: string;
  /** Ce qui ne va pas, dit en français, à la personne qui écrit. */
  message: string;
  /** Le bout de texte concerné, pour retrouver l'endroit à l'œil. */
  excerpt: string;
  severity: ReviewSeverity;
  /** Vrai quand « Corriger » règle le point sans risque. */
  fixable: boolean;
}

/*
 * Ce qu'on ne touche jamais : adresses, comptes, hashtags, e-mails.
 *
 * Une correction typographique dans une URL la casse, et un hashtag corrigé
 * n'est plus le hashtag du client. Ces morceaux sont donc mis de côté avant
 * toute règle, puis remis à leur place — la seule façon sûre d'appliquer des
 * expressions régulières à un texte qui en contient.
 */
const PROTECTED = new RegExp(
  [
    // Adresses complètes.
    "https?://\\S+",
    "www\\.\\S+",
    // E-mails.
    "[\\w.+-]+@[\\w-]+\\.[\\w.]+",
    /*
     * Noms de domaine écrits sans « www » : « e-move-management.com ». Sans
     * cette protection, la règle de l'espace après un point les coupait en
     * deux — « e-move-management. Com » — sur le compte d'un client.
     */
    "[\\w-]+\\.(?:fr|com|net|org|eu|io|co|be|ch|ca|shop|store|app|dev|paris)\\b",
    // Comptes et hashtags.
    "[@#][\\p{L}\\p{N}_]+",
  ].join("|"),
  "giu",
);

interface Masked {
  text: string;
  tokens: string[];
}

/** Caractère de remplacement improbable dans un texte écrit à la main. */
const MASK = "\u0000";

function mask(text: string): Masked {
  const tokens: string[] = [];
  const masked = text.replace(PROTECTED, (match) => {
    tokens.push(match);
    return `${MASK}${tokens.length - 1}${MASK}`;
  });
  return { text: masked, tokens };
}

function unmask({ text, tokens }: Masked): string {
  return text.replace(new RegExp(`${MASK}(\\d+)${MASK}`, "g"), (_, index) => tokens[Number(index)] ?? "");
}

/**
 * Mots dont la forme sans accent n'existe pas en français.
 *
 * Seulement ceux-là : « ou » et « où », « a » et « à » sont deux mots justes
 * tous les deux, et les corriger au jugé abîmerait une phrase sur trois. Ici,
 * la forme de gauche est fausse dans tous les cas.
 */
const MISSING_ACCENTS: Readonly<Record<string, string>> = {
  etre: "être", tres: "très", deja: "déjà", apres: "après", voila: "voilà",
  meme: "même", memes: "mêmes", prefere: "préfère", preferee: "préférée",
  qualite: "qualité", quantite: "quantité", specialite: "spécialité",
  specialites: "spécialités", reserve: "réservé", reservee: "réservée",
  reservation: "réservation", reservations: "réservations",
  cafe: "café", the: "thé", peche: "pêche", creme: "crème", cremes: "crèmes",
  dejeuner: "déjeuner", gouter: "goûter", degustation: "dégustation",
  decouvrir: "découvrir", decouverte: "découverte", realise: "réalisé",
  realisee: "réalisée", prepare: "préparé", preparee: "préparée",
  interieur: "intérieur", exterieur: "extérieur", ete: "été",
  fevrier: "février", aout: "août", decembre: "décembre",
};

/**
 * Fautes fréquentes dont la forme fautive est, elle aussi, un mot inconnu.
 *
 * Le dictionnaire du navigateur en signale déjà une partie ; il ne propose pas
 * la bonne forme, et personne ne corrige une faute qu'il ne sait pas corriger.
 */
const COMMON_TYPOS: Readonly<Record<string, string>> = {
  parmis: "parmi", malgres: "malgré", "malgrés": "malgré", biensur: "bien sûr",
  quelquun: "quelqu’un", quelqu: "quelqu’un", connection: "connexion",
  language: "langage", apperçu: "aperçu", apercu: "aperçu",
  aggreable: "agréable", "aggréable": "agréable", developement: "développement",
  "dévelopement": "développement", acceuil: "accueil", "accueuil": "accueil",
};

/**
 * Les mots qui se doublent en bon français.
 *
 * « Nous nous occupons de tout », « vous vous régalez », « très très bon » :
 * supprimer le second mot casse la phrase. C'est la correction la plus
 * dangereuse de toutes, parce qu'elle donne un texte qui se lit encore.
 */
const DOUBLED_ON_PURPOSE = new Set(["nous", "vous", "très", "tres", "bien", "oui", "non", "ha", "ah", "oh", "hé"]);

/** Un extrait court autour de la faute, pour la retrouver à l'œil. */
function excerptAround(text: string, index: number, length: number): string {
  const start = Math.max(0, index - 18);
  const end = Math.min(text.length, index + length + 18);
  return `${start > 0 ? "…" : ""}${text.slice(start, end).replace(/\s+/g, " ").trim()}${end < text.length ? "…" : ""}`;
}

/**
 * Relire un texte.
 *
 * Rend les points dans l'ordre où ils se lisent, jamais deux fois le même mot
 * pour deux règles différentes — un texte qui affiche douze alertes pour trois
 * fautes n'est plus relu, il est refermé.
 */
export function reviewText(raw: string): TextFinding[] {
  const found: TextFinding[] = [];
  if (raw.trim().length === 0) return found;

  const { text } = mask(raw);
  const add = (
    rule: string,
    message: string,
    severity: ReviewSeverity,
    fixable: boolean,
    index: number,
    length: number,
  ) => {
    found.push({ rule, message, severity, fixable, excerpt: excerptAround(raw, index, length) });
  };

  // — Typographie française : l'espace avant la ponctuation double.
  for (const match of text.matchAll(/\S([!?;:])/g)) {
    // Les deux-points d'une heure (« 12:30 ») et d'un ratio ne prennent rien.
    if (match[1] === ":" && /\d/.test(match[0][0]!)) continue;
    add(
      "espace_avant_ponctuation",
      `Il manque une espace avant « ${match[1]} » : la typographie française en demande une.`,
      "typographie", true, match.index!, match[0].length,
    );
  }

  /*
   * — L'espace après la ponctuation.
   *
   * Le point est traité à part : suivi d'une **minuscule**, c'est presque
   * toujours un nom de fichier ou un domaine, pas une phrase mal espacée. On
   * n'y touche que devant une majuscule.
   */
  for (const match of text.matchAll(/(?:[,;:!?](?=\p{L})|\.(?=\p{Lu}))/gu)) {
    add(
      "espace_apres_ponctuation",
      "Il manque une espace après la ponctuation.",
      "typographie", true, match.index!, 2,
    );
  }

  // — L'espace de trop avant un point ou une virgule.
  for (const match of text.matchAll(/\s+[.,]/g)) {
    add("espace_avant_point", "Une espace de trop avant le point ou la virgule.", "typographie", true, match.index!, match[0].length);
  }

  // — Deux espaces au lieu d'une.
  for (const match of text.matchAll(/ {2,}/g)) {
    add("double_espace", "Deux espaces au lieu d’une.", "typographie", true, match.index!, match[0].length);
  }

  // — L'apostrophe droite, au milieu d'un texte français.
  for (const match of text.matchAll(/\p{L}'\p{L}/gu)) {
    add("apostrophe", "Apostrophe droite : « ’ » est celle du français.", "typographie", true, match.index!, 3);
  }

  // — Les trois points tapés à la main.
  for (const match of text.matchAll(/\.{3,}/g)) {
    add("points_de_suspension", "Trois points tapés à la main : « … » tient en un caractère.", "typographie", true, match.index!, match[0].length);
  }

  // — La ponctuation répétée.
  for (const match of text.matchAll(/([!?])[!?]+/g)) {
    add("ponctuation_repetee", "Ponctuation répétée : un seul signe suffit.", "style", true, match.index!, match[0].length);
  }

  // — Le mot écrit deux fois. C'est la faute qu'on relit sans la voir.
  for (const match of text.matchAll(/\b(\p{L}{2,})\s+\1\b/giu)) {
    if (DOUBLED_ON_PURPOSE.has(match[1]!.toLowerCase())) continue;
    add("mot_repete", `« ${match[1]} » est écrit deux fois.`, "faute", true, match.index!, match[0].length);
  }

  // — La première lettre du texte.
  const first = text.search(/\p{L}/u);
  if (first >= 0 && text[first] === text[first]!.toLowerCase() && text[first] !== text[first]!.toUpperCase()) {
    add("majuscule_debut", "Le texte commence par une minuscule.", "typographie", true, first, 1);
  }

  // — La minuscule après un point.
  for (const match of text.matchAll(/[.!?]\s+(\p{Ll})/gu)) {
    add("majuscule_phrase", "Une phrase commence par une minuscule.", "typographie", true, match.index!, match[0].length);
  }

  // — Les mots criés. Jamais corrigés : ce peut être le nom de la marque.
  for (const match of text.matchAll(/\b\p{Lu}{5,}\b/gu)) {
    add(
      "majuscules",
      `« ${match[0]} » est tout en majuscules : à garder seulement si c’est le nom de la marque.`,
      "style", false, match.index!, match[0].length,
    );
  }

  // — Les accents manquants et les fautes fréquentes.
  for (const match of text.matchAll(/\b\p{L}+\b/gu)) {
    const word = match[0];
    const lower = word.toLowerCase();
    const accented = MISSING_ACCENTS[lower];
    if (accented !== undefined) {
      add("accent", `« ${word} » s’écrit « ${accented} ».`, "faute", true, match.index!, word.length);
      continue;
    }
    const corrected = COMMON_TYPOS[lower];
    if (corrected !== undefined) {
      add("faute_frequente", `« ${word} » s’écrit « ${corrected} ».`, "faute", true, match.index!, word.length);
    }
  }

  // — Les espaces en fin de ligne, invisibles et pourtant copiées.
  for (const match of text.matchAll(/[ \t]+$/gm)) {
    add("espace_fin_de_ligne", "Des espaces traînent en fin de ligne.", "typographie", true, match.index!, match[0].length);
  }

  // — Plus d'une ligne vide d'affilée.
  for (const match of text.matchAll(/\n{3,}/g)) {
    add("lignes_vides", "Plusieurs lignes vides d’affilée.", "typographie", true, match.index!, match[0].length);
  }

  return found.sort((a, b) => raw.indexOf(a.excerpt.replace(/^…|…$/g, "")) - raw.indexOf(b.excerpt.replace(/^…|…$/g, "")));
}

/**
 * Appliquer les corrections sûres, et elles seules.
 *
 * L'ordre compte : on resserre les espaces avant d'en ajouter, sans quoi la
 * règle de l'espace avant « ! » en poserait une seconde là où il y en avait
 * déjà une de trop.
 *
 * Ce qui n'est pas touché : les majuscules criées (ce peut être la marque), et
 * tout ce qui est adresse, compte, hashtag ou e-mail.
 */
export function applySafeFixes(raw: string): string {
  const masked = mask(raw);
  let text = masked.text;

  // Les mots : accents et fautes fréquentes, en respectant la majuscule initiale.
  text = text.replace(/\b\p{L}+\b/gu, (word) => {
    const lower = word.toLowerCase();
    const target = MISSING_ACCENTS[lower] ?? COMMON_TYPOS[lower];
    if (target === undefined) return word;
    return word[0] === word[0]!.toUpperCase() ? target[0]!.toUpperCase() + target.slice(1) : target;
  });

  text = text
    // Le mot écrit deux fois, sauf ceux qui se doublent en bon français.
    .replace(/\b(\p{L}{2,})(\s+)\1\b/giu, (match, word: string) =>
      DOUBLED_ON_PURPOSE.has(word.toLowerCase()) ? match : word)
    // Les trois points, puis la ponctuation répétée.
    .replace(/\.{3,}/g, "…")
    .replace(/([!?])[!?]+/g, "$1")
    // L'apostrophe droite entre deux lettres.
    .replace(/(\p{L})'(\p{L})/gu, "$1’$2")
    // Les espaces en trop : fin de ligne, avant la ponctuation simple, doublons.
    .replace(/[ \t]+$/gm, "")
    .replace(/\s+([.,])/g, "$1")
    .replace(/ {2,}/g, " ")
    // L'espace manquante après la ponctuation. Le point seulement devant une
    // majuscule : « e-move-management.com » n'est pas une phrase.
    .replace(/([,;:!?])(?=\p{L})/gu, "$1 ")
    .replace(/\.(?=\p{Lu})/gu, ". ")
    // L'espace manquante avant la ponctuation double. Les deux-points d'une
    // heure sont épargnés : « 12:30 » n'est pas une phrase.
    .replace(/(\S)([!?;:])/g, (match, before: string, sign: string) =>
      sign === ":" && /\d/.test(before) ? match : `${before} ${sign}`)
    // Plus d'une ligne vide d'affilée.
    .replace(/\n{3,}/g, "\n\n");

  // Les majuscules de début : celle du texte, puis celles d'après un point.
  text = text.replace(/^(\s*)(\p{Ll})/u, (_, space: string, letter: string) => space + letter.toUpperCase());
  /*
   * Après un point, un point d'exclamation ou d'interrogation — mais **pas**
   * après des points de suspension : « je ne sais pas… peut-être demain » est
   * une seule phrase, et la majuscule y serait une faute ajoutée par la machine.
   */
  text = text.replace(/([.!?]\s+)(\p{Ll})/gu, (_, before: string, letter: string) => before + letter.toUpperCase());

  return unmask({ text, tokens: masked.tokens });
}

export interface GroupedFinding {
  rule: string;
  /** Le message de la première occurrence : il porte déjà le mot concerné. */
  message: string;
  severity: ReviewSeverity;
  fixable: boolean;
  /** Combien de fois la même règle s'est déclenchée. */
  count: number;
  /** Les deux premiers extraits : trois lignes d'exemples suffisent à situer. */
  excerpts: string[];
}

/**
 * Regrouper les points par règle.
 *
 * Un texte dont toutes les apostrophes sont droites en compte douze : douze
 * lignes identiques n'apprennent rien de plus que « douze apostrophes
 * droites », et noient les trois autres points — ceux qu'il fallait lire.
 */
export function groupFindings(findings: readonly TextFinding[]): GroupedFinding[] {
  const groups = new Map<string, GroupedFinding>();
  for (const finding of findings) {
    const known = groups.get(finding.rule);
    if (known) {
      known.count += 1;
      if (known.excerpts.length < 2) known.excerpts.push(finding.excerpt);
      continue;
    }
    groups.set(finding.rule, {
      rule: finding.rule,
      message: finding.message,
      severity: finding.severity,
      fixable: finding.fixable,
      count: 1,
      excerpts: [finding.excerpt],
    });
  }
  return [...groups.values()];
}

/** « 12 apostrophes droites » plutôt que douze fois la même phrase. */
export function groupLabel(group: GroupedFinding): string {
  return group.count === 1 ? group.message : `${group.message} (${group.count} fois)`;
}

/** Résumé d'une relecture : « 3 fautes · 2 points de typographie ». */
export function reviewSummary(findings: readonly TextFinding[]): string {
  if (findings.length === 0) return "Rien à signaler";
  const counts = {
    faute: findings.filter((entry) => entry.severity === "faute").length,
    typographie: findings.filter((entry) => entry.severity === "typographie").length,
    style: findings.filter((entry) => entry.severity === "style").length,
  };
  const parts: string[] = [];
  if (counts.faute > 0) parts.push(`${counts.faute} faute${counts.faute > 1 ? "s" : ""}`);
  if (counts.typographie > 0) parts.push(`${counts.typographie} point${counts.typographie > 1 ? "s" : ""} de typographie`);
  if (counts.style > 0) parts.push(`${counts.style} à relire`);
  return parts.join(" · ");
}

/** Nombre de points que « Corriger » règle vraiment. */
export function fixableCount(findings: readonly TextFinding[]): number {
  return findings.filter((entry) => entry.fixable).length;
}
