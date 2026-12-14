"use client";

import { useId, useMemo, useRef, useState, useTransition, type FocusEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/Icon";
import { SIGNAL_SCALE } from "@/lib/domain/meeting-signal";
import {
  BRIEF_FAMILIES,
  BRIEF_FAMILY_LABELS,
  BRIEF_FAMILY_PURPOSE,
  BRIEF_LIMITS,
  BRIEF_MEDIA,
  BRIEF_MEDIA_HINTS,
  BRIEF_MEDIA_LABELS,
  BRIEF_STEPS,
  BRIEF_STEP_LABELS,
  BRIEF_UNITS,
  HOOK_MIN_LENGTH,
  THEME_ANGLES,
  briefMediaOf,
  briefProgressLabel,
  briefPushLine,
  briefQuantityPlan,
  briefThemeScope,
  briefThemesOf,
  emptyTheme,
  expectedThemeCount,
  expectedThemesBySeries,
  filledThemeCount,
  filledThemesOf,
  isThemeFilled,
  mediaWantsPhotos,
  mediaWantsVideos,
  quantitiesForMedia,
  repeatedThemes,
  shootingBriefComplete,
  shotPresetsFor,
  themeAngle,
  type BriefCompleteness,
  type BriefFamily,
  type BriefMedia,
  type BriefQuantitySuggestion,
  type BriefStep,
  type ShootingBriefContext,
  type ShootingBriefDraft,
  type ShootingBriefTheme,
  type ThemeScope,
} from "@/lib/domain/shooting-brief";
import { saveShootingBrief } from "./brief-actions";

/**
 * Le chemin de pensée du brief — **un composant, deux portes**.
 *
 * Monté par la réunion du lundi (étape 3) et par la fiche d'un shooting ajouté
 * en cours de semaine. Deux éditeurs auraient fini par ne pas demander la même
 * chose selon la porte d'entrée, et la clôture du lundi aurait refusé un brief
 * que l'autre écran déclarait complet.
 *
 * ## Pourquoi un chemin, et pas un formulaire
 *
 * Le propriétaire a décrit le défaut exactement : « on a un onglet shooting où
 * on peut créer plein d'informations, mais personne ne les rentre jamais ». Un
 * formulaire de quinze champs vides ne se remplit pas un lundi à 9 h. Donc :
 *
 * - **quatre étapes courtes**, dans l'ordre où on y pense — où et avec qui, ce
 *   qui contraint, ce qui doit sortir, les thèmes ;
 * - **chaque étape dit ce qui lui manque**, et le compteur du haut ne quitte
 *   jamais l'écran ;
 * - **l'étape des thèmes propose de la matière** : les sujets des dernières
 *   fiches du client, ses envies déposées sur son lien de validation, les thèmes
 *   déjà tournés chez lui (pour ne pas les refaire), le vocabulaire de son
 *   métier, le rythme vendu. On ne canalise pas une page blanche.
 *
 * ## Deux chemins, selon la famille
 *
 * `lieu_recit` coche des plans dans une liste écrite dans le vocabulaire du
 * métier ; `theme_hook` écrit un thème par vidéo, hook en entier, angle et
 * promesse. La famille est proposée par la typologie du client et reste
 * modifiable : un restaurant qui lance la prise de parole de son chef relève du
 * second chemin, et c'est l'équipe qui le sait.
 *
 * Aucune règle ici : le compte attendu, ce qui manque, les listes de plans et
 * les angles viennent tous de `@/lib/domain/shooting-brief`. Cet écran affiche.
 */

export interface ShootingBriefEditorProps {
  budgetLineId: string;
  initial: ShootingBriefDraft;
  context: ShootingBriefContext;
  material: {
    topics: { isoWeek: number; topic: string }[];
    wishes: { id: string; description: string }[];
    previousThemes: string[];
    hashtags: string[];
    formulaLine: string;
  };
  /** Vrai quand aucune ligne n'existe encore : le brief n'a jamais été ouvert. */
  exists: boolean;
  /** Replié par défaut dans la réunion, déplié sur la fiche du shooting. */
  defaultOpen?: boolean;
  /**
   * La forme du chemin : **l'arbre, ou le panneau par étapes**.
   *
   * `arbre` est ce que le propriétaire a demandé pour la réunion tenue en plein
   * écran — « une espèce d'arbre qui avance au fur et à mesure et où c'est
   * visuellement très lisse, sans informations superflues » : une question à
   * l'écran, chacune ouvrant la suivante, les réponses déjà données réduites à
   * une ligne au-dessus.
   *
   * `panneau` reste la forme de la fiche du shooting et de la liste, où l'on
   * revient corriger un champ précis sans vouloir redérouler la pensée.
   *
   * **Une propriété, pas un second composant.** Les deux formes partagent le
   * même brouillon, la même règle de complétude et la même action serveur : un
   * jumeau aurait fini par accepter d'un côté ce que l'autre refuse, et c'est la
   * clôture du lundi qui l'aurait découvert.
   */
  flow?: "arbre" | "panneau";
  /** Réunion clôturée relue : on lit, on n'écrit plus. */
  readOnly?: boolean;
  /**
   * Le parent apprend qu'un brief vient d'être enregistré, et ce qu'il vaut.
   *
   * **C'est ce qui remplace le rechargement perçu.** Sans ce rappel, il fallait
   * `router.refresh()` en plus du `revalidatePath("/reunion")` de l'action :
   * deux rejeux de l'arbre serveur pour un seul enregistrement. La complétude,
   * elle, est déjà calculée côté client par la même règle pure : la passer au
   * parent suffit, l'écran bouge aussitôt et la page ne saute pas.
   *
   * Quand le rappel est fourni, le composant ne rafraîchit plus de lui-même :
   * c'est le parent qui décide ce qu'il relit.
   */
  onSaved?: (completeness: BriefCompleteness) => void;
}

let themeSeed = 0;
function nextThemeId(): string {
  themeSeed += 1;
  return `t${Date.now().toString(36)}${themeSeed}`;
}

export function ShootingBriefEditor({
  budgetLineId,
  initial,
  context,
  material,
  exists,
  defaultOpen = false,
  readOnly = false,
  flow = "panneau",
  onSaved,
}: ShootingBriefEditorProps) {
  const router = useRouter();
  const [open, setOpen] = useState(defaultOpen);
  const [draft, setDraft] = useState<ShootingBriefDraft>(initial);
  /*
   * Le panneau s'ouvre sur la première étape, quelle qu'elle soit.
   *
   * Les étapes ont été réordonnées — ce qu'il faut produire d'abord, le lieu
   * après —, et la valeur en dur ouvrait désormais sur la troisième.
   */
  const [step, setStep] = useState<BriefStep>(BRIEF_STEPS[0]!);
  const [feedback, setFeedback] = useState<{ ok: boolean; message?: string } | null>(null);
  const [pending, startTransition] = useTransition();
  /*
   * Ce que la base contient, sérialisé : c'est lui qui dit si un champ qu'on
   * quitte a vraiment changé. Sans cette comparaison, l'enregistrement
   * automatique repartirait à chaque passage de focus — y compris pour aller
   * cliquer sur « PDF du cadreur ».
   */
  const saved = useRef(JSON.stringify(initial));

  const completeness = useMemo(() => shootingBriefComplete(draft, context), [draft, context]);
  const expected = completeness.expectedThemes;
  const repeats = useMemo(() => repeatedThemes(draft, material.previousThemes), [draft, material.previousThemes]);

  const patch = (changes: Partial<ShootingBriefDraft>) => setDraft((current) => ({ ...current, ...changes }));

  /** L'envoi lui-même, attendable : le PDF ne doit pas partir avant lui. */
  const push = async (next: ShootingBriefDraft) => {
      saved.current = JSON.stringify(next);
      const result = await saveShootingBrief({
        budgetLineId,
        family: next.family,
        arrivalTime: next.arrivalTime,
        address: next.address,
        accessNotes: next.accessNotes,
        contactName: next.contactName,
        contactPhone: next.contactPhone,
        constraints: next.constraints,
        avoid: next.avoid,
        gearNotes: next.gearNotes,
        photosExpected: next.photosExpected,
        videosExpected: next.videosExpected,
        deliveryOn: next.deliveryOn,
        themes: next.themes.map((theme) => ({ ...theme })),
        notes: next.notes,
      });
      setFeedback(result);
      if (!result.ok) {
        // La base n'a pas pris : on remet le témoin, sinon le champ suivant
        // qu'on quitte croirait que tout est déjà enregistré.
        saved.current = "";
        return;
      }
      if (onSaved) onSaved(shootingBriefComplete(next, context));
      else router.refresh();
  };

  const save = (next: ShootingBriefDraft = draft) => startTransition(() => push(next));

  /*
   * Enregistrement automatique en quittant un champ.
   *
   * Le propriétaire demande « enregistrement immédiat, sans bouton
   * enregistrer quand c'est possible ». Sur un brief, « immédiat » ne peut pas
   * vouloir dire « à chaque frappe » — on enverrait une phrase à moitié
   * écrite —, donc c'est à la **sortie du champ**, exactement comme le verdict
   * d'un client et la note d'équipe. `relatedTarget` garde le panneau : passer
   * d'un champ à l'autre ne déclenche rien tant qu'on reste dedans, et c'est
   * ce qui évite un envoi par tabulation.
   *
   * Le bouton reste, et ce n'est pas une contradiction : une réunion
   * s'interrompt, et quelqu'un doit pouvoir enregistrer sans avoir à cliquer
   * ailleurs pour perdre le focus.
   */
  const autosave = (event: FocusEvent<HTMLDivElement>) => {
    /*
     * Pas de garde sur l'enregistrement en cours : celui qui est parti porte
     * l'état d'avant la frappe qu'on vient de finir. Se taire ici laissait la
     * dernière saisie dans le brouillon seul, où un changement de dossier la
     * perdait. La comparaison ci-dessous suffit à ne rien envoyer pour rien.
     */
    if (readOnly) return;
    /*
     * Le focus ne compte comme « resté dedans » que s'il passe à un autre
     * champ : un bouton — replier, changer d'étape, ouvrir le PDF — n'est pas
     * une saisie en cours, et s'y arrêter faisait perdre ce qui venait d'être
     * tapé pendant que la pastille affirmait le contraire.
     */
    const next = event.relatedTarget as HTMLElement | null;
    const staysInAField = next !== null
      && event.currentTarget.contains(next)
      && (next.tagName === "INPUT" || next.tagName === "TEXTAREA" || next.tagName === "SELECT");
    if (staysInAField) return;
    if (JSON.stringify(draft) === saved.current) return;
    save();
  };

  /** Ce qui est tapé et pas encore parti, enregistrement en cours ou non. */
  const differs = () => !readOnly && JSON.stringify(draft) !== saved.current;

  /** Ce qui est tapé mais pas encore parti, pour le témoin et le bouton Replier. */
  const unsaved = () => differs() && !pending;

  /**
   * Enregistrer et attendre : pour le PDF, qui imprimerait sinon l'état d'avant.
   *
   * Volontairement **sans** la garde `pending`, contrairement au témoin : un
   * enregistrement déjà en vol porte l'état d'avant la dernière frappe. Avec la
   * garde, taper un hook pendant qu'une sauvegarde partait puis ouvrir le PDF
   * ne déclenchait rien du tout — le PDF sortait sans le hook, et le hook
   * restait dans le brouillon jusqu'au prochain départ de champ, c'est-à-dire
   * perdu au changement de dossier. C'est exactement ce que ce flush existe pour
   * empêcher.
   */
  const flush = async () => { if (differs()) await push(draft); };

  const gapsOf = (target: BriefStep) => completeness.missing.filter((gap) => gap.step === target).length;

  /*
   * L'arbre : une question à l'écran, et rien d'autre.
   *
   * Monté avec le même brouillon, le même enregistrement à la sortie du champ
   * et la même règle que le panneau — seule la mise en scène change. Le
   * `onBlur` reste ici, sur le conteneur : c'est lui qui enregistre, et le
   * descendre dans l'arbre l'aurait dédoublé.
   */
  if (flow === "arbre") {
    return (
      <div id={`brief-${budgetLineId}`} className="scroll-mt-24" onBlur={autosave}>
        <BriefTree
          draft={draft}
          context={context}
          material={material}
          completeness={completeness}
          repeats={repeats}
          readOnly={readOnly}
          pending={pending}
          feedback={feedback}
          budgetLineId={budgetLineId}
          patch={patch}
          save={save}
          flush={flush}
        />
      </div>
    );
  }

  if (!open) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="btn-secondary px-3 py-1.5 text-xs"
          onClick={() => setOpen(true)}
        >
          {completeness.complete ? "Revoir le brief" : exists ? "Reprendre le brief" : "Ouvrir le brief"}
        </button>
        <BriefStateBadge complete={completeness.complete} missing={completeness.missing.length}/>
        <span className="text-[11px] text-ink-faint">{briefProgressLabel(draft, expected)}</span>
        <PdfLink budgetLineId={budgetLineId}/>
      </div>
    );
  }

  return (
    /*
     * L'identifiant porte la ligne de budget, et non un `#brief` en dur : la
     * réunion monte un panneau par tournage, et deux `#brief` sur la même page
     * faisaient une ancre ambiguë — celle que le bloqueur de clôture suit.
     * `scroll-mt` laisse la barre du haut au-dessus du panneau visé.
     */
    <div
      id={`brief-${budgetLineId}`}
      className="scroll-mt-24 rounded-2xl border border-line bg-white"
      onBlur={autosave}
    >
      {/* Le compteur ne quitte pas l'écran : c'est lui qui pousse. */}
      <header className="border-b border-line px-4 py-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="eyebrow">Brief du tournage</p>
            <p className="mt-0.5 text-sm font-semibold">
              {briefProgressLabel(draft, expected)}
            </p>
            <p className="mt-0.5 max-w-xl text-[11px] leading-relaxed text-ink-soft">
              {briefPushLine(draft, expected)}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <BriefStateBadge complete={completeness.complete} missing={completeness.missing.length}/>
            <PdfLink budgetLineId={budgetLineId} beforeOpen={flush}/>
            {!defaultOpen && (
              <button
                type="button"
                className="text-[11px] text-ink-faint hover:underline"
                onClick={() => { if (unsaved()) save(); setOpen(false); }}
              >
                Replier
              </button>
            )}
          </div>
        </div>

        {/* Les étapes, et ce qui manque dans chacune. */}
        <nav className="mt-3 flex flex-wrap gap-1.5" aria-label="Étapes du brief">
          {BRIEF_STEPS.map((candidate, index) => {
            const gaps = gapsOf(candidate);
            return (
              <button
                key={candidate}
                type="button"
                aria-current={step === candidate}
                className={`badge transition-transform active:scale-95 ${
                  step === candidate
                    ? "bg-ink text-white"
                    : SIGNAL_SCALE[gaps > 0 ? "alert" : "ok"].badge
                }`}
                onClick={() => setStep(candidate)}
              >
                {index + 1}. {BRIEF_STEP_LABELS[candidate]}
                {gaps > 0 && <span className="ml-1 font-normal">· {gaps}</span>}
              </button>
            );
          })}
        </nav>
      </header>

      <div className="space-y-4 px-4 py-4">
        {step === "lieu" && (
          <StepLieu draft={draft} context={context} patch={patch} readOnly={readOnly}/>
        )}
        {step === "contraintes" && (
          <StepContraintes draft={draft} patch={patch} readOnly={readOnly}/>
        )}
        {step === "livrables" && (
          <StepLivrables
            draft={draft}
            context={context}
            material={material}
            patch={patch}
            readOnly={readOnly}
          />
        )}
        {step === "themes" && (
          <StepThemes
            draft={draft}
            context={context}
            material={material}
            expected={expected}
            repeats={repeats}
            patch={patch}
            readOnly={readOnly}
          />
        )}

        {/* Ce qui manque, dit ici aussi : la liste du haut n'est qu'un compte. */}
        {completeness.missing.filter((gap) => gap.step === step).length > 0 && (
          <ul className="space-y-1 rounded-xl border border-state-changes/40 bg-state-changes/5 px-3 py-2.5">
            {completeness.missing
              .filter((gap) => gap.step === step)
              .map((gap) => (
                <li key={gap.reason} className="text-[11px] leading-relaxed text-state-changes-ink">{gap.reason}</li>
              ))}
          </ul>
        )}
      </div>

      <footer className="flex flex-wrap items-center gap-3 border-t border-line px-4 py-3">
        {!readOnly && (
          <button type="button" className="btn-primary px-3 py-1.5 text-xs" disabled={pending} onClick={() => save()}>
            {pending ? "Enregistrement…" : "Enregistrer le brief"}
          </button>
        )}
        {stepAfter(step) && (
          <button
            type="button"
            className="text-xs font-semibold text-[#0759e6] hover:underline"
            disabled={pending}
            onClick={() => {
              const next = stepAfter(step)!;
              // On enregistre en passant à l'étape suivante : une réunion
              // s'interrompt, et une saisie perdue ne se ressaisit pas.
              if (!readOnly) save();
              setStep(next);
            }}
          >
            {BRIEF_STEP_LABELS[stepAfter(step)!]} →
          </button>
        )}
        {feedback?.message && (
          <span role="status" className={`text-[11px] ${feedback.ok ? "text-state-approved-ink" : "text-state-changes-ink"}`}>
            {feedback.message}
          </span>
        )}
        {!readOnly && (
          <label className="ml-auto flex items-center gap-1.5 text-[11px] text-ink-faint">
            Chemin
            <select
              className="field w-auto px-2 py-1 text-[11px]"
              value={draft.family}
              onChange={(event) => patch({ family: event.target.value as BriefFamily })}
            >
              {BRIEF_FAMILIES.map((family) => (
                <option key={family} value={family}>{BRIEF_FAMILY_LABELS[family]}</option>
              ))}
            </select>
          </label>
        )}
      </footer>
    </div>
  );
}

