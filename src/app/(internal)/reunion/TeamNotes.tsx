"use client";

import { useState, useTransition } from "react";
import { appRoleLabel } from "@/lib/domain/types";
import type { AppRole } from "@/lib/domain/types";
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
 */
export function TeamNotes({
  meetingId,
  team,
  readOnly = false,
}: {
  meetingId: string;
  team: readonly { profileId: string; name: string; role: AppRole; note: string | null }[];
  readOnly?: boolean;
}) {
  return (
    <ul className="divide-y divide-line">
      {team.map((member) => (
        <TeamLine key={member.profileId} meetingId={meetingId} member={member} readOnly={readOnly}/>
      ))}
    </ul>
  );
}

function TeamLine({
  meetingId,
  member,
  readOnly,
}: {
  meetingId: string;
  member: { profileId: string; name: string; role: AppRole; note: string | null };
  readOnly: boolean;
}) {
  const [note, setNote] = useState(member.note ?? "");
  const [saved, setSaved] = useState(member.note ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <li className="px-5 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-semibold">{member.name}</p>
        <span className="text-[11px] text-ink-faint">{appRoleLabel(member.role)}</span>
      </div>
      {readOnly ? (
        saved ? (
          <p className="mt-1 whitespace-pre-line text-xs leading-relaxed text-ink-soft">{saved}</p>
        ) : (
          <p className="mt-1 text-xs text-ink-faint">Rien noté.</p>
        )
      ) : (
        <>
          <textarea
            aria-label={`Note sur ${member.name}`}
            rows={2}
            maxLength={1000}
            className="field mt-1.5 text-xs"
            placeholder="Charge, retards, ce qui a bloqué."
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
          {pending && <p className="mt-1 text-[11px] text-ink-faint">Enregistrement…</p>}
          {error && <p className="mt-1 text-xs text-state-changes" role="alert">{error}</p>}
        </>
      )}
    </li>
  );
}
