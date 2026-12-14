"use client";

import { useEffect, useRef } from "react";

/**
 * Le motif de modale de la maison, en un seul endroit.
 *
 * Trois fenêtres le portaient à l'identique — les conseils du lundi, l'alerte
 * des publications en retard, et maintenant l'invitation à la réunion : même
 * verrou de défilement, même Échap, même piège de tabulation, au caractère
 * près. Aucune bibliothèque d'interface n'est installée ici, donc la seule
 * alternative était une quatrième copie — et une accessibilité recopiée quatre
 * fois est une accessibilité qui diverge à la première correction.
 *
 * Ce qui reste **hors** du crochet, et volontairement : le `Portal`, la
 * géométrie, le fond cliquable et le contenu. Ce sont les parties que chaque
 * fenêtre a de bonnes raisons d'écrire autrement — une liste à cocher et une
 * lecture courte ne se tiennent pas pareil sur un téléphone.
 *
 * Deux propriétés méritent d'être dites, parce qu'elles ont chacune corrigé un
 * défaut réel :
 *
 * - **une seule modale à la fois.** Chaque fenêtre sauvegarde puis restaure
 *   `document.body.style.overflow` : deux ouvertes ensemble, la seconde
 *   capturerait la valeur déjà passée à `"hidden"` et la restaurerait en
 *   sortant — la page resterait non défilable. L'arbitrage se fait donc dans la
 *   coquille, pas ici ;
 * - **`onClose` est lu dans une référence.** Il change à chaque rendu du
 *   parent : le capturer dans les dépendances reposerait l'écouteur de clavier
 *   et re-déclencherait le premier focus, ce qui ramènerait le curseur au début
 *   de la fenêtre en pleine lecture — sur un parent qui se rafraîchit, c'est-à-
 *   dire exactement ce qu'une coche provoque.
 */

export const MODAL_FOCUSABLE = 'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';

export function useModalChrome(
  /** Le `<section role="dialog">` : le piège de tabulation ne regarde que lui. */
  dialogRef: { readonly current: HTMLElement | null },
  onClose: () => void,
  /**
   * Élément à refocaliser en sortant, quand l'ouverture vient d'un bouton. Une
   * pop-up automatique n'a pas de déclencheur : on ne force alors rien, pour ne
   * pas envoyer le curseur au hasard dans la page.
   */
  returnFocusTo?: HTMLElement | null,
): void {
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusable = () => Array.from(
      dialogRef.current?.querySelectorAll<HTMLElement>(MODAL_FOCUSABLE) ?? [],
    );
    /*
     * Où atterrit le curseur à l'ouverture.
     *
     * Le premier élément focalisable, par défaut — mais c'est souvent la croix
     * de fermeture, et une touche Entrée juste après l'ouverture refermait
     * alors la fenêtre. Une fenêtre qui a mieux à proposer le dit avec
     * `data-modal-initial-focus`.
     */
    requestAnimationFrame(() => {
      const chosen = dialogRef.current?.querySelector<HTMLElement>("[data-modal-initial-focus]");
      (chosen ?? focusable()[0])?.focus();
    });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close.current();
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
      returnFocusTo?.focus();
    };
  }, [dialogRef, returnFocusTo]);
}
