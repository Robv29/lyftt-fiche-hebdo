import {
  EVENT_DECISION_DAYS,
  EVENT_LEAD_DAYS,
  addDays,
  daysBetween,
  type EditorialEvent,
  type UpcomingEvent,
} from "./editorial-events";
import { todayInParis } from "./client-lifecycle";
import { LYFTT_CLIENT_TYPES, type LyfttClientType } from "./hashtags";

/**
 * Les événements locaux : ceux qu'aucun calcul ne connaît.
 *
 * Le calendrier national se calcule — Pâques sort d'un algorithme, la fête des
 * mères est le dernier dimanche de mai. Le marché de Noël de Montauban, la
 * brocante de Castres, le festival d'Albi, eux, ne se calculent pas : il faut
 * que quelqu'un sache la date. Cette liste-là se tient à la main, une fois par
 * mois, et c'est voulu — une liste qu'on peut lire en entier est une liste
 * qu'on peut corriger.
 *
 * Module pur : il normalise les villes, croise, et fabrique le même
 * `UpcomingEvent` que le calendrier national. Le message, la mise en forme de
 * la date et le délai de décision ne sont pas recopiés ici : un événement local
 * et un événement national doivent s'annoncer de la même façon, sans quoi le
 * client verrait deux agences écrire.
 */

export interface LocalEvent {
  id: string;
  label: string;
  /**
   * La ville telle qu'on l'écrit : « Montauban ». `null` = partout.
   *
   * Le Tournoi des Six Nations se joue au Stade de France et concerne autant le
   * bar de Montauban que celui de Castres ; ses dates ne se calculent pas plus
   * qu'une brocante. Sans ville, l'événement vaut pour tout le portefeuille,
   * filtré par la seule typologie.
   */
  city: string | null;
  /** Jour exact, pas une règle : une édition ne se répète pas d'elle-même. */
  date: string;
  angle: string;
  /** Vide = tous les dossiers de la ville. */
  types: readonly LyfttClientType[];
  approximate: boolean;
}

/**
 * La ville, réduite à ce qui permet de la comparer.
 *
 * « Saint-Étienne », « saint etienne » et « SAINT-ETIENNE » sont la même ville.
 * Les accents, la casse, les traits d'union et le code postal collé devant ne
 * doivent pas décider si un client est prévenu ou non.
 */
