"use client";

import { useMemo, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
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
}: ShootingBriefEditorProps) {
  const router = useRouter();
  const [open, setOpen] = useState(defaultOpen);
  const [draft, setDraft] = useState<ShootingBriefDraft>(initial);
  const [step, setStep] = useState<BriefStep>("lieu");
  const [feedback, setFeedback] = useState<{ ok: boolean; message?: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const completeness = useMemo(() => shootingBriefComplete(draft, context), [draft, context]);
  const expected = completeness.expectedThemes;
  const repeats = useMemo(() => repeatedThemes(draft, material.previousThemes), [draft, material.previousThemes]);

  const patch = (changes: Partial<ShootingBriefDraft>) => setDraft((current) => ({ ...current, ...changes }));

  const save = (next: ShootingBriefDraft = draft) =>
    startTransition(async () => {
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
      if (result.ok) router.refresh();
    });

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
    <div id="brief" className="rounded-2xl border border-line bg-white">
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
            <PdfLink budgetLineId={budgetLineId}/>
            {!defaultOpen && (
              <button type="button" className="text-[11px] text-ink-faint hover:underline" onClick={() => setOpen(false)}>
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
                    : gaps > 0
                      ? "bg-state-changes/10 text-state-changes"
                      : "bg-state-approved/10 text-state-approved"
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
            expected={expected}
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

function BriefStateBadge({ complete, missing }: { complete: boolean; missing: number }) {
  return (
    <span className={`badge ${complete ? "bg-state-approved/10 text-state-approved" : "bg-state-changes/10 text-state-changes"}`}>
      {complete ? "Brief complet" : `${missing} point${missing > 1 ? "s" : ""} à remplir`}
    </span>
  );
}

/** Le PDF du cadreur, au même endroit dans les deux écrans. */
function PdfLink({ budgetLineId }: { budgetLineId: string }) {
  return (
    <a
      href={`/api/brief-shooting/${budgetLineId}`}
      target="_blank"
      rel="noopener"
      className="badge bg-canvas text-ink-soft hover:bg-ink hover:text-white"
    >
      PDF du cadreur ↓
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
  expected,
  patch,
  readOnly,
}: {
  draft: ShootingBriefDraft;
  context: ShootingBriefContext;
  material: ShootingBriefEditorProps["material"];
  expected: number;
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
        <Field label="Photos à livrer" hint="0 si le tournage est vidéo seule.">
          <input
            type="number"
            min={0}
            max={BRIEF_LIMITS.photos}
            className="field"
            disabled={readOnly}
            value={draft.photosExpected ?? ""}
            onChange={(event) => patch({ photosExpected: event.target.value === "" ? null : Number(event.target.value) })}
          />
        </Field>
        <Field label="Vidéos à livrer" hint="C’est ce nombre qui fixe le compte de thèmes.">
          <input
            type="number"
            min={0}
            max={BRIEF_LIMITS.videos}
            className="field"
            disabled={readOnly}
            value={draft.videosExpected ?? ""}
            onChange={(event) => patch({ videosExpected: event.target.value === "" ? null : Number(event.target.value) })}
          />
        </Field>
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
      <p className="text-[11px] leading-relaxed text-ink-soft">
        Avec ces chiffres : <span className="font-semibold">{preview} {preview > 1 ? unit.many : unit.one}</span>{" "}
        {preview > 1 ? "attendus" : "attendu"} à l’étape suivante
        {preview !== expected && " (le compte se met à jour en enregistrant)"}.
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
              <span className={`badge ${isThemeFilled(theme, draft.family) ? "bg-state-approved/10 text-state-approved" : "bg-state-changes/10 text-state-changes"}`}>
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
