import {
  MEETING_ESCALATION_HOUR,
  MEETING_HOUR,
  MEETING_STEPS,
  MEETING_VERDICT_LABELS,
  isReportedVerdict,
  meetingClientHeadline,
  meetingShootingBriefLabel,
  meetingTotalsLine,
  weekEnd,
  type MeetingAction,
  type MeetingClientFacts,
  type MeetingClientReview,
  type MeetingShooting,
  type MeetingStepDeclaration,
  type MeetingTotals,
  type MeetingWeek,
} from "@/lib/domain/weekly-meeting";
import { escape } from "./ticket-email";
import { weekLabel } from "./sheet-send-alert";

/**
 * Les deux messages de la réunion du lundi.
 *
 * ## L'e-mail de 14 h n'est pas un rappel, c'est l'ordre du jour
 *
 * C'est la demande, et elle change tout dans la rédaction : l'équipe est dans
 * la salle, elle n'ouvre pas forcément l'application, et c'est ce message qui
 * doit lui permettre de mener la réunion. Il porte donc les trois étapes, ce
 * qu'on dit dans chacune, les chiffres de la semaine passée **déjà calculés**,
 * la liste des clients à passer en revue, celle des shootings de la semaine, et
 * le lien pour remplir.
 *
 * Il ne fait pas la morale. Une phrase de constat, puis du contenu utile : un
 * message qui part chaque lundi et qui reproche finit en règle de tri
 * automatique, et avec lui la seule alerte qui compte.
 *
 * ## Le compte rendu, lui, est court
 *
 * Il part à toute l'équipe interne à la clôture, pour que les absents sachent
 * ce qui a été décidé. Il ne reprend donc pas les chiffres — ils étaient dans
 * l'ordre du jour — mais ce qui a été **tranché** : les verdicts qui ne sont
 * pas « ça roule », les actions avec leur responsable, les sujets écrits, les
 * shootings de la semaine et l'état de leur brief.
 *
 * Les deux messages disent du brief la même chose que l'écran de clôture —
 * « brief complet », ou les premiers motifs — parce qu'ils appellent la même
 * règle. Un compte rendu qui annonce un brief complet là où la réunion refuse
 * de clore vaut moins que pas de compte rendu du tout.
 *
 * Logique pure, sans réseau : l'objet et le corps se testent sans rien envoyer.
 */

const SIGNATURE = "— LYFTT";

const dayLabel = new Intl.DateTimeFormat("fr-FR", {
  weekday: "long", day: "numeric", month: "long", timeZone: "UTC",
});

function fullDay(day: string): string {
  return dayLabel.format(new Date(`${day}T12:00:00Z`));
}

/** « du 8 au 14 décembre » : la semaine passée en revue se reconnaît à ses bornes. */
function spanLabel(weekStart: string): string {
  return `du ${weekLabel(weekStart)} au ${weekLabel(weekEnd(weekStart))}`;
}

function stepHeading(step: MeetingStepDeclaration): string {
  return `ÉTAPE ${step.position} — ${step.label.toUpperCase()}`;
}

export interface MeetingAgendaInput {
  /** Semaine de la réunion : le lundi même. */
  week: MeetingWeek;
  /** Semaine passée en revue. */
  reviewed: MeetingWeek;
  /** Semaine dont on écrit les sujets. */
  prepared: MeetingWeek;
  totals: MeetingTotals;
  facts: readonly MeetingClientFacts[];
  subjects: readonly { clientName: string; formatLabels: readonly string[]; topic: string | null; wishes: number }[];
  shootings: readonly MeetingShooting[];
  /** Les actions de la réunion précédente, encore ouvertes. */
  previousActions: readonly MeetingAction[];
  /** Lien vers l'onglet Réunion. */
  meetingUrl: string;
}

/**
 * Objet de l'ordre du jour.
 *
 * Il dit ce que le message contient, et il dit l'heure : c'est le fait, et il
 * se lit dans une notification sans ouvrir. Pas de marqueur « 🚨 URGENT » —
 * celui-ci est réservé aux fiches qui ne partiront plus avant lundi
 * (`sheet-send-alert.ts`), et un marqueur qu'on voit chaque semaine cesse d'en
 * être un.
 */
