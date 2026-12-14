import { Icon } from "@/components/Icon";
import {
  REVIEW_CARD_ORDER,
  reviewCardReading,
  type ReviewCardKey,
} from "@/lib/domain/meeting-review-walk";
import { SIGNAL_SCALE, countSignal, rateSignal, sharePercent, type SignalLevel } from "@/lib/domain/meeting-signal";
import { SATISFACTION_LABELS } from "@/lib/domain/planning";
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
 * - **La satisfaction** : la seule parole du client de tout l'écran. Elle a été
 *   demandée nommément, et elle ne se montre jamais seule — la moyenne sans son
 *   nombre de réponses fait décider sur du vide, et les notes basses sont
 *   nommées parce qu'une moyenne ne se rappelle pas, un client si.
 *
 * Ce qui n'y est **pas**, et qui n'y entrera pas : la note de l'agence et les
 * indicateurs financiers. Ils vivent dans `/indicateurs`.
 *
 * **Le même écran sert deux fois.** En vue d'ensemble, les cartes sont côte à
 * côte ; en réunion tenue, `focus` n'en affiche qu'une, et on les passe une par
 * une. Deux composants auraient divergé au premier chiffre ajouté — et c'est la
 * réunion du lundi qui s'en serait aperçue.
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
  big = false,
}: {
  title: string;
  slices: Slice[];
  empty: string;
  /** En réunion tenue : barre plus haute et légende plus grande. */
  big?: boolean;
}) {
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);

  return (
    <div>
      <p className={`font-semibold ${big ? "text-lg" : "text-base"}`}>{title}</p>
      {total === 0 ? (
        <p className={`mt-1.5 text-ink-soft ${big ? "text-base" : "text-sm"}`}>{empty}</p>
      ) : (
        <>
          <div className={`meeting-split mt-2.5 ${big ? "lead" : ""}`} role="img" aria-label={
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
          <ul className={`mt-2.5 flex flex-wrap gap-x-5 gap-y-1.5 ${big ? "text-base" : "text-sm"}`}>
            {slices.map((slice) => (
              <li key={slice.label} className={`flex items-center gap-1.5 ${slice.value > 0 ? SIGNAL_SCALE[slice.level].text : "text-ink-soft"}`}>
                <Icon name={SIGNAL_SCALE[slice.level].icon} className={`shrink-0 ${big ? "h-4 w-4" : "h-3.5 w-3.5"}`}/>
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

/**
 * La lecture que l'application fait du chiffre, sous le chiffre.
 *
 * Toujours au même endroit, dans le même ordre : ce que ça veut dire, puis ce
 * qu'on en fait. La consigne est absente quand il n'y a rien à décider, au lieu
 * d'être remplie par une phrase de politesse qui apprendrait à ne plus la lire.
 */
function Reading({ card, review, response, big = false }: {
  card: ReviewCardKey;
  review: MeetingReviewStats;
  response: TicketSlaSummary;
  big?: boolean;
}) {
  const { reading, todo } = reviewCardReading(card, { review, response });
  return (
    <div className="mt-3.5 border-t border-line pt-3">
      <p className={`leading-relaxed text-ink-soft ${big ? "text-lg" : "text-base"}`}>{reading}</p>
      {todo !== "" && (
        <p className={`mt-2 flex items-start gap-2 font-semibold leading-relaxed ${big ? "text-lg" : "text-base"}`}>
          <Icon name="arrow" className={`mt-0.5 shrink-0 ${big ? "h-5 w-5" : "h-4 w-4"}`}/>
          <span>{todo}</span>
        </p>
      )}
    </div>
  );
}

export function WeekReview({
  review,
  response,
  focus = null,
}: {
  review: MeetingReviewStats;
  response: TicketSlaSummary;
  /** Une seule carte, pour la passer en réunion. Nul : toutes, côte à côte. */
  focus?: ReviewCardKey | null;
}) {
  const answer = responseLine(response);
  const sheetsTotal = review.sheetsOnTime + review.sheetsLate + review.sheetsMissing;
  const cards = focus === null ? REVIEW_CARD_ORDER : [focus];
  /*
   * Une seule mesure de taille pour toute la surface.
   *
   * Le propriétaire a dit ces mesures « pas assez lisibles » : tout y était en
   * douze pixels, légendes, motifs, noms et comptes, y compris projeté sur un
   * mur. Le plancher est désormais quatorze, et seize en réunion tenue.
   */
  const big = focus !== null;
  const bodyText = big ? "text-base" : "text-sm";
  const sideText = big ? "text-base" : "text-sm";
  const reading = (card: ReviewCardKey) => (
    <Reading card={card} review={review} response={response} big={focus !== null}/>
  );
  const { satisfaction } = review;

  const panel = (card: ReviewCardKey, level: SignalLevel, body: React.ReactNode, wide = false) => (
    <section
      key={card}
      className={`rounded-2xl border px-4 py-3.5 ${SIGNAL_SCALE[level].panel} ${wide && focus === null ? "lg:col-span-2" : ""}`}
    >
      {body}
      {reading(card)}
    </section>
  );

  const render = (card: ReviewCardKey) => {
    switch (card) {
      // 1. La réponse au client : la question de production numéro un.
      case "reponse":
        return panel(card, answer.level, (
          <>
            <p className="eyebrow">Qualité de réponse</p>
            <p className="mt-1.5 flex items-baseline gap-2">
              <span className={`font-semibold leading-none ${focus === null ? "text-3xl" : "text-5xl"} ${SIGNAL_SCALE[answer.level].text}`}>
                {response.measured === 0 ? "—" : `${response.percentage} %`}
              </span>
              <span className={`badge gap-1 ${SIGNAL_SCALE[answer.level].badge}`}>
                <Icon name={SIGNAL_SCALE[answer.level].icon} className="h-3 w-3"/>
                {SIGNAL_SCALE[answer.level].word}
              </span>
            </p>
            <ul className={`mt-2.5 flex flex-wrap gap-x-5 gap-y-1.5 text-ink-soft ${bodyText}`}>
              <li><span className="font-semibold">{response.onTime}</span> dans les temps</li>
              <li><span className="font-semibold">{response.late}</span> en dépassement</li>
              <li><span className="font-semibold">{response.running}</span> compteur en cours</li>
              <li><span className="font-semibold">{review.correctionsResent}</span> version{review.correctionsResent > 1 ? "s" : ""} corrigée{review.correctionsResent > 1 ? "s" : ""} renvoyée{review.correctionsResent > 1 ? "s" : ""}</li>
            </ul>
          </>
        ));

      // 2. Ce qui revient : le seul bloc qui réclame une décision nominative.
      case "revient":
        return panel(card, review.repeats.length > 0 ? "alert" : "ok", (
          <>
            <p className="eyebrow">Ce qui revient d’une semaine sur l’autre</p>
            {review.repeats.length === 0 ? (
              <p className={`mt-1.5 flex items-start gap-1.5 leading-relaxed ${SIGNAL_SCALE.ok.text} ${bodyText}`}>
                <Icon name="check" className="mt-0.5 h-4 w-4 shrink-0"/>
                Aucun motif ne se répète chez un même client.
              </p>
            ) : (
              <ul className="mt-2 space-y-1.5">
                {review.repeats.map((entry) => (
                  <li key={entry.clientName} className={`leading-relaxed ${bodyText}`}>
                    <span className="font-semibold">{entry.clientName}</span>
                    <span className="text-ink-soft">
                      {" — "}
                      {entry.repeats.map((repeat) => `${repeat.label} ×${repeat.now} après ×${repeat.before}`).join(", ")}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </>
        ));

      // 3. Les fiches : parties à temps, en retard, jamais envoyées.
      case "fiches":
        return panel(card, "neutral", (
          <SplitBar
            title={`Fiches de la semaine (${sheetsTotal} client${sheetsTotal > 1 ? "s" : ""})`}
            empty="Aucun client à passer en revue."
            slices={[
              { label: "parties à temps", value: review.sheetsOnTime, level: "ok" },
              { label: "parties en retard", value: review.sheetsLate, level: "watch" },
              { label: "jamais envoyées", value: review.sheetsMissing, level: "alert" },
            ]}
            big={big}
          />
        ));

      // 4. Les publications : quatre tranches qui s'additionnent.
      case "publications":
        return panel(card, "neutral", (
          <SplitBar
            title="Publications de la semaine"
            empty="Aucune publication n’était prévue la semaine passée."
            slices={[
              { label: "sorties et confirmées", value: review.publicationsConfirmed, level: "ok" },
              { label: "en attente de validation du client", value: review.publicationsAwaiting, level: "watch" },
              { label: "non confirmées de notre côté", value: review.publicationsUnconfirmed, level: "alert" },
              { label: "prévues sur une fiche jamais partie", value: review.publicationsNotSent, level: "alert" },
            ]}
            big={big}
          />
        ));

      // 5. Les motifs, sur deux semaines, avec leur n.
      case "motifs":
        return panel(card, "neutral", (
          <>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className={`font-semibold ${big ? "text-lg" : "text-base"}`}>Retours clients par motif</p>
              <p className={`text-ink-soft ${sideText}`}>
                {review.correctionsTotal} sur la semaine passée · {review.motifWeeks} semaines lues
              </p>
            </div>
            {review.motifs.length === 0 ? (
              <p className={`mt-1.5 text-ink-soft ${bodyText}`}>
                Aucune correction sur les {review.motifWeeks} dernières semaines.
              </p>
            ) : (
              <ul className="mt-2.5 space-y-2">
                {review.motifs.slice(0, 6).map((motif) => {
                  const top = Math.max(...review.motifs.map((entry) => Math.max(entry.now, entry.before)), 1);
                  const level = motif.before > 0 && motif.now > 0 ? "alert" : "watch";
                  return (
                    <li key={motif.label} className="meeting-pair">
                      <span className={`font-semibold ${big ? "text-base" : "text-sm"}`} title={motif.label}>{motif.label}</span>
                      <span className="space-y-1">
                        <span className={`meeting-bar block ${big ? "lead" : ""} ${SIGNAL_SCALE[level].track}`}>
                          <i className={SIGNAL_SCALE[level].bar} style={{ transform: `scaleX(${motif.now / top})` }}/>
                        </span>
                        <span className={`meeting-bar faint block ${SIGNAL_SCALE.neutral.track}`}>
                          <i className={SIGNAL_SCALE.neutral.bar} style={{ transform: `scaleX(${motif.before / top})` }}/>
                        </span>
                      </span>
                      <span className={`whitespace-nowrap text-ink-soft ${sideText}`}>
                        <span className={`font-semibold ${SIGNAL_SCALE[level].text}`}>{motif.now}</span>
                        {" "}après {motif.before}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
            <p className={`mt-2.5 text-ink-soft ${sideText}`}>
              Barre pleine : la semaine passée. Barre grise : celle d’avant.
            </p>
          </>
        ));

      // 6. La charge : à qui on confie la suite.
      case "charge":
        return panel(card, "neutral", (
          <>
            <p className={`font-semibold ${big ? "text-lg" : "text-base"}`}>Charge par personne — commandes dues la semaine passée et actions ouvertes</p>
            {review.load.length === 0 ? (
              <p className={`mt-1.5 text-ink-soft ${bodyText}`}>
                Aucune commande de production due la semaine passée, aucune action ouverte.
              </p>
            ) : (
              <ul className="mt-2.5 space-y-2">
                {review.load.map((person) => {
                  const top = Math.max(...review.load.map((entry) => entry.orders + entry.openActions), 1);
                  const total = person.orders + person.openActions;
                  const level = countSignal(person.overdue + person.overdueActions + person.late, 1);
                  return (
                    <li key={person.key ?? "non-renseigne"} className="meeting-pair">
                      <span className={`font-semibold ${big ? "text-base" : "text-sm"}`}>{person.name}</span>
                      <span className={`meeting-bar block ${big ? "lead" : ""} ${SIGNAL_SCALE[level].track}`}>
                        <i className={SIGNAL_SCALE[level].bar} style={{ transform: `scaleX(${total / top})` }}/>
                      </span>
                      <span className={`whitespace-nowrap text-ink-soft ${sideText}`}>
                        {person.orders > 0 && <>{person.orders} commande{person.orders > 1 ? "s" : ""} </>}
                        {person.openActions > 0 && <>· {person.openActions} action{person.openActions > 1 ? "s" : ""} </>}
                        {person.late > 0 && (
                          <span className={`font-semibold ${SIGNAL_SCALE.alert.text}`}>
                            · {person.late} rendue{person.late > 1 ? "s" : ""} en retard
                          </span>
                        )}
                        {person.overdue + person.overdueActions > 0 && (
                          <span className={`font-semibold ${SIGNAL_SCALE.alert.text}`}>
                            · {person.overdue + person.overdueActions} en retard
                          </span>
                        )}
                        {person.overdue + person.overdueActions + person.late === 0 && (
                          <span className={SIGNAL_SCALE.ok.text}>· rien en retard</span>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        ), true);

      // 7. La parole du client. Jamais une moyenne seule.
      case "satisfaction": {
        /*
         * Le niveau vient de la **moyenne**, pas du seul compte de notes
         * plancher. Une semaine où tout le monde répond « Correct » vaut 50 % :
         * la version d'avant ne regardait que les notes les plus basses, donc
         * elle affichait ces 50 % en vert, avec « ça tient » à côté. Le chiffre
         * et sa couleur se contredisaient sur le mur, en pleine réunion.
         *
         * Les seuils sont ceux de l'écran des indicateurs tels qu'ils se lisent
         * sur trois notes : 80 % et plus, tout le monde est content ou presque ;
         * en dessous de 50 %, au moins un client est déçu.
         */
        const level: SignalLevel = satisfaction.percentage === null
          ? "neutral"
          : satisfaction.unhappyClients.length > 0
            ? "alert"
            : rateSignal(satisfaction.percentage, 100, 80, 50);
        return panel(card, level, (
          <>
            <p className="eyebrow">Satisfaction client</p>
            <p className="mt-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className={`font-semibold leading-none ${focus === null ? "text-3xl" : "text-5xl"} ${SIGNAL_SCALE[level].text}`}>
                {satisfaction.percentage === null ? "—" : `${satisfaction.percentage} %`}
              </span>
              {/*
                * Le taux de réponse est collé à la moyenne, pas rangé plus bas :
                * une satisfaction de 100 % sur une réponse ne dit rien, et
                * l'éloigner du chiffre revient à ne pas le dire.
                */}
              <span className={`text-ink-soft ${big ? "text-lg" : "text-base"}`}>
                {satisfaction.answers} réponse{satisfaction.answers > 1 ? "s" : ""} sur {satisfaction.eligible} fiche{satisfaction.eligible > 1 ? "s" : ""} validée{satisfaction.eligible > 1 ? "s" : ""}
                {satisfaction.responseRate !== null && ` · ${satisfaction.responseRate} % de réponse`}
              </span>
            </p>
            {satisfaction.unhappyClients.length > 0 && (
              <ul className="mt-2.5 space-y-1.5">
                {satisfaction.unhappyClients.map((entry) => (
                  <li key={entry.clientName} className={`leading-relaxed ${bodyText}`}>
                    <span className={`font-semibold ${SIGNAL_SCALE.alert.text}`}>{entry.clientName}</span>
                    {/*
                      * Le mot du client, pas son pourcentage : la note plancher
                      * vaut 0 %, et « 0 % » à côté d'un « — » qui veut dire
                      * « pas de réponse » se lit comme une absence de mesure.
                      */}
                    <span className="text-ink-soft"> — {SATISFACTION_LABELS[entry.score] ?? "Décevant"}</span>
                    {entry.comment !== null && (
                      <span className="block text-ink-soft">« {entry.comment} »</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </>
        ));
      }
    }
  };

  return (
    <div className={focus === null ? "grid gap-5 border-b border-line px-5 py-5 lg:grid-cols-2" : "px-5 py-5"}>
      {cards.map((card) => render(card))}
    </div>
  );
}
