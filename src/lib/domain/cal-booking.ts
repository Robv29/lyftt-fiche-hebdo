/**
 * Ce qu'on retient d'un webhook d'agenda Cal.com.
 *
 * **La forme exacte du corps n'est pas publiée.** La page de documentation
 * officielle des webhooks renvoie aujourd'hui le texte d'introduction de l'API,
 * et les sources tierces ne détaillent ni le nom du champ e-mail des
 * participants, ni l'emplacement de l'adresse saisie dans le formulaire. Écrire
 * un lecteur qui n'accepte qu'une seule forme serait donc écrire un lecteur qui
 * se taira un jour **sans rien dire** — un rendez-vous réservé qui n'apparaît
 * nulle part, et personne pour s'en apercevoir.
 *
 * Ce lecteur accepte donc toutes les formes plausibles et rend, honnêtement,
 * `null` quand il ne trouve pas d'adresse : l'appelant répond alors « reçu, non
 * rattaché », et la trace reste dans les journaux. Mieux vaut un rendez-vous à
 * cocher à la main qu'un rendez-vous perdu en silence.
 *
 * Module pur : aucune signature n'est vérifiée ici, aucune base n'est lue. La
 * vérification de la signature appartient à la route, qui seule dispose du
 * corps brut — re-sérialiser un JSON change ses octets et invalide le calcul.
 */

/** Les événements qui nous intéressent, et eux seuls. */
export type CalBookingEvent = "reserve" | "replace" | "annule";

const EVENT_BY_TRIGGER: Readonly<Record<string, CalBookingEvent>> = {
  BOOKING_CREATED: "reserve",
  BOOKING_REQUESTED: "reserve",
  BOOKING_RESCHEDULED: "replace",
  BOOKING_CANCELLED: "annule",
  BOOKING_REJECTED: "annule",
};

export interface CalBooking {
  event: CalBookingEvent;
  /** L'adresse de la personne qui a réservé, en minuscules. */
  email: string | null;
  /** Début du créneau, tel que l'agenda le donne. */
  startsAt: string | null;
  /** Identifiant de la réservation chez l'agenda, pour ne pas la compter deux fois. */
  uid: string | null;
  title: string | null;
}

function text(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function email(value: unknown): string | null {
  const found = text(value)?.toLowerCase() ?? null;
  return found !== null && EMAIL.test(found) ? found : null;
}

/**
 * L'adresse de celui qui réserve, cherchée partout où elle peut être.
 *
 * Dans l'ordre : le premier participant, l'adresse saisie dans le formulaire
 * (`responses.email`, qui peut être une chaîne ou un objet à `value`), puis les
 * variantes à un seul participant. L'organisateur est **exclu** : c'est Théo,
 * et le prendre rattacherait chaque rendez-vous au dossier de l'agence.
 */
function bookerEmail(payload: Record<string, unknown>): string | null {
  const attendees = payload.attendees;
  if (Array.isArray(attendees)) {
    for (const attendee of attendees) {
      if (attendee === null || typeof attendee !== "object") continue;
      const found = email((attendee as Record<string, unknown>).email);
      if (found !== null) return found;
    }
  }

  const responses = payload.responses;
  if (responses !== null && typeof responses === "object") {
    const entry = (responses as Record<string, unknown>).email;
    const direct = email(entry);
    if (direct !== null) return direct;
    if (entry !== null && typeof entry === "object") {
      const nested = email((entry as Record<string, unknown>).value);
      if (nested !== null) return nested;
    }
  }

  const attendee = payload.attendee;
  if (attendee !== null && typeof attendee === "object") {
    const found = email((attendee as Record<string, unknown>).email);
    if (found !== null) return found;
  }

  return email(payload.bookerEmail) ?? email(payload.email);
}

/**
 * Lire un corps de webhook. Rend `null` quand l'événement ne nous concerne pas.
 *
 * Le corps peut porter ses données dans `payload` ou à la racine selon
 * l'événement — les deux sont acceptés, parce que les deux existent.
 */
export function readCalBooking(body: unknown): CalBooking | null {
  if (body === null || typeof body !== "object") return null;
  const root = body as Record<string, unknown>;

  const trigger = text(root.triggerEvent)?.toUpperCase() ?? null;
  if (trigger === null) return null;
  const event = EVENT_BY_TRIGGER[trigger];
  if (event === undefined) return null;

  const payload = root.payload !== null && typeof root.payload === "object"
    ? (root.payload as Record<string, unknown>)
    : root;

  return {
    event,
    email: bookerEmail(payload),
    startsAt: text(payload.startTime) ?? text(payload.start) ?? null,
    uid: text(payload.uid) ?? text(payload.bookingUid) ?? null,
    title: text(payload.title),
  };
}

/**
 * L'état que cet événement pose sur le point du mois.
 *
 * Un report reste une réservation : le client vient toujours, à une autre
 * heure. Une annulation ne remet pas le point à « sans réponse » mais à
 * « annulé » — ce n'est pas la même chose pour celui qui relance, et confondre
 * les deux ferait disparaître l'information qu'il y avait eu un accord.
 */
export function calBookingState(event: CalBookingEvent): "reserve" | "annule" {
  return event === "annule" ? "annule" : "reserve";
}
