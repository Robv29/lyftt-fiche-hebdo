"use client";

import { useSyncExternalStore } from "react";

/**
 * Qui a la parole : **une seule fenêtre à la fois, arbitrée hors de React**.
 *
 * `useModalChrome` n'autorise qu'une fenêtre ouverte à la fois — chacune
 * sauvegarde puis restaure `document.body.style.overflow`, donc deux ouvertes
 * ensemble laissent la page non défilable, avec deux pièges à focus sur le même
 * écouteur. Jusqu'ici l'arbitrage se faisait **dans la coquille**
 * (`(internal)/layout.tsx`) : elle sait laquelle des trois pop-ups du lundi
 * monter, et chacune cède à l'autre à son heure.
 *
 * La réunion tenue en plein écran casse cet arrangement, et pour une raison de
 * structure, pas de goût : elle s'ouvre **depuis une page**, par un clic, alors
 * que les trois pop-ups sont montées par la **mise en page** — qui n'est pas
 * re-rendue lors d'une navigation côté client. Aucun des deux côtés ne peut
 * donc prévenir l'autre par une propriété : ils ne sont pas dans le même rendu.
 *
 * D'où ce verrou, minuscule et volontairement hors de React : la surface prend
 * la parole en s'ouvrant, les pop-ups la lisent et se taisent tant qu'elle
 * l'a. Il n'y a **pas de file d'attente** et il n'en faut pas — une pop-up
 * étouffée revient au chargement suivant, c'est déjà la règle de chacune des
 * trois.
 *
 * **La prise se fait dans le gestionnaire de clic**, en même temps que
 * l'ouverture, et c'est ce qui rend le verrou sûr : React regroupe les deux
 * dans un seul rendu, et dans un même envoi il exécute **tous** les nettoyages
 * avant tous les effets. La pop-up qui se démonte restitue donc `overflow`
 * *avant* que la surface ne capture sa valeur. Prendre la parole plus tard —
 * dans un effet de la surface — aurait fait capturer `"hidden"`, et la page
 * serait restée non défilable après la fermeture : exactement le défaut que
 * l'arbitrage existe pour éviter.
 */

let taken = false;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

/** La surface prend la parole : les pop-ups se taisent. */
export function claimModalFloor(): void {
  if (taken) return;
  taken = true;
  notify();
}

/** Elle la rend : les fenêtres encore ouvertes reparaissent au rendu suivant. */
export function releaseModalFloor(): void {
  if (!taken) return;
  taken = false;
  notify();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Une fenêtre est-elle en train de tenir l'écran ?
 *
 * `false` au rendu serveur : rien n'est ouvert avant qu'un clic ne l'ouvre, et
 * un instantané serveur différent ferait clignoter la pop-up à l'hydratation.
 */
export function useModalFloorTaken(): boolean {
  return useSyncExternalStore(subscribe, () => taken, () => false);
}
