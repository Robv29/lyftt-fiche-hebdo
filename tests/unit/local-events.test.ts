import { describe, expect, it } from "vitest";
import {
  citiesWithoutLocalEvents,
  cityKey,
  cityKeysOf,
  localAsEditorialEvent,
  localEventConcerns,
  parseLocalEventTypes,
  upcomingLocalEvents,
  type LocalEvent,
} from "@/lib/domain/local-events";
import { EVENT_DECISION_DAYS, eventClientMessage } from "@/lib/domain/editorial-events";

const event = (overrides: Partial<LocalEvent> = {}): LocalEvent => ({
  id: "11111111-1111-1111-1111-111111111111",
  label: "Marché de Noël",
  city: "Montauban",
  date: "2027-01-10",
  angle: "montrer le stand et annoncer les horaires",
  types: [],
  approximate: false,
  ...overrides,
});

describe("la ville, réduite à ce qui permet de la comparer", () => {
  it("ignore la casse, les accents et les traits d’union", () => {
    expect(cityKey("Saint-Étienne")).toBe("saint etienne");
    expect(cityKey("SAINT ETIENNE")).toBe("saint etienne");
    expect(cityKey("saint-etienne")).toBe("saint etienne");
  });

  it("laisse tomber le code postal collé devant", () => {
    expect(cityKey("82000 Montauban")).toBe("montauban");
    expect(cityKey("Montauban 82000")).toBe("montauban");
  });

  it("garde les villes différentes, différentes", () => {
    expect(cityKey("Albi")).not.toBe(cityKey("Alby"));
  });
});

describe("les dossiers qui couvrent plusieurs villes", () => {
  it("les sépare toutes", () => {
    expect(cityKeysOf("Marseille, Nice, Bordeaux et Lyon")).toEqual([
      "marseille", "nice", "bordeaux", "lyon",
    ]);
  });

  it("ne coupe pas un nom de ville sur son trait d’union", () => {
    // « Mont-de-Marsan » contient « de », pas « et » : il doit rester entier.
    expect(cityKeysOf("Mont-de-Marsan et Dax")).toEqual(["mont de marsan", "dax"]);
    expect(cityKeysOf("Cernay-la-Ville")).toEqual(["cernay la ville"]);
  });

  it("ne compte pas deux fois la même ville", () => {
    expect(cityKeysOf("Toulouse, toulouse")).toEqual(["toulouse"]);
  });

  it("rend une liste vide plutôt que de deviner", () => {
    expect(cityKeysOf(null)).toEqual([]);
    expect(cityKeysOf("")).toEqual([]);
    expect(cityKeysOf("  ")).toEqual([]);
  });
});

describe("les événements locaux à préparer", () => {
  it("retient ce qui tombe dans le mois qui vient", () => {
    const found = upcomingLocalEvents([event({ date: "2027-01-10" })], "2026-12-21");
    expect(found).toHaveLength(1);
    expect(found[0].daysUntil).toBe(20);
  });

  it("laisse de côté ce qui est passé", () => {
    expect(upcomingLocalEvents([event({ date: "2026-12-06" })], "2026-12-21")).toEqual([]);
  });

  it("laisse de côté ce qui est encore loin", () => {
    // Au-delà de trente jours : prévenir trop tôt, c'est prévenir pour rien.
    expect(upcomingLocalEvents([event({ date: "2027-03-01" })], "2026-12-21")).toEqual([]);
  });

  it("compte la date limite de décision comme le calendrier national", () => {
    const [found] = upcomingLocalEvents([event({ date: "2027-01-20" })], "2026-12-21");
    expect(found.decideBy).toBe("2027-01-06");
    expect(found.daysUntil - EVENT_DECISION_DAYS).toBe(16);
  });

  it("ne promet pas une décision dans le passé quand c’est imminent", () => {
    const [found] = upcomingLocalEvents([event({ date: "2026-12-26" })], "2026-12-21");
    expect(found.decideBy).toBe("2026-12-21");
  });

  it("classe du plus proche au plus lointain", () => {
    const found = upcomingLocalEvents(
      [
        event({ id: "22222222-2222-2222-2222-222222222222", date: "2027-01-15" }),
        event({ id: "33333333-3333-3333-3333-333333333333", date: "2026-12-28" }),
      ],
      "2026-12-21",
    );
    expect(found.map((entry) => entry.date)).toEqual(["2026-12-28", "2027-01-15"]);
  });

  it("garde un identifiant distinct de ceux du calendrier national", () => {
    const [found] = upcomingLocalEvents([event({ label: "Saint-Valentin" })], "2026-12-21");
    // Une brocante baptisée « Saint-Valentin » ne doit pas écraser la vraie.
    expect(found.event.id).toBe("local:11111111-1111-1111-1111-111111111111");
    expect(found.event.id).not.toBe("saint-valentin");
  });
});

describe("qui est concerné par un événement local", () => {
  it("les dossiers de la ville, et eux seuls", () => {
    expect(localEventConcerns(event(), ["montauban"])).toBe(true);
    expect(localEventConcerns(event(), ["toulouse", "montauban"])).toBe(true);
    expect(localEventConcerns(event(), ["nice"])).toBe(false);
  });

  it("personne, quand le dossier n’a pas de ville", () => {
    // On ne devine pas où travaille un client.
    expect(localEventConcerns(event(), [])).toBe(false);
  });

  it("reconnaît la ville quelle que soit la façon dont elle est écrite", () => {
    expect(localEventConcerns(event({ city: "MONTAUBAN" }), ["montauban"])).toBe(true);
    expect(localEventConcerns(event({ city: "Saint-Étienne" }), ["saint etienne"])).toBe(true);
  });
});

