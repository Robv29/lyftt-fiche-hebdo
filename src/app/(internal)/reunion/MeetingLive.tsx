"use client";

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import {
  meetingClosing,
  meetingProgress,
  type MeetingProgress,
  type MeetingShooting,
  type MeetingStatus,
} from "@/lib/domain/weekly-meeting";

/**
 * L'état vivant de la réunion : **ce que l'écran sait avant le serveur**.
 *
 * Trois choses bougent pendant une réunion de neuf heures — un verdict posé,
 * un sujet écrit, un brief enregistré — et chacune déplace le fil
 * d'avancement, la pastille de son étape et, pour les briefs, le bloqueur de
 * clôture. L'action serveur appelle de toute façon
 * `revalidatePath("/reunion")`, donc l'arbre serveur est rejoué — trente-sept
 * clients, les shootings, les briefs, le délai de réponse, deux semaines de
 * tickets. Ce que ce contexte apporte n'est donc pas d'éviter ce rejeu, c'est
 * que **l'écran bouge avant sa réponse** : le fil d'avancement ne reste pas
 * figé le temps de l'aller-retour, et c'est ce temps mort que le propriétaire
 * ne veut plus voir.
 *
 * Donc : les îles rendent compte ici, et les règles sont rejouées **côté
 * navigateur avec les mêmes fonctions pures** que côté serveur
 * (`meetingProgress`, `meetingClosing`). Aucune règle n'est dupliquée : c'est
 * la condition pour que l'écran et le refus de clôture de l'action serveur ne
 * puissent pas se contredire.
 *
 * Ce qui n'est **pas** ici : l'enregistrement. Chaque île appelle son action
 * serveur et dit son échec. Cet état n'est qu'un reflet optimiste — en cas
 * d'échec, l'île remet sa valeur d'avant, comme la case d'une action pointée.
 */

export interface MeetingLiveValue {
  /** Les tournages, avec l'état de brief le plus frais connu. */
  shootings: MeetingShooting[];
  progress: MeetingProgress;
  canClose: boolean;
  /**
   * Les clients déjà tranchés, et ceux dont le sujet est écrit.
   *
   * Le fil d'avancement n'avait besoin que des comptes. La réunion tenue en
   * plein écran, elle, avance **dossier par dossier** : il lui faut savoir
   * lequel attend encore une réponse, sinon le bouton « Client suivant »
   * repasserait sur ceux qu'on vient de traiter.
   */
  posed: ReadonlySet<string>;
  written: ReadonlySet<string>;
  reportBrief: (lineId: string, state: { complete: boolean; missing: readonly string[] }) => void;
  reportVerdict: (clientId: string, posed: boolean) => void;
  reportTopic: (clientId: string, written: boolean) => void;
  /**
   * Une écriture qui a échoué, remontée hors du dossier.
   *
   * Chaque île dit son échec dans sa propre carte — ce qui suffit dans la vue
   * d'ensemble, où les cartes restent montées. En plein écran, tourner la page
   * démonte la carte : l'échec s'appliquait à un composant disparu, et personne
   * n'apprenait que le verdict n'était pas parti. La surface l'affiche donc
   * dans sa barre du bas, qui ne se démonte pas.
   */
  reportFailure: (message: string) => void;
  /** Le dernier échec non effacé, ou null. */
  failure: string | null;
  clearFailure: () => void;
}

const MeetingLiveContext = createContext<MeetingLiveValue | null>(null);

export function MeetingLiveProvider({
  status,
  shootings,
  verdicts,
  topics,
  children,
}: {
  status: MeetingStatus;
  shootings: readonly MeetingShooting[];
  /** Clients passés en revue, et ceux qui portaient déjà un verdict au chargement. */
  verdicts: { total: number; posed: readonly string[] };
  /** Clients attendus la semaine préparée, et ceux qui portaient déjà un sujet. */
  topics: { total: number; written: readonly string[] };
  children: ReactNode;
}) {
  const [briefs, setBriefs] = useState<Record<string, { complete: boolean; missing: readonly string[] }>>({});
  const [posed, setPosed] = useState<ReadonlySet<string>>(() => new Set(verdicts.posed));
  const [written, setWritten] = useState<ReadonlySet<string>>(() => new Set(topics.written));

  const [failure, setFailure] = useState<string | null>(null);

  const value = useMemo<MeetingLiveValue>(() => {
    const live = shootings.map((shooting) => {
      const reported = briefs[shooting.lineId];
      if (!reported) return shooting;
      return { ...shooting, briefComplete: reported.complete, briefMissing: reported.missing };
    });

    /*
     * Un seul calcul, et la clôture en sort : `meetingProgress` appelle déjà
     * `meetingClosing`. Les appeler tous les deux ici revenait à demander deux
     * fois la même chose, et à risquer qu'un jour l'un reçoive les comptes
     * vivants et l'autre les comptes du chargement.
     */
    const progress = meetingProgress({
      status,
      shootings: live,
      verdicts: { done: posed.size, total: verdicts.total },
      topics: { done: written.size, total: topics.total },
    });

    return {
      shootings: live,
      progress,
      canClose: progress.canClose,
      posed,
      written,
      reportBrief: (lineId, state) => setBriefs((current) => ({ ...current, [lineId]: state })),
      reportVerdict: (clientId, isPosed) => setPosed((current) => toggle(current, clientId, isPosed)),
      reportTopic: (clientId, isWritten) => setWritten((current) => toggle(current, clientId, isWritten)),
      reportFailure: setFailure,
      failure,
      clearFailure: () => setFailure(null),
    };
  }, [status, shootings, briefs, posed, written, verdicts.total, topics.total, failure]);

  return <MeetingLiveContext.Provider value={value}>{children}</MeetingLiveContext.Provider>;
}

function toggle(current: ReadonlySet<string>, key: string, present: boolean): ReadonlySet<string> {
  if (current.has(key) === present) return current;
  const next = new Set(current);
  if (present) next.add(key);
  else next.delete(key);
  return next;
}

/**
 * L'état vivant, ou celui du serveur quand il n'y a pas de fournisseur.
 *
 * Une réunion passée est relue en lecture seule : aucune île n'y rend compte,
 * et monter le fournisseur pour rien aurait fait d'un écran figé un écran
 * interactif en apparence. Les composants qui en dépendent reçoivent donc
 * aussi la valeur du serveur, et s'en servent quand le contexte est absent.
 */
export function useMeetingLive(): MeetingLiveValue | null {
  return useContext(MeetingLiveContext);
}
