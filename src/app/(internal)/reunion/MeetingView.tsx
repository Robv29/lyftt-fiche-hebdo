import Link from "next/link";
import { Icon } from "@/components/Icon";
import { sheetTopicEditState } from "@/lib/domain/sheet-status";
import {
  MEETING_STATUS_LABELS,
  meetingStep,
  meetingTotals,
  meetingTotalsLine,
  shootingsBlockingClosure,
  weekEnd,
} from "@/lib/domain/weekly-meeting";
import type { MeetingWorkspace } from "@/lib/internal/weekly-meeting-read";
import { SheetTopic } from "../fiches/SheetTopic";
import { planningHrefForBucket } from "../fiches/planning-tab";
import { ShootingBriefEditor } from "../shootings/ShootingBriefEditor";
import { ClientReview } from "./ClientReview";
import { CloseMeeting } from "./CloseMeeting";
import { MeetingActions } from "./MeetingActions";
import { TeamNotes } from "./TeamNotes";

/**
 * La réunion, du même œil qu'on la mène : trois étapes dans l'ordre.
 *
 * Un seul composant pour la réunion du jour et pour une réunion passée relue
 * en lecture seule — `readOnly` ferme les saisies et retire la clôture, rien
 * d'autre. Deux écrans distincts auraient fini par ne plus montrer la même
 * réunion selon la porte d'entrée, et c'est précisément ce qu'on demande à un
 * compte rendu de ne jamais faire.
 *
 * Les étapes sont déclarées dans le domaine (`MEETING_STEPS`) : leur numéro,
 * leur titre et ce qu'on y dit sont les mêmes ici et dans l'e-mail d'ordre du
 * jour. C'est ce qui permet de mener la réunion depuis le message quand
 * personne n'ouvre l'application.
 */

const dayLabel = new Intl.DateTimeFormat("fr-FR", {
  weekday: "long", day: "numeric", month: "long", timeZone: "UTC",
});
const shortDay = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", timeZone: "UTC" });

