import { describe, expect, it } from "vitest";
import {
  buildEditorialWatchHtml,
  buildEditorialWatchSubject,
  buildEditorialWatchText,
  watchWaitingCount,
  type EditorialWatchInput,
} from "@/lib/notifications/editorial-watch";

const input: EditorialWatchInput = {
  events: [
    { label: "Réveillon du 31", dateLabel: "le jeudi 31 décembre", daysUntil: 13, waiting: ["Temple Bar", "LE REFUGE"], done: 1 },
    { label: "Galette des rois", dateLabel: "autour du 6 janvier", daysUntil: 19, waiting: [], done: 12 },
  ],
  homeUrl: "https://exemple.test",
};

describe("la veille du calendrier éditorial", () => {
  it("compte ce qui reste à proposer, tous événements confondus", () => {
    expect(watchWaitingCount(input)).toBe(2);
    expect(watchWaitingCount({ ...input, events: [] })).toBe(0);
  });

  it("dit l'essentiel dans l'objet, lisible sans ouvrir", () => {
    expect(buildEditorialWatchSubject(input)).toBe(
      "Calendrier éditorial — 2 événements dans le mois, 2 clients à relancer",
    );
    const allDone = { ...input, events: input.events.map((event) => ({ ...event, waiting: [] })) };
    expect(buildEditorialWatchSubject(allDone)).toContain("tout est proposé");
  });

  it("nomme les clients à relancer, et seulement ceux-là", () => {
    const text = buildEditorialWatchText(input);
    expect(text).toContain("Temple Bar, LE REFUGE");
    expect(text).toContain("Galette des rois, autour du 6 janvier (dans 19 j) — 12 clients, déjà proposé à tous.");
    expect(text).toContain("https://exemple.test");
  });

  /*
   * Le nom d'un client peut contenir une apostrophe ou une esperluette :
   * « L'AUBERGE D'EDGAR », « Hôtel & Spa ». Sans échappement, le corps HTML
   * casse à l'affichage.
   */
  it("échappe les noms dans le corps HTML", () => {
    const html = buildEditorialWatchHtml({
      ...input,
      events: [{ label: "Noël", dateLabel: "le 25 décembre", daysUntil: 7, waiting: ["Hôtel & Spa <Riviera>"], done: 0 }],
    });
    expect(html).toContain("Hôtel &amp; Spa &lt;Riviera&gt;");
    expect(html).not.toContain("<Riviera>");
  });

  it("ne chiffre aucun montant", () => {
    expect(buildEditorialWatchText(input)).not.toMatch(/€|euro|budget|tarif/i);
    expect(buildEditorialWatchHtml(input)).not.toMatch(/€|euro|budget|tarif/i);
  });
});

describe("les villes où rien n’est prévu, dans la veille", () => {
  const base = {
    events: [],
    homeUrl: "https://lyftt-fiche-hebdo.vercel.app",
    localEventsUrl: "https://lyftt-fiche-hebdo.vercel.app/evenements-locaux",
  };

  it("dit l’absence plutôt que d’annoncer « 0 événement »", () => {
    const input = {
      ...base,
      missingCities: [{ label: "Montauban", clientCount: 14 }, { label: "Albi", clientCount: 1 }],
    };
    expect(buildEditorialWatchSubject(input)).toBe(
      "Calendrier éditorial — rien dans le mois, 2 villes à explorer",
    );
    expect(buildEditorialWatchText(input)).toContain("Montauban (14 dossiers)");
    expect(buildEditorialWatchText(input)).toContain("Albi (1 dossier)");
    expect(buildEditorialWatchHtml(input)).toContain("Rien de prévu localement dans ces villes");
  });

  it("donne le lien de la page où la liste se tient", () => {
    const input = { ...base, missingCities: [{ label: "Castres", clientCount: 2 }] };
    expect(buildEditorialWatchText(input)).toContain("/evenements-locaux");
    expect(buildEditorialWatchHtml(input)).toContain("/evenements-locaux");
  });

  it("ne parle pas des villes quand il n’en manque aucune", () => {
    const input = {
      events: [
        { label: "Saint-Valentin", dateLabel: "le samedi 14 février", daysUntil: 25, waiting: [], done: 3 },
      ],
      homeUrl: "https://lyftt-fiche-hebdo.vercel.app",
      missingCities: [],
    };
    expect(buildEditorialWatchText(input)).not.toContain("Rien de prévu localement");
    expect(buildEditorialWatchHtml(input)).not.toContain("Rien de prévu localement");
  });
});