function stepAfter(step: BriefStep): BriefStep | null {
  const index = BRIEF_STEPS.indexOf(step);
  return index >= 0 && index < BRIEF_STEPS.length - 1 ? BRIEF_STEPS[index + 1]! : null;
}

/**
 * L'état du brief, sur l'échelle de la maison.
 *
 * Trois niveaux et non deux : un brief qu'il reste à ouvrir en entier et un
 * brief à qui manque le téléphone ne demandent pas le même geste. Le mot et
 * l'icône accompagnent la couleur — la pastille bicolore d'avant disait son
 * état par la seule teinte.
 */
export function BriefStateBadge({ complete, missing }: { complete: boolean; missing: number }) {
  const level = complete ? "ok" : missing > 3 ? "alert" : "watch";
  const style = SIGNAL_SCALE[level];
  return (
    <span className={`badge gap-1 ${style.badge}`}>
      <Icon name={style.icon} className="h-3 w-3"/>
      {complete ? "Brief complet" : `${missing} point${missing > 1 ? "s" : ""} à remplir`}
    </span>
  );
}

/**
 * Le PDF du cadreur, au même endroit dans les deux écrans.
 *
 * Il attend l'enregistrement : la requête part sinon en même temps que
 * l'action serveur et imprime l'état d'avant — un brief complet à l'écran, un
 * PDF qui annonce ce qui manque.
 */
