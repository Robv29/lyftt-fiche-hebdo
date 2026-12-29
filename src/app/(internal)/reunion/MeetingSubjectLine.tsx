"use client";

import { Icon } from "@/components/Icon";
import { canEditSheetTopic } from "@/lib/domain/sheet-status";
import type { MeetingSubject } from "@/lib/metrics/weekly-meeting-scan";
import { MeetingTopic } from "./MeetingTopic";

/**
 * Le dossier d'un client à l'étape des sujets : son nom, ses envies, son champ.
 *
 * Extrait de la vue d'ensemble pour être monté **aussi** par la réunion tenue
 * en plein écran, où il occupe l'écran entier. Deux copies de ce bloc auraient
 * fini par ne plus afficher les mêmes envies, ou par écrire à deux endroits
 * différents : le choix de la destination (la fiche ou la réunion) est une
 * règle, et une seule — `meetingTopicState`, que `MeetingTopic` interroge.
 *
 * Les envies du client restent collées au champ, et c'est la raison d'être de
 * ce regroupement : elles ont été recueillies sur son lien de validation pour
 * ce moment précis. Les lire après avoir écrit le sujet n'aurait servi à rien.
 */
export function MeetingSubjectLine({
  meetingId,
  subject,
  isoWeek,
  readOnly = false,
  large = false,
}: {
  meetingId: string;
  subject: MeetingSubject;
  /** La semaine préparée : elle se dit, pour qu'on sache sur quoi on écrit. */
  isoWeek: number;
  readOnly?: boolean;
  /** Seul dossier à l'écran, projeté : on monte les tailles. */
  large?: boolean;
}) {
  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className={`font-semibold ${large ? "text-2xl sm:text-3xl" : "text-sm"}`}>{subject.clientName}</p>
        <span className={`text-ink-faint ${large ? "text-sm sm:text-base" : "text-xs"}`}>
          {subject.formatLabels.join(" · ")}
        </span>
      </div>

      {subject.wishes.length > 0 && (
        <ul className={`space-y-1 rounded-xl bg-[#f8fbff] px-3 py-2 ${large ? "mt-3" : "mt-2"}`}>
          {subject.wishes.map((wish) => (
            <li
              key={wish.id}
              className={`leading-relaxed text-[#0b5e9f] ${large ? "text-base sm:text-lg" : "text-sm"}`}
            >
              <Icon name="spark" className="mr-1 inline h-3.5 w-3.5 align-[-2px]"/>
              <span className="font-semibold">Envie du client :</span> {wish.description}
            </li>
          ))}
        </ul>
      )}

      <div className={large ? "mt-3" : "mt-2"}>
        <MeetingTopic
          meetingId={meetingId}
          clientId={subject.clientId}
          isoWeek={isoWeek}
          sheetId={subject.sheetId}
          sheetTopic={subject.topic}
          sheetHow={subject.how}
          sheetEditable={canEditSheetTopic(subject.sheetStatus ?? "draft")}
          meetingTopic={subject.meetingTopic}
          meetingHow={subject.meetingHow}
          readOnly={readOnly}
          large={large}
        />
      </div>
    </>
  );
}