describe("le message d’un événement local", () => {
  it("s’écrit exactement comme celui d’un événement national", () => {
    const [upcoming] = upcomingLocalEvents([event({ date: "2027-01-10" })], "2026-12-21");
    const message = eventClientMessage({ upcoming, clientName: "Le Comptoir" });

    expect(message.startsWith("Hello !")).toBe(true);
    expect(message).toContain("Marché de Noël");
    expect(message).toContain("Le Comptoir");
    expect(message).toContain("montrer le stand");
    // Jamais de signature, jamais de montant.
    expect(message).not.toContain("LYFTT");
    expect(message).not.toMatch(/\d+\s?(€|euros)/);
  });

  it("dit « autour du » quand la date n’est pas confirmée", () => {
    const [upcoming] = upcomingLocalEvents([event({ approximate: true })], "2026-12-21");
    const message = eventClientMessage({ upcoming, clientName: "Le Comptoir" });
    expect(message).toContain("autour du");
  });
});

describe("les villes où rien n’est prévu", () => {
  const cities = new Map([
    ["montauban", { label: "Montauban", clientCount: 14 }],
    ["toulouse", { label: "Toulouse", clientCount: 9 }],
    ["albi", { label: "Albi", clientCount: 1 }],
  ]);

  it("ne retient que celles sans aucun événement à l’horizon", () => {
    const missing = citiesWithoutLocalEvents({
      cities,
      events: [event({ city: "Toulouse", date: "2027-01-10" })],
      today: "2026-12-21",
      horizonDays: 60,
    });
    expect(missing.map((city) => city.key)).toEqual(["montauban", "albi"]);
  });

  it("met devant les villes où l’oubli coûte le plus", () => {
    const missing = citiesWithoutLocalEvents({ cities, events: [], today: "2026-12-21" });
    expect(missing.map((city) => city.label)).toEqual(["Montauban", "Toulouse", "Albi"]);
  });

  it("ne considère pas comme couverte une ville dont l’événement est passé", () => {
    const missing = citiesWithoutLocalEvents({
      cities,
      events: [event({ city: "Albi", date: "2026-12-06" })],
      today: "2026-12-21",
      horizonDays: 60,
    });
    expect(missing.map((city) => city.key)).toContain("albi");
  });

  it("ne considère pas comme couverte une ville dont l’événement est trop loin", () => {
    const missing = citiesWithoutLocalEvents({
      cities,
      events: [event({ city: "Albi", date: "2027-06-01" })],
      today: "2026-12-21",
      horizonDays: 60,
    });
    expect(missing.map((city) => city.key)).toContain("albi");
  });
});

describe("les typologies enregistrées", () => {
  it("garde celles qu’on connaît", () => {
    expect(parseLocalEventTypes(["restaurant"])).toEqual(["restaurant"]);
  });

  it("ignore une typologie disparue plutôt que d’échouer", () => {
    // La liste des typologies bouge ; une ligne de l'an dernier reste lisible.
    expect(parseLocalEventTypes(["restaurant", "typologie-abandonnee"])).toEqual(["restaurant"]);
    expect(parseLocalEventTypes(null)).toEqual([]);
    expect(parseLocalEventTypes("restaurant")).toEqual([]);
  });

  it("ne garde pas deux fois la même", () => {
    expect(parseLocalEventTypes(["restaurant", "restaurant"])).toEqual(["restaurant"]);
  });
});

describe("l’habillage d’un événement local en événement du calendrier", () => {
  it("reprend le nom, l’angle et le caractère approximatif", () => {
    const dressed = localAsEditorialEvent(event({ approximate: true }));
    expect(dressed.label).toBe("Marché de Noël");
    expect(dressed.angle).toBe("montrer le stand et annoncer les horaires");
    expect(dressed.approximate).toBe(true);
  });
});

describe("un événement daté sans ville", () => {
  const partout = (): LocalEvent => ({
    id: "44444444-4444-4444-4444-444444444444",
    label: "France – Galles",
    city: null,
    date: "2027-02-06",
    angle: "proposer la retransmission et remplir la salle au coup d’envoi",
    types: ["bar", "restaurant"],
    approximate: false,
  });

  it("concerne tous les dossiers, où qu’ils soient", () => {
    expect(localEventConcerns(partout(), ["montauban"])).toBe(true);
    expect(localEventConcerns(partout(), ["nice"])).toBe(true);
    // Même un dossier dont la ville n'est pas renseignée : seule la typologie trie.
    expect(localEventConcerns(partout(), [])).toBe(true);
  });

  it("ne fait pas passer une ville pour couverte", () => {
    // Un match à la télévision ne donne rien à raconter sur Montauban.
    const missing = citiesWithoutLocalEvents({
      cities: new Map([["montauban", { label: "Montauban", clientCount: 13 }]]),
      events: [partout()],
      today: "2026-12-21",
      horizonDays: 60,
    });
    expect(missing.map((city) => city.key)).toEqual(["montauban"]);
  });
});
