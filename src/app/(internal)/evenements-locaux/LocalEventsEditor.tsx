"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Icon } from "@/components/Icon";
import { PageHeader } from "@/components/ui";
import { LYFTT_CLIENT_TYPES, type LyfttClientType } from "@/lib/domain/hashtags";
import type { LocalEvent } from "@/lib/domain/local-events";
import { addLocalEvent, deleteLocalEvent } from "./actions";

/**
 * Saisir les événements locaux, et voir les villes où rien n'est prévu.
 *
 * Le formulaire tient en cinq champs parce qu'il sera rempli une fois par mois,
 * à la chaîne : un formulaire long ne se remplit pas douze fois.
 *
 * Les villes sont proposées, jamais imposées : elles viennent des dossiers, et
 * une ville tapée de travers — « Montaubant » — ne préviendrait personne sans
 * rien signaler. La liste déroulante épargne la faute de frappe.
 */

const DAY = new Intl.DateTimeFormat("fr-FR", {
  weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
});

export interface CityCount {
  key: string;
  label: string;
  clientCount: number;
}

export function LocalEventsEditor({
  events,
  cities,
  missing,
  canWrite,
  today,
  maxDate,
}: {
  events: LocalEvent[];
  cities: CityCount[];
  missing: CityCount[];
  canWrite: boolean;
  today: string;
  maxDate: string;
}) {
  return (
    <div className="space-y-7">
      <PageHeader
        eyebrow="Calendrier éditorial"
        title="Événements locaux"
        description="Les fêtes nationales se calculent toutes seules. Un marché de Noël, une brocante ou un festival, non : il faut que quelqu’un sache la date. Ce que vous écrivez ici arrive sur l’accueil un mois avant, avec le message à copier pour chaque client de la ville."
      />

      {canWrite && <AddForm cities={cities} today={today} maxDate={maxDate}/>}

      <MissingCities missing={missing}/>

      <section className="section-card">
        <div className="section-card-header">
          <h2 className="font-semibold">À venir</h2>
          <span className="badge bg-surface-muted text-ink-soft">{events.length}</span>
        </div>
        {events.length === 0 ? (
          <p className="px-5 py-6 text-sm text-ink-soft">
            Rien dans la liste. Tant qu’elle est vide, l’accueil ne parle que des fêtes nationales.
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {events.map((event) => <EventRow key={event.id} event={event} canWrite={canWrite}/>)}
          </ul>
        )}
      </section>
    </div>
  );
}

