import { Icon } from "@/components/Icon";
import { SIGNAL_SCALE, countSignal, rateSignal, sharePercent, type SignalLevel } from "@/lib/domain/meeting-signal";
import { TICKET_SLA_HOURS, type TicketSlaSummary } from "@/lib/domain/ticket-sla";
import type { MeetingReviewStats } from "@/lib/domain/weekly-meeting";

/**
 * La semaine passée, réduite à ce qui sert à décider.
 *
 * **Ce n'est pas un tableau de bord, et c'est tout le point.** Le propriétaire
 * a recadré : « le but, c'est pas une réunion sur les chiffres, mais une
 * réunion pour la production, la qualité de réponse aux clients, et que ça
 * facilite le management de la production ». Donc rien ici ne se contente de
 * constater : chaque bloc répond à une question qui se tranche dans la salle.
 *
 * - **Le délai de réponse** : a-t-on répondu dans les dix heures ouvrées ?
 *   Sinon, c'est une consigne de priorité à donner.
 * - **Les motifs qui reviennent chez le même client** : le bloc le plus
 *   important de l'écran. Une correction isolée est un incident ; la même deux
 *   semaines de suite est une consigne qui n'est pas passée.
 * - **Les fiches et les publications** : parties à temps, confirmées. C'est du
 *   rythme de production, pas de la satisfaction.
 * - **La charge par personne** : à qui on peut confier la suite.
 *
 * Ce qui n'y est **pas**, et qui n'y entrera pas : la note de l'agence, la
 * satisfaction client, les indicateurs financiers. Ils vivent dans
 * `/indicateurs` ; la réunion n'importe aucune mesure de `agency-metrics.ts`.
 *
 * **Les graphiques sont faits maison, en CSS et non en SVG** — et c'est une
 * décision, pas un raccourci. La commande disait « SVG inline, comme l'onglet
 * Indicateurs » ; or Indicateurs ne contient aucun SVG : il dessine en
 * `conic-gradient` et en barres `transform: scaleX()`. Reprendre ce
 * vocabulaire, c'est hériter gratuitement de ce qui est déjà réglé —
 * `prefers-reduced-motion`, le contraste renforcé, l'impression — au lieu
 * d'introduire un second motif de dessin dans le dépôt. Aucune bibliothèque de
 * graphiques n'est installée, et aucune ne l'est ici.
 */

interface Slice {
  label: string;
  value: number;
  level: SignalLevel;
}

/**
 * Une barre à plusieurs parts, avec sa légende chiffrée.
 *
 * La légende n'est pas décorative : elle porte le mot de chaque part, parce
 * qu'une barre tricolore sans texte ne dit rien à qui ne distingue pas le vert
 * du rouge — et rien non plus à qui la regarde de loin.
 */
