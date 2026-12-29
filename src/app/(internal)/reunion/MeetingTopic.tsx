"use client";

import { useRef, useState, useTransition } from "react";
import { Icon } from "@/components/Icon";
import { SIGNAL_SCALE } from "@/lib/domain/meeting-signal";
import { meetingTopicState } from "@/lib/domain/weekly-meeting";
import { setSheetTopic } from "../fiches/topic-actions";
import { setMeetingTopic } from "./actions";
import { useMeetingLive } from "./MeetingLive";

/**
 * Le sujet de la semaine, écrit **sous le nom du client, sans bouger**.
 *
 * Le propriétaire a décrit le défaut mot pour mot : « ouvre juste une pop-up
 * qui permet de ne pas quitter la page et surtout de ne pas quitter l'endroit
 * sur lequel on est […] presque d'écrire à l'intérieur du sujet de la semaine,
 * au lieu de donner un lien interne. »
 *
 * Alors ce n'est **ni une pop-up ni un lien** : c'est le champ, à sa place.
 * Une fenêtre modale aurait mieux valu qu'un lien, mais elle reste un
 * déplacement — et surtout le lundi matin, la fenêtre d'invitation à la
 * réunion est déjà montée : le motif de modale de la maison impose une seule
 * fenêtre à la fois (`useModalChrome`), deux ouvertes laissant la page non
 * défilable. Un champ en place ne quitte rien, par construction.
 *
 * **Un seul champ, deux destinations, et c'est la règle qui tranche.**
 * `meetingTopicState` dit laquelle fait foi : la fiche dès qu'elle existe, la
 * réunion tant qu'elle reste à créer — auquel cas le sujet sera reporté sur la
 * fiche à sa création. L'écran ne choisit pas, il obéit, et il dit où ça
 * s'écrit. C'était le trou : un client sans fiche n'avait **aucun** endroit où
 * écrire, et lundi prochain c'est le cas de tous.
 *
 * **Aucun bouton « enregistrer ».** On écrit, on passe au client suivant,
 * c'est enregistré — comme le verdict et la note d'équipe. Le retour est dit,
 * parce qu'un enregistrement silencieux ne s'apprend pas.
 */
