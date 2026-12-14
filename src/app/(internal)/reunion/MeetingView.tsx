import Link from "next/link";
import type { ReactNode } from "react";
import { Icon } from "@/components/Icon";
import { SIGNAL_SCALE } from "@/lib/domain/meeting-signal";
import { canEditSheetTopic } from "@/lib/domain/sheet-status";
import {
  MEETING_STATUS_LABELS,
  meetingClientWeight,
  meetingStep,
  shootingBriefHref,
  weekEnd,
} from "@/lib/domain/weekly-meeting";
import type { MeetingWorkspace } from "@/lib/internal/weekly-meeting-read";
import { ClientReview } from "./ClientReview";
import { CloseMeeting } from "./CloseMeeting";
import { MeetingActions } from "./MeetingActions";
import { MeetingLiveProvider } from "./MeetingLive";
import { MeetingRail } from "./MeetingRail";
import { MeetingTopic } from "./MeetingTopic";
import { ShootingPanel, ShootingStepBadge } from "./ShootingStep";
import { TeamNotes } from "./TeamNotes";
import { WeekReview } from "./WeekReview";

/**
 * La réunion, du même œil qu'on la mène : trois étapes dans l'ordre.
 *
 * Un seul composant pour la réunion du jour et pour une réunion passée relue
 * en lecture seule — `readOnly` ferme les saisies et retire la clôture, rien
 * d'autre. Deux écrans distincts auraient fini par ne plus montrer la même
 * réunion selon la porte d'entrée, et c'est précisément ce qu'on demande à un
 * compte rendu de ne jamais faire.
 *
 * ## Ce que cette refonte change, et pourquoi
 *
 * L'écran précédent alignait sept cartes identiques de texte gris en très
 * petits caractères. Le recadrage du propriétaire est le fil conducteur :
 * « tout soit axé production […] pas une réunion sur les chiffres, mais une
 * réunion pour la production, la qualité de réponse aux clients, et que ça
 * facilite le management de la production ». Donc :
 *
 * 1. **Un fil d'avancement en tête** : où on en est, ce qui reste, ce qui
 *    retient la clôture. C'était en bas, après sept cartes.
 * 2. **La semaine passée réduite à ce qui sert à décider** : délai de réponse,
 *    motifs qui reviennent chez le même client, fiches parties à temps,
 *    publications confirmées, charge par personne. La phrase de totaux en
 *    `text-xs` gris a disparu : elle reste dans l'e-mail, où elle a sa place.
 * 3. **Les trois étapes se distinguent** : numéro visible, ancre, et leur
 *    propre pastille d'état. Les actions ne sont plus une quatrième étape
 *    glissée avant les deux dernières — on décide après avoir parlé.
 * 4. **On ne quitte jamais l'onglet** : le sujet s'écrit sous le nom du
 *    client, le brief se remplit dans la page, et les motifs de clôture
 *    pointent sur les panneaux de cette page.
 * 5. **Une seule échelle de couleurs** (`meeting-signal.ts`), avec un mot et
 *    une icône à chaque fois : l'état ne se dit jamais par la seule teinte.
 *
 * Ce qui n'y entre pas, et n'y entrera pas : la note de l'agence, la
 * satisfaction, les indicateurs financiers. Ils vivent dans `/indicateurs`.
 */

const dayLabel = new Intl.DateTimeFormat("fr-FR", {
  weekday: "long", day: "numeric", month: "long", timeZone: "UTC",
});
const shortDay = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", timeZone: "UTC" });

/**
 * L'en-tête d'une étape : son numéro en grand, et son ancre.
 *
 * Le numéro était perdu dans un sur-titre et les trois cartes étaient
 * indiscernables. Il est désormais le premier élément qu'on voit, et l'étape
 * porte un `id` : le fil d'avancement y saute.
 */
function StepHeader({
  step,
  badge,
}: {
  step: ReturnType<typeof meetingStep>;
  badge?: ReactNode;
}) {
  return (
    <div className="section-card-header">
      <div className="flex min-w-0 items-start gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-ink text-sm font-semibold text-white">
          {step.position}
        </span>
        <div className="min-w-0">
          <h2 className="font-semibold">{step.label}</h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-ink-soft">{step.purpose}</p>
        </div>
      </div>
      {badge}
    </div>
  );
}

