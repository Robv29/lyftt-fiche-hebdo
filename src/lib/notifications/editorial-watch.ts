import { escape } from "./ticket-email";

/**
 * Veille du calendrier éditorial : l'e-mail interne, deux fois par mois.
 *
 * L'accueil montre déjà les événements à préparer, mais un écran ne prévient
 * personne : il faut l'ouvrir. Cet e-mail est le rappel qui arrive sans qu'on
 * le demande, le 1er et le 16 — soit, avec une fenêtre d'un mois, au moins une
 * fois avant chaque rendez-vous du calendrier.
 *
 * Il ne contient **pas** les messages clients. Ils tiennent sur plusieurs
 * lignes chacun et se relisent devant le dossier, pas dans une boîte mail : ici
 * on dit quoi, quand, et pour combien de clients.
 *
 * Logique pure, sans réseau : l'objet et le corps se testent sans rien envoyer.
 */

export interface EditorialWatchEvent {
  label: string;
  /** « le samedi 14 février » ou « autour du 7 janvier ». */
  dateLabel: string;
  daysUntil: number;
  /** Clients concernés qui n'ont pas encore reçu de proposition. */
  waiting: readonly string[];
  /** Clients concernés à qui la proposition a déjà été faite. */
  done: number;
}

export interface EditorialWatchInput {
  events: readonly EditorialWatchEvent[];
  /** Lien vers l'accueil, où les messages se copient. */
  homeUrl: string;
  /**
   * Villes du portefeuille sans aucun événement local au programme.
   *
   * C'est la moitié de la veille que l'écran ne peut pas montrer : une alerte
   * ne se déclenche que sur ce qui est écrit, et le marché de Noël de Montauban
   * n'est écrit nulle part tant que personne ne l'a cherché. Quatorze clients
   * dans une ville sans rien de prévu, ce n'est pas une ville sans vie — c'est
   * une liste que personne n'a remplie.
   */
  missingCities?: readonly { label: string; clientCount: number }[];
  /** Lien vers la page où la liste des événements locaux se tient. */
  localEventsUrl?: string;
}

const SIGNATURE = "— LYFTT";

/** Nombre de propositions qui restent à faire, tous événements confondus. */
export function watchWaitingCount(input: EditorialWatchInput): number {
  return input.events.reduce((total, event) => total + event.waiting.length, 0);
}

export function buildEditorialWatchSubject(input: EditorialWatchInput): string {
  const waiting = watchWaitingCount(input);
  const count = input.events.length;
  const missing = input.missingCities?.length ?? 0;

  /*
   * Rien dans le mois, mais des villes à défricher : l'e-mail part quand même
   * le 1er, et son objet doit dire pourquoi. « 0 événement dans le mois » aurait
   * eu l'air d'une erreur et se serait fait archiver sans être lu.
   */
  if (count === 0) {
    return `Calendrier éditorial — rien dans le mois, ${missing} ville${missing > 1 ? "s" : ""} à explorer`;
  }

  const events = `${count} événement${count > 1 ? "s" : ""}`;
  if (waiting === 0) return `Calendrier éditorial — ${events} dans le mois, tout est proposé`;
  return `Calendrier éditorial — ${events} dans le mois, ${waiting} client${waiting > 1 ? "s" : ""} à relancer`;
}

function eventLine(event: EditorialWatchEvent): string {
  const when = `${event.label}, ${event.dateLabel} (dans ${event.daysUntil} j)`;
  if (event.waiting.length === 0) {
    return `- ${when} — ${event.done} client${event.done > 1 ? "s" : ""}, déjà proposé à tous.`;
  }
  return `- ${when} — à proposer à : ${event.waiting.join(", ")}.`;
}

export function buildEditorialWatchText(input: EditorialWatchInput): string {
  const missing = input.missingCities ?? [];
  return [
    ...(input.events.length === 0
      ? ["Rien au calendrier dans les trente jours : ni fête nationale, ni événement local inscrit."]
      : [
          "Les rendez-vous du calendrier commercial dans les trente jours :",
          "",
          ...input.events.map(eventLine),
          "",
          `Les messages à copier, client par client, sont sur l'accueil : ${input.homeUrl}`,
        ]),
    ...(missing.length > 0
      ? [
          "",
          "Rien de prévu localement dans ces villes, sur les deux prochains mois :",
          ...missing.map(
            (city) => `- ${city.label} (${city.clientCount} dossier${city.clientCount > 1 ? "s" : ""})`,
          ),
          "",
          "Une brocante, un marché, un festival, un match : ça se cherche une fois par mois",
          `et ça s'ajoute ici — ${input.localEventsUrl ?? `${input.homeUrl}/evenements-locaux`}`,
        ]
      : []),
    "",
    SIGNATURE,
  ].join("\n");
}

