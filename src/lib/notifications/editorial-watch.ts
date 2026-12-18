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
}

const SIGNATURE = "— LYFTT";

/** Nombre de propositions qui restent à faire, tous événements confondus. */
export function watchWaitingCount(input: EditorialWatchInput): number {
  return input.events.reduce((total, event) => total + event.waiting.length, 0);
}

export function buildEditorialWatchSubject(input: EditorialWatchInput): string {
  const waiting = watchWaitingCount(input);
  const count = input.events.length;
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
  return [
    "Les rendez-vous du calendrier commercial dans les trente jours :",
    "",
    ...input.events.map(eventLine),
    "",
    `Les messages à copier, client par client, sont sur l'accueil : ${input.homeUrl}`,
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
      ${escape(`${input.events.length} événement${input.events.length > 1 ? "s" : ""} dans les trente jours`)}
    </h1>
    <p style="margin:0 0 20px;font-size:14px;color:#8a8a8a;">
      ${escape(waiting === 0
        ? "Tous les clients concernés ont déjà reçu leur proposition."
        : `${waiting} proposition${waiting > 1 ? "s" : ""} à faire — le message est prêt sur l'accueil.`)}
    </p>

    <table style="width:100%;border-collapse:collapse;font-size:14px;">
      ${input.events.map(row).join("")}
    </table>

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
