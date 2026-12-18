"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/components/Icon";
import { Portal } from "@/components/Portal";

/**
 * Les encarts du tableau de bord, derrière des boutons nommés.
 *
 * Ils vivaient dans une colonne de droite qui, sur téléphone, passe sous le
 * reste : santé, conseils, comptes rendus, shootings, événements s'atteignaient
 * au bout d'un long défilement, et seulement depuis le haut de la page. Le
 * score de santé, qui dit en un chiffre si la semaine se passe bien, était le
 * plus loin de l'œil.
 *
 * Ici chaque encart a un bouton qui le nomme, et son compteur est **sur le
 * bouton** : on sait qu'il y a deux shootings à caler sans rien ouvrir. Un
 * bouton muet n'aurait fait que déplacer le problème — il aurait fallu ouvrir
 * les cinq pour savoir lequel réclamait quelque chose.
 *
 * **Chaque encart n'est rendu qu'une fois**, dans son panneau. Le dupliquer
 * pour le garder aussi dans la page aurait dupliqué les identifiants de ses
 * champs (`shooting-date-…`, `weekly-advice-card-title`) : deux `<label>` pour
 * un même `id` désignent le premier, et le second champ cesse d'être cliquable
 * par son libellé. Un encart, un endroit.
 */

export interface DashboardPanel {
  key: string;
  /** Le nom de l'encart, écrit en toutes lettres sur le bouton. */
  label: string;
  icon: string;
  /** Ce que l'encart réclame, visible sans l'ouvrir : « 2 », « 49 à proposer ». */
  badge?: string | null;
  /** `alert` quand quelque chose attend, `calm` quand c'est pour information. */
  tone?: "alert" | "calm";
  content: ReactNode;
}

export function DashboardPanels({ panels }: { panels: DashboardPanel[] }) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  const dialogRef = useRef<HTMLElement>(null);
  /*
   * Le bouton d'où l'on vient, pour y revenir à la fermeture. Un `ref` par
   * bouton serait ingérable ; l'élément actif au moment du clic suffit, et
   * c'est exactement celui qu'il faut rendre au clavier.
   */
  const triggerRef = useRef<HTMLElement | null>(null);

  const open = panels.find((panel) => panel.key === openKey) ?? null;

  useEffect(() => {
    if (!open) return;
    const trigger = triggerRef.current;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusable = () =>
      Array.from(
        dialogRef.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      );
    requestAnimationFrame(() => focusable()[0]?.focus());
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenKey(null);
      if (event.key === "Tab") {
        const elements = focusable();
        const first = elements[0];
        const last = elements[elements.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
      trigger?.focus();
    };
  }, [open]);

  if (panels.length === 0) return null;

  return (
    <>
      {/*
        La barre colle en haut de l'écran : un raccourci qu'il faut remonter
        chercher n'est plus un raccourci. Elle défile horizontalement sur
        téléphone plutôt que de couper les libellés — c'est le nom de l'encart
        qui dit ce qu'on va ouvrir.
      */}
      <nav
        className="sticky top-0 z-30 -mx-2 mb-1 flex gap-2 overflow-x-auto scroll-px-2 px-2 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        aria-label="Encarts du tableau de bord"
      >
        {panels.map((panel) => (
          <button
            key={panel.key}
            type="button"
            className={`flex shrink-0 items-center gap-2 rounded-full border bg-white/95 px-3.5 py-2 text-xs font-semibold shadow-[0_6px_18px_rgba(17,63,115,.07)] backdrop-blur transition-colors hover:border-primary-soft hover:text-primary ${
              panel.tone === "alert" ? "border-state-progress/40 text-state-progress-ink" : "border-line text-ink-soft"
            }`}
            onClick={(event) => {
              triggerRef.current = event.currentTarget;
              setOpenKey(panel.key);
            }}
            aria-haspopup="dialog"
          >
            <Icon name={panel.icon} className="h-4 w-4 shrink-0"/>
            <span className="whitespace-nowrap">{panel.label}</span>
            {panel.badge && (
              <span
                className={`badge whitespace-nowrap ${
                  panel.tone === "alert"
                    ? "bg-state-progress/15 text-state-progress-ink"
                    : "bg-canvas text-ink-soft"
                }`}
              >
                {panel.badge}
              </span>
            )}
          </button>
        ))}
      </nav>

      {open && (
        <Portal>
          <div className="fixed inset-0 z-50 flex justify-end" role="presentation">
            <button
              type="button"
              className="absolute inset-0 cursor-default bg-[#123f73]/45 backdrop-blur-[2px]"
              aria-label="Fermer le panneau"
              onClick={() => setOpenKey(null)}
            />
            <section
              ref={dialogRef}
              className="side-sheet relative flex h-full w-full max-w-xl flex-col overflow-hidden bg-canvas shadow-[-24px_0_70px_rgba(17,63,115,.22)] sm:rounded-l-[28px]"
              role="dialog"
              aria-modal="true"
              aria-label={open.label}
            >
              <header className="flex items-center justify-between gap-3 border-b bg-white px-4 py-3 sm:px-5">
                <p className="flex min-w-0 items-center gap-2 font-semibold">
                  <Icon name={open.icon} className="h-4 w-4 shrink-0 text-ink-faint"/>
                  <span className="truncate">{open.label}</span>
                </p>
                <button type="button" className="btn-secondary text-xs" onClick={() => setOpenKey(null)}>
                  Fermer
                </button>
              </header>
              {/*
                L'encart arrive tel quel, avec ses boutons : relancer, copier,
                marquer une date. Un panneau qui n'afficherait qu'un résumé
                obligerait à retourner sur la page pour agir, et on y serait
                revenu pour rien.
              */}
              <div className="flex-1 overflow-y-auto p-3 sm:p-4">{open.content}</div>
            </section>
          </div>
        </Portal>
      )}
    </>
  );
}