function StepHeader({ step }: { step: ReturnType<typeof meetingStep> }) {
  return (
    <div>
      <p className="eyebrow">Étape {step.position}</p>
      <h2 className="mt-1 font-semibold">{step.label}</h2>
      <p className="mt-1 max-w-2xl text-xs leading-relaxed text-ink-faint">{step.purpose}</p>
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
  const { meeting, scan, reviews, team, briefs, actions, previousActions, today, closing } = workspace;
  const totals = meetingTotals(scan.facts);
  const briefByLine = new Map(briefs.map((desk) => [desk.record.lineId, desk]));
  // Le compte des briefs qui retiennent la clôture : la règle, pas un filtre local.
  const briefsBlocking = shootingsBlockingClosure(scan.shootings).length;
  const owners = team.map((member) => ({ id: member.profileId, name: member.name }));
  const stepOne = meetingStep("semaine_passee");
  const stepTwo = meetingStep("sujets");
  const stepThree = meetingStep("shootings");

  return (
    <div className="space-y-6">
      {/*
        Les actions de la réunion précédente, en tête et nulle part ailleurs :
        c'est par elles que la réunion s'ouvre. Les enterrer en bas de page
        aurait rendu la boucle facultative, donc morte.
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

      {/* Étape 1 — la semaine passée */}
      <section className="section-card">
        <div className="section-card-header">
          <StepHeader step={stepOne}/>
          <span className="badge bg-canvas text-ink-soft">
            {shortDay.format(new Date(`${scan.reviewed.weekStart}T12:00:00Z`))}
            {" – "}
            {shortDay.format(new Date(`${weekEnd(scan.reviewed.weekStart)}T12:00:00Z`))}
          </span>
        </div>
        <p className="border-b border-line px-5 py-3 text-xs text-ink-soft">
          {meetingTotalsLine(totals)}.
        </p>
        {reviews.length === 0 ? (
          <p className="px-5 py-6 text-sm text-ink-faint">
            Aucun client actif dans votre périmètre : rien à passer en revue.
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {reviews.map((review) => (
              <ClientReview
                key={review.clientId}
                meetingId={meeting.id}
                review={review}
                team={owners}
                readOnly={readOnly}
              />
            ))}
          </ul>
        )}
      </section>

      {/* Étape 1, deuxième moitié — l'équipe */}
      <section className="section-card">
        <div className="section-card-header">
          <div>
            <p className="eyebrow">Étape {stepOne.position} — suite</p>
            <h2 className="mt-1 font-semibold">Côté équipe</h2>
            <p className="mt-1 text-xs leading-relaxed text-ink-faint">
              Charge de chacun, retards, ce qui a bloqué.
            </p>
          </div>
        </div>
        {team.length === 0 ? (
          <p className="px-5 py-6 text-sm text-ink-faint">Aucun membre actif.</p>
        ) : (
          <TeamNotes meetingId={meeting.id} team={team} readOnly={readOnly}/>
        )}
      </section>

      {/* Les actions décidées aujourd'hui */}
      <section className="section-card">
        <div className="section-card-header">
          <div>
            <p className="eyebrow">Ce qu’on décide</p>
            <h2 className="mt-1 font-semibold">Actions de cette réunion</h2>
            <p className="mt-1 text-xs leading-relaxed text-ink-faint">
              Un titre, un responsable, une date. Elles reviennent en tête de la réunion suivante.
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

      {/* Étape 2 — les sujets */}
      <section className="section-card">
        <div className="section-card-header">
          <StepHeader step={stepTwo}/>
          <span className="badge bg-canvas text-ink-soft">Semaine {scan.prepared.isoWeek}</span>
        </div>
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
                  <span className="text-[11px] text-ink-faint">{subject.formatLabels.join(" · ")}</span>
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
                      <li key={wish.id} className="text-xs leading-relaxed text-[#0b5e9f]">
                        <Icon name="spark" className="mr-1 inline h-3 w-3 align-[-1px]"/>
                        <span className="font-semibold">Envie du client :</span> {wish.description}
                      </li>
                    ))}
                  </ul>
                )}

                <div className="mt-2">
                  {subject.sheetId ? (
                    /*
                     * Le même encart que le planning, et la même action
                     * serveur : écrire ici écrit `weekly_sheets.topic`. Deux
                     * champs pour la même consigne auraient donné deux
                     * versions à la production, et c'est la seconde qu'elle
                     * n'aurait pas lue.
                     */
                    <SheetTopic
                      sheetId={subject.sheetId}
                      initialTopic={subject.topic}
                      state={sheetTopicEditState(subject.sheetStatus ?? "draft")}
                    />
                  ) : (
                    <div className="rounded-xl border border-line bg-canvas px-3 py-2.5">
                      <p className="text-[10px] font-semibold uppercase tracking-[.12em] text-ink-faint">
                        Sujet de la semaine
                      </p>
                      <p className="mt-1 text-xs text-ink-soft">
                        La fiche de la semaine {scan.prepared.isoWeek} reste à créer : le sujet s’écrit
                        dessus, pour que la production le lise.
                      </p>
                      <Link
                        href={planningHrefForBucket("next")}
                        className="mt-1.5 inline-block text-xs font-semibold text-[#0759e6] hover:underline"
                      >
                        Créer la fiche au planning →
                      </Link>
                    </div>
                  )}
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
      <section className="section-card">
        <div className="section-card-header">
          <StepHeader step={stepThree}/>
          <span className={`badge ${briefsBlocking === 0
            ? "bg-state-approved/10 text-state-approved"
            : "bg-state-changes/10 text-state-changes"}`}
          >
            {scan.shootings.length === 0
              ? "Aucun tournage"
              : briefsBlocking === 0
                ? "Briefs complets"
                : `${briefsBlocking} brief${briefsBlocking > 1 ? "s" : ""} à finir`}
          </span>
        </div>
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
                      <Link href={`/shootings/${shooting.lineId}`} className="hover:underline">
                        {shooting.clientName}
                      </Link>
                      {shooting.kindLabel && <span className="font-normal text-ink-faint"> — {shooting.kindLabel}</span>}
                    </p>
                    <span className="text-[11px] text-ink-faint">
                      {dayLabel.format(new Date(`${shooting.date}T12:00:00Z`))}
                    </span>
                  </div>
                  <p className="text-xs text-ink-soft">
                    {shooting.label}
                    {shooting.place?.trim() && <> · {shooting.place.trim()}</>}
                  </p>

                  {shooting.cancelled ? (
                    <p className="text-xs text-ink-faint">
                      Tournage annulé : pas de brief, et il ne retient pas la clôture.
                    </p>
                  ) : desk ? (
                    <ShootingBriefEditor
                      budgetLineId={shooting.lineId}
                      initial={desk.record.draft}
                      context={desk.context}
                      material={desk.material}
                      exists={desk.record.exists}
                      readOnly={readOnly}
                    />
                  ) : (
                    /*
                     * Le brief n'a pas pu être lu : on le dit plutôt que de
                     * laisser croire qu'il n'y a rien à remplir — c'est
                     * exactement l'erreur que ce lot corrige.
                     */
                    <p className="text-xs text-state-changes">
                      Brief illisible pour ce tournage.{" "}
                      <Link href={`/shootings/${shooting.lineId}`} className="font-semibold hover:underline">
                        L’ouvrir depuis la fiche du shooting →
                      </Link>
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {readOnly ? (
        <p className="card px-5 py-4 text-sm text-ink-soft">
          Réunion {MEETING_STATUS_LABELS[meeting.status].toLowerCase()}
          {meeting.closedByName && <> par {meeting.closedByName}</>}
          {meeting.closedAt && <> le {shortDay.format(new Date(meeting.closedAt))}</>}. Lecture seule.
        </p>
      ) : (
        <CloseMeeting meetingId={meeting.id} blockers={closing.blockers} canClose={closing.canClose}/>
      )}
    </div>
  );
}