function PdfLink({ budgetLineId, beforeOpen }: { budgetLineId: string; beforeOpen?: () => Promise<void> | void }) {
  const [opening, setOpening] = useState(false);
  const href = `/api/brief-shooting/${budgetLineId}`;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener"
      className="badge bg-canvas text-ink-soft hover:bg-ink hover:text-white"
      onClick={(event) => {
        if (!beforeOpen) return;
        event.preventDefault();
        setOpening(true);
        void Promise.resolve(beforeOpen()).finally(() => {
          setOpening(false);
          window.open(href, "_blank", "noopener");
        });
      }}
    >
      {opening ? "Enregistrement…" : "PDF du cadreur ↓"}
    </a>
  );
}

type Patch = (changes: Partial<ShootingBriefDraft>) => void;

// ---------------------------------------------------------------------------
// L'arbre : une question à l'écran, chacune ouvrant la suivante
// ---------------------------------------------------------------------------

/**
 * Les branches, dans l'ordre où la pensée les rencontre.
 *
 * Ce n'est pas l'ordre d'un formulaire : c'est celui que le propriétaire a
 * dicté. Ce qu'on ramène d'abord — sans quoi rien d'autre n'a de sens —, puis
 * combien, puis ce qu'on raconte, et seulement ensuite où l'on va et ce qui
 * contraint. « Le reste du brief garde sa place, mais après. »
 *
 * Les branches des thèmes n'apparaissent que si la série est demandée : une
 * question sur les photos dans un tournage vidéo seule serait exactement
 * l'information superflue qu'on retire.
 */
const TREE_BRANCHES = ["produire", "quantites", "themes_photo", "themes_video", "terrain"] as const;
type TreeBranch = (typeof TREE_BRANCHES)[number];

/** Le titre court d'une branche, lu dans le fil réduit. Aucun jargon, aucun numéro. */
const BRANCH_TITLES: Record<TreeBranch, string> = {
  produire: "Ce qu’on ramène",
  quantites: "Combien",
  themes_photo: "Les photos",
  themes_video: "Les vidéos",
  terrain: "Sur place",
};

/**
 * Une question : un titre lisible du fond de la salle, une phrase, la réponse.
 *
 * Les tailles montent parce que c'est projeté sur un mur, et le bloc reste
 * utilisable au pouce sur un téléphone — une seule colonne, des cibles larges.
 */
