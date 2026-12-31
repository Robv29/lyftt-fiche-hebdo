"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import Link from "next/link";
import { Icon } from "@/components/Icon";
import { dismissEventProposal, markEventProposed, restoreEventProposal } from "./event-actions";
import type { EventAlertClient, EventAlertRow } from "@/lib/internal/editorial-events-read";

/**
 * Les rendez-vous du calendrier commercial qui arrivent, et les clients
 * concernés.
 *
 * Un restaurant qui découvre la Saint-Valentin le 10 février a perdu la
 * Saint-Valentin : il faut décider, tourner, monter, faire valider, publier.
 * L'encart prévient un mois à l'avance et donne, pour chaque client, le
 * message à copier — c'est la seule chose qui manquait pour que l'information
 * serve à quelque chose.
 *
 * Copier, et non envoyer. Le message part de la main de quelqu'un, qui l'aura
 * relu et qui sait, lui, que ce client ferme en août ou qu'il déteste
 * Halloween. La trace, elle, se pose à la copie : avec onze restaurants au
 * portefeuille, sans elle on écrit deux fois au même et jamais à l'autre.
 */

const DAY = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", timeZone: "Europe/Paris" });

export function EditorialEventAlerts({
  rows,
  canPropose = true,
}: {
  rows: EventAlertRow[];
  /**
   * Le commercial lit, mais n'inscrit pas la trace : la politique de la table le
   * lui refuse. Lui montrer un bouton qui échouerait à tous les coups serait
   * pire que de ne pas le montrer — il lit la liste, et c'est déjà utile avant
   * un rendez-vous.
   */
  canPropose?: boolean;
}) {
  // Rien à préparer : l'encart disparaît plutôt que d'annoncer le vide.
  if (rows.length === 0) return null;

  const waiting = rows.reduce(
    (total, row) => total + row.clients.filter(isWaiting).length,
    0,
  );

  /*
   * Un événement dont **tous** les clients ont reçu une réponse quitte la
   * liste.
   *
   * Il y restait, badge vert « Tout est décidé » en tête, et rouvrait sur les
   * mêmes noms. Au bout de deux matins, celui qui a décidé hier ne distingue
   * plus ce qui l'attend de ce qu'il a déjà tranché, et finit par croire que
   * ses décisions ne sont pas retenues — c'est exactement ce qui a été
   * rapporté.
   *
   * Masqué, pas effacé : une décision se reprend, et le pli en bas de l'encart
   * rend chaque événement décidé à un clic.
   */
  const open = rows.filter((row) => row.clients.some(isWaiting));
  const settled = rows.filter((row) => !row.clients.some(isWaiting));

  return (
    <section className="section-card">
      <div className="section-card-header">
        <div className="min-w-0">
          <p className="eyebrow">Calendrier éditorial</p>
          <h2 className="mt-1 font-semibold">Événements à préparer</h2>
        </div>
        <span className={`badge ${waiting > 0 ? "bg-state-progress/10 text-state-progress-ink" : "bg-[#e6f6f3] text-[#0f766e]"}`}>
          {waiting > 0 ? `${waiting} à proposer` : "Tous proposés"}
        </span>
      </div>
      <p className="px-5 pb-1 pt-3 text-xs leading-relaxed text-ink-soft">
        Un mois d’avance : le temps de décider, tourner, faire valider et publier plusieurs fois.
        Le message est à relire avant de partir — vous savez, vous, qui ferme en août.
      </p>
      {open.length > 0 ? (
        <ul className="divide-y divide-line">
          {open.map((row) => <EventBlock key={`${row.eventId}-${row.eventDate}`} row={row} canPropose={canPropose}/>)}
        </ul>
      ) : (
        <p className="px-5 pb-4 pt-2 text-xs leading-relaxed text-ink-faint">
          Chaque client concerné a reçu une réponse sur les événements qui arrivent. Rien à décider.
        </p>
      )}
      {settled.length > 0 && <SettledEvents rows={settled} canPropose={canPropose}/>}
    </section>
  );
}

/**
 * Les événements entièrement décidés, repliés sous la liste.
 *
 * Le même geste que les clients écartés, un cran au-dessus : ce qui est tranché
 * sort du chemin sans sortir de portée.
 */
function SettledEvents({ rows, canPropose }: { rows: EventAlertRow[]; canPropose: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border-t border-line px-5 py-3">
      <button
        type="button"
        className="text-[11px] font-semibold text-ink-faint hover:underline"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
      >
        {rows.length} événement{rows.length > 1 ? "s" : ""} entièrement décidé{rows.length > 1 ? "s" : ""}
        {open ? " — masquer" : " — voir"}
      </button>
      {open && (
        <ul className="-mx-5 mt-2 divide-y divide-line border-t border-line">
          {rows.map((row) => <EventBlock key={`${row.eventId}-${row.eventDate}`} row={row} canPropose={canPropose}/>)}
        </ul>
      )}
    </div>
  );
}

