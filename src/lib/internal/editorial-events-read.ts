import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { clientLifecycle, parseClientKind, todayInParis } from "@/lib/domain/client-lifecycle";
import { parseDossierSettings } from "@/lib/domain/client-dossier";
import { parseLyfttClientType, type LyfttClientType } from "@/lib/domain/hashtags";
import {
  EVENT_LEAD_DAYS,
  addDays,
  eventClientMessage,
  eventConcerns,
  formatEventDate,
  typeLabel,
  upcomingEvents,
  type UpcomingEvent,
} from "@/lib/domain/editorial-events";
import {
  cityKeysOf,
  localEventConcerns,
  parseLocalEventTypes,
  upcomingLocalEvents,
  type LocalEvent,
} from "@/lib/domain/local-events";

/**
 * Les événements du calendrier éditorial qui arrivent, et pour qui.
 *
 * Deux sources, un seul écran : les dix-neuf événements nationaux, qui se
 * calculent, et les événements locaux, qui se saisissent. Un marché de Noël à
 * Montauban ne se calcule pas — aucune règle ne le connaît. Les mêlanger ici
 * plutôt que dans deux encarts est le point : celui qui prépare la semaine se
 * moque de savoir lequel vient d'un algorithme.
 *
 * La règle — quelle date, quelles typologies, quel message — vit dans le
 * domaine et n'est pas recopiée ici. Cette lecture croise le calendrier avec le
 * portefeuille : qui est en gestion active, quelle est sa typologie, dans
 * quelle ville.
 *
 * Un client en pause ou dont le contrat est terminé n'y figure pas : lui
 * proposer de préparer Noël serait au mieux maladroit.
 */

export interface EventAlertClient {
  id: string;
  name: string;
  typeLabel: string | null;
  /** Le message prêt à copier, déjà personnalisé. */
  message: string;
  /**
   * Date à laquelle le message a été copié pour ce client, s'il l'a été.
   *
   * Ce n'est pas une preuve d'envoi : personne ne peut savoir si le message est
   * vraiment parti. C'est la trace de ce qui a été proposé, et elle suffit à ne
   * pas écrire deux fois au même en oubliant l'autre.
   */
  copiedOn: string | null;
  /**
   * Date à laquelle on a décidé de ne pas écrire à ce client, s'il y a eu
   * décision.
   *
   * C'est la réponse la plus fréquente en lisant la liste — ce client ferme en
   * août, celui-là déteste Halloween. La garder évite de redemander chaque
   * semaine une décision déjà prise.
   */
  dismissedOn: string | null;
}

export interface EventAlertRow {
  eventId: string;
  /** La date de cette édition, pour distinguer deux années du même événement. */
  eventDate: string;
  label: string;
  /** « le samedi 14 février », ou « autour du 7 janvier » pour une date indicative. */
  dateLabel: string;
  daysUntil: number;
  /** Date limite pour décider, en toutes lettres. */
  decideByLabel: string;
  /** La ville, pour un événement local ; `null` pour un événement national. */
  cityLabel: string | null;
  clients: EventAlertClient[];
}

const SHORT_DATE = new Intl.DateTimeFormat("fr-FR", {
  day: "numeric", month: "long", timeZone: "UTC",
});

interface EligibleClient {
  id: string;
  name: string;
  type: LyfttClientType | null;
  /** Les villes du dossier, normalisées : certains en couvrent plusieurs. */
  cityKeys: string[];
}

/**
 * Les événements locaux saisis à la main, dans la fenêtre d'alerte.
 *
 * Lecture séparée pour qu'elle puisse échouer sans emporter le reste : une
 * table vide, ou absente le temps d'une migration, ne doit pas faire
 * disparaître le calendrier national de l'écran d'accueil.
 */
export async function readLocalEvents(
  supabase: SupabaseClient,
  from: string,
  to: string,
): Promise<LocalEvent[]> {
  const { data, error } = await supabase
    .from("editorial_local_events")
    .select("id, label, city, event_date, angle, types, approximate")
    .gte("event_date", from)
    .lte("event_date", to)
    .order("event_date");
  if (error || !data) return [];

  return data.map((row) => ({
    id: row.id as string,
    label: row.label as string,
    city: (row.city as string | null) ?? null,
    date: String(row.event_date).slice(0, 10),
    angle: row.angle as string,
    types: parseLocalEventTypes(row.types),
    approximate: row.approximate === true,
  }));
}

/**
 * @param client Client Supabase à utiliser. Par défaut celui de la session,
 *   donc sous RLS. La veille automatique, elle, passe la clé de service : elle
 *   n'a pas de session, et doit voir tout le portefeuille. Un seul assemblage
 *   pour les deux appelants — deux copies finiraient par ne plus dire la même
 *   chose au même moment.
 */
