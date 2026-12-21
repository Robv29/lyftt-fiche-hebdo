import { describe, expect, it } from "vitest";
import {
  MONTHLY_POINT_NOT_PROPOSED,
  MONTHLY_POINT_SILENCE_MONTHS,
  currentMonthlyPointState,
  MONTHLY_POINT_MISS_ALERT,
  MONTHLY_POINT_TRACKED_SINCE,
  monthlyPointLine,
  monthlyPointMissLine,
  monthlyPointMisses,
  monthlyPointMissedTwice,
  monthlyPointPeriod,
  monthlyPointSilent,
  monthsBetween,
  monthsWithoutPoint,
  type MonthlyPoint,
} from "@/lib/domain/monthly-point";
import { calBookingState, readCalBooking } from "@/lib/domain/cal-booking";

function point(period: string, state: MonthlyPoint["state"]): MonthlyPoint {
  return { period, state, scheduledFor: null, source: "agenda" };
}

describe("le point mensuel", () => {
  it("rattache un point au mois où il est proposé", () => {
    expect(monthlyPointPeriod("2026-12-31")).toBe("2026-12-01");
    expect(monthlyPointPeriod("2027-01-01")).toBe("2027-01-01");
  });

  it("compte les mois d'un bout à l'autre d'une année", () => {
    expect(monthsBetween("2026-11-01", "2027-02-01")).toBe(3);
    expect(monthsBetween("2026-12-01", "2026-12-01")).toBe(0);
  });

  /*
   * Douze e-mails sans jamais voir le client ne sont pas un suivi : seuls les
   * points réservés ou honorés remettent le compteur à zéro.
   */
  it("ne compte que les points réservés ou honorés, jamais les propositions", () => {
    const proposedOnly = [point("2026-10-01", "propose"), point("2026-11-01", "propose")];
    expect(monthsWithoutPoint(proposedOnly, "2026-12-14")).toBeNull();

    const held = [point("2026-09-01", "honore"), point("2026-10-01", "propose")];
    expect(monthsWithoutPoint(held, "2026-12-14")).toBe(3);
  });

  it("ne déclare personne en retard sans historique : un dossier neuf n'est pas un dossier muet", () => {
    expect(monthsWithoutPoint([], "2026-12-14")).toBeNull();
    expect(monthlyPointSilent([], "2026-12-14")).toBe(false);
    expect(monthlyPointLine([], false, "2026-12-14")).toBe(MONTHLY_POINT_NOT_PROPOSED);
  });

  it("laisse passer deux mois, alerte au troisième", () => {
    const twoMonths = [point("2026-10-01", "honore")];
    expect(monthsWithoutPoint(twoMonths, "2026-12-14")).toBe(2);
    expect(monthlyPointSilent(twoMonths, "2026-12-14")).toBe(false);

    const three = [point("2026-09-01", "honore")];
    expect(monthsWithoutPoint(three, "2026-12-14")).toBe(MONTHLY_POINT_SILENCE_MONTHS);
    expect(monthlyPointSilent(three, "2026-12-14")).toBe(true);
  });

  it("dit où en est le mois en cours, et depuis quand on ne l'a pas vu", () => {
    const points = [point("2026-09-01", "honore")];
    expect(monthlyPointLine(points, true, "2026-12-14")).toBe("Sans réponse ce mois-ci · pas de point depuis 3 mois");

    const booked = [point("2026-12-01", "reserve")];
    expect(monthlyPointLine(booked, true, "2026-12-14")).toBe("Réservé ce mois-ci");
  });
});