export function buildMeetingAgendaSubject(input: MeetingAgendaInput): string {
  return `Réunion du ${fullDay(input.week.weekStart)} — ordre du jour, pas encore remplie à ${MEETING_ESCALATION_HOUR} h`;
}

export function buildMeetingAgendaText(input: MeetingAgendaInput): string {
  const lines: string[] = [
    `La réunion de production du ${fullDay(input.week.weekStart)} (${MEETING_HOUR} h) n'est pas remplie.`,
    "Voici de quoi la mener depuis la salle, puis la saisir en sortant.",
    "",
    `Semaine passée (${spanLabel(input.reviewed.weekStart)}) : ${meetingTotalsLine(input.totals)}.`,
  ];

  if (input.previousActions.length > 0) {
    lines.push("", "ACTIONS DE LA RÉUNION PRÉCÉDENTE — à pointer en ouvrant", ...input.previousActions.map(actionLine));
  }

  for (const step of MEETING_STEPS) {
    lines.push("", stepHeading(step), step.purpose, ...step.says.map((say) => `- ${say}`));

    if (step.key === "semaine_passee") {
      lines.push("", "Clients à passer en revue :");
      lines.push(...input.facts.map((facts) => `- ${facts.clientName} — ${meetingClientHeadline(facts)}`));
      const motifs = input.facts.flatMap((facts) => [
        ...(facts.assessment?.lyftt ?? []).map((motif) => `- ${facts.clientName} — de notre côté : ${motif}`),
        ...(facts.assessment?.client ?? []).map((motif) => `- ${facts.clientName} — côté client : ${motif}`),
      ]);
      if (motifs.length > 0) lines.push("", "Ce qui a accroché :", ...motifs);
    }

    if (step.key === "sujets") {
      lines.push("", `Clients attendus sur la semaine ${input.prepared.isoWeek} (${spanLabel(input.prepared.weekStart)}) :`);
      lines.push(...(input.subjects.length > 0
        ? input.subjects.map((subject) => {
            const formats = subject.formatLabels.join(", ");
            const topic = subject.topic?.trim() ? `sujet : ${subject.topic.trim()}` : "sujet à écrire";
            const wishes = subject.wishes > 0 ? ` · ${subject.wishes} envie${subject.wishes > 1 ? "s" : ""} du client` : "";
            return `- ${subject.clientName} (${formats}) — ${topic}${wishes}`;
          })
        : ["- aucun client n'a de publication attendue cette semaine-là"]));
    }

    if (step.key === "shootings") {
      lines.push("", "Shootings de la semaine :");
      lines.push(...(input.shootings.length > 0
        ? input.shootings.map(shootingLine)
        : ["- aucun shooting cette semaine"]));
    }
  }

  lines.push("", `Remplir la réunion : ${input.meetingUrl}`, "", SIGNATURE);
  return lines.join("\n");
}

function actionLine(action: MeetingAction): string {
  const owner = action.ownerName ? ` — ${action.ownerName}` : " — sans responsable";
  const due = action.dueOn ? ` — pour le ${weekLabel(action.dueOn)}` : "";
  const client = action.clientName ? ` (${action.clientName})` : "";
  return `- ${action.title}${client}${owner}${due}`;
}

/**
 * Un shooting de la semaine, avec l'état de son brief.
 *
 * L'état est **le dernier membre de la phrase**, et c'est voulu : on lit
 * d'abord quel tournage, puis ce qui lui manque. Le texte vient de la règle
 * (`meetingShootingBriefLabel`) — ni l'ordre du jour ni le compte rendu ne
 * réécrivent ce qui manque à un brief, sans quoi l'e-mail et l'écran de clôture
 * finiraient par ne plus dire la même chose.
 *
 * Les mails restent courts : la liste des motifs est déjà tronquée par la
 * règle, et le lien vers la réunion mène au détail.
 */
