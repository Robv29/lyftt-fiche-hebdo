/**
 * Le regroupement de la navigation interne : **une seule déclaration**.
 *
 * Le propriétaire a demandé « une réorganisation des onglets à gauche pour
 * qu'on s'y retrouve plus facilement : trie-les, mets des sous-menus si
 * besoin, dans l'ordre où on en a le plus besoin », puis « pour le
 * regroupement, vois ce qui est le plus logique pour toi, le but c'est que ce
 * soit facile ». Quatorze entrées à plat, dont deux paires d'icônes
 * identiques, demandaient de relire la liste à chaque fois.
 *
 * ## Le critère retenu
 *
 * **Le moment de la journée où on en a besoin**, et non le domaine métier. Un
 * classement par domaine range « Tickets clients » avec « Clients » ; or le
 * matin, on ouvre les tickets et pas les fiches clients. Les sections vont
 * donc du plus quotidien au plus occasionnel, et dans chacune l'ordre est
 * celui du geste.
 *
 *   1. **Le quotidien** — ce qu'on ouvre tous les jours, la réunion en tête le
 *      lundi : vue d'ensemble, réunion, planning, publications.
 *   2. **La production** — ce qui attend un geste de quelqu'un : production,
 *      tickets clients, shootings.
 *   3. **Les clients** — ce qu'on consulte à propos d'un dossier : clients,
 *      transmission, comptes rendus, implantations.
 *   4. **Le pilotage** — ce qu'on regarde une fois par semaine ou par mois, et
 *      l'administration : indicateurs, historique, budget, équipe.
 *
 * ## Deux règles tenues
 *
 * - **Rien ne se cache derrière un repli** : `sectionSummary` fait remonter
 *   sur le titre d'une section la somme des compteurs et l'alerte la plus
 *   grave de ses entrées, en nommant l'entrée d'origine. Une pastille qu'un
 *   repli avale est une pastille qui ne sert plus à rien.
 * - **Rien ne disparaît** : une entrée dont l'adresse n'est déclarée dans
 *   aucune section tombe dans une dernière section plutôt que d'être perdue.
 *   C'est le mode de défaillance à préférer quand on ajoute un écran et qu'on
 *   oublie ce fichier.
 *
 * Le regroupement s'applique **après** le filtrage par rôle, qui reste dans la
 * coquille : ce module ne crée aucune entrée, il ne fait que ranger celles
 * qu'on lui donne. Aucun droit ne change — un rôle voit exactement ce qu'il
 * voyait, rangé autrement.
 *
 * Module pur : ni réseau, ni base, ni `use client`.
 */

/** Une alerte d'entrée : sans nombre, c'est le « quand » qui presse. */
export interface NavAlert {
  label: string;
  /** `decision` : rouge vif, un geste attendu. Sinon rouge sourd : une échéance approche. */
  tone?: "decision";
  /**
   * Le chiffre **dans** la pastille, quand l'alerte en porte un.
   *
   * Robin, pour les publications en retard : « avec le chiffre sur le point
   * rouge ». Deux pastilles côte à côte — un point et un compteur — diraient
   * deux fois la même chose ; le chiffre s'écrit donc dans le point, qui garde
   * sa teinte et son étiquette.
   *
   * **Facultatif, et il le reste.** Les autres alertes sont muettes par choix :
   * pour un shooting à classer ou une fiche à compléter, le geste est le même
   * qu'il y en ait un ou six — ouvrir l'onglet et trancher —, et le compte est
   * déjà dans le libellé, lu au survol et par le lecteur d'écran. Le retard de
   * publication, lui, se rattrape coche par coche : son nombre dit combien de
   * gestes restent.
   */
  count?: number;
}

export interface NavEntry {
  href: string;
  label: string;
  icon: string;
  badge?: number | null;
  alert?: NavAlert | null;
  /**
   * Cette entrée porte le compte des alertes de toute la navigation.
   *
   * Une seule entrée le porte — la vue d'ensemble. Le marqueur existe pour que
   * `sectionSummary` sache ne pas l'additionner : son compteur résume les
   * autres entrées, il n'est pas un travail de plus.
   */
  overviewCounter?: boolean;
}

export interface NavSection {
  key: string;
  label: string;
  entries: NavEntry[];
}

/**
 * Libellé court de la barre mobile.
 *
 * Il était calculé par `label.split(" ")[0]`, ce qui donnait « Vue », « Nos »,
 * « Comptes » et « Corrections » — quatre libellés qui ne distinguent rien, et
 * deux d'entre eux portent déjà la même icône. On les écrit.
 */
const SHORT_LABELS: Record<string, string> = {
  "/": "Accueil",
  "/reunion": "Réunion",
  "/publications": "Publier",
  "/fiches": "Planning",
  "/production": "Prod",
  "/retours": "Tickets",
  "/shootings": "Shooting",
  "/clients": "Clients",
  "/transmission": "Transmis.",
  "/comptes-rendus": "Bilans",
  "/implantations": "Carte",
  "/indicateurs": "Chiffres",
  "/historique": "Histo.",
  "/budget": "Budget",
  "/utilisateurs": "Équipe",
};

export function navShortLabel(entry: NavEntry): string {
  return SHORT_LABELS[entry.href] ?? entry.label.split(" ")[0]!;
}

/** Les sections, dans l'ordre d'affichage, et les adresses qu'elles portent. */
export const NAV_SECTIONS: readonly { key: string; label: string; hrefs: readonly string[] }[] = [
  { key: "quotidien", label: "Le quotidien", hrefs: ["/", "/reunion", "/fiches", "/publications"] },
  { key: "production", label: "La production", hrefs: ["/production", "/retours", "/shootings"] },
  { key: "clients", label: "Les clients", hrefs: ["/clients", "/transmission", "/comptes-rendus", "/implantations"] },
  { key: "pilotage", label: "Pilotage", hrefs: ["/indicateurs", "/historique", "/budget", "/utilisateurs"] },
];

