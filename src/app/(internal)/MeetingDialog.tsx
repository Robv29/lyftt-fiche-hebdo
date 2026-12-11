"use client";

import { useRef } from "react";
import Link from "next/link";
import { Icon } from "@/components/Icon";
import { Portal } from "@/components/Portal";
import { useModalChrome } from "@/components/useModalChrome";
import {
  MEETING_ESCALATION_HOUR,
  MEETING_HOUR,
  MEETING_STEPS,
} from "@/lib/domain/weekly-meeting";
import type { MeetingAlertView } from "@/lib/internal/weekly-meeting-read";

/**
 * L'invitation à la réunion du lundi.
 *
 * Même motif que les deux autres fenêtres de la maison — `Portal`, fond
 * cliquable, `role="dialog"`, `aria-modal`, Échap, piège de tabulation, largeur
 * de téléphone — et la mécanique est **partagée** cette fois
 * (`useModalChrome`) : les trois fenêtres portaient le même effet au caractère
 * près, et une accessibilité recopiée trois fois diverge à la première
 * correction. Ce qui reste écrit ici est ce que cette fenêtre a de propre : son
 * contenu, et le durcissement de son ton après 14 h.
 *
 * Deux tons, une seule fenêtre. À 9 h, elle invite : l'ordre du jour est
 * rappelé, le lien ouvre l'onglet. À partir de 14 h, elle dit que l'escalade
 * est partie aux dirigeants — c'est un fait, pas un reproche, et le fait est
 * utile : il explique l'e-mail que l'équipe vient de recevoir.
 *
 * Aucune mémoire : pas de ligne « déjà vu », pas de `localStorage`. On ne
 * l'éteint pas d'un clic, on l'éteint en clôturant la réunion — exactement
 * comme l'alerte des publications en retard s'éteint en cochant. C'est l'autre
 * moitié de la demande : « la fenêtre demande à l'équipe de venir la remplir ».
 */
export function MeetingDialog({
  view,
  escalated,
  onClose,
}: {
  view: MeetingAlertView;
  /** 14 h est passé et la réunion n'est pas clôturée : le ton change. */
  escalated: boolean;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalChrome(dialogRef, onClose);

  return (
    <Portal>
      <div className="fixed inset-0 z-50 grid place-items-center p-4" role="presentation">
        <button
          type="button"
          className="absolute inset-0 cursor-default bg-[#123f73]/45 backdrop-blur-[2px]"
          aria-label="Fermer"
          onClick={onClose}
        />
        <section
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="meeting-dialog-title"
          className="reveal-panel relative flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-[24px] bg-white shadow-[0_24px_70px_rgba(17,63,115,.28)]"
        >
          <header className={`flex shrink-0 items-start justify-between gap-3 border-b border-line px-5 py-4 ${escalated ? "bg-state-changes/5" : ""}`}>
            <div className="min-w-0">
              <p className={`eyebrow flex items-center gap-1.5 ${escalated ? "text-state-changes" : ""}`}>
                <Icon name={escalated ? "warning" : "bell"} className="h-3.5 w-3.5"/>
                Semaine {view.isoWeek} · lundi {MEETING_HOUR} h
              </p>
              <h2 id="meeting-dialog-title" className="mt-1 text-lg font-semibold">
                {escalated
                  ? "La réunion de production n’est pas remplie"
                  : "Réunion de production : on s’y met"}
              </h2>
            </div>
            <button
              type="button"
              className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-canvas text-lg text-ink-soft transition-transform active:scale-95"
              onClick={onClose}
              aria-label="Fermer"
            >×</button>
          </header>

          <div
            tabIndex={0}
            role="region"
            aria-labelledby="meeting-dialog-title"
            className="flex-1 space-y-3 overflow-y-auto px-5 py-4"
          >
            <p className="text-sm leading-relaxed text-ink-soft">
              {escalated
                ? `Il est passé ${MEETING_ESCALATION_HOUR} h : l’ordre du jour complet vient de partir par e-mail aux dirigeants, avec les chiffres de la semaine passée. La réunion se remplit encore — une seule personne saisit pour le groupe.`
                : "C’est le briefing de toute la semaine. La semaine passée est déjà préremplie : il ne reste qu’à trancher, client par client."}
            </p>

            <ol className="space-y-2">
              {MEETING_STEPS.map((step) => (
                <li key={step.key} className="rounded-xl bg-canvas px-3 py-2.5">
                  <p className="text-xs font-semibold">
                    {step.position}. {step.label}
                    {step.upcoming && <span className="ml-1.5 font-normal text-ink-faint">— lecture seule pour l’instant</span>}
                  </p>
                  <p className="mt-0.5 text-xs leading-relaxed text-ink-soft">{step.purpose}</p>
                </li>
              ))}
            </ol>

            {!escalated && (
              <p className="text-xs leading-relaxed text-ink-faint">
                Sans clôture à {MEETING_ESCALATION_HOUR} h, l’ordre du jour part par e-mail aux dirigeants.
              </p>
            )}
          </div>

          <footer className="shrink-0 border-t border-line px-5 py-3">
            {/*
              Le lien ferme la fenêtre avant de naviguer : la coquille n'est pas
              re-rendue lors d'une navigation côté client, donc une fenêtre
              laissée ouverte resterait posée sur l'écran d'arrivée.
            */}
            <Link href="/reunion" className="btn-primary block w-full text-center" onClick={onClose}>
              Ouvrir la réunion
            </Link>
            <p className="mt-2 text-center text-[11px] text-ink-faint">
              La fenêtre revient à chaque chargement jusqu’à la clôture.
            </p>
          </footer>
        </section>
      </div>
    </Portal>
  );
}