function shootingLine(shooting: MeetingShooting): string {
  const place = shooting.place?.trim() ? ` — ${shooting.place.trim()}` : "";
  const kind = shooting.kindLabel ? ` — ${shooting.kindLabel}` : "";
  return `- ${fullDay(shooting.date)} — ${shooting.clientName}${kind}${place} — ${meetingShootingBriefLabel(shooting)}`;
}

export function buildMeetingAgendaHtml(input: MeetingAgendaInput): string {
  const steps = MEETING_STEPS.map((step) => {
    const body: string[] = [
      `<p style="margin:0 0 6px;font-size:13px;color:#555;">${escape(step.purpose)}</p>`,
      `<ul style="margin:0;padding-left:18px;font-size:13px;line-height:1.6;">
        ${step.says.map((say) => `<li>${escape(say)}</li>`).join("")}
      </ul>`,
    ];

    if (step.key === "semaine_passee") {
      body.push(`<p style="margin:12px 0 4px;font-size:13px;font-weight:600;">Clients à passer en revue</p>`);
      body.push(`<table style="width:100%;border-collapse:collapse;font-size:13px;">
        ${input.facts.map((facts) => `<tr>
          <td style="padding:5px 0;border-bottom:1px solid #f0f0ef;white-space:nowrap;vertical-align:top;">
            <strong>${escape(facts.clientName)}</strong>
          </td>
          <td style="padding:5px 0 5px 10px;border-bottom:1px solid #f0f0ef;color:#555;">
            ${escape(meetingClientHeadline(facts))}
          </td>
        </tr>`).join("")}
      </table>`);
    }

    if (step.key === "sujets") {
      body.push(`<p style="margin:12px 0 4px;font-size:13px;font-weight:600;">
        Clients attendus sur la semaine ${input.prepared.isoWeek}
      </p>`);
      body.push(input.subjects.length > 0
        ? `<ul style="margin:0;padding-left:18px;font-size:13px;line-height:1.6;">
            ${input.subjects.map((subject) => `<li>${escape(subject.clientName)}
              <span style="color:#8a8a8a;">(${escape(subject.formatLabels.join(", "))})</span> —
              ${subject.topic?.trim() ? escape(subject.topic.trim()) : "<em>sujet à écrire</em>"}
              ${subject.wishes > 0 ? `<span style="color:#0b63ad;"> · ${subject.wishes} envie${subject.wishes > 1 ? "s" : ""} du client</span>` : ""}
            </li>`).join("")}
          </ul>`
        : `<p style="margin:0;font-size:13px;color:#8a8a8a;">Aucun client n’a de publication attendue cette semaine-là.</p>`);
    }

    if (step.key === "shootings") {
      body.push(input.shootings.length > 0
        ? `<ul style="margin:12px 0 0;padding-left:18px;font-size:13px;line-height:1.6;">
            ${input.shootings.map((shooting) => `<li>${escape(fullDay(shooting.date))} — <strong>${escape(shooting.clientName)}</strong>
              ${shooting.kindLabel ? escape(` — ${shooting.kindLabel}`) : ""}
              ${shooting.place?.trim() ? escape(` — ${shooting.place.trim()}`) : ""}
              <span style="color:${shooting.briefComplete ? "#1f7a3d" : "#b02a1e"};">
                ${escape(` — ${meetingShootingBriefLabel(shooting)}`)}
              </span>
            </li>`).join("")}
          </ul>`
        : `<p style="margin:12px 0 0;font-size:13px;color:#8a8a8a;">Aucun shooting cette semaine.</p>`);
    }

    return `<section style="margin:0 0 22px;">
      <h2 style="margin:0 0 6px;font-size:14px;letter-spacing:.04em;text-transform:uppercase;color:#111;">
        ${escape(stepHeading(step))}
      </h2>
      ${body.join("")}
    </section>`;
  }).join("");

  const previous = input.previousActions.length > 0
    ? `<section style="margin:0 0 22px;padding:12px 14px;background:#f6f8fb;border-radius:8px;">
        <h2 style="margin:0 0 6px;font-size:13px;font-weight:600;">Actions de la réunion précédente</h2>
        <ul style="margin:0;padding-left:18px;font-size:13px;line-height:1.6;">
          ${input.previousActions.map((action) => `<li>${escape(actionLine(action).slice(2))}</li>`).join("")}
        </ul>
      </section>`
    : "";

  return `<!doctype html>
<html lang="fr"><body style="margin:0;padding:24px;background:#fafaf9;
  font-family:-apple-system,BlinkMacSystemFont,'Helvetica Neue',Arial,sans-serif;color:#111;">
  <div style="max-width:620px;margin:0 auto;background:#fff;border:1px solid #e4e4e4;
       border-radius:10px;padding:28px;">
    <p style="margin:0 0 20px;font-size:20px;font-weight:700;letter-spacing:-0.02em;">lyftt.</p>

    <h1 style="margin:0 0 6px;font-size:18px;line-height:1.4;">
      ${escape(`Réunion de production du ${fullDay(input.week.weekStart)}`)}
    </h1>
    <p style="margin:0 0 4px;font-size:14px;color:#555;">
      ${escape(`Pas encore remplie à ${MEETING_ESCALATION_HOUR} h. Voici de quoi la mener depuis la salle.`)}
    </p>
    <p style="margin:0 0 22px;font-size:13px;color:#8a8a8a;">
      ${escape(`Semaine passée (${spanLabel(input.reviewed.weekStart)}) : ${meetingTotalsLine(input.totals)}.`)}
    </p>

    ${previous}
    ${steps}

    <p style="margin:24px 0 0;">
      <a href="${escape(input.meetingUrl)}" style="display:inline-block;background:#111;color:#fff;
         text-decoration:none;padding:11px 20px;border-radius:6px;font-size:14px;font-weight:500;">
        Remplir la réunion
      </a>
    </p>

    <p style="margin:24px 0 0;padding-top:16px;border-top:1px solid #e4e4e4;
       font-size:12px;color:#8a8a8a;">
      ${escape(`Envoyé automatiquement le lundi à ${MEETING_ESCALATION_HOUR} h quand la réunion de ${MEETING_HOUR} h n’est pas clôturée.`)}
    </p>
  </div>
</body></html>`;
}