function Question({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-4">
      <div>
        <h3 className="text-xl font-semibold leading-tight sm:text-2xl">{title}</h3>
        {hint && <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-ink-soft sm:text-base">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

/**
 * Une cible franche : « trois choix francs et larges, pas une case à cocher
 * perdue ».
 *
 * L'état choisi se dit par le mot et par la coche, pas par la seule couleur —
 * c'est la règle de la maison, et c'est aussi ce qui tient sur un
 * vidéoprojecteur délavé.
 */
function BigChoice({
  label,
  hint,
  chosen,
  disabled,
  onClick,
}: {
  label: string;
  hint?: string;
  chosen: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={chosen}
      disabled={disabled}
      onClick={onClick}
      className={`flex min-h-[4.5rem] flex-1 flex-col justify-center gap-1 rounded-2xl border-2 px-5 py-4 text-left transition-transform active:scale-[.98] disabled:opacity-60 ${
        chosen
          ? "border-ink bg-ink text-white"
          : "border-line bg-white text-ink hover:border-ink/40"
      }`}
    >
      <span className="flex items-center gap-2 text-base font-semibold sm:text-lg">
        {chosen && <Icon name="check" className="h-4 w-4 shrink-0"/>}
        {label}
      </span>
      {hint && (
        <span className={`text-xs leading-relaxed sm:text-sm ${chosen ? "text-white/70" : "text-ink-faint"}`}>
          {hint}
        </span>
      )}
    </button>
  );
}

/**
 * Une quantité à produire : **la proposition d'abord, et elle se corrige d'un
 * geste**.
 *
 * Le propriétaire a demandé qu'on propose le bon nombre et qu'on puisse le
 * corriger « sans se battre » : d'où les deux pas de ±1 — larges, atteignables
 * au pouce —, le curseur pour aller vite, et le nombre saisissable pour viser
 * juste. Les trois écrivent la même valeur.
 *
 * La ligne du dessous dit **d'où vient le nombre**. C'est ce qui distingue une
 * proposition d'une affirmation : « 4 vidéos par mois, prochain tournage dans
 * 4 semaines, +20 % de sécurité → 5 » se discute, « 5 » ne se discute pas.
 */
function QuantityDial({
  label,
  suggestion,
  value,
  sliderMax,
  max,
  disabled,
  onChange,
}: {
  label: string;
  suggestion: BriefQuantitySuggestion;
  value: number | null;
  sliderMax: number;
  max: number;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  const id = `qty-${useId()}`;
  const current = value ?? suggestion.value;
  const step = (delta: number) => onChange(Math.max(0, Math.min(max, current + delta)));

  return (
    <div className="rounded-2xl border border-line bg-white px-4 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="text-base font-semibold sm:text-lg" htmlFor={id}>{label}</label>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="grid h-11 w-11 place-items-center rounded-xl border border-line text-xl text-ink-soft transition-transform active:scale-95 disabled:opacity-40"
            aria-label={`Un ${label.toLocaleLowerCase("fr")} de moins`}
            disabled={disabled || current <= 0}
            onClick={() => step(-1)}
          >−</button>
          <input
            id={id}
            type="number"
            min={0}
            max={max}
            className="field w-20 shrink-0 px-2 py-2 text-center text-lg font-semibold"
            disabled={disabled}
            value={current}
            onChange={(event) => onChange(Math.max(0, Math.min(max, Number(event.target.value) || 0)))}
          />
          <button
            type="button"
            className="grid h-11 w-11 place-items-center rounded-xl border border-line text-xl text-ink-soft transition-transform active:scale-95 disabled:opacity-40"
            aria-label={`Un ${label.toLocaleLowerCase("fr")} de plus`}
            disabled={disabled || current >= max}
            onClick={() => step(1)}
          >+</button>
        </div>
      </div>
      <input
        type="range"
        min={0}
        max={sliderMax}
        step={1}
        aria-label={`${label}, au curseur`}
        className="mt-3 h-6 w-full accent-accent"
        disabled={disabled}
        value={Math.min(current, sliderMax)}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <p className={`mt-1 text-xs leading-relaxed ${suggestion.known ? "text-ink-soft" : SIGNAL_SCALE.watch.text}`}>
        {!suggestion.known && <Icon name={SIGNAL_SCALE.watch.icon} className="mr-1 inline h-3 w-3 align-[-2px]"/>}
        {suggestion.explanation}
      </p>
    </div>
  );
}

/** Une branche déjà répondue, réduite à une ligne qu'on peut rouvrir. */
function BranchRecap({
  title,
  answer,
  left,
  onOpen,
}: {
  title: string;
  answer: string;
  left: number;
  onOpen: () => void;
}) {
  const style = SIGNAL_SCALE[left > 0 ? "alert" : "ok"];
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full items-center gap-3 rounded-xl border border-line bg-white px-4 py-2.5 text-left transition-colors hover:border-ink/30"
    >
      <Icon name={style.icon} className={`h-4 w-4 shrink-0 ${style.text}`}/>
      <span className="w-28 shrink-0 text-xs font-semibold text-ink-soft sm:text-sm">{title}</span>
      <span className="min-w-0 flex-1 truncate text-sm sm:text-base">{answer}</span>
      <span className="shrink-0 text-xs text-ink-faint">Revoir</span>
    </button>
  );
}

/**
 * L'arbre du brief.
 *
 * Il ne tranche rien : la période couverte, les quantités proposées, le compte
 * de thèmes attendu par série et ce qui manque viennent tous de
 * `@/lib/domain/shooting-brief`. Cet écran pose les questions dans l'ordre et
 * écrit les réponses dans le même brouillon que le panneau par étapes.
 */
function BriefTree({
  draft,
  context,
  material,
  completeness,
  repeats,
  readOnly,
  pending,
  feedback,
  budgetLineId,
  patch,
  save,
  flush,
}: {
  draft: ShootingBriefDraft;
  context: ShootingBriefContext;
  material: ShootingBriefEditorProps["material"];
  completeness: BriefCompleteness;
  repeats: string[];
  readOnly: boolean;
  pending: boolean;
  feedback: { ok: boolean; message?: string } | null;
  budgetLineId: string;
  patch: Patch;
  save: (next?: ShootingBriefDraft) => void;
  flush: () => Promise<void>;
}) {
  const plan = useMemo(() => briefQuantityPlan(context), [context]);
  const media = briefMediaOf(draft);
  const photos = draft.photosExpected ?? 0;
  const videos = draft.videosExpected ?? 0;
  const photoScope = briefThemeScope(draft, "photo");
  const videoScope = briefThemeScope(draft, "video");
  const expected = expectedThemesBySeries(draft, context);
  const filled = { photo: filledThemesOf(draft, "photo"), video: filledThemesOf(draft, "video") };

  const applicable = TREE_BRANCHES.filter((candidate) =>
    candidate === "themes_photo" ? photos > 0 : candidate === "themes_video" ? videos > 0 : true,
  );

  /** Ce qui reste à répondre, branche par branche. Le fil s'en sert, et le bouton aussi. */
  const left: Record<TreeBranch, number> = {
    produire: media === null ? 1 : 0,
    quantites: (draft.photosExpected === null ? 1 : 0) + (draft.videosExpected === null ? 1 : 0),
    themes_photo: photos === 0 ? 0 : photoScope === null ? 1 : Math.max(0, expected.photo - filled.photo),
    themes_video: videos === 0 ? 0 : Math.max(0, expected.video - filled.video),
    terrain: completeness.missing.filter(
      (gap) => gap.step === "lieu" || gap.step === "contraintes" || gap.field === "deliveryOn",
    ).length,
  };

  // On ouvre sur la première branche qui attend une réponse, et une seule fois :
  // ensuite c'est la personne qui mène, et un recalcul lui reprendrait la main.
  const [opened, setOpened] = useState<TreeBranch>(() => applicable.find((entry) => left[entry] > 0) ?? "produire");
  const branch = applicable.includes(opened) ? opened : applicable[0]!;
  const position = applicable.indexOf(branch);
  const nextBranch = position < applicable.length - 1 ? applicable[position + 1]! : null;

  const themeId = () => nextThemeId();

  /** Ce qu'il faut produire : les deux comptes partent de la proposition. */
  const chooseMedia = (choice: BriefMedia) => {
    if (readOnly) return;
    const next: ShootingBriefDraft = { ...draft, ...quantitiesForMedia(choice, plan) };
    patch(quantitiesForMedia(choice, plan));
    save(next);
    setOpened("quantites");
  };

  /** La portée d'une série : un thème pour tout, ou un par unité. */
  const chooseScope = (series: "photo" | "video", scope: ThemeScope) => {
    if (readOnly) return;
    const others = draft.themes.filter((theme) => (series === "photo" ? theme.media !== "photo" : theme.media === "photo"));
    const mine = briefThemesOf(draft, series);
    const room = Math.max(0, BRIEF_LIMITS.themes - others.length);

    let themes: ShootingBriefTheme[];
    if (scope === "global") {
      /*
       * Rien n'est jeté. Le premier thème écrit devient le thème de la série ;
       * les suivants restent dans le brief, visibles et supprimables un par un.
       *
       * La version d'avant les remplaçait par un tableau d'un seul élément :
       * cinq sujets avec leurs hooks disparaissaient sur un clic, sans
       * avertissement et sans retour arrière — y compris quand le clic était une
       * hésitation. On ne supprime pas le travail de quelqu'un à sa place ;
       * c'est la règle que `filledThemeCount` énonce déjà.
       */
      const first = mine.find((theme) => theme.title.trim().length > 0) ?? mine[0];
      const rest = mine.filter((theme) => theme.id !== first?.id);
      themes = [
        { ...(first ?? emptyTheme(themeId())), media: series, global: true },
        ...rest.map((theme) => ({ ...theme, media: series, global: false })),
      ];
    } else {
      const wanted = Math.min(series === "photo" ? photos : videos, room);
      const kept = mine
        .filter((theme) => theme.title.trim().length > 0)
        .map((theme) => ({ ...theme, media: series, global: false }));
      themes = [...kept];
      while (themes.length < Math.max(1, wanted)) {
        themes.push(emptyTheme(themeId(), { media: series, global: false }));
      }
    }

    const merged = series === "photo" ? [...others, ...themes] : [...themes, ...others];
    const next = merged.slice(0, BRIEF_LIMITS.themes);
    /*
     * La réponse part tout de suite, comme pour « ce qu'on ramène ».
     *
     * Rangée seulement dans le brouillon, elle attendait le prochain départ de
     * champ : passer au tournage suivant puis revenir rouvrait la question avec
     * les deux boutons décochés, en pleine réunion.
     */
    patch({ themes: next });
    save({ ...draft, themes: next });
  };

  const setThemes = (themes: ShootingBriefTheme[]) => patch({ themes });
  const update = (id: string, changes: Partial<ShootingBriefTheme>) =>
    setThemes(draft.themes.map((theme) => (theme.id === id ? { ...theme, ...changes } : theme)));
  const remove = (id: string) => setThemes(draft.themes.filter((theme) => theme.id !== id));
  const moveTheme = (id: string, delta: number) => {
    const index = draft.themes.findIndex((theme) => theme.id === id);
    const target = index + delta;
    if (index < 0 || target < 0 || target >= draft.themes.length) return;
    const next = [...draft.themes];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved!);
    setThemes(next);
  };
  const addTheme = (overrides: Partial<ShootingBriefTheme>) => {
    if (draft.themes.length >= BRIEF_LIMITS.themes) return;
    setThemes([...draft.themes, emptyTheme(themeId(), overrides)]);
  };

  /** La réponse déjà donnée, en une ligne, pour le fil réduit du haut. */
  const answerOf = (entry: TreeBranch): string => {
    if (entry === "produire") return media === null ? "à dire" : BRIEF_MEDIA_LABELS[media];
    if (entry === "quantites") {
      const parts: string[] = [];
      if (photos > 0) parts.push(`${photos} photo${photos > 1 ? "s" : ""}`);
      if (videos > 0) parts.push(`${videos} vidéo${videos > 1 ? "s" : ""}`);
      return parts.length > 0 ? parts.join(" · ") : "à dire";
    }
    if (entry === "themes_photo") {
      if (photoScope === null) return "à dire";
      return photoScope === "global"
        ? filled.photo > 0 ? "un thème pour toute la série" : "thème de la série à écrire"
        : `${filled.photo} sur ${expected.photo} écrits`;
    }
    if (entry === "themes_video") {
      const unit = BRIEF_UNITS[draft.family];
      return `${filled.video} ${unit.written} sur ${expected.video}`;
    }
    const time = (draft.arrivalTime ?? "").trim();
    const address = (draft.address ?? "").trim();
    return [time, address].filter(Boolean).join(" · ") || "à remplir";
  };

  const seriesThemes = (series: "photo" | "video") => briefThemesOf(draft, series);

  return (
    <div className="space-y-5">
      {/* Le fil réduit : ce qui est déjà répondu, une ligne chacun, rouvrable. */}
      {applicable.slice(0, position).length > 0 && (
        <div className="space-y-1.5">
          {applicable.slice(0, position).map((entry) => (
            <BranchRecap
              key={entry}
              title={BRANCH_TITLES[entry]}
              answer={answerOf(entry)}
              left={left[entry]}
              onOpen={() => setOpened(entry)}
            />
          ))}
        </div>
      )}

      <div className="rounded-2xl border border-line bg-white px-4 py-5 sm:px-6 sm:py-6">
        {branch === "produire" && (
          <Question
            title="Qu’est-ce qu’on ramène de ce tournage ?"
            hint="Tout le reste en découle : les quantités, les thèmes, et ce que le cadreur lira sur sa feuille."
          >
            <div className="flex flex-col gap-2.5 sm:flex-row" role="radiogroup" aria-label="Ce qu’il faut produire">
              {BRIEF_MEDIA.map((choice) => (
                <BigChoice
                  key={choice}
                  label={BRIEF_MEDIA_LABELS[choice]}
                  hint={BRIEF_MEDIA_HINTS[choice]}
                  chosen={media === choice}
                  disabled={readOnly}
                  onClick={() => chooseMedia(choice)}
                />
              ))}
            </div>
          </Question>
        )}

        {branch === "quantites" && (
          <Question
            title="Combien faut-il en produire ?"
            hint="De quoi tenir jusqu’au prochain tournage. Le nombre proposé se corrige : c’est vous qui connaissez le client."
          >
            <div className="space-y-3">
              {photos > 0 || draft.photosExpected !== null ? (
                mediaWantsPhotos(media ?? "photo_video") && (
                  <QuantityDial
                    label="Photos"
                    suggestion={plan.photos}
                    value={draft.photosExpected}
                    sliderMax={Math.max(20, plan.photos.value * 2)}
                    max={BRIEF_LIMITS.photos}
                    disabled={readOnly}
                    onChange={(value) => patch({ photosExpected: value })}
                  />
                )
              ) : null}
              {mediaWantsVideos(media ?? "photo_video") && (
                <QuantityDial
                  label="Vidéos"
                  suggestion={plan.videos}
                  value={draft.videosExpected}
                  sliderMax={Math.max(10, plan.videos.value * 2)}
                  max={BRIEF_LIMITS.videos}
                  disabled={readOnly}
                  onChange={(value) => patch({ videosExpected: value })}
                />
              )}
            </div>
          </Question>
        )}

        {branch === "themes_photo" && (
          <Question
            title={`Les ${photos} photo${photos > 1 ? "s" : ""} : un seul thème, ou un par photo ?`}
            hint="Un thème pour toute la série tient quand les photos racontent la même chose. Sinon, on les dit une par une."
          >
            <div className="space-y-4">
              <div className="flex flex-col gap-2.5 sm:flex-row" role="radiogroup" aria-label="Portée du thème des photos">
                <BigChoice
                  label="Un thème pour toute la série"
                  hint="Une seule ligne à écrire."
                  chosen={photoScope === "global"}
                  disabled={readOnly}
                  onClick={() => chooseScope("photo", "global")}
                />
                <BigChoice
                  label="Un thème par photo"
                  hint={`${photos} ligne${photos > 1 ? "s" : ""} à écrire.`}
                  chosen={photoScope === "unitaire"}
                  disabled={readOnly}
                  onClick={() => chooseScope("photo", "unitaire")}
                />
              </div>

              {photoScope !== null && (
                <>
                  <Material material={material} onUse={(title) => !readOnly && addTheme({ title, media: "photo" })} readOnly={readOnly}/>
                  <ol className="space-y-2">
                    {seriesThemes("photo").map((theme, index) => (
                      <ThemeCard
                        key={theme.id}
                        theme={theme}
                        position={index + 1}
                        unitLabel="Photo"
                        family={draft.family}
                        readOnly={readOnly}
                        onChange={(changes) => update(theme.id, changes)}
                        onMove={(delta) => moveTheme(theme.id, delta)}
                        onRemove={() => remove(theme.id)}
                      />
                    ))}
                  </ol>
                  {!readOnly && photoScope === "unitaire" && (
                    <button
                      type="button"
                      className="btn-secondary px-3 py-2 text-sm"
                      disabled={draft.themes.length >= BRIEF_LIMITS.themes}
                      onClick={() => addTheme({ media: "photo" })}
                    >
                      Ajouter une photo
                    </button>
                  )}
                </>
              )}
            </div>
          </Question>
        )}

        {branch === "themes_video" && (
          <Question
            title={draft.family === "lieu_recit"
              ? "Qu’est-ce qu’on ramène comme plans ?"
              : `Les ${videos} vidéo${videos > 1 ? "s" : ""} : un seul thème, ou un par vidéo ?`}
            hint={BRIEF_FAMILY_PURPOSE[draft.family]}
          >
            <div className="space-y-4">
              {draft.family === "theme_hook" && (
                <div className="flex flex-col gap-2.5 sm:flex-row" role="radiogroup" aria-label="Portée du thème des vidéos">
                  <BigChoice
                    label="Un thème pour toute la série"
                    hint="Un seul sujet, un seul hook."
                    chosen={videoScope === "global"}
                    disabled={readOnly}
                    onClick={() => chooseScope("video", "global")}
                  />
                  <BigChoice
                    label="Un thème par vidéo"
                    hint={`${videos} sujet${videos > 1 ? "s" : ""}, chacun avec son hook dit en entier.`}
                    chosen={videoScope === "unitaire"}
                    disabled={readOnly}
                    onClick={() => chooseScope("video", "unitaire")}
                  />
                </div>
              )}

              {draft.family === "lieu_recit" && !readOnly && (
                <PlanPicker
                  presets={shotPresetsFor(context.clientType)}
                  chosen={new Set(seriesThemes("video").map((theme) => theme.title.trim().toLocaleLowerCase("fr")))}
                  onToggle={(preset, already) => {
                    if (already) {
                      const match = seriesThemes("video").find(
                        (theme) => theme.title.trim().toLocaleLowerCase("fr") === preset.label.toLocaleLowerCase("fr"),
                      );
                      if (match) remove(match.id);
                      return;
                    }
                    addTheme({ title: preset.label, media: "video" });
                  }}
                />
              )}

              {repeats.length > 0 && (
                <p className="rounded-xl border border-[#f0c47a] bg-[#fff8ec] px-3 py-2 text-xs leading-relaxed text-[#8a5300]">
                  Déjà tourné chez ce client : {repeats.join(", ")}. Ce n’est pas interdit — mais si c’est
                  involontaire, changez d’angle plutôt que de titre.
                </p>
              )}

              {(videoScope !== null || draft.family === "lieu_recit") && (
                <>
                  <Material material={material} onUse={(title) => !readOnly && addTheme({ title, media: "video" })} readOnly={readOnly}/>
                  <ol className="space-y-2">
                    {seriesThemes("video").map((theme, index) => (
                      <ThemeCard
                        key={theme.id}
                        theme={theme}
                        position={index + 1}
                        unitLabel={BRIEF_UNITS[draft.family].one}
                        family={draft.family}
                        readOnly={readOnly}
                        onChange={(changes) => update(theme.id, changes)}
                        onMove={(delta) => moveTheme(theme.id, delta)}
                        onRemove={() => remove(theme.id)}
                      />
                    ))}
                  </ol>
                  {!readOnly && videoScope !== "global" && (
                    <button
                      type="button"
                      className="btn-secondary px-3 py-2 text-sm"
                      disabled={draft.themes.length >= BRIEF_LIMITS.themes}
                      onClick={() => addTheme({ media: "video" })}
                    >
                      Ajouter un {BRIEF_UNITS[draft.family].one}
                    </button>
                  )}
                </>
              )}
            </div>
          </Question>
        )}

        {branch === "terrain" && (
          <Question
            title="Où, quand, avec qui"
            hint="Écrit pour quelqu’un qui n’y est jamais allé : c’est souvent le cas, et c’est toujours le cas d’un prestataire."
          >
            <div className="space-y-5">
              <StepLieu draft={draft} context={context} patch={patch} readOnly={readOnly}/>
              <Field label="Livraison attendue" hint="Ce qu’on a promis au client.">
                <input
                  type="date"
                  className="field"
                  disabled={readOnly}
                  value={draft.deliveryOn ?? ""}
                  onChange={(event) => patch({ deliveryOn: event.target.value || null })}
                />
              </Field>
              <StepContraintes draft={draft} patch={patch} readOnly={readOnly}/>
              <Field label="Notes libres" hint="Ce qui ne rentre dans aucune case, et que le cadreur doit savoir.">
                <textarea
                  rows={2}
                  className="field text-sm"
                  maxLength={BRIEF_LIMITS.notes}
                  disabled={readOnly}
                  placeholder="Le patron parle vite : prévoir deux prises. Chien dans le local, il aboie à l’arrivée."
                  value={draft.notes ?? ""}
                  onChange={(event) => patch({ notes: event.target.value || null })}
                />
              </Field>
            </div>
          </Question>
        )}

        {/* Ce qui manque à cette question, et rien de ce qui manque ailleurs. */}
        {left[branch] > 0 && branch !== "produire" && (
          <ul className="mt-4 space-y-1 rounded-xl border border-state-changes/40 bg-state-changes/5 px-3 py-2.5">
            {completeness.missing
              .filter((gap) => (branch === "terrain"
                ? gap.step === "lieu" || gap.step === "contraintes" || gap.field === "deliveryOn"
                : branch === "quantites"
                  ? gap.field === "photosExpected" || gap.field === "videosExpected"
                  /*
                   * La série de la question, et pas l'autre : un motif sans
                   * série (le compte total) vaut pour les deux branches, un
                   * motif marqué « photo » n'a rien à faire sous la question
                   * des vidéos — on ne peut pas le traiter là où il s'affiche.
                   */
                  : gap.step === "themes"
                    && (gap.series === undefined
                      || gap.series === (branch === "themes_photo" ? "photo" : "video"))))
              .slice(0, 3)
              .map((gap) => (
                <li key={gap.reason} className="text-xs leading-relaxed text-state-changes-ink">{gap.reason}</li>
              ))}
          </ul>
        )}
      </div>

      {/* Les branches à venir : le chemin se voit, sans rien dire de plus. */}
      {applicable.slice(position + 1).length > 0 && (
        <ul className="flex flex-wrap gap-2 px-1">
          {applicable.slice(position + 1).map((entry) => (
            <li key={entry} className="badge bg-canvas text-ink-faint">{BRANCH_TITLES[entry]}</li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-3">
        {nextBranch && (
          <button
            type="button"
            className="btn-primary px-5 py-3 text-base"
            disabled={pending || (branch === "produire" && media === null)}
            onClick={() => {
              if (!readOnly) save();
              setOpened(nextBranch);
            }}
          >
            {BRANCH_TITLES[nextBranch]} →
          </button>
        )}
        {!readOnly && !nextBranch && (
          <button type="button" className="btn-primary px-5 py-3 text-base" disabled={pending} onClick={() => save()}>
            {pending ? "Enregistrement…" : "Enregistrer le brief"}
          </button>
        )}
        <BriefStateBadge complete={completeness.complete} missing={completeness.missing.length}/>
        <PdfLink budgetLineId={budgetLineId} beforeOpen={flush}/>
        {feedback?.message && (
          <span role="status" className={`text-xs ${feedback.ok ? "text-state-approved-ink" : "text-state-changes-ink"}`}>
            {feedback.message}
          </span>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Étape 1 — où, quand, avec qui
// ---------------------------------------------------------------------------

function StepLieu({
  draft,
  context,
  patch,
  readOnly,
}: {
  draft: ShootingBriefDraft;
  context: ShootingBriefContext;
  patch: Patch;
  readOnly: boolean;
}) {
  return (
    <div className="space-y-3">
      <p className="text-[11px] leading-relaxed text-ink-soft">
        Écrit pour quelqu’un qui n’y est jamais allé : c’est souvent le cas, et c’est toujours le
        cas d’un prestataire.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Heure d’arrivée sur place" hint="Avant le rendez-vous client : installation comprise.">
          <input
            type="time"
            className="field"
            disabled={readOnly}
            value={draft.arrivalTime ?? ""}
            onChange={(event) => patch({ arrivalTime: event.target.value || null })}
          />
        </Field>
        <Field label="Interlocuteur sur place" hint="Celui qui ouvre la porte, pas le signataire du contrat.">
          <input
            className="field"
            maxLength={BRIEF_LIMITS.contactName}
            disabled={readOnly}
            placeholder="Ex. Karim, responsable de salle"
            value={draft.contactName ?? ""}
            onChange={(event) => patch({ contactName: event.target.value || null })}
          />
        </Field>
        <Field label="Téléphone de l’interlocuteur" hint="Sur place, c’est le seul recours.">
          <input
            className="field"
            inputMode="tel"
            maxLength={BRIEF_LIMITS.contactPhone}
            disabled={readOnly}
            placeholder="06 …"
            value={draft.contactPhone ?? ""}
            onChange={(event) => patch({ contactPhone: event.target.value || null })}
          />
        </Field>
        <Field label="Adresse complète" hint={context.place ? `Lieu déjà noté sur la fiche : ${context.place}` : "Numéro, rue, commune."}>
          <input
            className="field"
            maxLength={BRIEF_LIMITS.address}
            disabled={readOnly}
            placeholder="12 rue des Carmes, 82000 Montauban"
            value={draft.address ?? ""}
            onChange={(event) => patch({ address: event.target.value || null })}
          />
        </Field>
        <div className="sm:col-span-2">
          <Field label="Comment on entre" hint="Parking, étage, code, interphone, livraisons par l’arrière.">
            <textarea
              rows={2}
              className="field text-xs"
              maxLength={BRIEF_LIMITS.accessNotes}
              disabled={readOnly}
              placeholder="Parking gratuit derrière, porte de service à gauche, code 4512A, deuxième étage sans ascenseur."
              value={draft.accessNotes ?? ""}
              onChange={(event) => patch({ accessNotes: event.target.value || null })}
            />
          </Field>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Étape 2 — ce qui contraint
// ---------------------------------------------------------------------------

function StepContraintes({
  draft,
  patch,
  readOnly,
}: {
  draft: ShootingBriefDraft;
  patch: Patch;
  readOnly: boolean;
}) {
  return (
    <div className="space-y-3">
      <Field
        label="Contraintes sur place"
        hint="Horaires de service, zones interdites, bruit, et surtout : les personnes qu’on ne filme pas. « Aucune » est une réponse — mais elle doit être écrite."
      >
        <textarea
          rows={3}
          className="field text-xs"
          maxLength={BRIEF_LIMITS.constraints}
          disabled={readOnly}
          placeholder="Service de 12 h à 14 h : on ne tourne pas en salle pendant. Cuisine accessible avant 11 h 30. Le second ne veut pas apparaître."
          value={draft.constraints ?? ""}
          onChange={(event) => patch({ constraints: event.target.value || null })}
        />
      </Field>
      <Field label="Ce que le client veut éviter" hint="Un angle, un produit, un concurrent visible, une partie du local en travaux.">
        <textarea
          rows={2}
          className="field text-xs"
          maxLength={BRIEF_LIMITS.avoid}
          disabled={readOnly}
          placeholder="Ne pas montrer la terrasse tant que le store n’est pas remplacé."
          value={draft.avoid ?? ""}
          onChange={(event) => patch({ avoid: event.target.value || null })}
        />
      </Field>
      <Field label="Matériel et logistique" hint="Trépied, lumière, micro-cravate, batteries, cartes, drone, autorisation.">
        <textarea
          rows={2}
          className="field text-xs"
          maxLength={BRIEF_LIMITS.gearNotes}
          disabled={readOnly}
          placeholder="Deux batteries suffisent, pas de prise en salle. Micro-cravate pour la prise de parole."
          value={draft.gearNotes ?? ""}
          onChange={(event) => patch({ gearNotes: event.target.value || null })}
        />
      </Field>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Étape 3 — ce qui doit sortir : c'est ici que le compte se décide
// ---------------------------------------------------------------------------

function StepLivrables({
  draft,
  context,
  material,
  patch,
  readOnly,
}: {
  draft: ShootingBriefDraft;
  context: ShootingBriefContext;
  material: ShootingBriefEditorProps["material"];
  patch: Patch;
  readOnly: boolean;
}) {
  const unit = BRIEF_UNITS[draft.family];
  const plan = briefQuantityPlan(context);
  const preview = expectedThemeCount({
    family: draft.family,
    videosExpected: draft.videosExpected,
    photosExpected: draft.photosExpected,
    suggestedVideos: plan.videos.value,
    videoScope: briefThemeScope(draft, "video"),
    photoScope: briefThemeScope(draft, "photo"),
  });

  return (
    <div className="space-y-3">
      <p className="rounded-xl bg-[#f8fbff] px-3 py-2 text-[11px] leading-relaxed text-[#0b5e9f]">
        <span className="font-semibold">Formule vendue :</span> {material.formulaLine}.
        {" "}C’est de là que part le compte attendu tant que rien n’est saisi ici.
      </p>
      {/*
        D'où viennent les quantités proposées : la même phrase que l'arbre, par
        la même règle. Deux formulations auraient laissé croire à deux calculs.
      */}
      <ul className="space-y-0.5 px-1 text-[11px] leading-relaxed text-ink-soft">
        <li>Photos : {plan.photos.explanation}</li>
        <li>Vidéos : {plan.videos.explanation}</li>
      </ul>
      <div className="grid gap-3 sm:grid-cols-3">
        <Counter
          label="Photos à livrer"
          hint="0 si le tournage est vidéo seule."
          max={BRIEF_LIMITS.photos}
          value={draft.photosExpected}
          disabled={readOnly}
          onChange={(value) => patch({ photosExpected: value })}
        />
        <Counter
          label="Vidéos à livrer"
          hint="C’est ce nombre qui fixe le compte de thèmes, en direct."
          max={BRIEF_LIMITS.videos}
          value={draft.videosExpected}
          disabled={readOnly}
          onChange={(value) => patch({ videosExpected: value })}
        />
        <Field label="Livraison attendue" hint="Ce qu’on a promis au client.">
          <input
            type="date"
            className="field"
            disabled={readOnly}
            value={draft.deliveryOn ?? ""}
            onChange={(event) => patch({ deliveryOn: event.target.value || null })}
          />
        </Field>
      </div>
      {/*
        Le compte attendu est calculé sur la saisie en cours, par la même règle
        que la question des thèmes : il n'y a donc rien à enregistrer pour le
        voir bouger.
        La phrase qui l'affirmait ne pouvait jamais s'afficher — `preview` et
        `expected` partaient du même brouillon — et laissait croire le
        contraire. Retirée.
      */}
      <p className="text-xs leading-relaxed text-ink-soft">
        Avec ces chiffres : <span className="font-semibold">{preview} {preview > 1 ? unit.many : unit.one}</span>{" "}
        {preview > 1 ? "attendus" : "attendu"} à l’étape suivante.
      </p>
      <Field label="Notes libres" hint="Ce qui ne rentre dans aucune case, et que le cadreur doit savoir.">
        <textarea
          rows={2}
          className="field text-xs"
          maxLength={BRIEF_LIMITS.notes}
          disabled={readOnly}
          placeholder="Le patron parle vite : prévoir deux prises. Chien dans le local, il aboie à l’arrivée."
          value={draft.notes ?? ""}
          onChange={(event) => patch({ notes: event.target.value || null })}
        />
      </Field>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Les thèmes. Le cœur du brief, et les deux chemins.
// ---------------------------------------------------------------------------

function StepThemes({
  draft,
  context,
  material,
  expected,
  repeats,
  patch,
  readOnly,
}: {
  draft: ShootingBriefDraft;
  context: ShootingBriefContext;
  material: ShootingBriefEditorProps["material"];
  expected: number;
  repeats: string[];
  patch: Patch;
  readOnly: boolean;
}) {
  const unit = BRIEF_UNITS[draft.family];
  const filled = filledThemeCount(draft);
  const presets = shotPresetsFor(context.clientType);
  const chosen = new Set(draft.themes.map((theme) => theme.title.trim().toLocaleLowerCase("fr")));

  const setThemes = (themes: ShootingBriefTheme[]) => patch({ themes });
  const update = (id: string, changes: Partial<ShootingBriefTheme>) =>
    setThemes(draft.themes.map((theme) => (theme.id === id ? { ...theme, ...changes } : theme)));
  const remove = (id: string) => setThemes(draft.themes.filter((theme) => theme.id !== id));
  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= draft.themes.length) return;
    const next = [...draft.themes];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved!);
    setThemes(next);
  };
  const add = (overrides: Partial<ShootingBriefTheme> = {}) =>
    setThemes([...draft.themes, emptyTheme(nextThemeId(), overrides)]);

  return (
    <div className="space-y-4">
      <p className="text-[11px] leading-relaxed text-ink-soft">{BRIEF_FAMILY_PURPOSE[draft.family]}</p>

      {/*
        La matière, avant la saisie et pas après : lire les envies du client
        une fois les thèmes écrits n'aurait servi à rien. C'est le même
        raisonnement que l'encart des envies à l'étape 2 de la réunion.
      */}
      <Material material={material} onUse={(title) => !readOnly && add({ title })} readOnly={readOnly}/>

      {repeats.length > 0 && (
        <p className="rounded-xl border border-[#f0c47a] bg-[#fff8ec] px-3 py-2 text-[11px] leading-relaxed text-[#8a5300]">
          Déjà tourné chez ce client : {repeats.join(", ")}. Ce n’est pas interdit — mais si c’est
          involontaire, changez d’angle plutôt que de titre.
        </p>
      )}

      {draft.family === "lieu_recit" && !readOnly && (
        <PlanPicker
          presets={presets}
          chosen={chosen}
          onToggle={(preset, already) => {
            if (already) {
              const match = draft.themes.find(
                (entry) => entry.title.trim().toLocaleLowerCase("fr") === preset.label.toLocaleLowerCase("fr"),
              );
              if (match) remove(match.id);
              return;
            }
            add({ title: preset.label, note: "", media: "video" });
          }}
        />
      )}

      <ol className="space-y-2">
        {draft.themes.map((theme, index) => (
          <ThemeCard
            key={theme.id}
            theme={theme}
            position={index + 1}
            unitLabel={unit.one}
            family={draft.family}
            readOnly={readOnly}
            onChange={(changes) => update(theme.id, changes)}
            onMove={(delta) => move(index, delta)}
            onRemove={() => remove(theme.id)}
          />
        ))}
      </ol>

      {!readOnly && (
        <div className="flex flex-wrap items-center gap-3">
          {/*
            Le plafond est celui de l'action serveur et de la règle : le dire
            ici évite un refus après coup, devant l'équipe.
          */}
          <button
            type="button"
            className="btn-secondary px-3 py-1.5 text-xs"
            disabled={draft.themes.length >= BRIEF_LIMITS.themes}
            onClick={() => add()}
          >
            {draft.themes.length >= BRIEF_LIMITS.themes
              ? `${BRIEF_LIMITS.themes} ${unit.many} au maximum`
              : `Ajouter un ${unit.one}`}
          </button>
          <span className="text-[11px] text-ink-faint">
            {filled} {unit.written} sur {expected} attendu{expected > 1 ? "s" : ""}.
            {filled < expected && ` Il en manque ${expected - filled}.`}
          </span>
        </div>
      )}
    </div>
  );
}

/**
 * Les plans d'un lieu, à cocher — **le même choix dans le panneau et l'arbre**.
 *
 * Une liste qu'on reconnaît se coche, une liste générique se saute : les
 * libellés viennent de la typologie du client (`shotPresetsFor`), et la consigne
 * de chaque plan se lit au survol plutôt que d'occuper la place en permanence.
 */
function PlanPicker({
  presets,
  chosen,
  onToggle,
}: {
  presets: ReturnType<typeof shotPresetsFor>;
  chosen: ReadonlySet<string>;
  onToggle: (preset: ReturnType<typeof shotPresetsFor>[number], already: boolean) => void;
}) {
  return (
    <div>
      <p className="label">Les plans à ramener — cochez, puis remettez dans l’ordre du tournage</p>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {presets.map((preset) => {
          const already = chosen.has(preset.label.toLocaleLowerCase("fr"));
          return (
            <button
              key={preset.key}
              type="button"
              title={preset.hint}
              aria-pressed={already}
              className={`badge transition-transform active:scale-95 ${
                already ? "bg-ink text-white" : "bg-canvas text-ink-soft hover:bg-[#eef3fb]"
              }`}
              onClick={() => onToggle(preset, already)}
            >
              {already ? "✓ " : "+ "}{preset.label}
            </button>
          );
        })}
      </div>
      <p className="mt-1 text-[10px] text-ink-faint">
        Survolez un plan pour lire ce qu’il faut en ramener.
      </p>
    </div>
  );
}

/**
 * La carte d'un thème — **un seul composant, trois usages**.
 *
 * Le panneau par étapes, la branche photo de l'arbre et sa branche vidéo
 * montent celle-ci. Les trois ne demandent pas la même chose : un plan coché
 * porte une consigne de tournage, une photo porte un sujet et éventuellement un
 * angle, une vidéo porte le hook dit en entier. C'est la règle qui tranche
 * (`isThemeFilled`), pas cet écran — il lit la série du thème et sa famille.
 *
 * Une photo ne reçoit jamais de champ « hook » : lui en présenter un ferait
 * écrire une phrase parlée en face d'une image fixe, c'est-à-dire n'importe
 * quoi pour pouvoir passer.
 */
function ThemeCard({
  theme,
  position,
  unitLabel,
  family,
  readOnly,
  onChange,
  onMove,
  onRemove,
}: {
  theme: ShootingBriefTheme;
  position: number;
  unitLabel: string;
  family: BriefFamily;
  readOnly: boolean;
  onChange: (changes: Partial<ShootingBriefTheme>) => void;
  onMove: (delta: number) => void;
  onRemove: () => void;
}) {
  const filled = isThemeFilled(theme, family);
  const style = SIGNAL_SCALE[filled ? "ok" : "watch"];
  const isPhoto = theme.media === "photo";
  const wantsHook = !isPhoto && family === "theme_hook";

  return (
    <li className="rounded-xl border border-line bg-canvas px-3 py-2.5">
      <div className="flex items-start justify-between gap-2">
        <span className={`badge gap-1 ${style.badge}`}>
          <Icon name={style.icon} className="h-3 w-3"/>
          {theme.global ? "Thème de la série" : `${unitLabel} ${position}`}
        </span>
        {!readOnly && (
          <div className="flex shrink-0 items-center gap-1 text-[11px] text-ink-faint">
            {!theme.global && (
              <>
                <button type="button" aria-label="Monter" className="px-1 hover:text-ink" onClick={() => onMove(-1)}>↑</button>
                <button type="button" aria-label="Descendre" className="px-1 hover:text-ink" onClick={() => onMove(1)}>↓</button>
              </>
            )}
            <button type="button" className="px-1 hover:text-state-changes-ink" onClick={onRemove}>Retirer</button>
          </div>
        )}
      </div>

      <div className="mt-2 space-y-2">
        <input
          className="field text-xs"
          maxLength={BRIEF_LIMITS.themeTitle}
          disabled={readOnly}
          placeholder={
            family === "lieu_recit" && !isPhoto
              ? "Le plan à ramener"
              : isPhoto
                ? theme.global ? "Le thème de toute la série photo" : "Le sujet de cette photo"
                : theme.global ? "Le thème de toute la série vidéo" : "Le sujet de cette vidéo"
          }
          value={theme.title}
          onChange={(event) => onChange({ title: event.target.value })}
        />

        {(wantsHook || isPhoto) && (
          <div className={wantsHook ? "grid gap-2 sm:grid-cols-2" : ""}>
            <div>
              <label className="label" htmlFor={`angle-${theme.id}`}>
                Angle{isPhoto && <span className="font-normal text-ink-faint"> (facultatif)</span>}
              </label>
              <select
                id={`angle-${theme.id}`}
                className="field text-xs"
                disabled={readOnly}
                value={THEME_ANGLES.some((angle) => angle.key === theme.angle) ? theme.angle : theme.angle ? "__libre" : ""}
                onChange={(event) => onChange({ angle: event.target.value === "__libre" ? theme.angle : event.target.value })}
              >
                <option value="">À choisir</option>
                {THEME_ANGLES.map((angle) => (
                  <option key={angle.key} value={angle.key}>{angle.label}</option>
                ))}
                {theme.angle && !THEME_ANGLES.some((angle) => angle.key === theme.angle) && (
                  <option value="__libre">{theme.angle}</option>
                )}
              </select>
            </div>
            {wantsHook && (
              <div>
                <label className="label" htmlFor={`promise-${theme.id}`}>Promesse</label>
                <input
                  id={`promise-${theme.id}`}
                  className="field text-xs"
                  maxLength={BRIEF_LIMITS.themePromise}
                  disabled={readOnly}
                  placeholder="Ce que celui qui regarde y gagne"
                  value={theme.promise}
                  onChange={(event) => onChange({ promise: event.target.value })}
                />
              </div>
            )}
          </div>
        )}

        {wantsHook && (
          <div>
            <label className="label" htmlFor={`hook-${theme.id}`}>
              Hook — la phrase, dite en entier
            </label>
            <textarea
              id={`hook-${theme.id}`}
              rows={2}
              className="field text-xs"
              maxLength={BRIEF_LIMITS.themeHook}
              disabled={readOnly}
              placeholder={themeAngle(theme.angle)?.hookExample ?? "Ex. Arrête de laver ta voiture en plein soleil. Je t’explique pourquoi."}
              value={theme.hook}
              onChange={(event) => onChange({ hook: event.target.value })}
            />
            {theme.hook.trim().length > 0 && theme.hook.trim().length < HOOK_MIN_LENGTH && (
              <p className="mt-0.5 text-[10px] text-state-changes-ink">
                Un hook se dit à voix haute : écrivez la phrase, pas l’intention.
              </p>
            )}
            {themeAngle(theme.angle) && (
              <p className="mt-0.5 text-[10px] text-ink-faint">{themeAngle(theme.angle)!.hint}</p>
            )}
          </div>
        )}

        {!wantsHook && (
          <input
            className="field text-xs"
            maxLength={BRIEF_LIMITS.themeNote}
            disabled={readOnly}
            placeholder={isPhoto
              ? "Consigne de prise de vue : cadre, lumière, ce qu’il faut obtenir"
              : "Consigne de tournage : ce qu’il faut obtenir de ce plan"}
            value={theme.note}
            onChange={(event) => onChange({ note: event.target.value })}
          />
        )}
      </div>
    </li>
  );
}

/**
 * La matière : ce que l'application sait déjà, cliquable.
 *
 * Un clic sur une envie ou un sujet ouvre un thème avec ce titre : le but est
 * qu'un thème parte d'une vraie demande du client plutôt que d'une case vide.
 */
function Material({
  material,
  onUse,
  readOnly,
}: {
  material: ShootingBriefEditorProps["material"];
  onUse: (title: string) => void;
  readOnly: boolean;
}) {
  const [shown, setShown] = useState(true);
  const empty = material.topics.length === 0
    && material.wishes.length === 0
    && material.previousThemes.length === 0
    && material.hashtags.length === 0;
  if (empty) return null;

  return (
    <section className="rounded-xl border border-[#bfd4ff] bg-[#f8fbff] px-3 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[10px] font-semibold uppercase tracking-[.12em] text-[#0b5e9f]">
          De quoi partir
        </p>
        <button type="button" className="text-[11px] text-[#0b5e9f] hover:underline" onClick={() => setShown(!shown)}>
          {shown ? "Masquer" : "Afficher"}
        </button>
      </div>

      {shown && (
        <div className="mt-2 space-y-2 text-[11px] leading-relaxed text-[#0b5e9f]">
          {material.wishes.length > 0 && (
            <div>
              <p className="font-semibold">Envies déposées par le client</p>
              <ul className="mt-0.5 space-y-0.5">
                {material.wishes.map((wish) => (
                  <li key={wish.id}>
                    {readOnly ? wish.description : (
                      <button type="button" className="text-left hover:underline" onClick={() => onUse(wish.description.slice(0, 120))}>
                        {wish.description}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {material.topics.length > 0 && (
            <div>
              <p className="font-semibold">Sujets des dernières fiches</p>
              <ul className="mt-0.5 flex flex-wrap gap-1.5">
                {material.topics.map((entry) => (
                  <li key={`${entry.isoWeek}-${entry.topic}`}>
                    {readOnly ? (
                      <span className="badge bg-white/70">S{entry.isoWeek} · {entry.topic}</span>
                    ) : (
                      <button
                        type="button"
                        className="badge bg-white/70 hover:bg-white"
                        onClick={() => onUse(entry.topic.slice(0, 120))}
                      >
                        S{entry.isoWeek} · {entry.topic}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {material.previousThemes.length > 0 && (
            <div>
              <p className="font-semibold">Déjà tourné chez ce client — à ne pas refaire</p>
              <p className="mt-0.5 text-[#4a7fb0]">{material.previousThemes.slice(0, 12).join(" · ")}</p>
            </div>
          )}
          {material.hashtags.length > 0 && (
            <div>
              <p className="font-semibold">Le vocabulaire du métier</p>
              <p className="mt-0.5 text-[#4a7fb0]">{material.hashtags.join(" ")}</p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * Un compte à livrer : **un curseur, et le nombre à côté**.
 *
 * Le propriétaire a demandé des curseurs pour ces deux compteurs, et il a
 * raison sur le geste : on les pousse en parlant, sans viser un champ de
 * saisie. Mais un curseur seul ne dit pas sa valeur de loin et se règle mal au
 * clavier pour atteindre 12 — le nombre reste donc saisissable à côté, et les
 * deux écrivent la même chose.
 *
 * Tant que rien n'est saisi, la valeur est nulle et non zéro : « zéro photo »
 * est une décision, « pas encore dit » n'en est pas une — et la règle de
 * complétude distingue les deux. Le curseur part donc de la gauche avec la
 * mention « à dire », et le premier geste pose une valeur.
 */
function Counter({
  label,
  hint,
  max,
  value,
  disabled,
  onChange,
}: {
  label: string;
  hint: string;
  max: number;
  value: number | null;
  disabled: boolean;
  onChange: (value: number | null) => void;
}) {
  const id = `count-${useId()}`;
  return (
    <div>
      <label className="label" htmlFor={id}>{label}</label>
      <div className="flex items-center gap-2">
        <input
          id={id}
          type="range"
          min={0}
          max={max}
          step={1}
          className="h-6 w-full accent-accent"
          disabled={disabled}
          value={value ?? 0}
          aria-valuetext={value === null ? "à dire" : String(value)}
          onChange={(event) => onChange(Number(event.target.value))}
        />
        <input
          type="number"
          min={0}
          max={max}
          aria-label={`${label}, en chiffres`}
          className="field w-16 shrink-0 px-2 py-1 text-center text-xs"
          disabled={disabled}
          value={value ?? ""}
          onChange={(event) => onChange(event.target.value === "" ? null : Number(event.target.value))}
        />
      </div>
      <p className="mt-0.5 text-[10px] leading-relaxed text-ink-faint">
        {value === null ? "À dire : rien n’est encore décidé. " : ""}{hint}
      </p>
    </div>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div>
      <p className="label">{label}</p>
      {children}
      {hint && <p className="mt-0.5 text-[10px] leading-relaxed text-ink-faint">{hint}</p>}
    </div>
  );
}
