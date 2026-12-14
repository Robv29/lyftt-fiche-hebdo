"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "../clients/actions";
import { Icon } from "@/components/Icon";
import { SIGNAL_SCALE } from "@/lib/domain/meeting-signal";
import { ANNOUNCED_RHYTHM_MAX, clientDossierLine } from "@/lib/domain/client-dossier";
import type { IncompleteDossier } from "@/lib/internal/client-dossier-read";

/**
 * Le moment « Un nouveau client ? » de la réunion tenue en plein écran.
 *
 * Demandé tel quel : « parfois il peut y avoir des nouveaux clients qui
 * arrivent et qui n'ont pas encore de fiches clients renseignées. Donc là, la
 * bonne idée, c'est de venir demander si un nouveau client ajouté. »
 *
 * Deux champs, et c'est tout. L'onboarding complet demande une vingtaine de
 * réponses : au milieu d'une réunion, il ne se remplit pas, il se reporte — et
 * le client arrivé le mercredi disparaît jusqu'à ce que quelqu'un s'en
 * souvienne. Le nom et le rythme suffisent à ne pas le perdre ; la fiche se
 * remplit après, et le point rouge de l'onglet Clients le rappelle.
 *
 * L'écriture passe par `createClient`, l'action qui crée déjà les clients, en
 * mode esquisse. Pas de seconde action jumelle : deux chemins d'écriture
 * finissent par diverger, et c'est le portefeuille qui le découvre.
 */
export function NewClientStep({
  incomplete,
  readOnly,
}: {
  incomplete: readonly IncompleteDossier[];
  readOnly: boolean;
}) {
  const [asked, setAsked] = useState<boolean | null>(null);
  const [added, setAdded] = useState<string[]>([]);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();

  const submit = (formData: FormData) => {
    formData.set("mode", "esquisse");
    const name = String(formData.get("name") ?? "").trim();
    start(async () => {
      const result = await createClient(formData);
      setFeedback({ ok: result.ok, message: result.message ?? (result.ok ? "Client ajouté." : "Ajout impossible.") });
      if (result.ok) {
        setAdded((current) => [...current, name]);
        /*
         * La liste des fiches à compléter est rendue côté serveur : sans ce
         * rafraîchissement, le client qu'on vient d'inscrire n'y apparaissait
         * pas, et la pastille du menu restait au compte d'avant.
         */
        router.refresh();
      }
    });
  };

  return (
    <div className="space-y-5">
      <section className="section-card px-5 py-6 sm:px-6">
        <h2 className="text-xl font-semibold leading-tight sm:text-2xl">
          Un client est-il arrivé cette semaine ?
        </h2>
        <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-ink-soft sm:text-base">
          Deux champs suffisent pour ne pas le perdre. Sa fiche se remplira après.
        </p>

        <div className="mt-4 flex flex-col gap-2.5 sm:flex-row" role="radiogroup" aria-label="Un nouveau client cette semaine">
          <button
            type="button"
            role="radio"
            aria-checked={asked === false}
            className={`min-h-[4.5rem] flex-1 rounded-2xl border-2 px-5 py-4 text-left text-base font-semibold transition-transform active:scale-[.98] sm:text-lg ${
              asked === false ? "border-ink bg-ink text-white" : "border-line bg-white hover:border-ink/40"
            }`}
            onClick={() => setAsked(false)}
          >
            Non, personne
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={asked === true}
            disabled={readOnly}
            className={`min-h-[4.5rem] flex-1 rounded-2xl border-2 px-5 py-4 text-left text-base font-semibold transition-transform active:scale-[.98] disabled:opacity-60 sm:text-lg ${
              asked === true ? "border-ink bg-ink text-white" : "border-line bg-white hover:border-ink/40"
            }`}
            onClick={() => setAsked(true)}
          >
            Oui, un nouveau client
          </button>
        </div>

        {asked === true && !readOnly && (
          <form action={submit} className="mt-5 space-y-4 border-t pt-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="new-client-name">Le nom du client</label>
                <input
                  id="new-client-name"
                  name="name"
                  required
                  maxLength={120}
                  className="field text-base"
                  placeholder="Garage des Carmes"
                />
              </div>
              <div>
                <label className="label" htmlFor="new-client-rhythm">Publications par mois</label>
                <input
                  id="new-client-rhythm"
                  name="announcedMonthlyPublications"
                  type="number"
                  required
                  min={1}
                  max={ANNOUNCED_RHYTHM_MAX}
                  defaultValue={8}
                  className="field w-28 text-base"
                />
                <p className="mt-1 text-[11px] leading-relaxed text-ink-faint">
                  Ce qui a été annoncé. La répartition entre photos, vidéos, stories et visuels
                  se décidera en remplissant la fiche.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button type="submit" className="btn-primary px-5 py-3 text-base" disabled={pending}>
                {pending ? "Ajout en cours…" : "Ajouter ce client"}
              </button>
              {feedback && (
                <span role="status" className={`text-xs ${feedback.ok ? "text-state-approved-ink" : "text-state-changes-ink"}`}>
                  {feedback.message}
                </span>
              )}
            </div>
          </form>
        )}

        {added.length > 0 && (
          <p className="mt-4 flex items-start gap-2 rounded-xl border border-line bg-canvas px-3 py-2.5 text-sm">
            <Icon name={SIGNAL_SCALE.ok.icon} className={`mt-0.5 h-4 w-4 shrink-0 ${SIGNAL_SCALE.ok.text}`}/>
            <span>
              Ajouté{added.length > 1 ? "s" : ""} aujourd’hui : {added.join(", ")}.
              {" "}La fiche reste à compléter dans Clients.
            </span>
          </p>
        )}
      </section>

      {/*
        Les fiches déjà en attente. Elles sont là pour que le chef de projet
        les voie en réunion : le point rouge de la barre dit qu'il y en a, cette
        liste dit lesquelles et ce qui leur manque.
      */}
      {incomplete.length > 0 && (
        <section className="section-card px-5 py-5">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <Icon name={SIGNAL_SCALE.alert.icon} className={`h-4 w-4 ${SIGNAL_SCALE.alert.text}`}/>
            {incomplete.length} fiche{incomplete.length > 1 ? "s" : ""} à compléter
          </h3>
          <ul className="mt-3 space-y-2">
            {incomplete.map((dossier) => (
              <li key={dossier.id} className="rounded-xl border border-line bg-canvas px-3 py-2.5">
                <Link href={`/clients/${dossier.id}`} className="text-sm font-semibold hover:underline">
                  {dossier.name}
                </Link>
                <p className="mt-0.5 text-xs leading-relaxed text-ink-soft">
                  {clientDossierLine(dossier.gaps)}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