// ---------------------------------------------------------------------------
// Le compte rendu
// ---------------------------------------------------------------------------

export interface MeetingMinutesInput {
  week: MeetingWeek;
  reviewed: MeetingWeek;
  prepared: MeetingWeek;
  closedByName: string | null;
  /** Verdicts posés. Seuls ceux qui ne sont pas « ça roule » sont repris. */
  reviews: readonly MeetingClientReview[];
  teamNotes: readonly { name: string; note: string }[];
  actions: readonly MeetingAction[];
  /** Sujets effectivement écrits. */
  subjects: readonly { clientName: string; topic: string }[];
  shootings: readonly MeetingShooting[];
  meetingUrl: string;
}

export function buildMeetingMinutesSubject(input: MeetingMinutesInput): string {
  return `Compte rendu de la réunion du ${fullDay(input.week.weekStart)}`;
}

function reportedReviews(input: MeetingMinutesInput): MeetingClientReview[] {
  return input.reviews.filter((review) => review.verdict !== null && isReportedVerdict(review.verdict));
}

export function buildMeetingMinutesText(input: MeetingMinutesInput): string {
  const reported = reportedReviews(input);
  const lines: string[] = [
    `Réunion du ${fullDay(input.week.weekStart)}, clôturée${input.closedByName ? ` par ${input.closedByName}` : ""}.`,
    "",
  ];

  lines.push("À SUIVRE, CLIENT PAR CLIENT");
  lines.push(...(reported.length > 0
    ? reported.map((review) => {
        const note = review.note?.trim() ? ` — ${review.note.trim()}` : "";
        return `- ${review.clientName} — ${MEETING_VERDICT_LABELS[review.verdict!]}${note}`;
      })
    : ["- rien à signaler : tous les dossiers passés en revue roulent"]));

  if (input.teamNotes.length > 0) {
    lines.push("", "CÔTÉ ÉQUIPE", ...input.teamNotes.map((entry) => `- ${entry.name} — ${entry.note}`));
  }

  lines.push("", "ACTIONS");
  lines.push(...(input.actions.length > 0 ? input.actions.map(actionLine) : ["- aucune action décidée"]));

  lines.push("", `SUJETS DE LA SEMAINE ${input.prepared.isoWeek}`);
  lines.push(...(input.subjects.length > 0
    ? input.subjects.map((subject) => `- ${subject.clientName} — ${subject.topic}`)
    : ["- aucun sujet écrit"]));

  lines.push("", "SHOOTINGS DE LA SEMAINE");
  lines.push(...(input.shootings.length > 0 ? input.shootings.map(shootingLine) : ["- aucun shooting cette semaine"]));

  lines.push("", `Revoir la réunion : ${input.meetingUrl}`, "", SIGNATURE);
  return lines.join("\n");
}