export function MeetingTopic({
  meetingId,
  clientId,
  isoWeek,
  sheetId,
  sheetTopic,
  sheetHow,
  sheetEditable,
  meetingTopic,
  meetingHow,
  readOnly = false,
  large = false,
}: {
  meetingId: string;
  clientId: string;
  /** Semaine préparée : elle se dit, pour qu'on sache sur quoi on écrit. */
  isoWeek: number;
  /** Nul quand la fiche de la semaine préparée reste à créer. */
  sheetId: string | null;
  sheetTopic: string | null;
  sheetHow: string | null;
  /** `canEditSheetTopic` sur le statut de la fiche. */
  sheetEditable: boolean;
  meetingTopic: string | null;
  meetingHow: string | null;
  readOnly?: boolean;
  /** Seul dossier à l'écran : le champ se remplit à voix haute, de loin. */
  large?: boolean;
}) {
  const live = useMeetingLive();
  const state = meetingTopicState({
    sheetExists: Boolean(sheetId),
    sheetTopic,
    sheetHow,
    sheetEditable,
    meetingTopic,
    meetingHow,
  });

  const [topic, setTopic] = useState(state.value);
  const [how, setHow] = useState(state.how);
  /*
   * Les deux textes dans une seule référence : ils s'enregistrent du même
   * geste, donc ils se comparent du même geste. Deux références séparées
   * auraient fait repartir une écriture alors que l'autre seule avait changé.
   */
  const saved = useRef({ topic: state.value, how: state.how });
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const locked = readOnly || state.readOnly;

  const save = () => {
    const next = topic.trim();
    const nextHow = how.trim();
    if (next === saved.current.topic.trim() && nextHow === saved.current.how.trim()) return;
    startTransition(async () => {
      /*
       * L'action dépend de qui fait foi, et de rien d'autre : la fiche par
       * l'action du planning, la réunion par la sienne. Aucune des deux ne
       * décide — elles écrivent là où la règle les envoie.
       */
      const result = state.authority === "sheet" && sheetId
        ? await setSheetTopic(sheetId, next, nextHow)
        : await setMeetingTopic({ meetingId, clientId, topic: next, how: nextHow });

      if (result.ok) {
        saved.current = { topic: next, how: nextHow };
        /*
         * Le sujet ne compte comme fait que s'il dit aussi comment le faire :
         * c'est la règle de `meetingCounts`, et la barre du bas doit dire la
         * même chose qu'elle, sinon l'animateur croit l'étape finie et la
         * clôture la refuse.
         */
        live?.reportTopic(clientId, next.length > 0 && nextHow.length > 0);
        setFeedback({
          ok: true,
          message: next
            ? (nextHow ? "Enregistré." : "Sujet enregistré — il manque le comment.")
            : "Effacé.",
        });
      } else {
        const message = result.message ?? "Enregistrement impossible.";
        setFeedback({ ok: false, message });
        // Même raison que pour le verdict : en plein écran, la carte disparaît
        // quand on passe au sujet suivant.
        live?.reportFailure(`Sujet non enregistré : ${message}`);
      }
    });
  };

  if (locked) {
    return (
      <div className="rounded-xl border border-line bg-canvas px-3 py-2.5">
        <p className="eyebrow">Sujet · semaine {isoWeek}</p>
        <p className={`mt-1 whitespace-pre-wrap leading-relaxed text-ink-soft ${large ? "text-lg" : "text-sm"}`}>
          {state.value || "Aucun sujet noté."}
        </p>
        {state.how && (
          <>
            <p className="eyebrow mt-2">Comment faire</p>
            <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-ink-soft">{state.how}</p>
          </>
        )}
        {state.notice && <p className="mt-1 text-xs text-ink-faint">{state.notice}</p>}
      </div>
    );
  }

  /*
   * Incomplet tant que l'un des deux manque : un titre sans consigne laissait
   * le graphiste et le vidéaste inventer l'angle, les plans et le ton. La
   * pastille dit donc « il manque le comment » plutôt que de passer au vert
   * sur la moitié du travail.
   */
  const noTopic = saved.current.topic.trim().length === 0;
  const noHow = saved.current.how.trim().length === 0;
  const style = SIGNAL_SCALE[noTopic || noHow ? "watch" : "ok"];

  return (
    <div className={`rounded-xl border px-3 py-2.5 ${noTopic || noHow ? style.panel : "border-line bg-canvas"}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <label className="eyebrow" htmlFor={`sujet-${clientId}`}>
          Sujet · semaine {isoWeek}
        </label>
        <span className={`badge gap-1 ${style.badge}`}>
          <Icon name={style.icon} className="h-3 w-3"/>
          {noTopic || noHow
            ? (noTopic ? "sujet à écrire" : "il manque le comment")
            : state.authority === "meeting" ? "gardé sur la réunion" : "écrit sur la fiche"}
        </span>
      </div>
      <textarea
        id={`sujet-${clientId}`}
        rows={large ? 4 : 2}
        maxLength={300}
        className={`field mt-1.5 bg-white ${large ? "text-base" : "text-sm"}`}
        placeholder="Ce qu’on raconte cette semaine. Ex. lancement de la carte d’hiver, mise en avant de la terrasse chauffée."
        value={topic}
        onChange={(event) => setTopic(event.target.value)}
        onBlur={save}
      />
      {/*
        * Comment le faire, sous le sujet et jamais ailleurs : c'est la même
        * consigne en deux temps — quoi publier, puis comment le tourner. Les
        * séparer dans deux panneaux aurait fait remplir l'un sans l'autre.
        */}
      <label className="eyebrow mt-2.5 block" htmlFor={`comment-${clientId}`}>
        Comment faire
      </label>
      <textarea
        id={`comment-${clientId}`}
        rows={large ? 4 : 3}
        maxLength={1200}
        className={`field mt-1 bg-white ${large ? "text-base" : "text-sm"}`}
        placeholder="L’angle, les plans, le ton. Ex. plan large de la terrasse à la tombée du jour, puis gros plan sur la coupe ; voix off courte, ton chaleureux ; finir sur le logo."
        value={how}
        onChange={(event) => setHow(event.target.value)}
        onBlur={save}
      />
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
        {state.notice && <p className="text-xs leading-relaxed text-ink-faint">{state.notice}</p>}
        {pending && <p className="text-xs text-ink-faint">Enregistrement…</p>}
        {!pending && feedback && (
          <p
            role="status"
            className={`flex items-center gap-1 text-xs ${feedback.ok ? SIGNAL_SCALE.ok.text : SIGNAL_SCALE.alert.text}`}
          >
            <Icon name={feedback.ok ? "check" : "warning"} className="h-3 w-3"/>
            {feedback.message}
          </p>
        )}
      </div>
      {state.superseded && (
        <p className="mt-1 text-xs leading-relaxed text-state-progress-ink">
          Dicté en réunion et non repris sur la fiche : « {state.superseded} ». C’est la fiche qui fait foi.
        </p>
      )}
    </div>
  );
}