function row(event: EditorialWatchEvent): string {
  const right = event.waiting.length === 0
    ? `${event.done} client${event.done > 1 ? "s" : ""} · proposé`
    : `${event.waiting.length} à proposer`;
  const tone = event.waiting.length === 0 ? "#0f766e" : "#b4451f";
  return `<tr>
    <td style="padding:8px 0;border-bottom:1px solid #f0f0ef;">
      <strong>${escape(event.label)}</strong><br>
      <span style="color:#8a8a8a;font-size:13px;">${escape(`${event.dateLabel} · dans ${event.daysUntil} j`)}</span>
      ${event.waiting.length > 0
        ? `<br><span style="font-size:13px;">${escape(event.waiting.join(", "))}</span>`
        : ""}
    </td>
    <td style="padding:8px 0;border-bottom:1px solid #f0f0ef;color:${tone};
        text-align:right;white-space:nowrap;vertical-align:top;">${escape(right)}</td>
  </tr>`;
}

/**
 * Le rappel des villes sans rien de prévu.
 *
 * Volontairement sous le tableau et non au-dessus : ce qui arrive dans trente
 * jours passe avant ce qu'il faudrait aller chercher.
 */
function missingBlock(input: EditorialWatchInput): string {
  const missing = input.missingCities ?? [];
  if (missing.length === 0) return "";
  const url = escape(input.localEventsUrl ?? `${input.homeUrl}/evenements-locaux`);
  const chips = missing
    .map(
      (city) =>
        `<span style="display:inline-block;background:#f4f4f3;border-radius:999px;
          padding:4px 10px;margin:0 6px 6px 0;font-size:13px;">${escape(city.label)}
          <span style="color:#8a8a8a;">${escape(`${city.clientCount} dossier${city.clientCount > 1 ? "s" : ""}`)}</span></span>`,
    )
    .join("");

  return `<div style="margin:24px 0 0;padding:16px;background:#fffbf5;border:1px solid #f2e3cd;border-radius:8px;">
    <p style="margin:0 0 8px;font-size:14px;font-weight:600;">Rien de prévu localement dans ces villes</p>
    <p style="margin:0 0 10px;font-size:13px;color:#8a8a8a;">
      Sur les deux prochains mois. Une brocante, un marché, un festival, un match : ça se cherche
      une fois par mois, et aucun calcul ne le fera à votre place.
    </p>
    <div>${chips}</div>
    <p style="margin:10px 0 0;font-size:13px;">
      <a href="${url}" style="color:#0b63ad;">Ajouter un événement local</a>
    </p>
  </div>`;
}

export function buildEditorialWatchHtml(input: EditorialWatchInput): string {
  const url = escape(input.homeUrl);
  const waiting = watchWaitingCount(input);

  return `<!doctype html>
<html lang="fr"><body style="margin:0;padding:24px;background:#fafaf9;
  font-family:-apple-system,BlinkMacSystemFont,'Helvetica Neue',Arial,sans-serif;color:#111;">
  <div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #e4e4e4;
       border-radius:10px;padding:28px;">
    <p style="margin:0 0 20px;font-size:20px;font-weight:700;letter-spacing:-0.02em;">lyftt.</p>

    <h1 style="margin:0 0 6px;font-size:18px;line-height:1.4;">
      ${escape(input.events.length === 0
        ? "Rien au calendrier dans les trente jours"
        : `${input.events.length} événement${input.events.length > 1 ? "s" : ""} dans les trente jours`)}
    </h1>
    <p style="margin:0 0 20px;font-size:14px;color:#8a8a8a;">
      ${escape(input.events.length === 0
        ? "Ni fête nationale, ni événement local inscrit — d'où le rappel ci-dessous."
        : waiting === 0
        ? "Tous les clients concernés ont déjà reçu leur proposition."
        : `${waiting} proposition${waiting > 1 ? "s" : ""} à faire — le message est prêt sur l'accueil.`)}
    </p>

    <table style="width:100%;border-collapse:collapse;font-size:14px;">
      ${input.events.map(row).join("")}
    </table>

    ${missingBlock(input)}

    <p style="margin:24px 0 0;">
      <a href="${url}" style="display:inline-block;background:#111;color:#fff;
         text-decoration:none;padding:11px 20px;border-radius:6px;font-size:14px;font-weight:500;">
        Ouvrir l’accueil
      </a>
    </p>

    <p style="margin:24px 0 0;padding-top:16px;border-top:1px solid #e4e4e4;
       font-size:12px;color:#8a8a8a;">
      Veille automatique du 1er et du 16 — un mois d’avance sur le calendrier commercial.
    </p>
  </div>
</body></html>`;
}
