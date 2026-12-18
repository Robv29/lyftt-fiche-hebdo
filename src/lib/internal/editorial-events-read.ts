import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { clientLifecycle, parseClientKind, todayInParis } from "@/lib/domain/client-lifecycle";
import { parseDossierSettings } from "@/lib/domain/client-dossier";
import { parseLyfttClientType } from "@/lib/domain/hashtags";
import {
  eventClientMessage,
  eventConcerns,
  formatEventDate,
  typeLabel,
  upcomingEvents,
} from "@/lib/domain/editorial-events";

/**
 * Les événements du calendrier éditorial qui arrivent, et pour qui.
 *
 * La règle — quelle date, quelles typologies, quel message — vit dans le
 * domaine et n'est pas recopiée ici. Cette lecture se contente de croiser le
 * calendrier avec le portefeuille : qui est en gestion active, quelle est sa
 * typologie, et à quel prénom on écrit.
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
  clients: EventAlertClient[];
}

const SHORT_DATE = new Intl.DateTimeFormat("fr-FR", {
  day: "numeric", month: "long", timeZone: "UTC",
});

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
  const upcoming = upcomingEvents(today);
  if (upcoming.length === 0) return [];

  const supabase = client ?? (await createSupabaseServerClient());
  const [{ data: clients }, { data: proposals }] = await Promise.all([
    supabase
    .from("clients")
    .select("id, name, notes, is_active, client_kind, monthly_follow_up, contract_start_date, contract_end_date, pause_start_date, pause_end_date, client_contacts ( first_name, receives_planning )")
    .eq("is_active", true)
    .order("name"),
    supabase
      .from("client_event_proposals")
      .select("client_id, event_id, event_date, copied_at")
      .in("event_date", upcoming.map((entry) => entry.date)),
  ]);

  // Clé « client + événement + édition » : la même fête revient chaque année.
  const copied = new Map(
    (proposals ?? []).map((row) => [
      `${row.client_id as string}|${row.event_id as string}|${String(row.event_date).slice(0, 10)}`,
      String(row.copied_at),
    ]),
  );

  const eligible = (clients ?? [])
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
      const contacts = (row.client_contacts as unknown as { first_name: string | null; receives_planning: boolean | null }[] | null) ?? [];
      /*
       * Le prénom de celui qui reçoit déjà le planning, à défaut le premier
       * contact : c'est la personne à qui ce message sera envoyé.
       */
      const contact = contacts.find((entry) => entry.receives_planning) ?? contacts[0] ?? null;
      return {
        id: row.id as string,
        name: row.name as string,
        type: parseLyfttClientType(parseDossierSettings(typeof row.notes === "string" ? row.notes : null).clientType),
        contactFirstName: contact?.first_name ?? null,
      };
    });

  return upcoming
    .map((entry) => ({
      eventId: entry.event.id,
      eventDate: entry.date,
      label: entry.event.label,
      dateLabel: formatEventDate(entry.date, entry.event.approximate),
      daysUntil: entry.daysUntil,
      decideByLabel: SHORT_DATE.format(new Date(`${entry.decideBy}T00:00:00Z`)),
      clients: eligible
        .filter((client) => eventConcerns(entry.event, client.type))
        .map((client) => ({
          id: client.id,
          name: client.name,
          typeLabel: typeLabel(client.type),
          message: eventClientMessage({
            upcoming: entry,
            clientName: client.name,
            contactFirstName: client.contactFirstName,
          }),
          copiedOn: copied.get(`${client.id}|${entry.event.id}|${entry.date}`) ?? null,
        })),
    }))
    // Un événement sans client concerné n'a rien à dire : il n'occupe pas l'écran.
    .filter((row) => row.clients.length > 0);
}