function EventBlock({ row, canPropose }: { row: EventAlertRow; canPropose: boolean }) {
  const [open, setOpen] = useState(false);
  /*
   * Les décisions prises à l'instant, avant que le serveur ait répondu.
   *
   * Elles vivent ici et non dans chaque ligne : c'est le bloc qui affiche le
   * compte, et un compte qui attend l'aller-retour serveur donne l'impression
   * que le clic n'a rien fait. C'est exactement ce qui s'est passé.
   */
  const [justDismissed, setJustDismissed] = useState<Set<string>>(new Set());

  const dismissedNow = (client: EventAlertClient) =>
    client.dismissedOn !== null || justDismissed.has(client.id);

  const mark = (clientId: string, value: boolean) => {
    setJustDismissed((current) => {
      const next = new Set(current);
      if (value) next.add(clientId);
      else next.delete(clientId);
      return next;
    });
  };

  const waiting = row.clients.filter((client) => isWaiting(client) && !justDismissed.has(client.id));
  const dismissed = row.clients.filter(dismissedNow);
  const todo = row.clients.filter((client) => !dismissedNow(client));

  return (
    <li className="px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <strong className="block text-sm">
            {row.label}
            {row.cityLabel && (
              <span className="ml-2 rounded-full bg-[#eef2ff] px-2 py-0.5 text-[10px] font-semibold text-[#3730a3] align-middle">
                <Icon name="map" className="mr-1 inline h-3 w-3 align-[-2px]"/>{row.cityLabel}
              </span>
            )}
          </strong>
          <p className="mt-0.5 text-xs text-ink-faint">
            {row.dateLabel} · dans {row.daysUntil} jour{row.daysUntil > 1 ? "s" : ""} · réponse souhaitée avant le {row.decideByLabel}
          </p>
        </div>
        <span className={`badge ${waiting.length > 0 ? "bg-state-progress/10 text-state-progress-ink" : "bg-[#e8f8f1] text-state-approved-ink"}`}>
          {waiting.length > 0
            ? `${waiting.length} client${waiting.length > 1 ? "s" : ""} sur ${row.clients.length}`
            : "Tout est décidé"}
        </span>
      </div>
      <button
        type="button"
        className="mt-2 text-[11px] font-semibold text-[#0b63ad] hover:underline"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
      >
        {open ? "Masquer les clients" : `Voir les ${todo.length} clients concernés`}
      </button>
      {open && (
        <>
          <ul className="mt-2.5 space-y-2.5">
            {todo.map((client) => (
              <EventClientRow
                key={client.id}
                row={row}
                client={client}
                canPropose={canPropose}
                dismissed={false}
                onDismissChange={(value) => mark(client.id, value)}
              />
            ))}
          </ul>
          {dismissed.length > 0 && (
            <DismissedGroup row={row} clients={dismissed} canPropose={canPropose} onRestore={(id) => mark(id, false)}/>
          )}
        </>
      )}
    </li>
  );
}

/**
 * Les clients écartés, repliés hors de la liste à faire.
 *
 * Écarter doit se voir : la ligne quitte la liste. La garder au milieu des
 * autres avec un badge gris, c'était laisser croire que le clic n'avait rien
 * fait — et c'est ce qui a été rapporté.
 */
