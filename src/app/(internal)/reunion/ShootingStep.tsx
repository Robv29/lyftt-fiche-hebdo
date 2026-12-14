"use client";

import { Icon } from "@/components/Icon";
import { SIGNAL_SCALE, type SignalLevel } from "@/lib/domain/meeting-signal";
import { shootingsBlockingClosure, type MeetingShooting } from "@/lib/domain/weekly-meeting";
import type { ShootingBriefDesk } from "@/lib/internal/shooting-brief-read";
import { ShootingBriefEditor } from "../shootings/ShootingBriefEditor";
import { useMeetingLive } from "./MeetingLive";

/**
 * L'étape 3, remplie sur place — et qui le dit tout de suite.
 *
 * Le brief se remplissait déjà dans la réunion : le **même** composant que la
 * fiche du shooting y était monté, avec sa pastille et son PDF. Ce qui
 * manquait, c'est que l'enregistrement se voie tout de suite : il fallait un
 * `router.refresh()` en plus de la revalidation que l'action fait déjà, soit un
 * second rejeu de tout l'arbre serveur, et l'écran restait figé en attendant.
 *
 * Ces deux îles ferment la boucle. Le panneau rend compte de la complétude —
 * déjà calculée côté client par la règle pure — et la pastille de section, le
 * fil d'avancement et le bloqueur de clôture la relisent dans l'instant.
 *
 * **Un panneau dépliable, pas une modale**, et c'est un arbitrage assumé : le
 * brief fait quatre étapes et plusieurs écrans de haut, il y en a un à trois
 * par semaine, et une fenêtre modale aurait eu à s'arbitrer avec celle de
 * l'invitation à la réunion, montée précisément le lundi matin — le motif de
 * la maison n'en autorise qu'une à la fois. Le panneau garde aussi la position
 * dans la page, ce qui était la demande.
 */

export function ShootingStepBadge({ shootings }: { shootings: readonly MeetingShooting[] }) {
  const live = useMeetingLive();
  const current = live?.shootings ?? shootings;
  const blocking = shootingsBlockingClosure(current).length;
  const briefable = current.filter((shooting) => !shooting.cancelled).length;

  /*
   * Trois niveaux et non deux : « aucun tournage » s'affichait en vert, ce qui
   * se lisait « briefs faits ». Rien à briefer n'est pas une bonne nouvelle,
   * c'est l'absence de nouvelle — donc gris.
   */
  const level: SignalLevel = briefable === 0 ? "neutral" : blocking === 0 ? "ok" : "alert";
  const style = SIGNAL_SCALE[level];

  return (
    <span className={`badge gap-1 ${style.badge}`}>
      <Icon name={style.icon} className="h-3.5 w-3.5"/>
      {briefable === 0
        ? "Aucun tournage à briefer"
        : blocking === 0
          ? `${briefable} brief${briefable > 1 ? "s" : ""} complet${briefable > 1 ? "s" : ""}`
          : `${blocking} brief${blocking > 1 ? "s" : ""} à finir`}
    </span>
  );
}

export function ShootingPanel({
  shooting,
  desk,
  readOnly,
}: {
  shooting: MeetingShooting;
  desk: ShootingBriefDesk;
  readOnly: boolean;
}) {
  const live = useMeetingLive();

  return (
    <ShootingBriefEditor
      budgetLineId={shooting.lineId}
      initial={desk.record.draft}
      context={desk.context}
      material={desk.material}
      exists={desk.record.exists}
      readOnly={readOnly}
      onSaved={live
        ? (completeness) => live.reportBrief(shooting.lineId, {
            complete: completeness.complete,
            // Les motifs, pas leur nombre : le bloqueur de clôture les nomme.
            missing: completeness.missing.map((gap) => gap.reason),
          })
        : undefined}
    />
  );
}
