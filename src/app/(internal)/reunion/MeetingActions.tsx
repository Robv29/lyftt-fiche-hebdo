"use client";

import { useState, useTransition } from "react";
import {
  MEETING_ACTION_STATUS_LABELS,
  isActionOverdue,
  type MeetingAction,
} from "@/lib/domain/weekly-meeting";
import { deleteMeetingAction, setMeetingActionDone } from "./actions";
import { NewAction } from "./ClientReview";

/**
 * Les actions : celles de la réunion précédente qu'on pointe, celles de
 * celle-ci qu'on décide.
 *
 * C'est **la boucle qui rend le rituel utile**, et elle vient d'une phrase du
 * propriétaire : la réunion suivante s'ouvre sur les actions de la précédente,
 * avec leur état. Sans elle, on reconstate chaque lundi les mêmes problèmes en
 * croyant les découvrir.
 *
 * Deux usages, un seul composant : `mode="pointer"` pour la réunion passée —
 * on coche, on ne crée rien — et `mode="decider"` pour celle du jour, où une
 * action peut naître sans client (organisation interne) ou se retirer si elle a
 * été mal saisie.
 */
export function MeetingActions({
  meetingId,
  actions,
  today,
  team,
  mode,
  readOnly = false,
}: {
  meetingId: string;
  actions: readonly MeetingAction[];
  /** Date civile parisienne : une action en retard se juge dessus. */
  today: string;
  team: readonly { id: string; name: string }[];
  mode: "pointer" | "decider";
  readOnly?: boolean;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div>
      {actions.length === 0 ? (
        <p className="px-5 py-4 text-sm text-ink-faint">
          {mode === "pointer" ? "Aucune action n’avait été décidée." : "Aucune action décidée pour l’instant."}
        </p>
      ) : (
        <ul className="divide-y divide-line">
          {actions.map((action) => (
            <ActionLine
              key={action.id}
              action={action}
              today={today}
              readOnly={readOnly}
              deletable={mode === "decider" && !readOnly}
            />
          ))}
        </ul>
      )}

      {mode === "decider" && !readOnly && (
        <div className="px-5 pb-4 pt-1">
          {open ? (
            <NewAction meetingId={meetingId} clientId={null} team={team} onDone={() => setOpen(false)}/>
          ) : (
            <button
              type="button"
              className="text-xs font-semibold text-[#0759e6] hover:underline"
              onClick={() => setOpen(true)}
            >
              Ajouter une action
            </button>
          )}
        </div>
      )}
    </div>
  );
}

const dueLabel = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", timeZone: "UTC" });

function ActionLine({
  action,
  today,
  readOnly,
  deletable,
}: {
  action: MeetingAction;
  today: string;
  readOnly: boolean;
  deletable: boolean;
}) {
  const [done, setDone] = useState(action.status === "faite");
  const [error, setError] = useState<string | null>(null);
  const [removed, setRemoved] = useState(false);
  const [pending, startTransition] = useTransition();

  if (removed) return null;

  const overdue = isActionOverdue({ ...action, status: done ? "faite" : "a_faire" }, today);

  return (
    <li className="flex flex-wrap items-start gap-3 px-5 py-3">
      {readOnly ? (
        <span className={`badge shrink-0 ${done ? "bg-state-approved/10 text-state-approved-ink" : "bg-canvas text-ink-soft"}`}>
          {MEETING_ACTION_STATUS_LABELS[done ? "faite" : "a_faire"]}
        </span>
      ) : (
        <label className="flex shrink-0 items-center gap-2 text-xs">
          <input
            type="checkbox"
            className="h-4 w-4"
            checked={done}
            disabled={pending}
            onChange={(event) => {
              const next = event.target.checked;
              setDone(next);
              startTransition(async () => {
                const result = await setMeetingActionDone({ actionId: action.id, done: next });
                if (!result.ok) {
                  // Remise à l'état réel : une case qui mentirait sur ce que la
                  // base contient ferait croire l'action pointée.
                  setDone(!next);
                  setError(result.message ?? "Enregistrement impossible.");
                } else {
                  setError(null);
                }
              });
            }}
          />
          <span className="sr-only">Marquer « {action.title} » comme faite</span>
          <span aria-hidden="true">{MEETING_ACTION_STATUS_LABELS[done ? "faite" : "a_faire"]}</span>
        </label>
      )}

      <div className="min-w-0 flex-1">
        <p className={`text-sm ${done ? "text-ink-faint line-through" : "font-medium"}`}>{action.title}</p>
        <p className="mt-0.5 text-xs text-ink-faint">
          {action.clientName && <>{action.clientName} · </>}
          {action.ownerName ?? "responsable à désigner"}
          {action.dueOn && (
            <span className={overdue ? "text-state-changes-ink" : undefined}>
              {" "}· pour le {dueLabel.format(new Date(`${action.dueOn}T12:00:00Z`))}
              {overdue && " — en retard"}
            </span>
          )}
        </p>
        {error && <p className="mt-1 text-xs text-state-changes-ink" role="alert">{error}</p>}
      </div>

      {deletable && (
        <button
          type="button"
          className="shrink-0 text-xs text-ink-faint hover:text-state-changes-ink hover:underline"
          disabled={pending}
          onClick={() => {
            startTransition(async () => {
              const result = await deleteMeetingAction(action.id);
              if (result.ok) setRemoved(true);
              else setError(result.message ?? "Suppression impossible.");
            });
          }}
        >
          Retirer
        </button>
      )}
    </li>
  );
}