export function MeetingView({
  workspace,
  readOnly = false,
}: {
  workspace: MeetingWorkspace;
  readOnly?: boolean;
}) {
  const {
    meeting, scan, reviews, team, briefs, actions, previousActions, today, closing, progress, review,
  } = workspace;
  const briefByLine = new Map(briefs.map((desk) => [desk.record.lineId, desk]));
  const owners = team.map((member) => ({ id: member.profileId, name: member.name }));
  const stepOne = meetingStep("semaine_passee");
  const stepTwo = meetingStep("sujets");
  const stepThree = meetingStep("shootings");

  /*
   * Les clients sans rien à signaler sont repliés.
   *
   * Trente-sept lignes à l'étape 1, dont vingt-deux sans aucune fiche la
   * semaine passée : la liste complète enterrait les trois dossiers qui
   * demandaient une décision. Le tri par urgence existait déjà, mais rien ne
   * le disait et rien n'en profitait. Les lignes sans poids restent
   * atteignables — un repli, pas une troncature — et la section dit combien.
   */
  const pressing = reviews.filter((line) => meetingClientWeight(line) > 0 || line.verdict !== null);
  const pressingIds = new Set(pressing.map((line) => line.clientId));
  const quiet = reviews.filter((line) => !pressingIds.has(line.clientId));

  const body = (
    <div className="space-y-6">
      <MeetingRail progress={progress} readOnly={readOnly}/>

      {/*
        Les actions de la réunion précédente, en tête : c'est par elles que la
        réunion s'ouvre. Les enterrer en bas de page aurait rendu la boucle
        facultative, donc morte.
      */}
      {previousActions.length > 0 && (
        <section className="section-card">
          <div className="section-card-header">
            <div>
              <p className="eyebrow">On ouvre là-dessus</p>
              <h2 className="mt-1 font-semibold">Actions de la réunion précédente</h2>
            </div>
            {workspace.previousMeetingId && (
              <Link
                href={`/reunion/${workspace.previousMeetingId}`}
                className="text-xs font-semibold text-[#0b63ad] hover:text-[#07487f]"
              >
                Revoir cette réunion →
              </Link>
            )}
          </div>
          <MeetingActions
            meetingId={workspace.previousMeetingId ?? meeting.id}
            actions={previousActions}
            today={today}
            team={owners}
            mode="pointer"
            readOnly={readOnly}
          />
        </section>
      )}

      {/* Étape 1 — la semaine passée, et ce qu'on en décide */}
      <section id="etape-1" className="section-card scroll-mt-24">
        <StepHeader
          step={stepOne}
          badge={
            <span className="badge bg-canvas text-ink-soft">
              {shortDay.format(new Date(`${scan.reviewed.weekStart}T12:00:00Z`))}
              {" – "}
              {shortDay.format(new Date(`${weekEnd(scan.reviewed.weekStart)}T12:00:00Z`))}
            </span>
          }
        />

        <WeekReview review={review} response={scan.response}/>

        {reviews.length === 0 ? (
          <p className="px-5 py-6 text-sm text-ink-faint">
            Aucun client actif dans votre périmètre : rien à passer en revue.
          </p>
        ) : (
          <>
            <p className="px-5 pt-4 text-sm text-ink-soft">
              {pressing.length === 0
                ? "Aucun dossier n’a accroché la semaine passée."
                : `${pressing.length} dossier${pressing.length > 1 ? "s" : ""} à regarder, le plus accroché d’abord. Le verdict est facultatif.`}
            </p>
            <ul className="divide-y divide-line">
              {pressing.map((line) => (
                <ClientReview
                  key={line.clientId}
                  meetingId={meeting.id}
                  review={line}
                  team={owners}
                  readOnly={readOnly}
                />
              ))}
            </ul>
            {quiet.length > 0 && (
              /* L'idiome replié de la maison : rien n'est caché, tout est atteignable. */
              <details className="border-t border-line">
                <summary className="cursor-pointer px-5 py-3 text-sm font-semibold text-ink-soft hover:text-ink">
                  {quiet.length} client{quiet.length > 1 ? "s" : ""} sans accroc la semaine passée
                </summary>
                <ul className="divide-y divide-line border-t border-line">
                  {quiet.map((line) => (
                    <ClientReview
                      key={line.clientId}
                      meetingId={meeting.id}
                      review={line}
                      team={owners}
                      readOnly={readOnly}
                    />
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
      </section>

      {/* Étape 1, deuxième moitié — l'équipe */}
      <section className="section-card">
        <div className="section-card-header">
          <div>
            <p className="eyebrow">Étape {stepOne.position} — suite</p>
            <h2 className="mt-1 font-semibold">Côté équipe</h2>
            <p className="mt-1 text-sm leading-relaxed text-ink-soft">
              La charge est déjà mesurée : on n’écrit que ce qu’elle ne dit pas. Facultatif.
            </p>
          </div>
        </div>
        {team.length === 0 ? (
          <p className="px-5 py-6 text-sm text-ink-faint">Aucun membre actif.</p>
        ) : (
          <TeamNotes meetingId={meeting.id} team={team} load={review.load} readOnly={readOnly}/>
        )}
      </section>

      {/* Étape 2 — les sujets, écrits sur place */}
      <section id="etape-2" className="section-card scroll-mt-24">
        <StepHeader
          step={stepTwo}
          badge={<span className="badge bg-canvas text-ink-soft">Semaine {scan.prepared.isoWeek}</span>}
        />
        {scan.subjects.length === 0 ? (
          <p className="px-5 py-6 text-sm text-ink-faint">
            Aucun client n’a de publication attendue sur la semaine {scan.prepared.isoWeek}.
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {scan.subjects.map((subject) => (
              <li key={subject.clientId} className="px-5 py-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-sm font-semibold">{subject.clientName}</p>
                  <span className="text-xs text-ink-faint">{subject.formatLabels.join(" · ")}</span>
                </div>

                {/*
                  Les envies du client, à côté du champ et pas ailleurs : elles
                  ont été recueillies sur son lien de validation pour ce moment
                  précis. Les lire après avoir écrit le sujet n'aurait servi à
                  rien.
                */}
                {subject.wishes.length > 0 && (
                  <ul className="mt-2 space-y-1 rounded-xl bg-[#f8fbff] px-3 py-2">
                    {subject.wishes.map((wish) => (
                      <li key={wish.id} className="text-sm leading-relaxed text-[#0b5e9f]">
                        <Icon name="spark" className="mr-1 inline h-3.5 w-3.5 align-[-2px]"/>
                        <span className="font-semibold">Envie du client :</span> {wish.description}
                      </li>
                    ))}
                  </ul>
                )}

                <div className="mt-2">
                  {/*
                    Un seul champ, deux destinations, et c'est la règle qui
                    tranche (`meetingTopicState`). Le cul-de-sac « la fiche
                    reste à créer → allez au planning » a disparu : c'était le
                    cas de tous les clients lundi prochain.
                  */}
                  <MeetingTopic
                    meetingId={meeting.id}
                    clientId={subject.clientId}
                    isoWeek={scan.prepared.isoWeek}
                    sheetId={subject.sheetId}
                    sheetTopic={subject.topic}
                    sheetEditable={canEditSheetTopic(subject.sheetStatus ?? "draft")}
                    meetingTopic={subject.meetingTopic}
                    readOnly={readOnly}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/*
        Étape 3 — les shootings, et leur brief.
        Le brief se remplit ici, dans la réunion : c'est le seul moment de la
        semaine où toute l'équipe est là pour répondre « à quelle heure », « qui
        ouvre », « combien de vidéos ». Le même composant qu'à la fiche du
        shooting, replié par défaut parce qu'il y en a plusieurs.
      */}
      <section id="etape-3" className="section-card scroll-mt-24">
        <StepHeader step={stepThree} badge={<ShootingStepBadge shootings={scan.shootings}/>}/>
        {scan.shootings.length === 0 ? (
          <p className="px-5 py-6 text-sm text-ink-faint">Aucun shooting cette semaine.</p>
        ) : (
          <ul className="divide-y divide-line">
            {scan.shootings.map((shooting) => {
              const desk = briefByLine.get(shooting.lineId);
              return (
                <li key={shooting.lineId} className="space-y-2 px-5 py-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="text-sm font-semibold">
                      {shooting.clientName}
                      {shooting.kindLabel && <span className="font-normal text-ink-soft"> — {shooting.kindLabel}</span>}
                    </p>
                    <span className="text-xs text-ink-soft">
                      {dayLabel.format(new Date(`${shooting.date}T12:00:00Z`))}
                    </span>
                  </div>
                  <p className="text-sm text-ink-soft">
                    {shooting.label}
                    {shooting.place?.trim() && <> · {shooting.place.trim()}</>}
                  </p>

                  {shooting.cancelled ? (
                    <p className="text-sm text-ink-faint">
                      Tournage annulé : pas de brief, et il ne retient pas la clôture.
                    </p>
                  ) : desk ? (
                    <ShootingPanel shooting={shooting} desk={desk} readOnly={readOnly}/>
                  ) : (
                    /*
                     * Ne devrait plus arriver : les briefs viennent du scan,
                     * qui échoue bruyamment et fait afficher un message
                     * d'erreur à la page entière. On garde le cas plutôt que
                     * de laisser croire qu'il n'y a rien à remplir — mais on
                     * ne renvoie plus hors de l'onglet pour un remède.
                     */
                    <p className={`flex items-start gap-1.5 text-sm ${SIGNAL_SCALE.alert.text}`}>
                      <Icon name="warning" className="mt-0.5 h-4 w-4 shrink-0"/>
                      Brief illisible pour ce tournage. Rechargez la page ; s’il reste illisible,
                      c’est une panne de lecture, pas un brief vide.
                    </p>
                  )}

                  {/* Sortie facultative, et dite comme telle. */}
                  <p className="text-xs text-ink-faint">
                    <Link href={shootingBriefHref(shooting.lineId)} className="hover:underline">
                      Ouvrir la fiche du shooting (facultatif) →
                    </Link>
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/*
        Ce qu'on décide, APRÈS les trois étapes.
        Cette carte était placée avant les étapes 2 et 3 : on décidait les
        actions avant d'avoir parlé des sujets et des shootings, et elle n'était
        même pas numérotée — ce qui cassait la lecture 1-2-3.
      */}
      <section className="section-card">
        <div className="section-card-header">
          <div>
            <p className="eyebrow">Après les trois étapes</p>
            <h2 className="mt-1 font-semibold">Ce qu’on décide</h2>
            <p className="mt-1 text-sm leading-relaxed text-ink-soft">
              Un titre, un responsable, une échéance. Elles reviennent en tête de la réunion suivante.
            </p>
          </div>
        </div>
        <MeetingActions
          meetingId={meeting.id}
          actions={actions}
          today={today}
          team={owners}
          mode="decider"
          readOnly={readOnly}
        />
      </section>

      {readOnly ? (
        <p className="card px-5 py-4 text-sm text-ink-soft">
          Réunion {MEETING_STATUS_LABELS[meeting.status].toLowerCase()}
          {meeting.closedByName && <> par {meeting.closedByName}</>}
          {meeting.closedAt && <> le {shortDay.format(new Date(meeting.closedAt))}</>}. Lecture seule.
        </p>
      ) : (
        <CloseMeeting
          meetingId={meeting.id}
          status={meeting.status}
          blockers={closing.blockers}
          canClose={closing.canClose}
        />
      )}
    </div>
  );

  /*
   * L'état vivant n'est monté que sur la réunion du jour.
   *
   * En lecture seule, aucune île ne rend compte : le fournisseur n'aurait rien
   * à refléter, et faire d'un écran figé un écran interactif en apparence
   * serait pire que de ne rien faire.
   */
  if (readOnly) return body;

  return (
    <MeetingLiveProvider
      status={meeting.status}
      shootings={scan.shootings}
      verdicts={{
        total: reviews.length,
        posed: reviews.filter((line) => line.verdict !== null).map((line) => line.clientId),
      }}
      topics={{
        total: scan.subjects.length,
        written: scan.subjects
          .filter((subject) => Boolean(subject.topic?.trim() || subject.meetingTopic?.trim()))
          .map((subject) => subject.clientId),
      }}
    >
      {body}
    </MeetingLiveProvider>
  );
}