export function cityKey(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    // Un code postal collé à la ville : « 82000 Montauban ».
    .replace(/\b\d{4,5}\b/g, " ")
    .replace(/[^a-z]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/**
 * Les villes d'un dossier, quand il y en a plusieurs.
 *
 * Trois dossiers du portefeuille couvrent plusieurs villes — « Marseille, Nice,
 * Bordeaux et Lyon », « Mont-de-Marsan et Dax ». Les prévenir pour la seule
 * première ville reviendrait à ne pas les prévenir du tout aux autres.
 *
 * On ne coupe que sur une virgule, une barre oblique, une esperluette ou un
 * « et » entouré d'espaces : les traits d'union de « Mont-de-Marsan » et de
 * « Cernay-la-Ville » appartiennent au nom.
 */
export function cityKeysOf(value: string | null | undefined): string[] {
  if (!value) return [];
  const keys = value
    .split(/\s*(?:,|\/|&|\bet\b)\s*/i)
    .map(cityKey)
    .filter((key) => key.length >= 2);
  return [...new Set(keys)];
}

/**
 * L'événement local, habillé comme un événement du calendrier.
 *
 * L'identifiant est préfixé : il voyage jusqu'aux propositions déjà copiées, où
 * il doit rester distinct de « saint-valentin » quoi qu'on ait tapé comme nom.
 */
export function localAsEditorialEvent(event: LocalEvent): EditorialEvent {
  return {
    id: `local:${event.id}`,
    label: event.label,
    // La règle n'est jamais lue pour un local : sa date est connue, pas calculée.
    rule: { kind: "fixe", month: Number(event.date.slice(5, 7)), day: Number(event.date.slice(8, 10)) },
    types: event.types,
    angle: event.angle,
    approximate: event.approximate,
  };
}

/**
 * Les événements locaux à préparer, du plus proche au plus lointain.
 *
 * Même fenêtre que le national — un mois — et même date limite de décision.
 * Un événement passé ne revient pas : contrairement à une fête annuelle, il
 * n'existe que dans son année.
 */
export function upcomingLocalEvents(
  events: readonly LocalEvent[],
  today: string = todayInParis(),
  leadDays: number = EVENT_LEAD_DAYS,
): UpcomingEvent[] {
  return events
    .map((event) => {
      const daysUntil = daysBetween(today, event.date);
      if (daysUntil < 0 || daysUntil > leadDays) return null;
      const decideBy =
        daysUntil <= EVENT_DECISION_DAYS ? today : addDays(event.date, -EVENT_DECISION_DAYS);
      return { event: localAsEditorialEvent(event), date: event.date, daysUntil, decideBy };
    })
    .filter((entry): entry is UpcomingEvent => entry !== null)
    .sort(
      (first, second) =>
        first.daysUntil - second.daysUntil || first.event.label.localeCompare(second.event.label, "fr"),
    );
}

/**
 * Cet événement local concerne-t-il ce dossier ?
 *
 * La ville d'abord : un marché de Noël à Albi ne dit rien à un client de Nice.
 * Un dossier sans ville renseignée n'est jamais concerné — on ne devine pas.
 */
export function localEventConcerns(event: LocalEvent, clientCities: readonly string[]): boolean {
  // Sans ville, l'événement vaut partout : seule la typologie trie.
  if (event.city === null) return true;
  return clientCities.includes(cityKey(event.city));
}

/**
 * Les villes du portefeuille qui n'ont rien de prévu.
 *
 * C'est la moitié utile de la veille : savoir qu'il manque quelque chose.
 * Quatorze clients à Montauban sans un seul événement local au programme des
 * deux prochains mois, ce n'est pas une ville sans vie — c'est une liste que
 * personne n'a remplie.
 */
export function citiesWithoutLocalEvents(input: {
  /** Les villes du portefeuille, normalisées, avec leur nom d'affichage. */
  cities: ReadonlyMap<string, { label: string; clientCount: number }>;
  events: readonly LocalEvent[];
  today?: string;
  horizonDays?: number;
}): { key: string; label: string; clientCount: number }[] {
  const { cities, events } = input;
  const today = input.today ?? todayInParis();
  const horizon = input.horizonDays ?? 60;

  /*
   * Un événement sans ville ne couvre aucune ville en particulier : il ne doit
   * pas faire croire que Montauban a de quoi parler sous prétexte qu'il y a un
   * match à la télévision.
   */
  const covered = new Set(
    events
      .filter((event) => {
        if (event.city === null) return false;
        const days = daysBetween(today, event.date);
        return days >= 0 && days <= horizon;
      })
      .map((event) => cityKey(event.city as string)),
  );

  return [...cities.entries()]
    .filter(([key]) => !covered.has(key))
    .map(([key, city]) => ({ key, label: city.label, clientCount: city.clientCount }))
    // Les villes où l'on a le plus de clients d'abord : c'est là que l'oubli coûte le plus.
    .sort((first, second) => second.clientCount - first.clientCount || first.label.localeCompare(second.label, "fr"));
}

/**
 * Les typologies telles qu'on les coche dans le formulaire.
 *
 * Une typologie inconnue est ignorée plutôt que refusée : la liste des
 * typologies bouge, et une ligne enregistrée l'an dernier ne doit pas faire
 * échouer la lecture d'aujourd'hui.
 */
export function parseLocalEventTypes(value: unknown): LyfttClientType[] {
  if (!Array.isArray(value)) return [];
  const known = new Set(LYFTT_CLIENT_TYPES.map((entry) => entry.id));
  const kept = value.filter(
    (entry): entry is LyfttClientType => typeof entry === "string" && known.has(entry as LyfttClientType),
  );
  return [...new Set(kept)];
}
