"use client";

import { useState, useTransition } from "react";
import { Icon } from "@/components/Icon";
import { SIGNAL_SCALE, countSignal, type SignalLevel } from "@/lib/domain/meeting-signal";
import { appRoleLabel } from "@/lib/domain/types";
import type { AppRole } from "@/lib/domain/types";
import type { MeetingPersonLoad } from "@/lib/domain/weekly-meeting";
import { setTeamNote } from "./actions";

/**
 * La moitié du bilan qu'on oublie toujours : l'équipe.
 *
 * Le propriétaire l'a demandée explicitement — « client par client ET du côté
 * équipe/management ». Une ligne par personne active, une note libre : charge,
 * retards, ce qui a bloqué. Pas de verdict ici, et c'est volontaire : noter
 * « problème » à côté du nom de quelqu'un dans un compte rendu envoyé à toute
 * l'équipe n'est pas une réunion de production, c'est un entretien.
 *
 * Une seule personne remplit pour le groupe : ce n'est donc pas un formulaire
 * par personne, et la ligne n'appartient pas à celui qu'elle nomme.
 *
 * **La charge est affichée, elle ne se tape pas.** C'était le défaut : six
 * zones de texte vides à 9 h, avec pour seule indication « Charge, retards, ce
 * qui a bloqué » — alors que la charge est mesurée (`production-requests.ts`)
 * et que les actions en retard sont connues. On lit ce que l'application sait,
 * et on n'écrit que ce qu'elle ne peut pas savoir.
 *
 * **Facultatif depuis ce lot** : ces notes ne retiennent pas la clôture, et
 * l'écran le dit. « On n'est pas obligé de tout traiter pendant la réunion. »
 */
export function TeamNotes({
  meetingId,
  team,
  load,
  readOnly = false,
  large = false,
}: {
  meetingId: string;
  team: readonly { profileId: string; name: string; role: AppRole; note: string | null }[];
  /** La charge mesurée, par personne : affichée à côté du nom. */
  load: readonly MeetingPersonLoad[];
  readOnly?: boolean;
  /** Projeté sur un mur : on monte les tailles, sans changer le formulaire. */
  large?: boolean;
}) {
  const byProfile = new Map(load.map((person) => [person.key, person]));
  return (
    <ul className="divide-y divide-line">
      {team.map((member) => (
        <TeamLine
          key={member.profileId}
          meetingId={meetingId}
          member={member}
          load={byProfile.get(member.profileId) ?? null}
          readOnly={readOnly}
          large={large}
        />
      ))}
    </ul>
  );
}

/** Ce que l'application sait de la semaine de cette personne, en une ligne. */
function LoadLine({ load }: { load: MeetingPersonLoad | null }) {
  if (!load) {
    return (
      <p className="mt-0.5 text-xs text-ink-faint">
        Aucune commande due la semaine passée, aucune action ouverte.
      </p>
    );
  }
  const behind = load.overdue + load.overdueActions;
  /*
   * Ce qui a été rendu en retard compte dans l'état de la ligne.
   *
   * `behind` ne compte que ce qui n'est pas encore rendu. Une commande livrée
   * avec trois jours de retard sortait donc la ligne en vert, « 1 rendue en
   * retard » écrit de la même couleur que « 2 rendues à l'heure » — le retard
   * passait inaperçu précisément là où on en parle.
   */
  const style = SIGNAL_SCALE[countSignal(behind + load.late, 1)];

  /*
   * Chaque fait porte sa propre couleur, plutôt qu'une teinte unique sur toute
   * la ligne : à l'heure en vert, en retard en rouge, le reste en neutre. Le
   * mot reste explicite, donc la couleur n'est jamais le seul porteur.
   */
  type LoadFact = { text: string; tone?: SignalLevel };
  const parts: LoadFact[] = ([
    load.orders > 0
      ? { text: `${load.orders} commande${load.orders > 1 ? "s" : ""} due${load.orders > 1 ? "s" : ""}` }
      : null,
    load.onTime > 0
      ? { text: `${load.onTime} rendue${load.onTime > 1 ? "s" : ""} à l’heure`, tone: "ok" as const }
      : null,
    load.late > 0
      ? { text: `${load.late} rendue${load.late > 1 ? "s" : ""} en retard`, tone: "alert" as const }
      : null,
    load.pending > 0 ? { text: `${load.pending} en cours` } : null,
    load.openActions > 0
      ? { text: `${load.openActions} action${load.openActions > 1 ? "s" : ""} ouverte${load.openActions > 1 ? "s" : ""}` }
      : null,
  ] as (LoadFact | null)[]).filter((part): part is LoadFact => part !== null);

  return (
    <p className={`mt-0.5 flex flex-wrap items-center gap-1 text-xs ${style.text}`}>
      <Icon name={style.icon} className="h-3 w-3 shrink-0"/>
      <span>
        {parts.map((part, index) => (
          <span key={part.text}>
            {index > 0 && <span className="text-ink-faint"> · </span>}
            <span className={part.tone ? `font-semibold ${SIGNAL_SCALE[part.tone].text}` : "text-ink-soft"}>
              {part.text}
            </span>
          </span>
        ))}
        {behind > 0 && (
          <strong className={SIGNAL_SCALE.alert.text}>
            <span className="text-ink-faint"> · </span>
            {behind} en retard
          </strong>
        )}
      </span>
    </p>
  );
}

function TeamLine({
  meetingId,
  member,
  load,
  readOnly,
  large = false,
}: {
  meetingId: string;
  member: { profileId: string; name: string; role: AppRole; note: string | null };
  load: MeetingPersonLoad | null;
  readOnly: boolean;
  large?: boolean;
}) {
  const [note, setNote] = useState(member.note ?? "");
  const [saved, setSaved] = useState(member.note ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <li className={large ? "py-3" : "px-5 py-3"}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className={`font-semibold ${large ? "text-lg sm:text-xl" : "text-sm"}`}>{member.name}</p>
        <span className="text-xs text-ink-faint">{appRoleLabel(member.role)}</span>
      </div>
      <LoadLine load={load}/>
      {readOnly ? (
        saved ? (
          <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-ink-soft">{saved}</p>
        ) : (
          <p className="mt-1 text-xs text-ink-faint">Rien noté.</p>
        )
      ) : (
        <>
          <textarea
            aria-label={`Note sur ${member.name}`}
            rows={2}
            maxLength={1000}
            className={`field mt-1.5 ${large ? "text-base" : "text-sm"}`}
            placeholder="Ce que les chiffres ne disent pas : ce qui a bloqué, ce qu’il faut lui enlever."
            value={note}
            onChange={(event) => setNote(event.target.value)}
            onBlur={() => {
              if (note.trim() === saved.trim()) return;
              startTransition(async () => {
                const result = await setTeamNote({ meetingId, profileId: member.profileId, note });
                if (result.ok) {
                  setSaved(note.trim());
                  setError(null);
                } else {
                  setError(result.message ?? "Enregistrement impossible.");
                }
              });
            }}
          />
          {pending && <p className="mt-1 text-xs text-ink-faint" role="status">Enregistrement…</p>}
          {error && <p className="mt-1 text-xs text-state-changes-ink" role="alert">{error}</p>}
        </>
      )}
    </li>
  );
}
