import { describe, expect, it } from "vitest";
import {
  EDITORIAL_EVENTS,
  EVENT_DECISION_DAYS,
  daysBetween,
  easterSunday,
  elide,
  eventConcerns,
  eventClientMessage,
  eventDate,
  formatEventDate,
  mothersDayFr,
  upcomingEvents,
  weekdayOf,
} from "@/lib/domain/editorial-events";

const event = (id: string) => EDITORIAL_EVENTS.find((entry) => entry.id === id)!;

describe("les dates du calendrier éditorial", () => {
  it("calcule Pâques, au lieu de la tabuler", () => {
    // Dates publiées : 2026-04-05, 2027-03-28, 2030-04-21.
    expect(easterSunday(2026)).toBe("2026-04-05");
    expect(easterSunday(2027)).toBe("2027-03-28");
    expect(easterSunday(2030)).toBe("2030-04-21");
  });

  /*
   * Dernier dimanche de mai, sauf quand la Pentecôte tombe ce jour-là : la
   * fête est alors reportée au premier dimanche de juin. En 2026 la Pentecôte
   * tombe le 24 mai et le dernier dimanche est le 31 : aucun report.
   */
  it("applique la règle française de la fête des mères, report compris", () => {
    expect(mothersDayFr(2026)).toBe("2026-05-31");
    expect(weekdayOf(mothersDayFr(2026))).toBe(7);
    // 2027 : Pentecôte le 16 mai, dernier dimanche le 30 → pas de report.
    expect(mothersDayFr(2027)).toBe("2027-05-30");
    // 2004 : Pentecôte le 30 mai, dernier dimanche de mai aussi → report au 6 juin.
    expect(mothersDayFr(2004)).toBe("2004-06-06");
  });

  it("place le Black Friday et le Beaujolais sur le bon jour de la semaine", () => {
    const friday = eventDate(event("black-friday"), 2026);
    expect(weekdayOf(friday)).toBe(5);
    expect(friday).toBe("2026-11-27");
    const thursday = eventDate(event("beaujolais"), 2026);
    expect(weekdayOf(thursday)).toBe(4);
    expect(thursday).toBe("2026-11-19");
  });

  it("place la fête des pères un dimanche", () => {
    expect(weekdayOf(eventDate(event("fete-peres"), 2026))).toBe(7);
    expect(eventDate(event("fete-peres"), 2026)).toBe("2026-06-21");
  });

  it("ouvre les soldes un mercredi, jamais trop tard dans le mois", () => {
    for (const year of [2026, 2027, 2028, 2029, 2030]) {
      const winter = eventDate(event("soldes-hiver"), year);
      expect(weekdayOf(winter)).toBe(3);
      expect(Number(winter.slice(8, 10))).toBeLessThanOrEqual(12);
      const summer = eventDate(event("soldes-ete"), year);
      expect(weekdayOf(summer)).toBe(3);
      expect(Number(summer.slice(8, 10))).toBeLessThanOrEqual(28);
    }
  });

  it("donne une date à chaque événement, toutes années confondues", () => {
    for (const entry of EDITORIAL_EVENTS) {
      for (const year of [2026, 2027, 2028]) {
        const date = eventDate(entry, year);
        expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(Number.isNaN(Date.parse(date))).toBe(false);
      }
    }
  });
});

describe("les événements à préparer", () => {
  it("ne retient que le mois qui vient, le plus proche d'abord", () => {
    const found = upcomingEvents("2026-01-20");
    expect(found.map((entry) => entry.event.id)).toContain("chandeleur");
    expect(found.map((entry) => entry.event.id)).toContain("saint-valentin");
    // La galette du 6 janvier est passée, Pâques est trop loin.
    expect(found.map((entry) => entry.event.id)).not.toContain("galette");
    expect(found.map((entry) => entry.event.id)).not.toContain("paques");
    const days = found.map((entry) => entry.daysUntil);
    expect([...days].sort((a, b) => a - b)).toEqual(days);
    expect(Math.min(...days)).toBeGreaterThanOrEqual(0);
  });

  /*
   * Sans le regard sur l'année suivante, chaque mois de décembre effacerait de
   * l'écran la galette et les soldes d'hiver — pendant le mois même où il faut
   * les préparer.
   */
  it("franchit le passage d'année", () => {
    const found = upcomingEvents("2026-12-20").map((entry) => entry.event.id);
    expect(found).toContain("galette");
    expect(found).toContain("soldes-hiver");
    expect(found).toContain("reveillon");
  });

  it("ne renvoie jamais une date limite dans le passé", () => {
    for (const day of ["2026-02-01", "2026-02-13", "2026-11-20", "2026-12-24"]) {
      for (const entry of upcomingEvents(day)) {
        expect(daysBetween(day, entry.decideBy)).toBeGreaterThanOrEqual(0);
        expect(daysBetween(entry.decideBy, entry.date)).toBeLessThanOrEqual(EVENT_DECISION_DAYS);
      }
    }
  });
});

