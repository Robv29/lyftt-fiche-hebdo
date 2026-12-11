"use client";

import { useState, useTransition } from "react";
import {
  MEETING_VERDICTS,
  MEETING_VERDICT_LABELS,
  meetingClientHeadline,
  verdictCallsForAction,
  type MeetingClientReview,
  type MeetingVerdict,
} from "@/lib/domain/weekly-meeting";
import { createMeetingAction, setClientVerdict } from "./actions";

/**
 * La ligne d'un client dans la revue de la semaine passée.
 *
 * **Les faits sont déjà là.** C'est la décision qui a présidé à cet écran : une
 * page blanche ne se remplit jamais, et la réunion de 9 h ne dure pas assez
 * longtemps pour qu'on aille chercher les chiffres ailleurs. Fiche partie à
 * temps ou non, corrections et leur type, publications non confirmées,
 * shootings livrés, comptes rendus en attente : tout est lu dans les données
 * réelles, par les modules qui possèdent déjà ces mesures.
 *
 * Il ne reste donc à l'animateur qu'un geste — le verdict — et, s'il sert, une
 * phrase. Trois boutons plutôt qu'une liste déroulante : on les touche en
 * parlant, sans quitter la liste des yeux.
 *
 * Un « problème » ouvre le formulaire d'action juste en dessous, et pas
 * ailleurs : c'est le moment où quelqu'un dit ce qu'il faut faire, et une
 * action qu'on ira saisir plus bas est une action qu'on ne saisira pas.
 */

const VERDICT_STYLES: Record<MeetingVerdict, { on: string; off: string }> = {
  ca_roule: {
    on: "bg-state-approved text-white",
    off: "bg-canvas text-ink-soft hover:bg-state-approved/10",
  },
  a_surveiller: {
    on: "bg-[#9a5708] text-white",
    off: "bg-canvas text-ink-soft hover:bg-[#fff4e5]",
  },
  probleme: {
    on: "bg-state-changes text-white",
    off: "bg-canvas text-ink-soft hover:bg-state-changes/10",
  },
};

