"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/Icon";
import { SIGNAL_SCALE } from "@/lib/domain/meeting-signal";
import { meetingClosing, type MeetingBlocker, type MeetingStatus } from "@/lib/domain/weekly-meeting";
import { closeMeeting } from "./actions";
import { useMeetingLive } from "./MeetingLive";

/**
 * La clôture : un geste, et ce qui le retient.
 *
 * Ce qui bloque est **dit avant le clic**, pas après : une personne qui appuie
 * sur « Clôturer » devant l'équipe et reçoit un refus cherche ensuite ce qui
 * manque dans trois blocs. Les motifs viennent de `meetingClosing`, la seule
 * règle de clôture — l'écran les affiche, il ne les recalcule pas.
 *
 * **Deux corrections de ce lot.**
 *
 * 1. Le remède ne sort plus de l'onglet. Le motif pointait vers
 *    `/shootings/{id}#brief`, alors que l'éditeur est sur cette page, quelques
 *    centaines de pixels plus haut : c'était la dernière survivance du « va
 *    sur la page shooting ». Il pointe maintenant sur le panneau, par une
 *    ancre que le domaine donne.
 * 2. La liste se met à jour sans rechargement : elle est rejouée côté
 *    navigateur par la même règle pure, sur l'état vivant des briefs. Finir un
 *    brief lève son motif sous les yeux de l'équipe.
 *
 * Le bouton reste cliquable quand rien ne bloque, et seulement là : l'action
 * serveur revérifie de son côté, parce qu'un écran n'est pas une barrière.
 */
export function CloseMeeting({
  meetingId,
  status,
  blockers,
  canClose,
}: {
  meetingId: string;
  status: MeetingStatus;
  /** Les motifs calculés au chargement : le repli quand rien n'est vivant. */
  blockers: readonly MeetingBlocker[];
  canClose: boolean;
}) {
  const router = useRouter();
  const live = useMeetingLive();
  const [feedback, setFeedback] = useState<{ ok: boolean; message?: string } | null>(null);
  const [pending, startTransition] = useTransition();

  /*
   * L'avancement vivant porte déjà les motifs : le recalculer ici sans les
   * verdicts ni les sujets aurait affiché « prêt à clore » sous une barre à
   * 40 %.
   */
  const closing = live ? live.progress : { canClose, blockers };

  return (
    <section className="section-card">
      <div className="section-card-header">
        <div>
          <p className="eyebrow">Clôture</p>
          <h2 className="mt-1 font-semibold">Terminer la réunion</h2>
        </div>
        <span className={`badge gap-1 ${SIGNAL_SCALE[closing.canClose ? "ok" : "alert"].badge}`}>
          <Icon name={SIGNAL_SCALE[closing.canClose ? "ok" : "alert"].icon} className="h-3.5 w-3.5"/>
          {closing.canClose ? "Rien ne bloque" : "Un brief manque"}
        </span>
      </div>
      <div className="space-y-3 px-5 py-4">
        <p className="text-sm leading-relaxed text-ink-soft">
          La clôture enregistre qui a clôturé et quand, puis envoie le compte rendu à l’équipe
          interne — verdicts posés, actions et leurs responsables, sujets écrits, shootings de la
          semaine. Les absents sauront ce qui a été décidé. Ce qui n’a pas été traité ne bloque
          pas : seuls les briefs de shooting retiennent la clôture.
        </p>

        {closing.blockers.length > 0 && (
          <ul className={`space-y-1.5 rounded-xl border px-3 py-2.5 ${SIGNAL_SCALE.alert.panel}`}>
            {closing.blockers.map((blocker) => (
              <li key={blocker.message} className={`flex items-start gap-1.5 text-sm leading-relaxed ${SIGNAL_SCALE.alert.text}`}>
                <Icon name="warning" className="mt-0.5 h-4 w-4 shrink-0"/>
                <span>
                  {blocker.message}
                  {/*
                    L'ancre reste dans la page : le brief concerné s'ouvre d'un
                    clic, sans quitter la réunion. C'est le domaine qui donne
                    l'adresse, pas cet écran.
                  */}
                  {blocker.href && (
                    <>
                      {" "}
                      <a href={blocker.href} className="font-semibold underline">
                        Aller à ce brief
                      </a>
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            className="btn-primary"
            disabled={pending || !closing.canClose}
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
            <span role="status" className={`text-xs ${feedback.ok ? SIGNAL_SCALE.ok.text : SIGNAL_SCALE.alert.text}`}>
              {feedback.message}
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