function MissingCities({ missing }: { missing: CityCount[] }) {
  if (missing.length === 0) return null;
  return (
    <section className="section-card border-state-progress/40">
      <div className="section-card-header">
        <div className="min-w-0">
          <h2 className="font-semibold">Villes sans rien de prévu</h2>
          <p className="mt-0.5 text-xs text-ink-faint">Dans les deux prochains mois.</p>
        </div>
        <span className="badge bg-state-progress/10 text-state-progress-ink">{missing.length}</span>
      </div>
      <p className="px-5 pb-1 pt-3 text-xs leading-relaxed text-ink-soft">
        Ce n’est pas une liste de villes endormies : c’est une liste que personne n’a encore
        remplie. Celles du haut portent le plus de dossiers — c’est là que l’oubli coûte le plus.
      </p>
      <ul className="flex flex-wrap gap-2 px-5 pb-4 pt-3">
        {missing.map((city) => (
          <li key={city.key} className="rounded-full bg-surface-muted px-3 py-1 text-xs">
            <strong className="font-semibold">{city.label}</strong>
            <span className="ml-1.5 text-ink-faint">
              {city.clientCount} dossier{city.clientCount > 1 ? "s" : ""}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function AddForm({ cities, today, maxDate }: { cities: CityCount[]; today: string; maxDate: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [label, setLabel] = useState("");
  const [city, setCity] = useState("");
  const [date, setDate] = useState("");
  const [angle, setAngle] = useState("");
  const [types, setTypes] = useState<LyfttClientType[]>([]);
  const [approximate, setApproximate] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);

  const toggle = (id: LyfttClientType) => {
    setTypes((current) => (current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]));
  };

  const submit = () => {
    setError(null);
    startTransition(async () => {
      const result = await addLocalEvent({ label, city, date, angle, types, approximate });
      if (!result.ok) {
        setError(result.message ?? "Événement non enregistré.");
        return;
      }
      setAdded(label);
      /*
       * La ville reste, le reste part. On saisit une ville à la fois : trois
       * événements à Montauban se suivent, et retaper « Montauban » trois fois
       * est la raison pour laquelle on ne remplit pas une liste.
       */
      setLabel("");
      setDate("");
      setAngle("");
      setTypes([]);
      setApproximate(false);
      router.refresh();
    });
  };

  // La ville est facultative : vide, l'événement vaut pour tout le portefeuille.
  const ready = label.trim().length >= 3 && date !== "" && angle.trim().length >= 3;

  return (
    <section className="section-card">
      <div className="section-card-header">
        <h2 className="font-semibold">Ajouter un événement</h2>
      </div>
      <div className="grid gap-3 px-5 py-4 sm:grid-cols-2">
        <label className="block text-xs font-semibold text-ink-soft">
          Nom
          <input
            className="field mt-1 font-normal"
            value={label}
            maxLength={90}
            placeholder="Marché de Noël"
            onChange={(event) => setLabel(event.target.value)}
          />
        </label>

        <label className="block text-xs font-semibold text-ink-soft">
          Ville
          <input
            className="field mt-1 font-normal"
            value={city}
            list="villes-portefeuille"
            maxLength={60}
            placeholder="Montauban"
            onChange={(event) => setCity(event.target.value)}
          />
          <datalist id="villes-portefeuille">
            {cities.map((entry) => <option key={entry.key} value={entry.label}/>)}
          </datalist>
          <span className="mt-1 block font-normal text-[11px] text-ink-faint">
            Laissez vide pour que l’événement vaille partout — un match du Tournoi, par exemple.
            Une ville hors de la liste ne concernerait, elle, aucun client.
          </span>
        </label>

        <label className="block text-xs font-semibold text-ink-soft">
          Date
          <input
            type="date"
            className="field mt-1 font-normal"
            value={date}
            min={today}
            max={maxDate}
            onChange={(event) => setDate(event.target.value)}
          />
        </label>

        <label className="block text-xs font-semibold text-ink-soft">
          C’est l’occasion de…
          <input
            className="field mt-1 font-normal"
            value={angle}
            maxLength={160}
            placeholder="montrer le stand et annoncer les horaires"
            onChange={(event) => setAngle(event.target.value)}
          />
          <span className="mt-1 block font-normal text-[11px] text-ink-faint">
            Un verbe à l’infinitif : la phrase du message commence par « c’est l’occasion de ».
          </span>
        </label>

        <fieldset className="sm:col-span-2">
          <legend className="text-xs font-semibold text-ink-soft">
            Typologies concernées <span className="font-normal text-ink-faint">— aucune cochée = tous les dossiers de la ville</span>
          </legend>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {LYFTT_CLIENT_TYPES.map((entry) => {
              const on = types.includes(entry.id);
              return (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => toggle(entry.id)}
                  aria-pressed={on}
                  className={`rounded-full px-3 py-1 text-xs ${on ? "bg-[#0b63ad] text-white" : "bg-surface-muted text-ink-soft"}`}
                >
                  {entry.label}
                </button>
              );
            })}
          </div>
        </fieldset>

        <label className="flex items-center gap-2 text-xs text-ink-soft sm:col-span-2">
          <input type="checkbox" checked={approximate} onChange={(event) => setApproximate(event.target.checked)}/>
          Date encore à confirmer — le message dira « autour du… » plutôt qu’une date ferme.
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t border-line px-5 py-3">
        <button type="button" className="btn-primary text-sm" disabled={!ready || pending} onClick={submit}>
          <Icon name="plus" className="h-4 w-4"/>Ajouter
        </button>
        {error && <p className="text-xs text-state-changes-ink">{error}</p>}
        {!error && added && <p className="text-xs text-ink-faint">« {added} » ajouté. Ville gardée pour le suivant.</p>}
      </div>
    </section>
  );
}

function EventRow({ event, canWrite }: { event: LocalEvent; canWrite: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remove = () => {
    setError(null);
    startTransition(async () => {
      const result = await deleteLocalEvent({ id: event.id });
      if (!result.ok) {
        setError(result.message ?? "Événement non supprimé.");
        setConfirming(false);
        return;
      }
      router.refresh();
    });
  };

  const typeLabels = event.types
    .map((id) => LYFTT_CLIENT_TYPES.find((entry) => entry.id === id)?.label)
    .filter((entry): entry is string => Boolean(entry));

  return (
    <li className="px-5 py-3.5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <strong className="block text-sm">{event.label}</strong>
          <p className="mt-0.5 text-xs text-ink-faint">
            <Icon name="map" className="mr-1 inline h-3 w-3 align-[-2px]"/>{event.city ?? "Partout"}
            {" · "}
            {event.approximate ? "autour du " : ""}
            {DAY.format(new Date(`${event.date}T00:00:00Z`))}
          </p>
          <p className="mt-1 text-xs text-ink-soft">C’est l’occasion de {event.angle}.</p>
          <p className="mt-1 text-[11px] text-ink-faint">
            {typeLabels.length > 0 ? typeLabels.join(" · ") : "Tous les dossiers de la ville"}
          </p>
        </div>
        {canWrite && (
          confirming ? (
            <div className="flex items-center gap-2">
              <button type="button" className="btn-secondary text-xs" disabled={pending} onClick={remove}>
                Confirmer
              </button>
              <button type="button" className="text-[11px] text-ink-faint hover:underline" onClick={() => setConfirming(false)}>
                Annuler
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="text-[11px] font-semibold text-ink-faint hover:text-ink hover:underline"
              onClick={() => setConfirming(true)}
            >
              Retirer
            </button>
          )
        )}
      </div>
      {error && <p className="mt-1.5 text-xs text-state-changes-ink">{error}</p>}
    </li>
  );
}