/** La section d'accueil des adresses non déclarées : rien ne se perd. */
export const NAV_FALLBACK_SECTION = { key: "autres", label: "Le reste" };

/**
 * Range les entrées en sections, dans l'ordre déclaré.
 *
 * L'ordre **dans** une section est celui de la déclaration, pas celui de la
 * liste reçue : c'est ce qui permet à la coquille de continuer à construire
 * ses entrées dans l'ordre qui l'arrange. Une section sans entrée disparaît —
 * un commercial ne doit pas voir « La production » vide.
 */
export function groupNavEntries(entries: readonly NavEntry[]): NavSection[] {
  const byHref = new Map(entries.map((entry) => [entry.href, entry]));
  const placed = new Set<string>();

  const sections = NAV_SECTIONS.map((declaration) => {
    const section: NavSection = { key: declaration.key, label: declaration.label, entries: [] };
    for (const href of declaration.hrefs) {
      const entry = byHref.get(href);
      if (!entry) continue;
      section.entries.push(entry);
      placed.add(href);
    }
    return section;
  }).filter((section) => section.entries.length > 0);

  const rest = entries.filter((entry) => !placed.has(entry.href));
  if (rest.length > 0) {
    sections.push({ ...NAV_FALLBACK_SECTION, entries: rest });
  }
  return sections;
}

/**
 * Ce qu'une section doit afficher quand elle est repliée.
 *
 * La somme des compteurs, et l'alerte la plus grave — `decision` (rouge vif)
 * passe devant une échéance (rouge sourd). L'étiquette **nomme l'entrée d'origine** :
 * sans elle, un point rouge sur « La production » serait inattribuable, alors
 * que `.nav-dot` est rendu avec `role="img"` et son étiquette lue à voix
 * haute.
 */
export function sectionSummary(section: NavSection): { badge: number; alert: NavAlert | null } {
  let badge = 0;
  let alert: NavAlert | null = null;

  for (const entry of section.entries) {
    // Le compteur de la vue d'ensemble résume les autres entrées : l'ajouter au
    // total de sa section ferait compter deux fois les mêmes alertes, et une
    // section repliée annoncerait plus de travail qu'elle n'en contient.
    if (!entry.overviewCounter) badge += entry.badge ?? 0;
    if (!entry.alert) continue;
    /*
     * Une alerte chiffrée pèse dans le total replié, au même titre qu'un
     * compteur : sans cela, replier « Le quotidien » ferait disparaître les
     * publications en retard du seul endroit qui les résume. Le compteur de la
     * vue d'ensemble, lui, reste exclu — il compte les alertes, pas les gestes.
     */
    if (!entry.overviewCounter) badge += entry.alert.count ?? 0;
    const candidate: NavAlert = {
      label: `${entry.label} : ${entry.alert.label}`,
      tone: entry.alert.tone,
    };
    /*
     * Le chiffre ne monte pas sur le point de la section : il est déjà dans le
     * total juste à côté. Deux fois le même nombre sur une même ligne se lit
     * comme deux travaux différents.
     */
    if (!alert || (candidate.tone === "decision" && alert.tone !== "decision")) alert = candidate;
  }

  return { badge, alert };
}

/**
 * L'entrée qui correspond à l'adresse courante.
 *
 * `/` en égalité stricte, le reste par préfixe : sans cela, la vue d'ensemble
 * serait active sur tous les écrans. Le préfixe couvre les sous-routes
 * existantes — `/fiches/nouvelle`, `/budget/facturation`, `/reunion/{id}`,
 * `/retours/{id}`, `/shootings/{id}`, `/clients/{id}`,
 * `/historique/production` — et c'est aussi lui qui décide quelle section
 * s'ouvre d'elle-même.
 */
export function isNavEntryActive(entry: NavEntry, pathname: string): boolean {
  return entry.href === "/" ? pathname === "/" : pathname.startsWith(entry.href);
}

export function activeNavEntry(entries: readonly NavEntry[], pathname: string): NavEntry | null {
  return entries.find((entry) => isNavEntryActive(entry, pathname)) ?? null;
}

/** La section de l'écran courant : elle s'ouvre d'elle-même. */
export function activeSectionKey(sections: readonly NavSection[], pathname: string): string | null {
  return sections.find((section) => section.entries.some((entry) => isNavEntryActive(entry, pathname)))?.key
    ?? null;
}

/**
 * Le nombre d'alertes portées par la navigation, les deux teintes confondues.
 *
 * Le compteur de la vue d'ensemble ne se compte pas lui-même : il n'est pas une
 * alerte, il en est le résumé.
 */
export function countNavAlerts(entries: readonly NavEntry[]): number {
  return entries.filter((entry) => !entry.overviewCounter && entry.alert).length;
}

/**
 * La même liste, le compteur d'alertes posé sur la vue d'ensemble.
 *
 * Zéro alerte ne laisse **aucune pastille** : un compteur à zéro affiché en
 * permanence apprend à ne plus regarder cet endroit, et c'est précisément
 * l'endroit qu'on veut pouvoir croire le jour où il affiche trois.
 */
export function withOverviewCounter(entries: readonly NavEntry[]): NavEntry[] {
  const alerts = countNavAlerts(entries);
  return entries.map((entry) => (
    entry.overviewCounter ? { ...entry, badge: alerts > 0 ? alerts : null } : entry
  ));
}
