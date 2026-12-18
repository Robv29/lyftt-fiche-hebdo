"use client";

import { useMemo, useState } from "react";
import { Icon } from "@/components/Icon";
import {
  applySafeFixes,
  fixableCount,
  groupFindings,
  groupLabel,
  reviewSummary,
  reviewText,
  type ReviewSeverity,
} from "@/lib/domain/text-review";

/**
 * La relecture d'un texte de publication, sous le champ où on l'écrit.
 *
 * Le navigateur souligne déjà les mots inconnus de son dictionnaire. Il ne voit
 * pas l'espace manquante avant un point d'exclamation, l'apostrophe droite au
 * milieu d'un texte qui en porte des courbes, le mot écrit deux fois, ni la
 * phrase commencée en minuscule — et ce sont ces fautes-là qui se retrouvent
 * publiées sur le compte d'un client.
 *
 * **Rien n'est corrigé sans un geste.** La relecture signale, et la correction
 * est un bouton : un texte qui se réécrit pendant la frappe est un texte dont
 * on ne sait plus ce qu'on a voulu dire.
 *
 * Le panneau disparaît quand il n'y a rien à dire. Un bandeau vert
 * « rien à signaler » sous chacune des huit publications d'une fiche occupe la
 * moitié de l'écran pour ne rien apprendre à personne.
 */

const TONE: Record<ReviewSeverity, { dot: string; text: string }> = {
  faute: { dot: "bg-state-changes", text: "text-state-changes-ink" },
  typographie: { dot: "bg-state-progress", text: "text-state-progress-ink" },
  style: { dot: "bg-ink-faint", text: "text-ink-soft" },
};

export function TextReview({
  value,
  onChange,
  label = "ce texte",
}: {
  value: string;
  /** Appelé avec le texte corrigé. Jamais appelé tant qu'on n'a pas cliqué. */
  onChange: (next: string) => void;
  /** De quoi on parle, pour l'intitulé du bouton. */
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const findings = useMemo(() => reviewText(value), [value]);
  /*
   * Groupés par règle : un texte dont toutes les apostrophes sont droites en
   * compte douze, et douze lignes identiques noient les trois autres points.
   */
  const groups = useMemo(() => groupFindings(findings), [findings]);

  if (findings.length === 0) return null;

  const fixable = fixableCount(findings);

  return (
    <div className="mt-1.5 rounded-xl border border-line bg-canvas px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          className="flex items-center gap-1.5 text-xs font-semibold text-ink-soft hover:text-ink"
          onClick={() => setOpen((current) => !current)}
          aria-expanded={open}
        >
          <Icon name="warning" className="h-3.5 w-3.5 shrink-0"/>
          Relecture : {reviewSummary(findings)}
          <span className="text-ink-faint">{open ? "▴" : "▾"}</span>
        </button>
        {fixable > 0 && (
          <button
            type="button"
            className="btn-secondary text-[11px]"
            onClick={() => onChange(applySafeFixes(value))}
          >
            Corriger {fixable} point{fixable > 1 ? "s" : ""}
          </button>
        )}
      </div>
      {open && (
        <ul className="mt-2 space-y-1.5">
          {groups.map((group) => (
            <li key={group.rule} className="flex items-start gap-2 text-xs leading-relaxed">
              <span className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${TONE[group.severity].dot}`} aria-hidden="true"/>
              <span>
                <span className={TONE[group.severity].text}>{groupLabel(group)}</span>
                {group.excerpts.length > 0 && (
                  <span className="text-ink-faint"> — « {group.excerpts.join(" », « ")} »</span>
                )}
                {!group.fixable && <span className="text-ink-faint"> (à corriger à la main)</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {/*
        Ce que le bouton ne touchera pas, dit avant qu'on clique : on ne
        découvre pas les limites d'une correction automatique après coup.
      */}
      {open && fixable < findings.length && (
        <p className="mt-2 border-t pt-2 text-[11px] leading-relaxed text-ink-faint">
          La correction ne touche ni aux majuscules d’un nom de marque, ni aux adresses, comptes et hashtags de {label}.
        </p>
      )}
    </div>
  );
}