export function buildMeetingMinutesHtml(input: MeetingMinutesInput): string {
  const reported = reportedReviews(input);

  const block = (title: string, inner: string) => `<section style="margin:0 0 20px;">
    <h2 style="margin:0 0 6px;font-size:13px;letter-spacing:.04em;text-transform:uppercase;color:#111;">
      ${escape(title)}
    </h2>
    ${inner}
  </section>`;

  const list = (items: string[], empty: string) => items.length > 0
    ? `<ul style="margin:0;padding-left:18px;font-size:13px;line-height:1.6;">${items.map((item) => `<li>${item}</li>`).join("")}</ul>`
    : `<p style="margin:0;font-size:13px;color:#8a8a8a;">${escape(empty)}</p>`;

  return `<!doctype html>
<html lang="fr"><body style="margin:0;padding:24px;background:#fafaf9;
  font-family:-apple-system,BlinkMacSystemFont,'Helvetica Neue',Arial,sans-serif;color:#111;">
  <div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #e4e4e4;
       border-radius:10px;padding:28px;">
    <p style="margin:0 0 20px;font-size:20px;font-weight:700;letter-spacing:-0.02em;">lyftt.</p>

    <h1 style="margin:0 0 6px;font-size:18px;line-height:1.4;">
      ${escape(`Compte rendu de la réunion du ${fullDay(input.week.weekStart)}`)}
    </h1>
    <p style="margin:0 0 22px;font-size:13px;color:#8a8a8a;">
      ${escape(`Clôturée${input.closedByName ? ` par ${input.closedByName}` : ""}.`)}
    </p>

    ${block("À suivre, client par client", list(
      reported.map((review) => `<strong>${escape(review.clientName)}</strong> — ${escape(MEETING_VERDICT_LABELS[review.verdict!])}`
        + (review.note?.trim() ? ` — ${escape(review.note.trim())}` : "")),
      "Rien à signaler : tous les dossiers passés en revue roulent.",
    ))}

    ${input.teamNotes.length > 0
      ? block("Côté équipe", list(
          input.teamNotes.map((entry) => `<strong>${escape(entry.name)}</strong> — ${escape(entry.note)}`),
          "",
        ))
      : ""}

    ${block("Actions", list(
      input.actions.map((action) => escape(actionLine(action).slice(2))),
      "Aucune action décidée.",
    ))}

    ${block(`Sujets de la semaine ${input.prepared.isoWeek}`, list(
      input.subjects.map((subject) => `<strong>${escape(subject.clientName)}</strong> — ${escape(subject.topic)}`),
      "Aucun sujet écrit.",
    ))}

    ${block("Shootings de la semaine", list(
      input.shootings.map((shooting) => escape(shootingLine(shooting).slice(2))),
      "Aucun shooting cette semaine.",
    ))}

    <p style="margin:24px 0 0;">
      <a href="${escape(input.meetingUrl)}" style="display:inline-block;background:#111;color:#fff;
         text-decoration:none;padding:11px 20px;border-radius:6px;font-size:14px;font-weight:500;">
        Revoir la réunion
      </a>
    </p>

    <p style="margin:24px 0 0;padding-top:16px;border-top:1px solid #e4e4e4;
       font-size:12px;color:#8a8a8a;">
      Envoyé à l’équipe interne à la clôture de la réunion.
    </p>
  </div>
</body></html>`;
}
