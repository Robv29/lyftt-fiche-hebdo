"use client";

import { useId, useState, useTransition } from "react";
import { Icon } from "@/components/Icon";
import { todayInParis } from "@/lib/domain/client-lifecycle";
import { SIGNAL_SCALE, type SignalLevel } from "@/lib/domain/meeting-signal";
import {
  MEETING_VERDICTS,
  MEETING_VERDICT_LABELS,
  meetingClientHeadline,
  repeatedClientCorrections,
  verdictCallsForAction,
  type MeetingClientReview,
  type MeetingVerdict,
} from "@/lib/domain/weekly-meeting";
import { createMeetingAction, setClientVerdict } from "./actions";
import { useMeetingLive } from "./MeetingLive";

/**
 * La ligne d'un client dans la revue de la semaine passée.
 *
 * **Les faits sont déjà là.** C'est la décision qui a présidé à cet écran : une
 * page blanche ne se remplit jamais, et la réunion de 9 h ne dure pas assez
 * longtemps pour qu'on aille chercher les chiffres ailleurs. Fiche partie à
 * temps ou non, corrections et leur type, publications non confirmées : tout
 * est lu dans les données réelles, par les modules qui possèdent déjà ces
 * mesures.
 *
 * Il ne reste donc à l'animateur qu'un geste — le verdict — et, s'il sert, une
 * phrase. Trois boutons plutôt qu'une liste déroulante : on les touche en
 * parlant, sans quitter la liste des yeux. Les trois couleurs viennent de
 * l'échelle unique (`meeting-signal.ts`), et chaque bouton porte son mot : la
 * teinte d'échéance était jusqu'ici codée en dur faute de jeton, et l'état ne se
 * disait que par la couleur.
 *
 * **Le verdict retient de nouveau la clôture**, et chaque client en reçoit un.
 * Il avait été rendu facultatif quand le portefeuille comptait trente-sept
 * clients actifs dont vingt-deux sans aucune fiche : exiger trente-sept clics
 * était intenable. Ils sont vingt-trois aujourd'hui, dont cinq sans fiche, et
 * la réunion du 28 décembre s'est clôturée avec un seul verdict posé sur
 * vingt-trois. Le propriétaire a retranché : cent pour cent, sans exception,
 * y compris les clients sans fiche — c'est là qu'il y a le plus à dire.
 *
 * **L'enregistrement se voit.** Le verdict partait au clic sans un mot ; seul
 * l'échec parlait. Il dit maintenant « enregistré », comme la note d'équipe.
 */

const VERDICT_LEVEL: Record<MeetingVerdict, SignalLevel> = {
  ca_roule: "ok",
  a_surveiller: "watch",
  probleme: "alert",
};

