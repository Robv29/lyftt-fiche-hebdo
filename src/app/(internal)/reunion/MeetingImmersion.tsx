"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/components/Icon";
import { Portal } from "@/components/Portal";
import { claimModalFloor, releaseModalFloor } from "@/components/modalFloor";
import { useModalChrome } from "@/components/useModalChrome";
import { quietMeasuresLine, reviewWalk, type ReviewWalk } from "@/lib/domain/meeting-review-walk";
import { SIGNAL_SCALE, type SignalLevel } from "@/lib/domain/meeting-signal";
import {
  firstPendingFolder,
  meetingAdvance,
  meetingRun,
  previousStageKey,
  splitMeetingClients,
  type MeetingFolder,
  type MeetingRunStageKey,
  meetingStageReached,
  meetingFurthestStage,} from "@/lib/domain/meeting-run";
import {
  meetingClosingLabel,
  MEETING_STEPS,
  weekEnd,
  type MeetingClientReview,
  type MeetingShooting,
} from "@/lib/domain/weekly-meeting";
import type { ShootingBriefDesk } from "@/lib/internal/shooting-brief-read";
import type { MeetingWorkspace } from "@/lib/internal/weekly-meeting-read";
import { ClientReview } from "./ClientReview";
import { CloseMeeting } from "./CloseMeeting";
import { MeetingActions } from "./MeetingActions";
import { useMeetingLive } from "./MeetingLive";
import { MeetingSubjectLine } from "./MeetingSubjectLine";
import { ShootingLine } from "./ShootingStep";
import { NewClientStep } from "./NewClientStep";
import { TeamNotes } from "./TeamNotes";
import { WeekReview } from "./WeekReview";

/**
 * La réunion **tenue** : plein écran, un moment à l'écran, chacun menant au
 * suivant.
 *
 * Le propriétaire l'a demandée en ces termes : « Fais avancer la réunion sous
 * forme d'une grande pop-up pour être en immersion. Chaque étape mène à la
 * suivante. » L'onglet `/reunion` reste la vue d'ensemble — on y voit tout,
 * on y revient après coup ; cette surface est la façon de **mener** la réunion
 * du lundi, projetée sur un mur et tenue aussi sur un téléphone.
 *
 * ## Les quatre décisions qui tiennent cet écran
 *
 * 1. **Plein écran, pas une boîte au milieu.** `inset-0`, trois bandes en
 *    colonne : le fil des moments en haut, le moment au centre, la barre qui
 *    avance en bas. La barre du bas est un *élément de la colonne*, pas un
 *    calque posé dessus — c'est ce qui fait qu'elle ne masque jamais le
 *    dernier champ sur un téléphone, là où un `fixed bottom-0` l'aurait
 *    recouvert exactement au moment où on écrit dedans.
 * 2. **Aucune duplication.** Les composants montés ici sont **les mêmes** que
 *    ceux de la vue d'ensemble : la revue client, le sujet, le brief, les
 *    notes d'équipe, les décisions, la clôture. Pas un second formulaire, pas
 *    une seconde action serveur. Ceux qui avaient besoin d'une mise en page
 *    plus large ont reçu une propriété (`large`), pas un jumeau.
 * 3. **Les règles ne sont pas ici.** Où reprendre, ce que dit le bouton qui
 *    avance, quel dossier vient ensuite : tout vient de `meeting-run.ts`, et
 *    ce qui retient la clôture reste l'affaire de `meetingClosing`. Cet écran
 *    affiche et navigue, il ne tranche pas.
 * 4. **Une seule fenêtre à la fois.** La surface prend la parole
 *    (`claimModalFloor`) dans le même clic qui l'ouvre : les trois pop-ups du
 *    lundi se taisent tant qu'elle l'a. Sans cela, l'invitation à la réunion
 *    de 9 h s'ouvrirait par-dessus la réunion en cours, et la page resterait
 *    non défilable en sortant — deux fenêtres de ce motif se marchent dessus
 *    sur `document.body.style.overflow`.
 *
 * ## Ce qui ne bouge pas
 *
 * Seuls les briefs de shooting retiennent la clôture, et c'est une règle en
 * vigueur qu'on ne touche pas : ici, le bouton qui avance **dit** ce qui reste
 * (« Il reste 2 briefs à finir ») et avance quand même. Ce qui est facultatif
 * se saute explicitement, et le bouton le dit aussi.
 */

