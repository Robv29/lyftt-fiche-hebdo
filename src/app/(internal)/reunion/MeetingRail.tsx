"use client";

import { Icon } from "@/components/Icon";
import { SIGNAL_SCALE, type SignalLevel } from "@/lib/domain/meeting-signal";
import type { MeetingProgress } from "@/lib/domain/weekly-meeting";
import { useMeetingLive } from "./MeetingLive";

/**
 * Le fil d'avancement, en tête de la réunion.
 *
 * **Une barre, pas un paragraphe.** Avant, rien en haut de l'écran ne disait
 * où l'on en était : les motifs de blocage n'apparaissaient qu'en bas, après
 * sept cartes, et les trois étapes étaient visuellement identiques — même
 * carte, même titre, le numéro perdu dans un sur-titre.
 *
 * Il dit aussi **ce qui est facultatif**, et c'est la moitié du message : « on
 * n'est pas obligé de tout traiter pendant la réunion ». Une étape à 12/37 qui
 * ne retient rien ne doit pas se lire comme un retard.
 *
 * Il se met à jour **sans rechargement** : les îles rendent compte à
 * `MeetingLive`, et les mêmes règles pures sont rejouées côté navigateur.
 */
export function MeetingRail({
  progress,
  readOnly,
}: {
  progress: MeetingProgress;
  readOnly: boolean;
}) {
  const live = useMeetingLive();
  const current = live?.progress ?? progress;
  const level: SignalLevel = current.canClose ? "ok" : "alert";
  const style = SIGNAL_SCALE[level];

  return (
    <section className="section-card">
      <div className="section-card-header">
        <div>
          <p className="eyebrow">Avancement</p>
          <h2 className="mt-1 font-semibold">Où on en est</h2>
        </div>
        <span className={`badge gap-1 ${style.badge}`}>
          <Icon name={style.icon} className="h-3.5 w-3.5"/>
          {current.canClose
            ? "Clôture possible"
            : `${current.blockers.length} point${current.blockers.length > 1 ? "s" : ""} retient la clôture`}
        </span>
      </div>

      <div className="space-y-4 px-5 py-4">
        <div>
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-sm font-semibold">Réunion remplie à {current.percentage} %</p>
            <p className="text-xs text-ink-soft">Les trois étapes comptent pour un tiers chacune.</p>
          </div>
          <div
            className={`meeting-bar lead mt-2 ${SIGNAL_SCALE[current.percentage >= 100 ? "ok" : "neutral"].track}`}
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={current.percentage}
            aria-label="Avancement de la réunion"
          >
            <i
              className={SIGNAL_SCALE[current.percentage >= 100 ? "ok" : "watch"].bar}
              style={{ transform: `scaleX(${current.percentage / 100})` }}
            />
          </div>
        </div>

        <ul className="grid gap-3 sm:grid-cols-3">
          {current.steps.map((step) => {
            const done = step.done >= step.total;
            const stepLevel: SignalLevel = done ? "ok" : step.blocking ? "alert" : "watch";
            const stepStyle = SIGNAL_SCALE[stepLevel];
            return (
              <li key={step.key} className="rounded-xl border border-line bg-canvas px-3 py-2.5">
                <a href={`#etape-${step.position}`} className="flex items-baseline justify-between gap-2 hover:underline">
                  <span className="text-xs font-semibold">
                    {step.position}. {step.label}
                  </span>
                  <span className={`shrink-0 text-xs font-semibold ${stepStyle.text}`}>
                    {step.done}/{step.total}
                  </span>
                </a>
                <div
                  className={`meeting-bar mt-2 ${stepStyle.track}`}
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={step.percentage}
                  aria-label={`${step.label} : ${step.done} sur ${step.total}`}
                >
                  <i className={stepStyle.bar} style={{ transform: `scaleX(${step.percentage / 100})` }}/>
                </div>
                <p className={`mt-1.5 flex items-start gap-1 text-[11px] leading-relaxed ${stepStyle.text}`}>
                  <Icon name={stepStyle.icon} className="mt-[2px] h-3 w-3 shrink-0"/>
                  {/* L'état se dit par un mot, jamais par la seule couleur. */}
                  <span>{step.remaining || (step.total === 0 ? "Rien attendu cette semaine." : "Fait.")}</span>
                </p>
              </li>
            );
          })}
        </ul>

        {!readOnly && (
          <p className="text-xs leading-relaxed text-ink-soft">
            Seuls les briefs de shooting retiennent la clôture : le cadreur part dans la semaine.
            Les verdicts clients, les notes d’équipe et les sujets se complètent après la réunion.
          </p>
        )}
      </div>
    </section>
  );
}