export function ClientReview({
  meetingId,
  review,
  team,
  readOnly = false,
}: {
  meetingId: string;
  review: MeetingClientReview;
  team: readonly { id: string; name: string }[];
  readOnly?: boolean;
}) {
  const [verdict, setVerdict] = useState<MeetingVerdict | null>(review.verdict);
  const [note, setNote] = useState(review.note ?? "");
  const [savedNote, setSavedNote] = useState(review.note ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [actionOpen, setActionOpen] = useState(false);

  const save = (next: MeetingVerdict, nextNote: string) => {
    startTransition(async () => {
      const result = await setClientVerdict({
        meetingId,
        clientId: review.clientId,
        verdict: next,
        note: nextNote,
      });
      if (result.ok) {
        setSavedNote(nextNote.trim());
        setError(null);
      } else {
        setError(result.message ?? "Enregistrement impossible.");
      }
    });
  };

  const headline = meetingClientHeadline(review);
  const motifs = [
    ...(review.assessment?.lyftt ?? []).map((motif) => ({ side: "Nous", motif })),
    ...(review.assessment?.client ?? []).map((motif) => ({ side: "Client", motif })),
  ];

  return (
    <li className="px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold">{review.clientName}</p>
          <p className="mt-1 text-xs leading-relaxed text-ink-soft">{headline}</p>
          {motifs.length > 0 && (
            <ul className="mt-1.5 space-y-0.5">
              {motifs.map((entry) => (
                <li key={`${entry.side}-${entry.motif}`} className="text-xs text-ink-faint">
                  <span className="font-semibold">{entry.side} :</span> {entry.motif}
                </li>
              ))}
            </ul>
          )}
        </div>

        {readOnly ? (
          verdict && (
            <span className={`badge ${verdict === "ca_roule" ? "bg-state-approved/10 text-state-approved" : verdict === "probleme" ? "bg-state-changes/10 text-state-changes" : "bg-[#fff4e5] text-[#9a5708]"}`}>
              {MEETING_VERDICT_LABELS[verdict]}
            </span>
          )
        ) : (
          <div className="flex shrink-0 gap-1.5" role="group" aria-label={`Verdict sur ${review.clientName}`}>
            {MEETING_VERDICTS.map((candidate) => (
              <button
                key={candidate}
                type="button"
                disabled={pending}
                aria-pressed={verdict === candidate}
                className={`badge transition-transform active:scale-95 ${
                  verdict === candidate ? VERDICT_STYLES[candidate].on : VERDICT_STYLES[candidate].off
                }`}
                onClick={() => {
                  setVerdict(candidate);
                  if (verdictCallsForAction(candidate)) setActionOpen(true);
                  save(candidate, note);
                }}
              >
                {MEETING_VERDICT_LABELS[candidate]}
              </button>
            ))}
          </div>
        )}
      </div>

      {readOnly
        ? savedNote && <p className="mt-2 whitespace-pre-line text-xs leading-relaxed text-ink-soft">{savedNote}</p>
        : verdict && (
            <div className="mt-2.5">
              <label className="label" htmlFor={`note-${review.clientId}`}>Une phrase, si elle sert</label>
              <textarea
                id={`note-${review.clientId}`}
                rows={2}
                maxLength={500}
                className="field text-xs"
                placeholder="Ex. deux corrections de texte de suite : on resserre la relecture avant envoi."
                value={note}
                onChange={(event) => setNote(event.target.value)}
                onBlur={() => {
                  if (note.trim() === savedNote) return;
                  save(verdict, note);
                }}
              />
            </div>
          )}

      {error && <p className="mt-1 text-xs text-state-changes" role="alert">{error}</p>}

      {!readOnly && verdict && verdictCallsForAction(verdict) && (
        actionOpen ? (
          <NewAction
            meetingId={meetingId}
            clientId={review.clientId}
            clientName={review.clientName}
            team={team}
            onDone={() => setActionOpen(false)}
          />
        ) : (
          <button
            type="button"
            className="mt-2 text-xs font-semibold text-[#0759e6] hover:underline"
            onClick={() => setActionOpen(true)}
          >
            Ajouter une action pour {review.clientName}
          </button>
        )
      )}
    </li>
  );
}

/**
 * Le formulaire d'action, posé sous le client concerné.
 *
 * Trois champs, et deux sont facultatifs : un titre suffit à ce qu'une décision
 * existe. Exiger un responsable et une date aurait fait renoncer à la noter —
 * et une décision non notée n'a jamais eu lieu. Le lundi suivant, l'action
 * revient en tête de réunion avec son état.
 */
export function NewAction({
  meetingId,
  clientId,
  clientName,
  team,
  onDone,
}: {
  meetingId: string;
  clientId: string | null;
  clientName?: string;
  team: readonly { id: string; name: string }[];
  onDone: () => void;
}) {
  const [title, setTitle] = useState("");
  const [ownerId, setOwnerId] = useState("");
  const [dueOn, setDueOn] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <form
      className="mt-2.5 space-y-2 rounded-xl border border-[#bfd4ff] bg-[#f8fbff] p-3"
      onSubmit={(event) => {
        event.preventDefault();
        startTransition(async () => {
          const result = await createMeetingAction({ meetingId, title, ownerId: ownerId || null, dueOn: dueOn || null, clientId });
          if (result.ok) {
            setTitle("");
            setOwnerId("");
            setDueOn("");
            setError(null);
            onDone();
          } else {
            setError(result.message ?? "Enregistrement impossible.");
          }
        });
      }}
    >
      <div>
        <label className="label" htmlFor={`action-title-${clientId ?? "agence"}`}>
          Action{clientName ? ` — ${clientName}` : ""}
        </label>
        <input
          id={`action-title-${clientId ?? "agence"}`}
          className="field text-xs"
          maxLength={300}
          required
          placeholder="Ex. rappeler le client pour caler le shooting de janvier"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
        />
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor={`action-owner-${clientId ?? "agence"}`}>Responsable</label>
          <select
            id={`action-owner-${clientId ?? "agence"}`}
            className="field text-xs"
            value={ownerId}
            onChange={(event) => setOwnerId(event.target.value)}
          >
            <option value="">À désigner</option>
            {team.map((member) => (
              <option key={member.id} value={member.id}>{member.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor={`action-due-${clientId ?? "agence"}`}>Pour le</label>
          <input
            id={`action-due-${clientId ?? "agence"}`}
            type="date"
            className="field text-xs"
            value={dueOn}
            onChange={(event) => setDueOn(event.target.value)}
          />
        </div>
      </div>
      {error && <p className="text-xs text-state-changes" role="alert">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" className="btn-primary px-3 py-1.5 text-xs" disabled={pending}>
          {pending ? "Enregistrement…" : "Enregistrer l’action"}
        </button>
        <button type="button" className="text-xs text-ink-faint hover:underline" disabled={pending} onClick={onDone}>
          Annuler
        </button>
      </div>
    </form>
  );
}
