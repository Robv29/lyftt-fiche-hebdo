"use client";

import Link from "next/link";
import { Icon } from "@/components/Icon";
import { SIGNAL_SCALE, type SignalLevel } from "@/lib/domain/meeting-signal";
import {
  shootingBriefHref,
  shootingsBlockingClosure,
  type MeetingShooting,
} from "@/lib/domain/weekly-meeting";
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
  defaultOpen = false,
  flow = "panneau",
}: {
  shooting: MeetingShooting;
  desk: ShootingBriefDesk;
  readOnly: boolean;
  /**
   * Déplié d'emblée quand le brief est **le** sujet de l'écran.
   *
   * Replié dans la vue d'ensemble, parce qu'il y a trois tournages à la suite ;
   * déplié dans la réunion tenue en plein écran, où il n'y en a qu'un à
   * l'écran — un repli à ouvrir y serait un clic de plus pour rien.
   */
  defaultOpen?: boolean;
  /**
   * L'arbre en plein écran, le panneau par étapes ailleurs.
   *
   * Même composant, même action serveur, même règle : la forme est une
   * propriété. En réunion on déroule la pensée une question à la fois ; sur la
   * fiche du tournage on revient corriger un champ, et redérouler l'arbre pour
   * changer une heure d'arrivée serait un calvaire.
   */
  flow?: "arbre" | "panneau";
}) {
  const live = useMeetingLive();

  return (
    <ShootingBriefEditor
      budgetLineId={shooting.lineId}
      initial={desk.record.draft}
      context={desk.context}
      material={desk.material}
      exists={desk.record.exists}
      defaultOpen={defaultOpen}
      readOnly={readOnly}
      flow={flow}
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

const dayLabel = new Intl.DateTimeFormat("fr-FR", {
  weekday: "long", day: "numeric", month: "long", timeZone: "UTC",
});

/**
 * Le dossier d'un tournage : qui, quand, où — puis son brief.
 *
 * Monté par la vue d'ensemble (une ligne parmi d'autres) et par la réunion
 * tenue en plein écran (seul à l'écran, brief déplié). Un seul bloc pour les
 * deux : c'est la même règle de complétude qui retient la clôture, et deux
 * présentations du même tournage auraient fini par ne pas dire la même chose
 * sur ce qui manque.
 */
export function ShootingLine({
  shooting,
  desk,
  readOnly,
  large = false,
}: {
  shooting: MeetingShooting;
  /** Nul quand le brief n'a pas pu être lu : on le dit, on ne l'invente pas. */
  desk: ShootingBriefDesk | null;
  readOnly: boolean;
  large?: boolean;
}) {
  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className={`font-semibold ${large ? "text-2xl sm:text-3xl" : "text-sm"}`}>
          {shooting.clientName}
          {shooting.kindLabel && <span className="font-normal text-ink-soft"> — {shooting.kindLabel}</span>}
        </p>
        <span className={`text-ink-soft ${large ? "text-base sm:text-lg" : "text-xs"}`}>
          {dayLabel.format(new Date(`${shooting.date}T12:00:00Z`))}
        </span>
      </div>
      <p className={`text-ink-soft ${large ? "text-base sm:text-lg" : "text-sm"}`}>
        {shooting.label}
        {shooting.place?.trim() && <> · {shooting.place.trim()}</>}
      </p>

      {shooting.cancelled ? (
        <p className={`text-ink-faint ${large ? "text-base" : "text-sm"}`}>
          Tournage annulé : pas de brief, et il ne retient pas la clôture.
        </p>
      ) : desk ? (
        <ShootingPanel
          shooting={shooting}
          desk={desk}
          readOnly={readOnly}
          defaultOpen={large}
          /*
           * `large` est vrai exactement quand le tournage est seul à l'écran,
           * en réunion tenue : c'est là que l'arbre a du sens, et nulle part
           * ailleurs. Une propriété de plus aurait dit deux fois la même chose.
           */
          flow={large ? "arbre" : "panneau"}
        />
      ) : (
        /*
         * Ne devrait plus arriver : les briefs viennent du scan, qui échoue
         * bruyamment. On garde le cas plutôt que de laisser croire qu'il n'y a
         * rien à remplir — mais on ne renvoie plus hors de l'onglet pour un
         * remède.
         */
        <p className={`flex items-start gap-1.5 ${large ? "text-base" : "text-sm"} ${SIGNAL_SCALE.alert.text}`}>
          <Icon name="warning" className="mt-0.5 h-4 w-4 shrink-0"/>
          Brief illisible pour ce tournage. Rechargez la page ; s’il reste illisible,
          c’est une panne de lecture, pas un brief vide.
        </p>
      )}

      {/*
        Sortie facultative, et dite comme telle — mais **pas en plein écran** :
        là, ce lien quitte la réunion tenue. La surface se démonte, le texte en
        cours de frappe est perdu, et il faut rouvrir « Tenir la réunion » pour
        revenir. Le brief complet est déjà dans l'écran : la sortie n'y apporte
        rien.
      */}
      {!large && (
        <p className="text-xs text-ink-faint">
          <Link href={shootingBriefHref(shooting.lineId)} className="hover:underline">
            Ouvrir la fiche du shooting (facultatif) →
          </Link>
        </p>
      )}
    </>
  );
}
