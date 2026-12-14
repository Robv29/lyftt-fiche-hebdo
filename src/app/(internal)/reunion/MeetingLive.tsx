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
  reportBrief: (lineId: string, state: { complete: boolean; missing: readonly string[] }) => void;
  reportVerdict: (clientId: string, posed: boolean) => void;
  reportTopic: (clientId: string, written: boolean) => void;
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

  const value = useMemo<MeetingLiveValue>(() => {
    const live = shootings.map((shooting) => {
      const reported = briefs[shooting.lineId];
      if (!reported) return shooting;
      return { ...shooting, briefComplete: reported.complete, briefMissing: reported.missing };
    });

    return {
      shootings: live,
      progress: meetingProgress({
        status,
        shootings: live,
        verdicts: { done: posed.size, total: verdicts.total },
        topics: { done: written.size, total: topics.total },
      }),
      canClose: meetingClosing({ status, shootings: live }).canClose,
      reportBrief: (lineId, state) => setBriefs((current) => ({ ...current, [lineId]: state })),
      reportVerdict: (clientId, isPosed) => setPosed((current) => toggle(current, clientId, isPosed)),
      reportTopic: (clientId, isWritten) => setWritten((current) => toggle(current, clientId, isWritten)),
    };
  }, [status, shootings, briefs, posed, written, verdicts.total, topics.total]);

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
