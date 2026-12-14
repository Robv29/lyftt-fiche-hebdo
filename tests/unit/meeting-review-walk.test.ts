import { describe, expect, it } from "vitest";
import {
  REVIEW_CARD_ORDER,
  reviewCardReading,
  type ReviewWalkInput,
} from "@/lib/domain/meeting-review-walk";
import type { MeetingReviewStats } from "@/lib/domain/weekly-meeting";
import type { TicketSlaSummary } from "@/lib/domain/ticket-sla";

const EMPTY_REVIEW: MeetingReviewStats = {
  clients: 0,
  sheetsOnTime: 0,
  sheetsLate: 0,
  sheetsMissing: 0,
  publicationsConfirmed: 0,
  publicationsUnconfirmed: 0,
  publicationsAwaiting: 0,
  publicationsNotSent: 0,
  correctionsTotal: 0,
  correctionsResent: 0,
  motifs: [],
  motifWeeks: 2,
  repeats: [],
  load: [],
  satisfaction: { percentage: null, answers: 0, eligible: 0, responseRate: null, unhappy: 0, unhappyClients: [] },
};

const EMPTY_RESPONSE: TicketSlaSummary = {
  measured: 0, onTime: 0, late: 0, running: 0, percentage: null, worstLateHours: null,
};

function input(review: Partial<MeetingReviewStats> = {}, response: Partial<TicketSlaSummary> = {}): ReviewWalkInput {
  return {
    review: { ...EMPTY_REVIEW, ...review },
    response: { ...EMPTY_RESPONSE, ...response },
  };
}

describe("les mesures passées une par une", () => {
  it("couvre les sept cartes, sans trou ni doublon", () => {
    expect(new Set(REVIEW_CARD_ORDER).size).toBe(REVIEW_CARD_ORDER.length);
    for (const card of REVIEW_CARD_ORDER) {
      const { reading } = reviewCardReading(card, input());
      expect(reading.length).toBeGreaterThan(10);
    }
  });

  it("finit sur la parole du client : c'est le chiffre qu'on emporte", () => {
    expect(REVIEW_CARD_ORDER[REVIEW_CARD_ORDER.length - 1]).toBe("satisfaction");
    expect(REVIEW_CARD_ORDER[0]).toBe("reponse");
  });

  /*
   * La consigne est la partie coûteuse : si elle s'affiche quand tout va bien,
   * elle devient du décor et plus personne ne la lit quand elle compte.
   */
  it("ne donne aucune consigne quand il n'y a rien à décider", () => {
    for (const card of REVIEW_CARD_ORDER) {
      expect(reviewCardReading(card, input()).todo).toBe("");
    }
    expect(reviewCardReading("reponse", input({}, { measured: 4, onTime: 4, percentage: 100 })).todo).toBe("");
  });

  it("dit combien de retours ont dépassé, et l'ampleur du pire", () => {
    const { reading, todo } = reviewCardReading("reponse", input({}, {
      measured: 4, onTime: 2, late: 2, percentage: 50, worstLateHours: 31.4,
    }));
    expect(reading).toContain("2 retours sont restés");
    expect(reading).toContain("31 h ouvrées");
    expect(todo).toContain("qui reprend");
  });

  it("traite un motif qui revient comme une consigne à changer, pas comme un incident", () => {
    const { reading, todo } = reviewCardReading("revient", input({
      repeats: [{ clientName: "Alpha", repeats: [{ label: "Hashtags", now: 2, before: 1 }] }],
    }));
    expect(reading).toContain("1 client");
    expect(reading).toContain("consigne qui n'est pas passée");
    expect(todo).not.toBe("");
  });

  it("distingue une fiche jamais partie d'une fiche en retard", () => {
    const missing = reviewCardReading("fiches", input({ sheetsOnTime: 3, sheetsMissing: 2 }));
    expect(missing.reading).toContain("2 ne sont jamais parties");
    expect(missing.todo).toContain("une semaine que le client n'a pas vue");

    const late = reviewCardReading("fiches", input({ sheetsOnTime: 3, sheetsLate: 1 }));
    expect(late.reading).toContain("1 est partie en retard");
    expect(late.todo).toContain("retardé l'envoi");
  });

  it("ne confond pas une publication non cochée avec une publication manquée", () => {
    const { todo } = reviewCardReading("publications", input({
      publicationsConfirmed: 5, publicationsUnconfirmed: 2,
    }));
    expect(todo).toContain("la vérifier avant d'en tirer une conclusion");
  });

  it("appelle une anecdote une anecdote tant que le volume est maigre", () => {
    const thin = reviewCardReading("motifs", input({
      correctionsTotal: 2, motifs: [{ label: "Hashtags", now: 2, before: 0 }],
    }));
    expect(thin.todo).toContain("anecdote");

    const real = reviewCardReading("motifs", input({
      correctionsTotal: 9, motifs: [{ label: "Hashtags", now: 5, before: 4 }],
    }));
    expect(real.todo).toContain("en amont");
  });

  /*
   * Le défaut que le propriétaire a signalé à l'écran : ce qui a été rendu en
   * retard ne doit pas disparaître sous prétexte que plus rien ne traîne.
   */
  it("signale ce qui a été rendu en retard, même quand plus rien n'est en cours", () => {
    const { reading } = reviewCardReading("charge", input({
      load: [{
        key: "p1", name: "Théo", orders: 2, onTime: 1, late: 1, pending: 0, overdue: 0,
        openActions: 0, overdueActions: 0,
      }],
    }));
    expect(reading).toContain("Théo");
    expect(reading).toContain("rendu en retard");
  });

  it("ne reproche rien à personne quand tout est rendu et que rien ne traîne", () => {
    const { reading, todo } = reviewCardReading("charge", input({
      load: [{
        key: "p1", name: "Théo", orders: 2, onTime: 2, late: 0, pending: 0, overdue: 0,
        openActions: 0, overdueActions: 0,
      }],
    }));
    expect(reading).toContain("ont rendu ce qui leur était dû");
    expect(todo).toBe("");
  });

  it("dit l'absence de réponse autrement selon qu'il y avait quelqu'un pour noter", () => {
    const aucune = reviewCardReading("satisfaction", input());
    expect(aucune.reading).toContain("personne n'a eu l'occasion de noter");
    expect(aucune.todo).toBe("");

    const muets = reviewCardReading("satisfaction", input({
      satisfaction: { percentage: null, answers: 0, eligible: 4, responseRate: 0, unhappy: 0, unhappyClients: [] },
    }));
    expect(muets.reading).toContain("Aucun des 4");
    expect(muets.todo).toContain("on ne sait rien");
  });

  it("nomme les clients mécontents et demande un appel, pas une moyenne", () => {
    const { reading, todo } = reviewCardReading("satisfaction", input({
      satisfaction: {
        percentage: 50, answers: 4, eligible: 6, responseRate: 67, unhappy: 1,
        unhappyClients: [{ clientName: "Alpha", score: 1, comment: "Trop de retouches" }],
      },
    }));
    expect(reading).toContain("Alpha");
    expect(todo).toContain("qui les rappelle");
  });

  it("avertit qu'une moyenne sur deux réponses ne mesure rien", () => {
    const { reading, todo } = reviewCardReading("satisfaction", input({
      satisfaction: { percentage: 100, answers: 2, eligible: 9, responseRate: 22, unhappy: 0, unhappyClients: [] },
    }));
    expect(reading).toContain("trop peu");
    expect(todo).toContain("pas comme une mesure");
  });
});
