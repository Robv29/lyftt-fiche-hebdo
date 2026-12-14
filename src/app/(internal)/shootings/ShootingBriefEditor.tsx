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
  BRIEF_STEPS,
  BRIEF_STEP_LABELS,
  BRIEF_UNITS,
  HOOK_MIN_LENGTH,
  THEME_ANGLES,
  briefProgressLabel,
  briefPushLine,
  emptyTheme,
  expectedThemeCount,
  filledThemeCount,
  isThemeFilled,
  repeatedThemes,
  shootingBriefComplete,
  shotPresetsFor,
  themeAngle,
  type BriefCompleteness,
  type BriefFamily,
  type BriefStep,
  type ShootingBriefContext,
  type ShootingBriefDraft,
  type ShootingBriefTheme,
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
  onSaved,
}: ShootingBriefEditorProps) {
  const router = useRouter();
  const [open, setOpen] = useState(defaultOpen);
  const [draft, setDraft] = useState<ShootingBriefDraft>(initial);
  const [step, setStep] = useState<BriefStep>("lieu");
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
    if (readOnly || pending) return;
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

  /** Ce qui est tapé mais pas encore parti. */
  const unsaved = () => !readOnly && !pending && JSON.stringify(draft) !== saved.current;

  /** Enregistrer et attendre : pour le PDF, qui imprimerait sinon l'état d'avant. */
  const flush = async () => { if (unsaved()) await push(draft); };

  const gapsOf = (target: BriefStep) => completeness.missing.filter((gap) => gap.step === target).length;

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
                <li key={gap.reason} className="text-[11px] leading-relaxed text-state-changes">{gap.reason}</li>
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
          <span role="status" className={`text-[11px] ${feedback.ok ? "text-state-approved" : "text-state-changes"}`}>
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
  const preview = expectedThemeCount({
    family: draft.family,
    videosExpected: draft.videosExpected,
    photosExpected: draft.photosExpected,
    monthlyVideos: context.monthlyVideos,
  });

  return (
    <div className="space-y-3">
      <p className="rounded-xl bg-[#f8fbff] px-3 py-2 text-[11px] leading-relaxed text-[#0b5e9f]">
        <span className="font-semibold">Formule vendue :</span> {material.formulaLine}.
        {" "}C’est de là que part le compte attendu tant que rien n’est saisi ici.
      </p>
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
        que l'étape 4 : il n'y a donc rien à enregistrer pour le voir bouger.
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
// Étape 4 — les thèmes. Le cœur, et les deux chemins.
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
                  onClick={() => {
                    if (already) {
                      const match = draft.themes.find(
                        (theme) => theme.title.trim().toLocaleLowerCase("fr") === preset.label.toLocaleLowerCase("fr"),
                      );
                      if (match) remove(match.id);
                      return;
                    }
                    add({ title: preset.label, note: "" });
                  }}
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
      )}

      <ol className="space-y-2">
        {draft.themes.map((theme, index) => (
          <li key={theme.id} className="rounded-xl border border-line bg-canvas px-3 py-2.5">
            <div className="flex items-start justify-between gap-2">
              <span className={`badge gap-1 ${SIGNAL_SCALE[isThemeFilled(theme, draft.family) ? "ok" : "watch"].badge}`}>
                <Icon
                  name={SIGNAL_SCALE[isThemeFilled(theme, draft.family) ? "ok" : "watch"].icon}
                  className="h-3 w-3"
                />
                {unit.one} {index + 1}
              </span>
              {!readOnly && (
                <div className="flex shrink-0 items-center gap-1 text-[11px] text-ink-faint">
                  <button type="button" aria-label="Monter" className="px-1 hover:text-ink" onClick={() => move(index, -1)}>↑</button>
                  <button type="button" aria-label="Descendre" className="px-1 hover:text-ink" onClick={() => move(index, 1)}>↓</button>
                  <button type="button" className="px-1 hover:text-state-changes" onClick={() => remove(theme.id)}>Retirer</button>
                </div>
              )}
            </div>

            <div className="mt-2 space-y-2">
              <input
                className="field text-xs"
                maxLength={BRIEF_LIMITS.themeTitle}
                disabled={readOnly}
                placeholder={draft.family === "lieu_recit" ? "Le plan à ramener" : "Le sujet de cette vidéo"}
                value={theme.title}
                onChange={(event) => update(theme.id, { title: event.target.value })}
              />

              {draft.family === "theme_hook" ? (
                <>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div>
                      <label className="label" htmlFor={`angle-${theme.id}`}>Angle</label>
                      <select
                        id={`angle-${theme.id}`}
                        className="field text-xs"
                        disabled={readOnly}
                        value={THEME_ANGLES.some((angle) => angle.key === theme.angle) ? theme.angle : theme.angle ? "__libre" : ""}
                        onChange={(event) => update(theme.id, { angle: event.target.value === "__libre" ? theme.angle : event.target.value })}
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
                    <div>
                      <label className="label" htmlFor={`promise-${theme.id}`}>Promesse</label>
                      <input
                        id={`promise-${theme.id}`}
                        className="field text-xs"
                        maxLength={BRIEF_LIMITS.themePromise}
                        disabled={readOnly}
                        placeholder="Ce que celui qui regarde y gagne"
                        value={theme.promise}
                        onChange={(event) => update(theme.id, { promise: event.target.value })}
                      />
                    </div>
                  </div>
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
                      onChange={(event) => update(theme.id, { hook: event.target.value })}
                    />
                    {theme.hook.trim().length > 0 && theme.hook.trim().length < HOOK_MIN_LENGTH && (
                      <p className="mt-0.5 text-[10px] text-state-changes">
                        Un hook se dit à voix haute : écrivez la phrase, pas l’intention.
                      </p>
                    )}
                    {themeAngle(theme.angle) && (
                      <p className="mt-0.5 text-[10px] text-ink-faint">{themeAngle(theme.angle)!.hint}</p>
                    )}
                  </div>
                </>
              ) : (
                <input
                  className="field text-xs"
                  maxLength={BRIEF_LIMITS.themeNote}
                  disabled={readOnly}
                  placeholder="Consigne de tournage : ce qu’il faut obtenir de ce plan"
                  value={theme.note}
                  onChange={(event) => update(theme.id, { note: event.target.value })}
                />
              )}
            </div>
          </li>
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
