"use client";

import { useEffect, useState } from "react";
import { useModalFloorTaken } from "@/components/modalFloor";
import type { MeetingAlertView } from "@/lib/internal/weekly-meeting-read";
import { MeetingDialog } from "./MeetingDialog";

/**
 * La pop-up du lundi 9 h, puis de 14 h.
 *
 * ## Pourquoi la coquille ne regarde pas l'heure
 *
 * Dans l'App Router, une mise en page partagée **n'est pas re-rendue** lors
 * d'une navigation côté client : seulement au chargement complet, sur
 * `router.refresh()` ou sur une revalidation. Une décision d'heure prise côté
 * serveur serait donc figée au dernier chargement — l'onglet ouvert à 8 h 55 ne
 * verrait jamais 9 h arriver. C'est le défaut que la pop-up des conseils du
 * lundi a déjà corrigé de cette façon, et la mécanique est la même ici.
 *
 * La coquille ne transmet donc que le **jour** (elle seule connaît l'heure de
 * Paris) et deux **instants** résolus dans la base de fuseaux : 9 h et 14 h.
 * Cette île compare `Date.now()` à ces instants — une comparaison d'instants,
 * donc indifférente au fuseau de l'appareil et à l'heure d'été — et arme au
 * plus deux minuteurs.
 *
 * ## Aucune mémoire, et c'est la demande
 *
 * Pas de ligne « déjà vu », pas de `localStorage`. Tant que la réunion n'est
 * pas clôturée, la fenêtre revient à chaque chargement : on ne l'éteint pas
 * d'un clic, on l'éteint en clôturant. C'est l'inverse exact des conseils du
 * lundi, qui s'éteignent par une ligne en base une fois lus, et c'est le même
 * choix que l'alerte des publications en retard.
 */

/**
 * Au-delà de cette avance, aucun minuteur n'est armé.
 *
 * Un `setTimeout` de plusieurs jours ne survit à aucune mise en veille et
 * `setTimeout` déborde au-delà de 24,8 jours — il se déclencherait alors
 * immédiatement, c'est-à-dire au pire moment. Douze heures couvrent le seul cas
 * utile : l'onglet ouvert le lundi avant 9 h.
 */
const MAX_ARMED_DELAY_MS = 12 * 60 * 60 * 1000;

export function MeetingPopup({ view }: { view: MeetingAlertView }) {
  /*
   * La réunion tenue en plein écran passe devant : inviter à ouvrir la réunion
   * par-dessus la réunion en cours n'aurait aucun sens, et deux fenêtres de ce
   * motif laisseraient la page non défilable.
   */
  const floorTaken = useModalFloorTaken();
  const opensAtMs = new Date(view.opensAt).getTime();
  const escalatesAtMs = new Date(view.escalatesAt).getTime();

  const [open, setOpen] = useState(() => Date.now() >= opensAtMs);
  const [escalated, setEscalated] = useState(() => Date.now() >= escalatesAtMs);
  /*
   * Fermée à la main : on ne la rouvre pas dans la même page. Elle reviendra au
   * chargement suivant tant que la réunion n'est pas clôturée — et le passage à
   * 14 h, lui, ne la rouvre pas de force : une fenêtre qui resurgit par-dessus
   * la saisie en cours, c'est la fenêtre qu'on apprend à fermer sans lire.
   */
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (dismissed) return;
    const delay = opensAtMs - Date.now();
    if (delay <= 0) {
      setOpen(true);
      return;
    }
    if (delay > MAX_ARMED_DELAY_MS) return;
    const timer = window.setTimeout(() => setOpen(true), delay);
    return () => window.clearTimeout(timer);
  }, [opensAtMs, dismissed]);

  useEffect(() => {
    const delay = escalatesAtMs - Date.now();
    if (delay <= 0) {
      setEscalated(true);
      return;
    }
    if (delay > MAX_ARMED_DELAY_MS) return;
    const timer = window.setTimeout(() => setEscalated(true), delay);
    return () => window.clearTimeout(timer);
  }, [escalatesAtMs]);


  /*
   * Réunion tenue en plein écran : on ne se contente pas de disparaître, on
   * renonce **pour ce chargement**.
   *
   * Se contenter de ne rien rendre laissait l'état ouvert : à la seconde où
   * l'animateur quitte le plein écran, la fenêtre lui sautait à la figure
   * par-dessus la vue d'ensemble. Elle reviendra au chargement suivant, ce qui
   * est déjà sa règle.
   */
  const [yieldedToMeeting, setYieldedToMeeting] = useState(false);
  useEffect(() => {
    if (floorTaken) setYieldedToMeeting(true);
  }, [floorTaken]);

  if (!open || dismissed || floorTaken || yieldedToMeeting) return null;

  return (
    <MeetingDialog
      view={view}
      escalated={escalated}
      onClose={() => {
        setOpen(false);
        setDismissed(true);
      }}
    />
  );
}