describe("qui est concerné", () => {
  it("retient les typologies de l'événement, et tout le monde quand la liste est vide", () => {
    expect(eventConcerns(event("saint-valentin"), "restaurant")).toBe(true);
    expect(eventConcerns(event("saint-valentin"), "paysagiste")).toBe(false);
    expect(eventConcerns(event("noel"), "paysagiste")).toBe(true);
    expect(eventConcerns(event("noel"), "artisan")).toBe(true);
  });

  /*
   * Une fiche sans typologie ne concerne rien : on ne saurait pas à quel métier
   * on parle. Les dossiers qu'on ne sollicite jamais, eux, ne se reconnaissent
   * pas ici — leur typologie n'est pas fiable, c'est le réglage par dossier qui
   * tranche à la lecture.
   */
  it("écarte les fiches sans typologie", () => {
    expect(eventConcerns(event("noel"), null)).toBe(false);
    expect(eventConcerns(event("saint-valentin"), null)).toBe(false);
  });
});

describe("le message à copier", () => {
  const upcoming = upcomingEvents("2026-01-20").find((entry) => entry.event.id === "saint-valentin")!;

  it("nomme le client, la date et la date limite", () => {
    const message = eventClientMessage({ upcoming, clientName: "Le Comptoir" });
    expect(message).toContain("Le Comptoir");
    expect(message).toContain("samedi 14 février");
    expect(message).toContain("dans 25 jours");
    expect(message).toContain("dites-nous avant le 31 janvier");
  });

  /*
   * Le message se colle dans la conversation déjà ouverte avec le client. Un
   * prénom y est redondant et devient faux dès qu'un groupe compte deux
   * personnes ; une signature, dans un fil où le nom de l'agence est en haut de
   * l'écran, donne le ton d'un publipostage.
   */
  it("commence par « Hello ! », sans prénom", () => {
    const message = eventClientMessage({ upcoming, clientName: "Le Comptoir" });
    expect(message.startsWith("Hello !")).toBe(true);
    expect(message).not.toMatch(/Bonjour/);
  });

  it("ne se signe pas", () => {
    const message = eventClientMessage({ upcoming, clientName: "Le Comptoir" });
    expect(message).not.toContain("LYFTT");
    expect(message).not.toMatch(/Belle journée|Cordialement|L’équipe/);
    // Il finit sur ce qu'on attend du client, pas sur une formule.
    expect(message.trimEnd().endsWith("derrière.")).toBe(true);
  });

  /*
   * Aucun montant dans un message automatique : ce que coûte une opération se
   * discute de vive voix, comme partout ailleurs dans l'app.
   */
  it("ne chiffre jamais un montant", () => {
    for (const entry of upcomingEvents("2026-01-20")) {
      const message = eventClientMessage({ upcoming: entry, clientName: "Client" });
      expect(message).not.toMatch(/€|euro|budget|tarif|prix/i);
    }
  });

  /*
   * « c'est l'occasion de les commandes » : la phrase du message impose un
   * verbe. Le test garde la règle pour les événements qu'on ajoutera plus tard.
   */
  it("élide devant une voyelle : « d’annoncer », pas « de annoncer »", () => {
    expect(elide("annoncer les commandes")).toBe("d’");
    expect(elide("ouvrir les réservations")).toBe("d’");
    expect(elide("montrer la galette")).toBe("de ");
    for (const entry of EDITORIAL_EVENTS) {
      const message = eventClientMessage({
        upcoming: { event: entry, date: "2027-06-01", daysUntil: 20, decideBy: "2027-05-18" },
        clientName: "Client",
      });
      expect(message).not.toMatch(/occasion de [aeiouéèêh]/i);
    }
  });

  it("n'écrit jamais un angle qui commence par un article", () => {
    for (const entry of EDITORIAL_EVENTS) {
      expect(entry.angle).not.toMatch(/^(le |la |les |l’|l'|un |une |des |du )/);
    }
  });

  it("ne date pas la réponse au jour même : sous deux semaines, c'est maintenant", () => {
    const noel = upcomingEvents("2026-12-18").find((entry) => entry.event.id === "noel")!;
    const message = eventClientMessage({ upcoming: noel, clientName: "X" });
    expect(message).toContain("dites-nous vite");
    expect(message).not.toContain("avant le 18 décembre");
  });

  it("écrit une date indicative comme telle", () => {
    expect(formatEventDate("2026-01-07", true)).toBe("autour du 7 janvier");
    expect(formatEventDate("2026-02-14")).toBe("le samedi 14 février");
  });
});