export function ClientReview({
  meetingId,
  review,
  team,
  readOnly = false,
  large = false,
}: {
  meetingId: string;
  review: MeetingClientReview;
  team: readonly { id: string; name: string }[];
  readOnly?: boolean;
  /**
   * Seul dossier à l'écran, projeté sur un mur : on monte les tailles.
   *
   * Une propriété, et non un second composant : deux revues client auraient
   * fini par ne pas proposer les mêmes verdicts selon la porte d'entrée, et
   * c'est la ligne de conduite de ce dossier depuis le premier jour.
   */
  large?: boolean;
}) {
  const live = useMeetingLive();
  const [verdict, setVerdict] = useState<MeetingVerdict | null>(review.verdict);
  const [note, setNote] = useState(review.note ?? "");
  const [savedNote, setSavedNote] = useState(review.note ?? "");
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const [actionOpen, setActionOpen] = useState(false);

  const save = (next: MeetingVerdict, nextNote: string) => {
    startTransition(async () => {
      const result = await setClientVerdict({
        meetingId,
        clientId: review.clientId,
        verdict: next,
        note: nextNote,
      });
      if (result.ok) {
        setSavedNote(nextNote.trim());
        live?.reportVerdict(review.clientId, true);
        setFeedback({ ok: true, message: "Enregistré." });
      } else {
        const message = result.message ?? "Enregistrement impossible.";
        setFeedback({ ok: false, message });
        /*
         * En plein écran, tourner la page démonte cette carte : le message
         * ci-dessus ne s'afficherait jamais. On le remonte donc là où il
         * survivra au changement de dossier.
         */
        live?.reportFailure(`${review.clientName} : ${message}`);
      }
    });
  };

  const headline = meetingClientHeadline(review);
  const motifs = [
    ...(review.assessment?.lyftt ?? []).map((motif) => ({ side: "Nous", motif })),
    ...(review.assessment?.client ?? []).map((motif) => ({ side: "Client", motif })),
  ];
  const repeats = repeatedClientCorrections(review);

  return (
    <li className={large ? "py-2" : "px-5 py-4"}>
      <div className={`flex flex-wrap items-start justify-between ${large ? "gap-4" : "gap-3"}`}>
        <div className="min-w-0">
          <p className={`font-semibold ${large ? "text-2xl sm:text-3xl" : "text-sm"}`}>{review.clientName}</p>
          <p className={`mt-1 leading-relaxed text-ink-soft ${large ? "text-base sm:text-lg" : "text-sm"}`}>{headline}</p>

          {/*
            Ce qui revient chez ce client, à côté de son nom : c'est là que le
            verdict se décide, pas trois cartes plus haut.
          */}
          {repeats.length > 0 && (
            <p className={`mt-1.5 flex items-start gap-1.5 leading-relaxed ${large ? "text-base sm:text-lg" : "text-sm"} ${SIGNAL_SCALE.alert.text}`}>
              <Icon name="warning" className={`mt-0.5 shrink-0 ${large ? "h-5 w-5" : "h-4 w-4"}`}/>
              <span>
                Déjà la semaine d’avant :{" "}
                {repeats.map((repeat) => `${repeat.label} ×${repeat.now} après ×${repeat.before}`).join(", ")}.
              </span>
            </p>
          )}

          {motifs.length > 0 && (
            <ul className="mt-1.5 space-y-0.5">
              {motifs.map((entry) => (
                <li key={`${entry.side}-${entry.motif}`} className={`text-ink-soft ${large ? "text-sm sm:text-base" : "text-xs"}`}>
                  <span className="font-semibold">{entry.side} :</span> {entry.motif}
                </li>
              ))}
            </ul>
          )}
        </div>

        {readOnly ? (
          verdict && (
            <span className={`badge gap-1 ${SIGNAL_SCALE[VERDICT_LEVEL[verdict]].badge}`}>
              <Icon name={SIGNAL_SCALE[VERDICT_LEVEL[verdict]].icon} className="h-3 w-3"/>
              {MEETING_VERDICT_LABELS[verdict]}
            </span>
          )
        ) : (
          <div className="flex shrink-0 gap-1.5" role="group" aria-label={`Verdict sur ${review.clientName}`}>
            {MEETING_VERDICTS.map((candidate) => {
              const style = SIGNAL_SCALE[VERDICT_LEVEL[candidate]];
              const chosen = verdict === candidate;
              return (
                <button
                  key={candidate}
                  type="button"
                  disabled={pending}
                  aria-pressed={chosen}
                  className={`badge gap-1 transition-transform active:scale-95 ${
                    large ? "min-h-11 px-4 text-sm sm:text-base" : ""
                  } ${chosen ? `${style.bar} text-white` : `${style.track} text-ink`}`}
                  onClick={() => {
                    setVerdict(candidate);
                    if (verdictCallsForAction(candidate)) setActionOpen(true);
                    save(candidate, note);
                  }}
                >
                  <Icon name={style.icon} className={large ? "h-4 w-4" : "h-3 w-3"}/>
                  {MEETING_VERDICT_LABELS[candidate]}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {readOnly
        ? savedNote && <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-ink-soft">{savedNote}</p>
        : verdict && (
            <div className="mt-2.5">
              <label className="label" htmlFor={`note-${review.clientId}`}>Une phrase, si elle sert</label>
              <textarea
                id={`note-${review.clientId}`}
                rows={large ? 3 : 2}
                maxLength={500}
                className={`field ${large ? "text-base" : "text-sm"}`}
                placeholder="Ex. deux corrections de texte de suite : on resserre la relecture avant envoi."
                value={note}
                onChange={(event) => setNote(event.target.value)}
                onBlur={() => {
                  if (note.trim() === savedNote) return;
                  save(verdict, note);
                }}
              />
            </div>
          )}

      {/* Le retour se dit, et pas seulement en cas d'échec. */}
      {!readOnly && (pending || feedback) && (
        <p
          role="status"
          className={`mt-1 flex items-center gap-1 text-xs ${
            pending ? "text-ink-faint" : feedback!.ok ? SIGNAL_SCALE.ok.text : SIGNAL_SCALE.alert.text
          }`}
        >
          {!pending && <Icon name={feedback!.ok ? "check" : "warning"} className="h-3 w-3"/>}
          {pending ? "Enregistrement…" : feedback!.message}
        </p>
      )}

      {!readOnly && verdict && verdictCallsForAction(verdict) && (
        actionOpen ? (
          <NewAction
            meetingId={meetingId}
            clientId={review.clientId}
            clientName={review.clientName}
            team={team}
            onDone={() => setActionOpen(false)}
          />
        ) : (
          <button
            type="button"
            className="mt-2 text-xs font-semibold text-[#0759e6] hover:underline"
            onClick={() => setActionOpen(true)}
          >
            Ajouter une action pour {review.clientName}
          </button>
        )
      )}
    </li>
  );
}

/**
 * Les échéances d'une action, en menu déroulant.
 *
 * Le propriétaire demande « des menus déroulants pour le responsable et
 * l'échéance ». Le responsable en était déjà un ; l'échéance était un
 * sélecteur de date, c'est-à-dire trois gestes pour dire « vendredi ». Les
 * quatre horizons d'une réunion hebdomadaire couvrent presque tous les cas, et
 * « une autre date » rouvre le calendrier pour le reste.
 *
 * Les dates sont calculées à l'ouverture du menu, en date civile : une réunion
 * se tient le matin, jamais à cheval sur minuit.
 */
const DUE_CHOICES = [
  { key: "", label: "Sans échéance" },
  { key: "demain", label: "Demain" },
  { key: "vendredi", label: "Vendredi" },
  { key: "semaine", label: "Lundi prochain" },
  { key: "autre", label: "Une autre date…" },
] as const;

/**
 * Un jour civil parisien, décalé.
 *
 * Parisien et non local : c'est la règle du dépôt, et le navigateur d'un
 * portable rentré d'un déplacement n'a pas à décider de l'échéance d'une
 * action. Le décalage se fait en UTC pour ne jamais croiser un changement
 * d'heure, comme partout ailleurs.
 */
function civilDay(offset: number): string {
  const day = new Date(`${todayInParis()}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + offset);
  return day.toISOString().slice(0, 10);
}

/** Le prochain vendredi. Un vendredi, il désigne celui de la semaine suivante. */
function nextFriday(): string {
  const today = new Date(`${todayInParis()}T00:00:00Z`);
  // 1 = lundi … 7 = dimanche, comme le jour de semaine ISO.
  const weekday = today.getUTCDay() === 0 ? 7 : today.getUTCDay();
  return civilDay(((5 - weekday + 7) % 7) || 7);
}

/**
 * Le formulaire d'action, posé sous le client concerné.
 *
 * Trois champs, et deux sont facultatifs : un titre suffit à ce qu'une décision
 * existe. Exiger un responsable et une date aurait fait renoncer à la noter —
 * et une décision non notée n'a jamais eu lieu. Le lundi suivant, l'action
 * revient en tête de réunion avec son état.
 */
export function NewAction({
  meetingId,
  clientId,
  clientName,
  team,
  onDone,
}: {
  meetingId: string;
  clientId: string | null;
  clientName?: string;
  team: readonly { id: string; name: string }[];
  onDone: () => void;
}) {
  const uid = useId();
  const [title, setTitle] = useState("");
  const [ownerId, setOwnerId] = useState("");
  const [choice, setChoice] = useState<string>("");
  const [dueOn, setDueOn] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const pickDue = (key: string) => {
    setChoice(key);
    if (key === "") setDueOn("");
    else if (key === "demain") setDueOn(civilDay(1));
    else if (key === "vendredi") setDueOn(nextFriday());
    else if (key === "semaine") setDueOn(civilDay(7));
    // « Une autre date » laisse le champ de date décider.
  };

  return (
    <form
      className="mt-2.5 space-y-2 rounded-xl border border-[#bfd4ff] bg-[#f8fbff] p-3"
      onSubmit={(event) => {
        event.preventDefault();
        startTransition(async () => {
          const result = await createMeetingAction({ meetingId, title, ownerId: ownerId || null, dueOn: dueOn || null, clientId });
          if (result.ok) {
            setTitle("");
            setOwnerId("");
            setChoice("");
            setDueOn("");
            setError(null);
            onDone();
          } else {
            setError(result.message ?? "Enregistrement impossible.");
          }
        });
      }}
    >
      <div>
        <label className="label" htmlFor={`action-title-${uid}`}>
          Action{clientName ? ` — ${clientName}` : ""}
        </label>
        <input
          id={`action-title-${uid}`}
          className="field text-sm"
          maxLength={300}
          required
          placeholder="Ex. rappeler le client pour caler le shooting de janvier"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
        />
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor={`action-owner-${uid}`}>Responsable</label>
          <select
            id={`action-owner-${uid}`}
            className="field text-sm"
            value={ownerId}
            onChange={(event) => setOwnerId(event.target.value)}
          >
            <option value="">À désigner</option>
            {team.map((member) => (
              <option key={member.id} value={member.id}>{member.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor={`action-due-${uid}`}>Pour quand</label>
          <select
            id={`action-due-${uid}`}
            className="field text-sm"
            value={choice}
            onChange={(event) => pickDue(event.target.value)}
          >
            {DUE_CHOICES.map((option) => (
              <option key={option.key} value={option.key}>{option.label}</option>
            ))}
          </select>
          {choice === "autre" && (
            <input
              type="date"
              aria-label="Échéance de l’action"
              className="field mt-1.5 text-sm"
              value={dueOn}
              onChange={(event) => setDueOn(event.target.value)}
            />
          )}
        </div>
      </div>
      {error && <p className="text-xs text-state-changes-ink" role="alert">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" className="btn-primary px-3 py-1.5 text-xs" disabled={pending}>
          {pending ? "Enregistrement…" : "Enregistrer l’action"}
        </button>
        <button type="button" className="text-xs text-ink-faint hover:underline" disabled={pending} onClick={onDone}>
          Annuler
        </button>
      </div>
    </form>
  );
}