describe("l'état du mois en cours", () => {
  /*
   * La proposition vient de la campagne d'envoi, pas de cette table : une
   * invitation partie sans réponse est « sans réponse », une invitation jamais
   * partie n'est rien du tout.
   */
  it("déduit « sans réponse » de l'invitation envoyée, pas d'une ligne en base", () => {
    expect(currentMonthlyPointState([], true, "2026-12-14")).toBe("propose");
    expect(currentMonthlyPointState([], false, "2026-12-14")).toBeNull();
    expect(monthlyPointLine([], true, "2026-12-14")).toBe("Sans réponse ce mois-ci");
  });

  it("laisse toujours gagner ce qui est constaté sur l'invitation envoyée", () => {
    const booked = [point("2026-12-01", "reserve")];
    expect(currentMonthlyPointState(booked, true, "2026-12-14")).toBe("reserve");
    // Réservé sans qu'aucune invitation ne soit partie : le client a pris
    // rendez-vous de lui-même, et ça compte autant.
    expect(currentMonthlyPointState(booked, false, "2026-12-14")).toBe("reserve");
  });

  /*
   * Le commercial lit le portefeuille mais pas les e-mails envoyés aux
   * clients. Afficher « pas encore proposé » parce que la table lui est fermée
   * serait un mensonge fabriqué par une permission.
   */
  it("ne prétend rien quand le lecteur n'a pas accès aux invitations", () => {
    expect(currentMonthlyPointState([], null, "2026-12-14")).toBeNull();
    expect(monthlyPointLine([], null, "2026-12-14")).toBe("Aucune réservation ce mois-ci");
    expect(monthlyPointLine([point("2026-09-01", "honore")], null, "2026-12-14"))
      .toBe("Aucune réservation ce mois-ci · pas de point depuis 3 mois");
    // Ce qui est réservé reste lisible : ça ne vient pas de la table fermée.
    expect(monthlyPointLine([point("2026-12-01", "reserve")], null, "2026-12-14")).toBe("Réservé ce mois-ci");
  });

  it("ne regarde que le mois en cours", () => {
    const old = [point("2026-11-01", "honore")];
    expect(currentMonthlyPointState(old, false, "2026-12-14")).toBeNull();
    expect(monthlyPointLine(old, false, "2026-12-14")).toBe("Pas encore proposé ce mois-ci · pas de point depuis 1 mois");
  });
});

describe("le webhook d'agenda", () => {
  const body = (trigger: string, payload: Record<string, unknown>) => ({
    triggerEvent: trigger,
    createdAt: "2026-12-18T09:00:00.000Z",
    payload,
  });

  it("lit une réservation et en retient le strict nécessaire", () => {
    const read = readCalBooking(body("BOOKING_CREATED", {
      uid: "abc123",
      title: "Point mensuel",
      startTime: "2026-12-22T14:00:00.000Z",
      attendees: [{ name: "Karim", email: "Karim@Client.FR" }],
      organizer: { email: "theo@lyftt.fr" },
    }));
    expect(read).toEqual({
      event: "reserve",
      email: "karim@client.fr",
      startsAt: "2026-12-22T14:00:00.000Z",
      uid: "abc123",
      title: "Point mensuel",
    });
  });

  /*
   * L'organisateur, c'est Théo : le prendre rattacherait chaque rendez-vous au
   * dossier de l'agence, et tous les clients paraîtraient muets.
   */
  it("ne prend jamais l'adresse de l'organisateur", () => {
    const read = readCalBooking(body("BOOKING_CREATED", {
      attendees: [],
      organizer: { email: "theo@lyftt.fr" },
    }));
    expect(read?.email).toBeNull();
  });

  it("accepte l'adresse du formulaire, en chaîne comme en objet", () => {
    expect(readCalBooking(body("BOOKING_CREATED", { responses: { email: "a@b.fr" } }))?.email).toBe("a@b.fr");
    expect(readCalBooking(body("BOOKING_CREATED", { responses: { email: { value: "c@d.fr" } } }))?.email).toBe("c@d.fr");
  });

  it("accepte un corps plat, sans enveloppe", () => {
    const read = readCalBooking({ triggerEvent: "BOOKING_CANCELLED", uid: "x", attendees: [{ email: "e@f.fr" }] });
    expect(read).toMatchObject({ event: "annule", email: "e@f.fr", uid: "x" });
  });

  it("ignore ce qui ne nous concerne pas, et ce qui n'est pas un corps", () => {
    expect(readCalBooking(body("FORM_SUBMITTED", {}))).toBeNull();
    expect(readCalBooking(body("", {}))).toBeNull();
    expect(readCalBooking(null)).toBeNull();
    expect(readCalBooking("{}")).toBeNull();
  });

  it("traite un report comme une réservation : le client vient toujours", () => {
    expect(calBookingState("replace")).toBe("reserve");
    expect(calBookingState("reserve")).toBe("reserve");
    expect(calBookingState("annule")).toBe("annule");
  });

  it("refuse une adresse qui n'en est pas une", () => {
    expect(readCalBooking(body("BOOKING_CREATED", { attendees: [{ email: "pas-une-adresse" }] }))?.email).toBeNull();
  });
});

