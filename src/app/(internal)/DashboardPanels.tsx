"use client";

import Link from "next/link";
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
 * Ici chaque encart a une tuile qui le nomme, et son compteur est **sur la
 * tuile** : on sait qu'il y a deux shootings à caler sans rien ouvrir. Une
 * tuile muette n'aurait fait que déplacer le problème — il aurait fallu ouvrir
 * les cinq pour savoir laquelle réclamait quelque chose.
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
  /**
   * Ce que l'encart réclame, visible sans l'ouvrir. Un nombre nu de
   * préférence — « 13 » —, un mot court quand il n'y a rien à compter :
   * « à jour », « non notée ». La tuile le rend en grand.
   */
  badge?: string | null;
  /**
   * Le ton du chiffre, et lui seul.
   *
   * `alert` quand quelque chose attend, `warn` pour un niveau qui se dégrade
   * sans rien réclamer encore, `good` pour un objectif tenu, `calm` pour une
   * information. Quatre tons et non deux : un score de santé qui reste noir
   * quel qu'il soit ne dit rien en passant — et c'est pourtant le seul chiffre
   * de la barre qui se lit comme une note.
   */
  tone?: "alert" | "warn" | "good" | "calm";
  /**
   * L'encart à ouvrir. Absent pour une tuile qui mène ailleurs : voir `href`.
   */
  content?: ReactNode;
  /**
   * L'écran où mène la tuile, quand elle n'ouvre pas d'encart.
   *
   * Toutes les tuiles ne peuvent pas porter un encart : « 7 validations en
   * attente » se traite sur la fiche, pas dans un panneau latéral. Les deux
   * se lisent pareil dans la barre — c'est le chiffre qu'on vient y chercher
   * — et seul le geste diffère, ouvrir ou s'y rendre.
   */
  href?: string;
}

/**
 * La couleur du chiffre, pour chaque ton.
 *
 * Déclarée ici et nulle part ailleurs : Tailwind ne lit pas une classe
 * composée à l'exécution, et deux écrans qui recomposeraient leur rouge
 * finiraient par ne plus dire le même mot au même moment.
 */
const TONE_INK: Record<"alert" | "warn" | "good" | "calm", string> = {
  alert: "text-state-changes-ink",
  warn: "text-state-progress-ink",
  good: "text-state-approved-ink",
  calm: "text-ink",
};

const TILE =
  "flex min-w-0 flex-col gap-1.5 rounded-2xl border border-line bg-white/95 px-3 py-2.5 shadow-[0_6px_18px_rgba(17,63,115,.07)] backdrop-blur transition-colors hover:border-primary-soft";

/**
 * La tuile, et sa pulsation quand elle attend un geste.
 *
 * `tile-alert` vit dans la feuille de styles : une animation ne se décrit pas
 * en classes utilitaires, et la déclarer une fois évite que deux écrans
 * battent à deux rythmes.
 */
function tileClass(panel: DashboardPanel): string {
  return panel.tone === "alert" ? `${TILE} tile-alert` : TILE;
}

/** Ce qu'on lit sur la tuile : l'icône, le chiffre, le nom. */
function TileFace({ panel }: { panel: DashboardPanel }) {
  /*
   * Tous les compteurs ne sont pas des nombres : « non notée », « à calculer »,
   * « à jour ». Un mot rendu au corps d'un chiffre déborde la tuile, alors il
   * descend d'un cran.
   */
  const short = (panel.badge ?? "").length <= 5;
  return (
    <>
      <Icon name={panel.icon} className="h-3.5 w-3.5 shrink-0 text-ink-faint"/>
      {panel.badge && (
        <strong className={`block truncate leading-none ${short ? "text-xl" : "text-sm"} ${TONE_INK[panel.tone ?? "calm"]}`}>
          {panel.badge}
        </strong>
      )}
      <span className="text-[10px] font-semibold leading-tight text-ink-soft">{panel.label}</span>
    </>
  );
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
        Des tuiles, et non des pastilles. Le chiffre monte en tête, grand, et le
        nom passe dessous en petit : de loin — un lundi matin, l'écran posé à
        côté — on lit « 13 » avant de lire « Événements ». C'est le chiffre, et
        lui seul, qui porte la couleur au repos. Seules les tuiles qui attendent
        un geste s'entourent de rouge, et elles le font en pulsant : si les
        douze étaient cerclées en permanence, elles crieraient ensemble et plus
        rien ne ressortirait.

        **Elles occupent la largeur, elles ne défilent plus.** Les dernières —
        les publications du jour — sortaient de l'écran et ne se voyaient qu'en
        poussant la barre de côté : un chiffre qu'il faut aller chercher ne
        prévient personne. `auto-fit` les répartit sur la largeur réelle et
        passe à la ligne quand elles n'entrent plus, plutôt que de les couper.

        Le collage en haut ne vaut qu'à partir du grand écran, là où tout tient
        sur une ligne. Sur téléphone, quatre rangées figées mangeraient la
        moitié de la page qu'elles sont censées annoncer.
      */}
      <nav
        className="-mx-2 mb-1 grid grid-cols-[repeat(auto-fit,minmax(88px,1fr))] gap-2 px-2 py-2 lg:sticky lg:top-0 lg:z-30"
        aria-label="Encarts du tableau de bord"
      >
        {panels.map((panel) =>
          panel.href ? (
            <Link key={panel.key} href={panel.href} className={tileClass(panel)}>
              <TileFace panel={panel}/>
            </Link>
          ) : (
            <button
              key={panel.key}
              type="button"
              className={`${tileClass(panel)} text-left`}
              onClick={(event) => {
                triggerRef.current = event.currentTarget;
                setOpenKey(panel.key);
              }}
              aria-haspopup="dialog"
            >
              <TileFace panel={panel}/>
            </button>
          ),
        )}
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
