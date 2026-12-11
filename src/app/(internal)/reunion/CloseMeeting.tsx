"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { MeetingBlocker } from "@/lib/domain/weekly-meeting";
import { closeMeeting } from "./actions";

/**
 * La clôture : un geste, et ce qui le retient.
 *
 * Ce qui bloque est **dit avant le clic**, pas après : une personne qui appuie
 * sur « Clôturer » devant l'équipe et reçoit un refus cherche ensuite ce qui
 * manque dans trois blocs. Les motifs viennent de `meetingClosing`, la seule
 * règle de clôture — l'écran les affiche, il ne les recalcule pas, et le lot
 * des briefs de shooting y ajoutera les siens sans toucher à ce fichier.
 *
 * Le bouton reste cliquable quand rien ne bloque, et seulement là : l'action
 * serveur revérifie de son côté, parce qu'un écran n'est pas une barrière.
 */
export function CloseMeeting({
  meetingId,
  blockers,
  canClose,
}: {
  meetingId: string;
  blockers: readonly MeetingBlocker[];
  canClose: boolean;
}) {
  const router = useRouter();
  const [feedback, setFeedback] = useState<{ ok: boolean; message?: string } | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <section className="section-card">
      <div className="section-card-header">
        <div>
          <p className="eyebrow">Clôture</p>
          <h2 className="mt-1 font-semibold">Terminer la réunion</h2>
        </div>
      </div>
      <div className="space-y-3 px-5 py-4">
        <p className="text-sm leading-relaxed text-ink-soft">
          La clôture enregistre qui a clôturé et quand, puis envoie le compte rendu à l’équipe
          interne — verdicts à suivre, actions et leurs responsables, sujets écrits, shootings de
          la semaine. Les absents sauront ce qui a été décidé.
        </p>

        {blockers.length > 0 && (
          <ul className="space-y-1 rounded-xl border border-state-changes/40 bg-state-changes/5 px-3 py-2.5">
            {blockers.map((blocker) => (
              <li key={blocker.message} className="text-xs text-state-changes">{blocker.message}</li>
            ))}
          </ul>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            className="btn-primary"
            disabled={pending || !canClose}
            onClick={() => {
              startTransition(async () => {
                const result = await closeMeeting(meetingId);
                setFeedback(result);
                if (result.ok) router.refresh();
              });
            }}
          >
            {pending ? "Clôture…" : "Clôturer et envoyer le compte rendu"}
          </button>
          {feedback?.message && (
            <span role="status" className={`text-xs ${feedback.ok ? "text-state-approved" : "text-state-changes"}`}>
              {feedback.message}
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