function DismissedGroup({
  row,
  clients,
  canPropose,
  onRestore,
}: {
  row: EventAlertRow;
  clients: EventAlertClient[];
  canPropose: boolean;
  onRestore: (clientId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-2.5 rounded-xl bg-surface-muted/60 px-3 py-2">
      <button
        type="button"
        className="text-[11px] font-semibold text-ink-faint hover:underline"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
      >
        {clients.length} écarté{clients.length > 1 ? "s" : ""} {open ? "— masquer" : "— voir"}
      </button>
      {open && (
        <ul className="mt-2 space-y-2">
          {clients.map((client) => (
            <EventClientRow
              key={client.id}
              row={row}
              client={client}
              canPropose={canPropose}
              dismissed
              onDismissChange={(value) => { if (!value) onRestore(client.id); }}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function EventClientRow({
  row,
  client,
  canPropose,
  dismissed,
  onDismissChange,
}: {
  row: EventAlertRow;
  client: EventAlertClient;
  canPropose: boolean;
  /** L'état vient du bloc : c'est lui qui tient le compte et qui range les lignes. */
  dismissed: boolean;
  onDismissChange: (dismissed: boolean) => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [copied, setCopied] = useState(false);
  const [fallback, setFallback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const done = client.copiedOn !== null || copied;
  const target = { clientId: client.id, eventId: row.eventId, eventDate: row.eventDate };

  const copy = () => {
    setError(null);
    void navigator.clipboard?.writeText(client.message).then(
      () => {
        setCopied(true);
        setFallback(null);
        startTransition(async () => {
          const result = await markEventProposed(target);
          if (!result.ok) setError(result.message ?? null);
          router.refresh();
        });
      },
      // Presse-papiers refusé (permission, contexte non sécurisé) : on montre le texte.
      () => setFallback(client.message),
    );
  };

  /*
   * Écarter : la décision la plus fréquente en lisant la liste.
   *
   * La ligne quitte la liste tout de suite, avant la réponse du serveur. Un
   * clic qui ne change rien pendant une seconde se refait — ou se croit perdu.
   */
  const dismiss = () => {
    setError(null);
    onDismissChange(true);
    startTransition(async () => {
      const result = await dismissEventProposal(target);
      if (!result.ok) {
        onDismissChange(false);
        setError(result.message ?? null);
        return;
      }
      router.refresh();
    });
  };

  const restore = () => {
    setError(null);
    onDismissChange(false);
    startTransition(async () => {
      const result = await restoreEventProposal(target);
      if (!result.ok) {
        onDismissChange(true);
        setError(result.message ?? null);
        return;
      }
      router.refresh();
    });
  };

  return (
    <li className={`rounded-xl border bg-canvas px-3 py-2.5 ${dismissed ? "opacity-70" : ""}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <Link href={`/clients/${client.id}`} className="text-sm font-semibold underline-offset-2 hover:underline">
            {client.name}
          </Link>
          {client.typeLabel && <span className="ml-2 text-xs text-ink-faint">{client.typeLabel}</span>}
        </div>
        {dismissed ? (
          <span className="badge bg-surface-muted text-ink-faint">
            {client.dismissedOn ? `Écarté le ${DAY.format(new Date(client.dismissedOn))}` : "Écarté"}
          </span>
        ) : !canPropose ? (
          client.copiedOn !== null && (
            <span className="badge bg-[#e8f8f1] text-state-approved-ink">
              <Icon name="check" className="h-3.5 w-3.5"/>
              Proposé le {DAY.format(new Date(client.copiedOn))}
            </span>
          )
        ) : done ? (
          <span className="badge bg-[#e8f8f1] text-state-approved-ink">
            <Icon name="check" className="h-3.5 w-3.5"/>
            {client.copiedOn ? `Proposé le ${DAY.format(new Date(client.copiedOn))}` : "Copié"}
          </span>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn-secondary text-xs" disabled={pending} onClick={copy}>
              <Icon name="copy" className="h-3.5 w-3.5"/>Copier le message
            </button>
            <button
              type="button"
              className="rounded-full border border-line px-2.5 py-1 text-[11px] font-semibold text-ink-faint hover:bg-surface-muted hover:text-ink"
              disabled={pending}
              onClick={dismiss}
              title="Ce client ne recevra pas de message pour cet événement."
            >
              Ne pas envoyer
            </button>
          </div>
        )}
      </div>
      {dismissed && canPropose && (
        <button type="button" className="mt-1.5 text-[11px] text-ink-faint hover:underline" disabled={pending} onClick={restore}>
          Remettre dans la liste
        </button>
      )}
      {done && !dismissed && canPropose && (
        <button type="button" className="mt-1.5 text-[11px] text-ink-faint hover:underline" disabled={pending} onClick={copy}>
          Copier à nouveau
        </button>
      )}
      {error && <p className="mt-1.5 text-xs text-state-changes-ink">{error}</p>}
      {fallback && (
        <>
          <p className="mt-2 text-xs text-ink-soft">Copie automatique refusée par le navigateur — le message est ci-dessous.</p>
          <textarea readOnly className="field mt-1.5 h-40 bg-white text-xs" value={fallback}/>
        </>
      )}
    </li>
  );
}

/**
 * Un client qui attend encore une décision.
 *
 * Ni copié, ni écarté. C'est le seul compte qui vaut : une liste qui annonce
 * « 14 à proposer » alors que douze ont déjà reçu une réponse est une liste
 * qu'on cesse d'ouvrir.
 */
function isWaiting(client: EventAlertClient): boolean {
  return client.copiedOn === null && client.dismissedOn === null;
}