export function HoldMeeting({ workspace }: { workspace: MeetingWorkspace }) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);

  /*
   * Filet : si la page est quittée pendant que la surface est ouverte, la
   * parole doit revenir aux pop-ups. Sans cela, une navigation en pleine
   * réunion les éteindrait jusqu'au prochain chargement complet.
   */
  useEffect(() => () => releaseModalFloor(), []);

  return (
    <>
      <div className="section-card flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div className="min-w-0">
          <p className="eyebrow">Pour mener la réunion</p>
          <h2 className="mt-1 font-semibold">Plein écran, un moment après l’autre</h2>
          <p className="mt-1 text-sm leading-relaxed text-ink-soft">
            La même réunion, en grand : la semaine dernière, les clients un par un, les sujets,
            les briefs, puis la clôture. On reprend là où on s’était arrêté.
          </p>
        </div>
        <button
          ref={buttonRef}
          type="button"
          className="btn-primary mobile-inline-btn gap-2 px-5 py-3 text-base"
          onClick={() => {
            /*
             * La parole se prend **dans le clic**, avec l'ouverture : React
             * regroupe les deux dans un seul rendu, et il exécute tous les
             * nettoyages avant tous les effets. Une pop-up ouverte restitue
             * donc `overflow` avant que cette surface ne capture sa valeur.
             */
            claimModalFloor();
            setOpen(true);
          }}
        >
          <Icon name="arrow" className="h-4 w-4"/>
          Tenir la réunion
        </button>
      </div>

      {open && (
        <ImmersionSurface
          workspace={workspace}
          returnFocusTo={buttonRef.current}
          onClose={() => {
            releaseModalFloor();
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

const shortDay = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", timeZone: "UTC" });

function ImmersionSurface({
  workspace,
  onClose,
  returnFocusTo,
}: {
  workspace: MeetingWorkspace;
  onClose: () => void;
  returnFocusTo: HTMLElement | null;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  /*
   * Quitter commence par **sortir du champ**.
   *
   * Tout s'enregistre ici à la sortie du champ — verdict, note, sujet, brief.
   * Or Échap ne déplace pas le focus, et démonter un champ n'émet pas de
   * sortie : la phrase en cours de frappe partait à la poubelle sans un mot,
   * et c'est sur le brief d'un tournage que ça coûtait le plus cher. Un clic
   * sur un bouton, lui, déplace le focus avant d'agir — sauf sur Safari et
   * Firefox, où un bouton ne le prend pas ; le même geste explicite couvre
   * donc les deux cas.
   */
  const leaveField = useCallback(() => {
    const active = document.activeElement as HTMLElement | null;
    if (active && typeof active.blur === "function") active.blur();
  }, []);

  const closeAfterSaving = useCallback(() => {
    leaveField();
    onClose();
  }, [leaveField, onClose]);

  useModalChrome(dialogRef, closeAfterSaving, returnFocusTo);

  const live = useMeetingLive();
  const { meeting, scan, reviews, team, briefs, actions, progress } = workspace;

  /*
   * Le parcours des mesures de la semaine, muettes retirées. Calculé une fois :
   * les dossiers du premier moment et la surface lisent la même liste, sinon le
   * bouton annoncerait « 2 sur 6 » pour une carte qui n'existe pas.
   */
  const walk = useMemo(
    () => reviewWalk({ review: workspace.review, response: scan.response }),
    [workspace.review, scan.response],
  );

  const owners = useMemo(
    () => team.map((member) => ({ id: member.profileId, name: member.name })),
    [team],
  );
  const briefByLine = useMemo(
    () => new Map(briefs.map((desk) => [desk.record.lineId, desk])),
    [briefs],
  );

  /*
   * L'état vivant d'abord, celui du serveur en repli : ce qui s'enregistre
   * dans la surface déplace le fil d'avancement et le bouton qui avance sans
   * rechargement perçu, par les mêmes règles pures rejouées au navigateur.
   */
  const shootings = live?.shootings ?? scan.shootings;
  const serverPosed = useMemo(
    () => new Set(reviews.filter((line) => line.verdict !== null).map((line) => line.clientId)),
    [reviews],
  );
  const serverWritten = useMemo(
    () => new Set(
      scan.subjects
        .filter((subject) => Boolean(subject.topic?.trim() || subject.meetingTopic?.trim()))
        .map((subject) => subject.clientId),
    ),
    [scan.subjects],
  );
  const posed = live?.posed ?? serverPosed;
  const written = live?.written ?? serverWritten;

  const run = useMemo(() => meetingRun({
    status: meeting.status,
    shootings,
    verdicts: { done: posed.size, total: reviews.length },
    topics: { done: written.size, total: scan.subjects.length },
    teamNotes: {
      done: team.filter((member) => (member.note ?? "").trim().length > 0).length,
      total: team.length,
    },
    actions: actions.length,
    /*
     * Ce qui a été posé dans cette réunion, et rien d'autre. `written` compte
     * aussi les sujets écrits depuis le planning, et les briefs se remplissent
     * depuis la fiche du tournage : s'y fier faisait rouvrir l'immersion au
     * milieu de la réunion, ou directement sur la clôture.
     */
    startedHere: {
      clients: posed.size > 0,
      equipe: team.some((member) => (member.note ?? "").trim().length > 0),
      sujets: scan.subjects.some((subject) => Boolean(subject.meetingTopic?.trim())),
      shootings: false,
    },
  }), [meeting.status, shootings, posed, written, reviews.length, scan.subjects, team, actions.length]);

  // Le moment où reprendre est lu **une fois**, à l'ouverture : ensuite c'est
  // l'animateur qui mène, et un recalcul lui reprendrait la main sous les doigts.
  const [stageKey, setStageKeyState] = useState<MeetingRunStageKey>(() => run.resume);
  /*
   * Jusqu'où l'on est allé. On reprend là où la réunion en était : une réunion
   * déjà entamée ne renvoie pas l'animateur au début, et une réunion neuve
   * ouvre sur le premier moment, donc sur les mesures.
   */
  const [furthest, setFurthest] = useState<MeetingRunStageKey>(() => run.resume);
  const [cursor, setCursor] = useState(0);

  /*
   * Le seul chemin pour changer de moment : il avance la borne atteinte en
   * même temps. Deux chemins, et l'un des deux aurait un jour oublié de la
   * pousser — l'onglet serait alors resté fermé sur un moment déjà vu.
   */
  const setStageKey = (key: MeetingRunStageKey) => {
    setStageKeyState(key);
    setFurthest((current) => meetingFurthestStage(current, key));
  };

  const stage = run.stages.find((entry) => entry.key === stageKey)!;

  /*
   * L'ordre de passage est **figé à l'ouverture**, et c'est une correction, pas
   * une optimisation.
   *
   * Le partage « ce qui a accroché d'abord » range un client tranché parmi les
   * accrochés. Or enregistrer un verdict revalide `/reunion` : la liste du
   * serveur revient réordonnée, et un rang gardé en position aurait désigné
   * quelqu'un d'autre — on aurait sauté le client suivant en croyant tourner la
   * page. On garde donc la file telle qu'elle était quand on s'est mis à la
   * traiter, et on relit le contenu de chaque dossier à son identifiant : la
   * file ne bouge pas, les faits restent frais.
   */
  const [clientFile] = useState<readonly string[]>(() => {
    const { pressing, quiet } = splitMeetingClients(reviews);
    return [...pressing, ...quiet].map((line) => line.clientId);
  });
  const clientOrder = useMemo(() => {
    const byClient = new Map(reviews.map((line) => [line.clientId, line]));
    return clientFile
      .map((clientId) => byClient.get(clientId))
      .filter((line): line is MeetingClientReview => Boolean(line));
  }, [clientFile, reviews]);

  /*
   * Les tournages qu'on briefe : les annulés sortent.
   *
   * `meetingProgress` les écarte déjà (un tournage annulé n'attend aucun
   * brief). Les garder ici donnait deux nombres différents dans la même salle :
   * la pastille du fil disait « 3/4 » et celle du moment « 4 sur 5 », avec un
   * bouton qui annonçait « Shooting suivant · 5 sur 5 » pour un dossier où il
   * n'y a rien à remplir.
   */
  const briefable = useMemo(() => shootings.filter((shooting) => !shooting.cancelled), [shootings]);

  const folders: MeetingFolder[] = useMemo(() => {
    /*
     * Les mesures de la semaine passée, une par une — et **seulement celles qui
     * ont quelque chose à dire**. Sur les volumes réels, quatre des six disent
     * couramment « rien à mesurer » : les afficher quand même faisait défiler
     * des écrans vides avant d'arriver à ce qui compte. Les muettes sont
     * nommées dans la phrase qui ferme le moment, donc rien n'est caché.
     *
     * `done: true` partout : rien ne s'y remplit, et un dossier « à traiter »
     * aurait fait croire à du travail en attente dans la barre du bas.
     */
    if (stageKey === "mise_en_route") {
      return walk.cards.map((card) => ({ key: card, done: true }));
    }
    if (stageKey === "clients") {
      return clientOrder.map((line) => ({ key: line.clientId, done: posed.has(line.clientId) }));
    }
    if (stageKey === "sujets") {
      return scan.subjects.map((subject) => ({
        key: subject.clientId,
        done: written.has(subject.clientId),
      }));
    }
    if (stageKey === "shootings") {
      return briefable.map((shooting) => ({
        key: shooting.lineId,
        done: shooting.briefComplete,
      }));
    }
    return [];
  }, [stageKey, clientOrder, posed, scan.subjects, written, briefable, walk]);

  const safeCursor = folders.length === 0 ? 0 : Math.min(cursor, folders.length - 1);

  /*
   * À l'arrivée dans un moment, on ouvre sur le premier dossier qui attend une
   * réponse. Les dossiers sont lus dans une référence, et c'est la correction
   * d'un vrai défaut : en dépendance d'effet, poser un verdict aurait changé
   * la liste et ramené l'animateur au premier dossier non traité, en plein
   * milieu de sa phrase.
   */
  const foldersRef = useRef(folders);
  foldersRef.current = folders;
  useEffect(() => {
    setCursor(firstPendingFolder(foldersRef.current));
    scrollRef.current?.scrollTo({ top: 0 });
  }, [stageKey]);

  const advance = meetingAdvance({ run, stage: stageKey, folders, cursor: safeCursor });

  const goNext = () => {
    if (advance.folder !== null) {
      setCursor(advance.folder);
      scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    if (advance.stage) setStageKey(advance.stage);
  };

  const goBack = () => {
    if (folders.length > 0 && safeCursor > 0) {
      setCursor(safeCursor - 1);
      scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    const previous = previousStageKey(stageKey);
    if (previous) setStageKey(previous);
  };

  /*
   * Les flèches avancent et reculent. Réinscrit à chaque rendu, sans tableau
   * de dépendances : les deux gestes lisent l'état du rendu courant, et un
   * écouteur figé ferait avancer la réunion depuis un état périmé.
   *
   * Jamais quand on écrit : la flèche appartient au champ, pas à la réunion.
   * Sans ce garde-fou, corriger un mot dans un brief ferait tourner la page.
   */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.isContentEditable) return;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (event.key === "ArrowRight") {
        event.preventDefault();
        goNext();
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        goBack();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const current = live?.progress ?? progress;
  const level: SignalLevel = current.canClose ? "ok" : "alert";

  return (
    <Portal>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="immersion-title"
        className="fixed inset-0 z-[60] flex flex-col bg-canvas"
      >
        {/* ---------------------------------------------------------------
            En haut : le fil des moments, visible et cliquable. On revient en
            arrière sans perdre sa place — l'état de chaque champ vit dans son
            composant, pas dans cette surface.
        --------------------------------------------------------------- */}
        <header className="shrink-0 border-b border-line bg-white">
          <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-4 pt-3 sm:px-8">
            <p className="eyebrow flex items-center gap-1.5">
              <Icon name="bell" className="h-3.5 w-3.5"/>
              Semaine {meeting.week.isoWeek} · réunion de production
            </p>
            <div className="flex items-center gap-3">
              <span className={`badge gap-1 ${SIGNAL_SCALE[level].badge}`}>
                <Icon name={SIGNAL_SCALE[level].icon} className="h-3.5 w-3.5"/>
                {meetingClosingLabel(current)}
              </span>
              <button
                type="button"
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-canvas text-lg text-ink-soft transition-transform active:scale-95"
                onClick={closeAfterSaving}
                aria-label="Quitter le plein écran"
              >×</button>
            </div>
          </div>

          <nav aria-label="Les moments de la réunion" className="mx-auto w-full max-w-6xl px-4 pb-3 pt-2 sm:px-8">
            <ul className="flex gap-2 overflow-x-auto pb-1">
              {run.stages.map((entry) => {
                const active = entry.key === stageKey;
                const stepPosition = entry.step
                  ? MEETING_STEPS.find((step) => step.key === entry.step)!.position
                  : null;
                const entryLevel: SignalLevel = entry.complete
                  ? entry.counted === null ? "neutral" : "ok"
                  : entry.blocking ? "alert" : "watch";
                return (
                  <li key={entry.key} className="shrink-0">
                    <button
                      type="button"
                      aria-current={active ? "step" : undefined}
                      className={`flex items-center gap-2 rounded-full border px-3 py-2 text-sm font-semibold transition-transform active:scale-95 ${
                        active
                          ? "border-ink bg-ink text-white"
                          : meetingStageReached(furthest, entry.key)
                            ? "border-line bg-white text-ink-soft hover:text-ink"
                            // Un moment pas encore atteint : visible, mais pas cliquable.
                            : "cursor-not-allowed border-dashed border-line bg-white text-ink-faint opacity-60"
                      }`}
                      disabled={!meetingStageReached(furthest, entry.key)}
                      title={
                        meetingStageReached(furthest, entry.key)
                          ? undefined
                          : "On y vient avec le bouton du bas, moment après moment."
                      }
                      onClick={() => setStageKey(entry.key)}
                    >
                      {stepPosition !== null && (
                        <span className={active ? "text-white/70" : "text-ink-faint"}>{stepPosition}.</span>
                      )}
                      {entry.label}
                      {entry.counted !== null && entry.total > 0 && (
                        <span
                          className={`flex items-center gap-1 text-xs font-semibold ${
                            active ? "text-white/80" : SIGNAL_SCALE[entryLevel].text
                          }`}
                        >
                          {/* L'état se dit par une icône, jamais par la seule teinte. */}
                          <Icon name={SIGNAL_SCALE[entryLevel].icon} className="h-3 w-3"/>
                          {entry.done}/{entry.total}
                          <span className="sr-only">
                            {" "}— {entry.remaining || "fait"}
                          </span>
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </nav>
        </header>

        {/* ---------------------------------------------------------------
            Au centre : le moment. Les tailles montent — c'est projeté — et les
            champs des composants montés suivent, sans qu'aucun d'eux soit
            réécrit (`[&_.field]`, `[&_.label]`).
        --------------------------------------------------------------- */}
        <div
          ref={scrollRef}
          tabIndex={0}
          /*
           * Le curseur atterrit ici, pas sur la croix : une touche Entrée juste
           * après l'ouverture refermait le plein écran. De là, les flèches
           * défilent et la tabulation mène à la suite.
           */
          data-modal-initial-focus
          role="region"
          aria-labelledby="immersion-title"
          className="flex-1 overflow-y-auto [&_.field]:text-base [&_.label]:text-sm"
        >
          <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-8 sm:py-9">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="min-w-0">
                <h1 id="immersion-title" className="text-2xl font-semibold leading-tight sm:text-4xl">
                  {stage.label}
                </h1>
                <p className="mt-2 max-w-3xl text-base leading-relaxed text-ink-soft sm:text-xl">
                  {stage.purpose}
                </p>
                {/*
                  Avancer n'est pas clore : ce moment retient la clôture, pas le
                  déroulé. Le dire ici évite de le découvrir au moment de clore,
                  devant l'équipe.
                */}
                {stage.blocking && !stage.complete && (
                  <p className={`mt-2 flex items-start gap-1.5 text-base ${SIGNAL_SCALE.alert.text}`}>
                    <Icon name={SIGNAL_SCALE.alert.icon} className="mt-1 h-4 w-4 shrink-0"/>
                    {stage.remaining} : on peut avancer, mais pas clôturer.
                  </p>
                )}
              </div>
              {folders.length > 0 && (
                <p className="badge bg-white text-sm text-ink-soft">
                  {safeCursor + 1} sur {folders.length}
                </p>
              )}
            </div>

            <div className="mt-6">
              <StageBody
                stageKey={stageKey}
                cursor={safeCursor}
                workspace={workspace}
                owners={owners}
                clientOrder={clientOrder}
                shootings={briefable}
                briefByLine={briefByLine}
                walk={walk}
              />
            </div>
          </div>
        </div>

        {/* ---------------------------------------------------------------
            En bas : où on en est, et le bouton qui avance. Dernier dans le
            DOM, donc dernier au clavier : le piège de tabulation de la maison
            se referme dessus.
        --------------------------------------------------------------- */}
        <footer className="shrink-0 border-t border-line bg-white pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
          {/*
            Un enregistrement qui a échoué se dit **ici**, pas dans le dossier :
            la carte du dossier disparaît dès qu'on tourne la page, et l'échec
            serait passé inaperçu — le verdict n'étant pas en base, personne ne
            l'aurait su avant le compte rendu.
          */}
          {live?.failure && (
            <div className="mx-auto mb-2.5 w-full max-w-6xl px-4 sm:px-8">
              <p
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-state-changes/30 bg-state-changes/5 px-3.5 py-2.5 text-sm text-state-changes-ink"
              >
                <Icon name="warning" className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="min-w-0 flex-1">
                  Non enregistré — {live.failure} Reprenez ce dossier avant de clôturer.
                </span>
                <button
                  type="button"
                  className="shrink-0 text-xs underline"
                  onClick={live.clearFailure}
                >
                  J’ai vu
                </button>
              </p>
            </div>
          )}

          <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 px-4 sm:flex-row sm:items-center sm:justify-between sm:px-8">
            <div className="min-w-0">
              <p className="text-sm font-semibold sm:text-base">
                Réunion remplie à {current.percentage} %
                {stage.remaining && <span className="font-normal text-ink-soft"> · {stage.remaining}</span>}
              </p>
              <p className="mt-0.5 text-xs text-ink-faint">
                Flèches ← et → pour avancer et revenir, hors d’un champ de saisie · Échap pour sortir
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                className="btn-secondary mobile-inline-btn px-4 py-2.5 text-sm"
                onClick={goBack}
                disabled={stageKey === "mise_en_route" && safeCursor === 0}
              >
                Revenir
              </button>
              {advance.label ? (
                <button
                  type="button"
                  className="btn-primary mobile-inline-btn px-5 py-3 text-base"
                  onClick={goNext}
                >
                  {advance.label}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn-secondary mobile-inline-btn px-5 py-3 text-base"
                  onClick={closeAfterSaving}
                >
                  Quitter le plein écran
                </button>
              )}
            </div>
          </div>
        </footer>
      </div>
    </Portal>
  );

}


/**
 * Le corps du moment à l'écran, et rien d'autre.
 *
 * Au niveau du module, et c'est un garde-fou plus qu'un rangement : défini à
 * l'intérieur de la surface, React en aurait vu un **type différent à chaque
 * rendu** et aurait remonté tout le sous-arbre — la phrase en cours de frappe
 * perdue à chaque enregistrement d'un voisin.
 *
 * Chaque dossier porte sa clé : changer de client remonte sa carte, donc ses
 * champs partent de la valeur enregistrée et non de celle du client précédent.
 */
function StageBody({
  stageKey,
  cursor,
  workspace,
  owners,
  clientOrder,
  shootings,
  briefByLine,
  walk,
}: {
  /** Les mesures à passer, muettes retirées, calculées par la surface. */
  walk: ReviewWalk;
  stageKey: MeetingRunStageKey;
  cursor: number;
  workspace: MeetingWorkspace;
  owners: readonly { id: string; name: string }[];
  clientOrder: readonly MeetingClientReview[];
  shootings: readonly MeetingShooting[];
  briefByLine: ReadonlyMap<string, ShootingBriefDesk>;
}) {
  const {
    meeting, scan, team, actions, previousActions, previousMeetingId, today, closing, review,
  } = workspace;

  if (stageKey === "mise_en_route") {
    return (
      <div className="space-y-6">
        <section className="section-card">
          <div className="section-card-header">
            <div>
              <p className="eyebrow">Ce qu’on a mesuré</p>
              <h2 className="mt-1 font-semibold">
                La semaine du {shortDay.format(new Date(`${scan.reviewed.weekStart}T12:00:00Z`))}
                {" au "}
                {shortDay.format(new Date(`${weekEnd(scan.reviewed.weekStart)}T12:00:00Z`))}
              </h2>
            </div>
          </div>
          <WeekReview
            review={review}
            response={scan.response}
            focus={walk.cards[Math.min(cursor, walk.cards.length - 1)]!}
          />
          {/*
            Les mesures sans rien à dire, nommées sur la dernière carte : une
            mesure retirée du parcours n'est pas une mesure cachée.
          */}
          {cursor >= walk.cards.length - 1 && walk.quiet.length > 0 && (
            <p className="border-t border-line px-5 py-3.5 text-base leading-relaxed text-ink-soft">
              {quietMeasuresLine(walk.quiet)}
            </p>
          )}
        </section>

        {/*
          Les actions de la dernière fois n'apparaissent que sur la première
          mesure. Répétées sous chacune des sept, elles seraient devenues le
          décor qu'on ne lit plus ; posées à la fin, elles auraient fermé le
          moment sur une liste au lieu de la parole du client.
        */}
        {cursor === 0 && (
        <section className="section-card">
          <div className="section-card-header">
            <div>
              <p className="eyebrow">On ouvre là-dessus</p>
              <h2 className="mt-1 font-semibold">Actions de la réunion précédente</h2>
            </div>
            {/*
              Pas de lien vers la réunion précédente : il quitterait le plein
              écran et la réunion en cours, en perdant au passage ce qui est
              tapé. Il reste dans la vue d'ensemble, où sortir ne coûte rien.
            */}
          </div>
          <MeetingActions
            meetingId={previousMeetingId ?? meeting.id}
            actions={previousActions}
            today={today}
            team={owners}
            mode="pointer"
          />
        </section>
        )}
      </div>
    );
  }

  if (stageKey === "clients") {
    const line = clientOrder[cursor];
    if (!line) return <Empty>Aucun client actif dans votre périmètre : rien à passer en revue.</Empty>;
    return (
      <ul className="section-card px-5 py-4">
        <ClientReview key={line.clientId} meetingId={meeting.id} review={line} team={owners} large/>
      </ul>
    );
  }

  if (stageKey === "equipe") {
    if (team.length === 0) return <Empty>Aucun membre actif.</Empty>;
    return (
      <div className="section-card px-5 py-2">
        <TeamNotes meetingId={meeting.id} team={team} load={review.load} large/>
      </div>
    );
  }

  if (stageKey === "nouveaux_clients") {
    return <NewClientStep incomplete={workspace.incompleteDossiers} readOnly={meeting.status === "cloturee"}/>;
  }

  if (stageKey === "sujets") {
    const subject = scan.subjects[cursor];
    if (!subject) {
      return (
        <Empty>Aucun client n’a de publication attendue sur la semaine {scan.prepared.isoWeek}.</Empty>
      );
    }
    return (
      <div className="section-card px-5 py-5">
        <MeetingSubjectLine
          key={subject.clientId}
          meetingId={meeting.id}
          subject={subject}
          isoWeek={scan.prepared.isoWeek}
          large
        />
      </div>
    );
  }

  if (stageKey === "shootings") {
    const shooting = shootings[cursor];
    if (!shooting) return <Empty>Aucun shooting cette semaine.</Empty>;
    return (
      <div className="section-card space-y-3 px-5 py-5">
        <ShootingLine
          key={shooting.lineId}
          shooting={shooting}
          desk={briefByLine.get(shooting.lineId) ?? null}
          readOnly={false}
          large
        />
      </div>
    );
  }

  if (stageKey === "decisions") {
    return (
      <section className="section-card">
        <div className="section-card-header">
          <div>
            <p className="eyebrow">Après les trois étapes</p>
            <h2 className="mt-1 font-semibold">Un titre, un responsable, une échéance</h2>
          </div>
        </div>
        <MeetingActions
          meetingId={meeting.id}
          actions={actions}
          today={today}
          team={owners}
          mode="decider"
        />
      </section>
    );
  }

  return (
    <CloseMeeting
      meetingId={meeting.id}
      status={meeting.status}
      blockers={closing.blockers}
      canClose={closing.canClose}
    />
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="card px-5 py-10 text-center text-base text-ink-faint">{children}</p>;
}