function SplitBar({
  title,
  slices,
  empty,
}: {
  title: string;
  slices: Slice[];
  empty: string;
}) {
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);

  return (
    <div>
      <p className="text-sm font-semibold">{title}</p>
      {total === 0 ? (
        <p className="mt-1.5 text-xs text-ink-soft">{empty}</p>
      ) : (
        <>
          <div className="meeting-split mt-2" role="img" aria-label={
            `${title} : ${slices.filter((slice) => slice.value > 0).map((slice) => `${slice.value} ${slice.label}`).join(", ")}`
          }>
            {slices.filter((slice) => slice.value > 0).map((slice) => (
              <i
                key={slice.label}
                className={SIGNAL_SCALE[slice.level].bar}
                style={{ width: `${sharePercent(slice.value, total)}%` }}
              />
            ))}
          </div>
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
            {slices.map((slice) => (
              <li key={slice.label} className={`flex items-center gap-1.5 text-xs ${slice.value > 0 ? SIGNAL_SCALE[slice.level].text : "text-ink-faint"}`}>
                <Icon name={SIGNAL_SCALE[slice.level].icon} className="h-3 w-3 shrink-0"/>
                <span className="font-semibold">{slice.value}</span> {slice.label}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function responseLine(response: TicketSlaSummary): { level: SignalLevel; text: string } {
  if (response.measured === 0) {
    return { level: "neutral", text: `Aucune correction jugeable : rien n’est parti, rien n’a dépassé les ${TICKET_SLA_HOURS} h ouvrées.` };
  }
  const level = rateSignal(response.onTime, response.measured);
  const worst = response.worstLateHours === null
    ? ""
    : ` Pire retard : ${Math.round(response.worstLateHours)} h ouvrées.`;
  return {
    level,
    text: `${response.percentage} % des corrections reparties dans les ${TICKET_SLA_HOURS} h ouvrées.${worst}`,
  };
}

export function WeekReview({ review, response }: { review: MeetingReviewStats; response: TicketSlaSummary }) {
  const answer = responseLine(response);
  const sheetsTotal = review.sheetsOnTime + review.sheetsLate + review.sheetsMissing;

  return (
    <div className="grid gap-5 border-b border-line px-5 py-5 lg:grid-cols-2">
      {/* 1. La réponse au client : la question de production numéro un. */}
      <section className={`rounded-2xl border px-4 py-3.5 ${SIGNAL_SCALE[answer.level].panel}`}>
        <p className="eyebrow">Qualité de réponse</p>
        <p className="mt-1.5 flex items-baseline gap-2">
          <span className={`text-3xl font-semibold leading-none ${SIGNAL_SCALE[answer.level].text}`}>
            {response.measured === 0 ? "—" : `${response.percentage} %`}
          </span>
          <span className={`badge gap-1 ${SIGNAL_SCALE[answer.level].badge}`}>
            <Icon name={SIGNAL_SCALE[answer.level].icon} className="h-3 w-3"/>
            {SIGNAL_SCALE[answer.level].word}
          </span>
        </p>
        <p className="mt-1.5 text-sm leading-relaxed text-ink-soft">{answer.text}</p>
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-soft">
          <li><span className="font-semibold">{response.onTime}</span> dans les temps</li>
          <li><span className="font-semibold">{response.late}</span> en dépassement</li>
          <li><span className="font-semibold">{response.running}</span> compteur en cours</li>
          <li><span className="font-semibold">{review.correctionsResent}</span> version{review.correctionsResent > 1 ? "s" : ""} corrigée{review.correctionsResent > 1 ? "s" : ""} renvoyée{review.correctionsResent > 1 ? "s" : ""}</li>
        </ul>
      </section>

      {/* 2. Ce qui revient : le seul bloc qui réclame une décision nominative. */}
      <section className={`rounded-2xl border px-4 py-3.5 ${SIGNAL_SCALE[review.repeats.length > 0 ? "alert" : "ok"].panel}`}>
        <p className="eyebrow">Ce qui revient d’une semaine sur l’autre</p>
        {review.repeats.length === 0 ? (
          <p className="mt-1.5 flex items-start gap-1.5 text-sm leading-relaxed text-state-approved">
            <Icon name="check" className="mt-0.5 h-4 w-4 shrink-0"/>
            Aucun motif ne se répète chez un même client sur les deux dernières semaines.
          </p>
        ) : (
          <ul className="mt-2 space-y-1.5">
            {review.repeats.map((entry) => (
              <li key={entry.clientName} className="text-sm leading-relaxed">
                <span className="font-semibold">{entry.clientName}</span>
                <span className="text-ink-soft">
                  {" — "}
                  {entry.repeats.map((repeat) => `${repeat.label} ×${repeat.now} après ×${repeat.before}`).join(", ")}
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs leading-relaxed text-ink-faint">
          Un motif qui revient n’est pas un incident : c’est une consigne à changer.
        </p>
      </section>

      {/* 3. Le rythme : fiches et publications. */}
      <section className="space-y-4 rounded-2xl border border-line bg-white px-4 py-3.5">
        <SplitBar
          title={`Fiches de la semaine (${sheetsTotal} client${sheetsTotal > 1 ? "s" : ""})`}
          empty="Aucun client à passer en revue."
          slices={[
            { label: "parties à temps", value: review.sheetsOnTime, level: "ok" },
            { label: "parties en retard", value: review.sheetsLate, level: "watch" },
            { label: "jamais envoyées", value: review.sheetsMissing, level: "alert" },
          ]}
        />
        <SplitBar
          title="Publications de la semaine"
          empty="Aucune publication n’était prévue la semaine passée."
          slices={[
            { label: "sorties et confirmées", value: review.publicationsConfirmed, level: "ok" },
            { label: "en attente de validation du client", value: review.publicationsAwaiting, level: "watch" },
            { label: "non confirmées de notre côté", value: review.publicationsUnconfirmed, level: "alert" },
            { label: "prévues sur une fiche jamais partie", value: review.publicationsNotSent, level: "alert" },
          ]}
        />
      </section>

      {/* 4. Les motifs, sur deux semaines, avec leur n. */}
      <section className="rounded-2xl border border-line bg-white px-4 py-3.5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-sm font-semibold">Retours clients par motif</p>
          <p className="text-xs text-ink-faint">
            {review.correctionsTotal} sur la semaine passée · {review.motifWeeks} semaines lues
          </p>
        </div>
        {review.motifs.length === 0 ? (
          <p className="mt-1.5 text-xs text-ink-soft">
            Aucune correction sur les {review.motifWeeks} dernières semaines.
          </p>
        ) : (
          <ul className="mt-2.5 space-y-2">
            {review.motifs.slice(0, 6).map((motif) => {
              const top = Math.max(...review.motifs.map((entry) => Math.max(entry.now, entry.before)), 1);
              const level = motif.before > 0 && motif.now > 0 ? "alert" : "watch";
              return (
                <li key={motif.label} className="meeting-pair">
                  <span className="truncate text-xs font-semibold" title={motif.label}>{motif.label}</span>
                  <span className="space-y-1">
                    <span className={`meeting-bar block ${SIGNAL_SCALE[level].track}`}>
                      <i className={SIGNAL_SCALE[level].bar} style={{ transform: `scaleX(${motif.now / top})` }}/>
                    </span>
                    <span className={`meeting-bar faint block ${SIGNAL_SCALE.neutral.track}`}>
                      <i className={SIGNAL_SCALE.neutral.bar} style={{ transform: `scaleX(${motif.before / top})` }}/>
                    </span>
                  </span>
                  <span className="whitespace-nowrap text-xs text-ink-soft">
                    <span className={`font-semibold ${SIGNAL_SCALE[level].text}`}>{motif.now}</span>
                    {" "}après {motif.before}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-2 text-xs text-ink-faint">
          Barre pleine : la semaine passée. Barre grise : celle d’avant.
        </p>
      </section>

      {/* 5. La charge : à qui on confie la suite. */}
      <section className="rounded-2xl border border-line bg-white px-4 py-3.5 lg:col-span-2">
        <p className="text-sm font-semibold">Charge par personne — commandes dues la semaine passée et actions ouvertes</p>
        {review.load.length === 0 ? (
          <p className="mt-1.5 text-xs text-ink-soft">
            Aucune commande de production due la semaine passée, aucune action ouverte.
          </p>
        ) : (
          <ul className="mt-2.5 space-y-2">
            {review.load.map((person) => {
              const top = Math.max(...review.load.map((entry) => entry.orders + entry.openActions), 1);
              const total = person.orders + person.openActions;
              const level = countSignal(person.overdue + person.overdueActions, 1);
              return (
                <li key={person.key ?? "non-renseigne"} className="meeting-pair">
                  <span className="truncate text-xs font-semibold">{person.name}</span>
                  <span className={`meeting-bar block ${SIGNAL_SCALE[level].track}`}>
                    <i className={SIGNAL_SCALE[level].bar} style={{ transform: `scaleX(${total / top})` }}/>
                  </span>
                  <span className="whitespace-nowrap text-xs text-ink-soft">
                    {person.orders > 0 && <>{person.orders} commande{person.orders > 1 ? "s" : ""} </>}
                    {person.openActions > 0 && <>· {person.openActions} action{person.openActions > 1 ? "s" : ""} </>}
                    {person.overdue + person.overdueActions > 0 && (
                      <span className={`font-semibold ${SIGNAL_SCALE.alert.text}`}>
                        · {person.overdue + person.overdueActions} en retard
                      </span>
                    )}
                    {person.overdue + person.overdueActions === 0 && (
                      <span className={SIGNAL_SCALE.ok.text}>· rien en retard</span>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