export async function readEditorialEventAlerts(
  today: string = todayInParis(),
  client?: SupabaseClient,
): Promise<EventAlertRow[]> {
  const supabase = client ?? (await createSupabaseServerClient());

  const national = upcomingEvents(today);
  const localRows = await readLocalEvents(supabase, today, addDays(today, EVENT_LEAD_DAYS));
  const locals = upcomingLocalEvents(localRows, today);
  // Pour retrouver la ville d'un événement local à partir de son identifiant préfixé.
  const localById = new Map<string, LocalEvent>(localRows.map((row) => [`local:${row.id}`, row]));

  const upcoming: UpcomingEvent[] = [...national, ...locals].sort(
    (first, second) =>
      first.daysUntil - second.daysUntil || first.event.label.localeCompare(second.event.label, "fr"),
  );
  if (upcoming.length === 0) return [];

  const [{ data: clients }, { data: proposals }] = await Promise.all([
    supabase
    .from("clients")
    .select("id, name, notes, is_active, client_kind, monthly_follow_up, contract_start_date, contract_end_date, pause_start_date, pause_end_date, client_contacts ( first_name, receives_planning )")
    .eq("is_active", true)
    .order("name"),
    supabase
      .from("client_event_proposals")
      .select("client_id, event_id, event_date, copied_at, dismissed_at")
      .in("event_date", [...new Set(upcoming.map((entry) => entry.date))]),
  ]);

  // Clé « client + événement + édition » : la même fête revient chaque année.
  const decided = new Map(
    (proposals ?? []).map((row) => [
      `${row.client_id as string}|${row.event_id as string}|${String(row.event_date).slice(0, 10)}`,
      {
        copiedOn: row.copied_at ? String(row.copied_at) : null,
        dismissedOn: row.dismissed_at ? String(row.dismissed_at) : null,
      },
    ]),
  );

  const eligible: EligibleClient[] = (clients ?? [])
    .filter((row) => {
      const kind = parseClientKind(row.client_kind);
      if (kind !== "gestion") return false;
      /*
       * Les dossiers qu'on ne sollicite pas : l'agence elle-même, un compte
       * d'essai, un client qui a demandé le silence. C'est le même réglage que
       * la proposition de bilan mensuel, et c'est voulu — les deux sont des
       * propositions commerciales adressées au client, et un dossier qui refuse
       * l'une ne veut pas de l'autre.
       *
       * Surtout, c'est le seul critère fiable : dans le portefeuille, la
       * typologie de l'agence est celle d'un de ses clients, et inversement.
       */
      if (row.monthly_follow_up === false) return false;
      const lifecycle = clientLifecycle({
        isActive: row.is_active as boolean,
        kind,
        contractStartDate: row.contract_start_date as string | null,
        contractEndDate: row.contract_end_date as string | null,
        pauseStartDate: row.pause_start_date as string | null,
        pauseEndDate: row.pause_end_date as string | null,
      }, today);
      return lifecycle.state === "active";
    })
    .map((row) => {
      const settings = parseDossierSettings(typeof row.notes === "string" ? row.notes : null);
      return {
        id: row.id as string,
        name: row.name as string,
        type: parseLyfttClientType(settings.clientType),
        cityKeys: cityKeysOf(typeof settings.city === "string" ? settings.city : null),
      };
    });

  return upcoming
    .map((entry) => {
      const local = localById.get(entry.event.id) ?? null;
      return {
        eventId: entry.event.id,
        eventDate: entry.date,
        label: entry.event.label,
        dateLabel: formatEventDate(entry.date, entry.event.approximate),
        daysUntil: entry.daysUntil,
        decideByLabel: SHORT_DATE.format(new Date(`${entry.decideBy}T00:00:00Z`)),
        cityLabel: local?.city ?? null,
        clients: eligible
          .filter((client) => {
            /*
             * Un événement local ne concerne que sa ville. Un dossier sans ville
             * renseignée n'est jamais concerné : on ne devine pas où tourne un
             * client, et prévenir Nice pour une brocante à Albi apprend à
             * l'équipe à ne plus lire les alertes.
             */
            if (local && !localEventConcerns(local, client.cityKeys)) return false;
            return eventConcerns(entry.event, client.type);
          })
          .map((client) => {
            const state = decided.get(`${client.id}|${entry.event.id}|${entry.date}`);
            return {
              id: client.id,
              name: client.name,
              typeLabel: typeLabel(client.type),
              message: eventClientMessage({ upcoming: entry, clientName: client.name }),
              copiedOn: state?.copiedOn ?? null,
              dismissedOn: state?.dismissedOn ?? null,
            };
          }),
      };
    })
    // Un événement sans client concerné n'a rien à dire : il n'occupe pas l'écran.
    .filter((row) => row.clients.length > 0);
}