describe("les points mensuels manqués", () => {
  it("ne compte que les mois où une invitation est partie", () => {
    // Trois mois sans point, mais une seule invitation : un seul manqué.
    expect(monthlyPointMisses([], ["2027-02-01"], "2027-03-10")).toBe(1);
  });

  it("compte deux invitations consécutives restées sans réponse", () => {
    expect(monthlyPointMisses([], ["2027-01-01", "2027-02-01"], "2027-03-10")).toBe(2);
  });

  it("ignore le mois en cours, qui n'est pas fini", () => {
    // L'invitation de mars est partie le 5, on est le 10 : rien n'est manqué.
    expect(monthlyPointMisses([], ["2027-03-01"], "2027-03-10")).toBe(0);
  });

  it("s'arrête au dernier point tenu", () => {
    const points = [point("2027-01-01", "honore")];
    expect(monthlyPointMisses(points, ["2026-12-01", "2027-01-01", "2027-02-01"], "2027-03-10")).toBe(1);
  });

  it("compte un point réservé puis annulé comme manqué", () => {
    const points = [point("2027-02-01", "annule"), point("2027-01-01", "annule")];
    expect(monthlyPointMisses(points, ["2027-01-01", "2027-02-01"], "2027-03-10")).toBe(2);
  });

  it("ne compte pas un point réservé mais pas encore marqué fait", () => {
    const points = [point("2027-02-01", "reserve")];
    expect(monthlyPointMisses(points, ["2027-01-01", "2027-02-01"], "2027-03-10")).toBe(0);
  });

  it("s'interrompt dès qu'un mois n'a pas été proposé", () => {
    // Février proposé, janvier oublié par l'agence : la série s'arrête à un.
    expect(monthlyPointMisses([], ["2026-12-01", "2027-02-01"], "2027-03-10")).toBe(1);
  });

  it("franchit le passage à l'année", () => {
    expect(monthlyPointMisses([], ["2027-11-01", "2027-12-01"], "2028-01-10")).toBe(2);
  });

  it("alerte à partir de deux manqués, pas avant", () => {
    expect(MONTHLY_POINT_MISS_ALERT).toBe(2);
    expect(monthlyPointMissedTwice([], ["2027-02-01"], "2027-03-10")).toBe(false);
    expect(monthlyPointMissedTwice([], ["2027-01-01", "2027-02-01"], "2027-03-10")).toBe(true);
  });

  it("ne compte aucun mois d'avant le retour des réservations", () => {
    // Octobre à décembre 2026 : le lien était encore sur Calendly, rien ne
    // revenait. Un silence qu'on ne pouvait pas constater n'est pas un manqué.
    expect(MONTHLY_POINT_TRACKED_SINCE).toBe("2027-01-01");
    expect(monthlyPointMisses([], ["2026-10-01", "2026-11-01", "2026-12-01"], "2026-12-21")).toBe(0);
    expect(monthlyPointMissedTwice([], ["2026-10-01", "2026-11-01", "2026-12-01"], "2026-12-21")).toBe(false);
  });

  it("alerte dès que deux mois suivis se taisent", () => {
    expect(monthlyPointMisses([], ["2027-01-01", "2027-02-01"], "2027-03-10")).toBe(2);
  });

  it("n'enjambe pas le plancher pour prolonger une série", () => {
    // Janvier manqué, et décembre 2026 ne vient pas gonfler le compte.
    expect(monthlyPointMisses([], ["2026-12-01", "2027-01-01"], "2027-02-10")).toBe(1);
  });

  it("écrit le compte sans mettre le client en cause", () => {
    expect(monthlyPointMissLine(2)).toBe("2 invitations sans réponse, de suite");
    expect(monthlyPointMissLine(1)).toBe("1 invitation sans réponse");
  });
});
