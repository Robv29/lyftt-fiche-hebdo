import { describe, expect, it } from "vitest";
import {
  MEETING_ESCALATION_HOUR,
  MEETING_HOUR,
  MEETING_MINUTES_ROLES,
  MEETING_STEPS,
  MEETING_STEP_KEYS,
  escalationDate,
  isActionOverdue,
  isMeetingClosed,
  isMeetingDay,
  isMeetingEscalationWindow,
  isMeetingAlertHour,
  isReportedVerdict,
  meetingAlertActive,
  meetingClientHeadline,
  meetingClosing,
  meetingEscalatesAt,
  meetingOpensAt,
  meetingShootingBriefLabel,
  meetingStep,
  meetingTotals,
  meetingTotalsLine,
  meetingWeek,
  reviewedWeek,
  shootingBriefHref,
  shootingsBlockingClosure,
  subjectWeek,
  verdictCallsForAction,
  weekEnd,
  type MeetingAction,
  type MeetingClientFacts,
  type MeetingClientReview,
  type MeetingShooting,
} from "@/lib/domain/weekly-meeting";
import {
  buildMeetingAgendaSubject,
  buildMeetingAgendaText,
  buildMeetingMinutesSubject,
  buildMeetingMinutesText,
} from "@/lib/notifications/weekly-meeting-email";

/*
 * La réunion n'a lieu que le lundi : l'onglet passe au rouge à 9 h, l'escalade
 * part à 14 h, et les deux heures sont parisiennes — qu'il soit 7 h ou 8 h UTC
 * selon la saison. Le reste des tests tient la promesse faite au propriétaire :
 * les faits sont préremplis, la clôture a une seule règle, et le compte rendu
 * ne raconte que ce qui a été décidé.
 */

function facts(overrides: Partial<MeetingClientFacts> = {}): MeetingClientFacts {
  return {
    clientId: overrides.clientId ?? "c1",
    clientName: overrides.clientName ?? "Client",
    sheet: overrides.sheet === undefined
      ? { id: "s1", sentAt: "2026-12-04T10:00:00Z", sentOnTime: true, approved: true }
      : overrides.sheet,
    corrections: overrides.corrections ?? [],
    correctionsTotal: overrides.correctionsTotal ?? 0,
    unconfirmedPublications: overrides.unconfirmedPublications ?? 0,
    awaitingApproval: overrides.awaitingApproval ?? 0,
    shootingsDelivered: overrides.shootingsDelivered ?? 0,
    shootingsPending: overrides.shootingsPending ?? 0,
    trackingReportsToFill: overrides.trackingReportsToFill ?? 0,
    assessment: overrides.assessment === undefined ? { lyftt: [], client: [], clean: true } : overrides.assessment,
  };
}

function review(overrides: Partial<MeetingClientReview> = {}): MeetingClientReview {
  return { ...facts(overrides), verdict: overrides.verdict ?? null, note: overrides.note ?? null };
}

function shooting(overrides: Partial<MeetingShooting> = {}): MeetingShooting {
  return {
    lineId: overrides.lineId ?? "l1",
    clientId: overrides.clientId ?? "c1",
    clientName: overrides.clientName ?? "Client",
    date: overrides.date ?? "2026-12-16",
    label: overrides.label ?? "Shooting",
    place: overrides.place ?? null,
    kindLabel: overrides.kindLabel ?? null,
    cancelled: overrides.cancelled ?? false,
    /*
     * Par défaut, le brief est complet : le lot 2 a retourné la couture, et un
     * shooting non briefé bloque désormais la clôture. Les cas qui veulent
     * vérifier le blocage passent donc explicitement `briefComplete: false`,
     * au lieu que tous les tests de clôture en héritent par accident.
     */
    briefComplete: overrides.briefComplete ?? true,
    briefMissing: overrides.briefMissing ?? [],
  };
}

function action(overrides: Partial<MeetingAction> = {}): MeetingAction {
  return {
    id: overrides.id ?? "a1",
    title: overrides.title ?? "Rappeler le client",
    ownerId: overrides.ownerId ?? "p1",
    ownerName: overrides.ownerName ?? "Théo",
    dueOn: overrides.dueOn ?? "2026-12-17",
    status: overrides.status ?? "a_faire",
    clientId: overrides.clientId ?? null,
    clientName: overrides.clientName ?? null,
  };
}

describe("les deux moments du lundi", () => {
  it("lit la semaine ISO sur la date civile parisienne, pas sur UTC", () => {
    // Lundi 14 décembre 2026, 0 h 30 à Paris : il est encore dimanche en UTC.
    const week = meetingWeek(new Date("2026-12-13T23:30:00Z"));
    expect(week.weekStart).toBe("2026-12-14");
    expect(week.isoWeek).toBe(51);
  });

  it("passe en revue la semaine précédente et prépare la suivante", () => {
    expect(reviewedWeek("2026-12-14").weekStart).toBe("2026-12-07");
    expect(subjectWeek("2026-12-14").weekStart).toBe("2026-12-21");
    expect(weekEnd("2026-12-14")).toBe("2026-12-20");
  });

  it("résout 9 h et 14 h de Paris en instants, dans les deux saisons", () => {
    // Hiver : Paris = UTC+1.
    expect(meetingOpensAt("2026-12-14").toISOString()).toBe("2026-12-14T08:00:00.000Z");
    expect(meetingEscalatesAt("2026-12-14").toISOString()).toBe("2026-12-14T13:00:00.000Z");
    // Été : Paris = UTC+2. C'est ce décalage que les deux entrées de cron couvrent.
    expect(meetingOpensAt("2026-07-06").toISOString()).toBe("2026-07-06T07:00:00.000Z");
    expect(meetingEscalatesAt("2026-07-06").toISOString()).toBe("2026-07-06T12:00:00.000Z");
  });

  it("n'allume l'alerte que le lundi, à partir de 9 h parisiennes", () => {
    // Lundi 8 h 30 à Paris (7 h 30 UTC en hiver) : trop tôt.
    expect(isMeetingAlertHour(new Date("2026-12-14T07:30:00Z"))).toBe(false);
    // Lundi 9 h 05 à Paris.
    expect(isMeetingAlertHour(new Date("2026-12-14T08:05:00Z"))).toBe(true);
    // Lundi 23 h à Paris : toujours le jour de la réunion.
    expect(isMeetingAlertHour(new Date("2026-12-14T22:00:00Z"))).toBe(true);
    // Mardi 10 h : pas de réunion quotidienne, c'est la demande.
    expect(isMeetingAlertHour(new Date("2026-12-15T09:00:00Z"))).toBe(false);
    expect(isMeetingDay(new Date("2026-12-15T09:00:00Z"))).toBe(false);
    expect(isMeetingDay(new Date("2026-12-14T00:10:00Z"))).toBe(true);
  });

  it("escalade le lundi de 14 h à 18 h, et jamais ailleurs", () => {
    // 12 h UTC un lundi d'été = 14 h à Paris.
    expect(isMeetingEscalationWindow(new Date("2026-07-06T12:00:00Z"))).toBe(true);
    // 13 h UTC un lundi d'hiver = 14 h à Paris.
    expect(isMeetingEscalationWindow(new Date("2026-12-14T13:00:00Z"))).toBe(true);
    // Le créneau tient jusqu'à 18 h : une tâche qui glisse d'une heure alerte encore.
    expect(isMeetingEscalationWindow(new Date("2026-12-14T16:30:00Z"))).toBe(true);
    expect(isMeetingEscalationWindow(new Date("2026-12-14T17:30:00Z"))).toBe(false);
    // Avant 14 h, et un autre jour : rien.
    expect(isMeetingEscalationWindow(new Date("2026-12-14T11:00:00Z"))).toBe(false);
    expect(isMeetingEscalationWindow(new Date("2026-12-15T13:00:00Z"))).toBe(false);
  });

  it("dédoublonne sur la date civile parisienne du lundi", () => {
    expect(escalationDate(new Date("2026-12-14T13:00:00Z"))).toBe("2026-12-14");
  });

  it("éteint l'alerte à la clôture, et à elle seule", () => {
    const now = new Date("2026-12-14T13:00:00Z");
    expect(meetingAlertActive({ now, status: null })).toBe(true);
    expect(meetingAlertActive({ now, status: "a_remplir" })).toBe(true);
    // Commencée puis abandonnée : c'est exactement le cas que 14 h rattrape.
    expect(meetingAlertActive({ now, status: "en_cours" })).toBe(true);
    expect(meetingAlertActive({ now, status: "cloturee" })).toBe(false);
    expect(isMeetingClosed("cloturee")).toBe(true);
    // Clôturée ou non, le mardi ne réclame rien.
    expect(meetingAlertActive({ now: new Date("2026-12-15T13:00:00Z"), status: "a_remplir" })).toBe(false);
  });

  it("garde les deux heures demandées", () => {
    expect(MEETING_HOUR).toBe(9);
    expect(MEETING_ESCALATION_HOUR).toBe(14);
  });
});

describe("les étapes", () => {
  it("en déclare trois, dans l'ordre, et les trois sont construites", () => {
    expect(MEETING_STEP_KEYS).toEqual(["semaine_passee", "sujets", "shootings"]);
    expect(MEETING_STEPS.map((step) => step.position)).toEqual([1, 2, 3]);
    /*
     * L'étape 3 ne dit plus « à venir » : le brief s'y remplit, et l'ordre du
     * jour envoyé à 14 h doit annoncer ce qu'on y fait réellement — sans quoi
     * l'équipe mènerait la réunion depuis un message qui décrit l'ancien écran.
     */
    const shootings = meetingStep("shootings");
    expect(shootings.says.join(" ")).toContain("brief de chaque shooting se remplit ici");
    expect(shootings.says.join(" ")).toContain("empêche de clôturer");
    expect(MEETING_STEPS.some((step) => step.purpose.includes("à venir"))).toBe(false);
  });

  it("porte l'ordre du jour, et non un simple titre", () => {
    for (const step of MEETING_STEPS) {
      expect(step.purpose.length).toBeGreaterThan(20);
      expect(step.says.length).toBeGreaterThan(1);
    }
  });
});

describe("le verdict", () => {
  it("ne rapporte au compte rendu que ce qui demande une suite", () => {
    expect(isReportedVerdict("ca_roule")).toBe(false);
    expect(isReportedVerdict("a_surveiller")).toBe(true);
    expect(isReportedVerdict("probleme")).toBe(true);
  });

  it("n'appelle une action que sur un problème", () => {
    expect(verdictCallsForAction("probleme")).toBe(true);
    expect(verdictCallsForAction("a_surveiller")).toBe(false);
    expect(verdictCallsForAction("ca_roule")).toBe(false);
  });
});

describe("la clôture", () => {
  it("refuse tant qu'un client passé en revue n'a pas de verdict", () => {
    const closing = meetingClosing({
      status: "en_cours",
      reviews: [
        review({ clientId: "c1", clientName: "Alpha", verdict: "ca_roule" }),
        review({ clientId: "c2", clientName: "Bêta" }),
      ],
      shootings: [],
    });
    expect(closing.canClose).toBe(false);
    expect(closing.blockers).toHaveLength(1);
    expect(closing.blockers[0].step).toBe("semaine_passee");
    expect(closing.blockers[0].message).toContain("Bêta");
  });

  it("accepte quand chaque client a son verdict", () => {
    const closing = meetingClosing({
      status: "en_cours",
      reviews: [review({ verdict: "probleme", note: "fiche partie lundi" })],
      shootings: [shooting()],
    });
    expect(closing.canClose).toBe(true);
    expect(closing.blockers).toEqual([]);
  });

  it("ne bloque pas sur les sujets : un lundi matin, tous ne sont pas arrêtés", () => {
    const closing = meetingClosing({ status: "a_remplir", reviews: [], shootings: [] });
    expect(closing.canClose).toBe(true);
  });

  it("refuse de clôturer deux fois", () => {
    const closing = meetingClosing({ status: "cloturee", reviews: [], shootings: [] });
    expect(closing.canClose).toBe(false);
    expect(closing.blockers[0].message).toContain("déjà clôturée");
  });

  it("refuse de clôturer tant qu'un shooting de la semaine n'est pas briefé", () => {
    /*
     * La couture laissée par le lot 1, retournée. Le propriétaire a tranché :
     * « un shooting de la semaine sans brief complet BLOQUE la clôture ». Le
     * test qui affirmait le contraire était écrit pour être retourné — le voici.
     */
    const incomplet = shooting({
      clientName: "Alpha",
      date: "2026-12-17",
      briefComplete: false,
      briefMissing: ["Téléphone de l’interlocuteur à renseigner.", "6 thèmes attendus, 3 écrits : il en manque 3."],
    });

    expect(shootingsBlockingClosure([incomplet])).toHaveLength(1);
    expect(shootingsBlockingClosure([shooting({ briefComplete: true })])).toEqual([]);

    const closing = meetingClosing({ status: "en_cours", reviews: [], shootings: [incomplet] });
    expect(closing.canClose).toBe(false);
    expect(closing.blockers).toHaveLength(1);
    expect(closing.blockers[0].step).toBe("shootings");
    // Le motif nomme le tournage ET ce qui manque, pas « brief incomplet ».
    expect(closing.blockers[0].message).toContain("Alpha du 2026-12-17");
    expect(closing.blockers[0].message).toContain("téléphone de l’interlocuteur");
    expect(closing.blockers[0].message).toContain("il en manque 3");
    // Et il porte le lien vers le brief : on ne le cherche pas devant l'équipe.
    expect(closing.blockers[0].href).toBe(shootingBriefHref("l1"));
  });

  it("ne réclame pas de brief pour un tournage annulé", () => {
    // On ne briefe pas un shooting qui n'a pas lieu. Seule exception, et c'est
    // un fait consigné sur la fiche, pas une appréciation.
    const annule = shooting({ cancelled: true, briefComplete: false, briefMissing: ["Brief non ouvert."] });
    expect(shootingsBlockingClosure([annule])).toEqual([]);
    expect(meetingClosing({ status: "en_cours", reviews: [], shootings: [annule] }).canClose).toBe(true);
  });

  it("dit l'état du brief en une ligne, pour les mails et la clôture", () => {
    expect(meetingShootingBriefLabel(shooting({ briefComplete: true }))).toBe("brief complet");
    expect(meetingShootingBriefLabel(shooting({ cancelled: true, briefComplete: false })))
      .toBe("annulé, pas de brief");

    const long = meetingShootingBriefLabel(shooting({
      briefComplete: false,
      briefMissing: ["Un.", "Deux.", "Trois.", "Quatre.", "Cinq."],
    }));
    expect(long).toContain("brief incomplet : un · deux · trois");
    // Le reste est compté, jamais tronqué en silence.
    expect(long).toContain("et 2 autres points");
  });
});

describe("les faits de la semaine passée", () => {
  it("dit en une phrase ce que l'application a mesuré", () => {
    const line = meetingClientHeadline(facts({
      sheet: { id: "s1", sentAt: "2026-12-07T18:00:00Z", sentOnTime: false, approved: true },
      corrections: [{ label: "Modifier le texte", count: 2 }],
      correctionsTotal: 2,
      unconfirmedPublications: 3,
      shootingsPending: 1,
      trackingReportsToFill: 1,
    }));
    expect(line).toContain("fiche envoyée en retard");
    expect(line).toContain("2 corrections (Modifier le texte ×2)");
    expect(line).toContain("3 publications non confirmées");
    expect(line).toContain("1 shooting à livrer");
    expect(line).toContain("1 compte rendu à remplir");
  });

  it("distingue l'absence de fiche de la fiche jamais envoyée", () => {
    expect(meetingClientHeadline(facts({ sheet: null }))).toContain("aucune fiche");
    expect(meetingClientHeadline(facts({
      sheet: { id: "s1", sentAt: null, sentOnTime: false, approved: false },
    }))).toContain("jamais envoyée");
  });

  it("additionne la semaine sans jamais perdre son dénominateur", () => {
    const totals = meetingTotals([
      facts({ clientId: "c1" }),
      facts({
        clientId: "c2",
        sheet: { id: "s2", sentAt: "2026-12-07T18:00:00Z", sentOnTime: false, approved: false },
        correctionsTotal: 2,
        unconfirmedPublications: 1,
        assessment: { lyftt: ["1 coquille signalée"], client: [], clean: false },
      }),
      facts({ clientId: "c3", sheet: null, assessment: null }),
    ]);
    expect(totals).toMatchObject({
      clients: 3,
      sheetsOnTime: 1,
      sheetsLate: 1,
      sheetsMissing: 1,
      corrections: 2,
      unconfirmedPublications: 1,
      clean: 1,
    });
    const line = meetingTotalsLine(totals);
    expect(line).toContain("3 clients");
    expect(line).toContain("1 fiche envoyée à temps");
    expect(line).toContain("2 corrections");
  });

  it("ne cite aucun montant", () => {
    const line = meetingTotalsLine(meetingTotals([facts()]));
    expect(line).not.toMatch(/€|euro|cent/i);
  });
});

describe("les actions", () => {
  it("ne déclare en retard qu'une action non faite et dépassée", () => {
    expect(isActionOverdue(action({ dueOn: "2026-12-10" }), "2026-12-14")).toBe(true);
    expect(isActionOverdue(action({ dueOn: "2026-12-20" }), "2026-12-14")).toBe(false);
    expect(isActionOverdue(action({ dueOn: "2026-12-10", status: "faite" }), "2026-12-14")).toBe(false);
    // Sans échéance, il n'y a pas de retard : toutes les décisions n'ont pas de date.
    expect(isActionOverdue(action({ dueOn: null }), "2026-12-14")).toBe(false);
  });
});

describe("l'ordre du jour envoyé à 14 h", () => {
  const input = {
    week: { isoYear: 2026, isoWeek: 51, weekStart: "2026-12-14" },
    reviewed: { isoYear: 2026, isoWeek: 50, weekStart: "2026-12-07" },
    prepared: { isoYear: 2026, isoWeek: 52, weekStart: "2026-12-21" },
    totals: meetingTotals([facts({ clientName: "Alpha" })]),
    facts: [facts({ clientName: "Alpha", correctionsTotal: 1, corrections: [{ label: "Modifier le texte", count: 1 }] })],
    subjects: [{ clientName: "Alpha", formatLabels: ["Visuel"], topic: null, wishes: 2 }],
    shootings: [shooting({ clientName: "Alpha", place: "Montauban", date: "2026-12-17" })],
    previousActions: [action({ title: "Rappeler Alpha" })],
    meetingUrl: "https://app.test/reunion",
  };

  it("porte les trois étapes et ce qu'on dit dans chacune", () => {
    const text = buildMeetingAgendaText(input);
    for (const step of MEETING_STEPS) {
      expect(text).toContain(step.label.toUpperCase());
      expect(text).toContain(step.purpose);
      for (const say of step.says) expect(text).toContain(say);
    }
  });

  it("porte les chiffres déjà calculés, les clients, les sujets et les shootings", () => {
    const text = buildMeetingAgendaText(input);
    expect(text).toContain("Semaine passée (du 7 décembre au 13 décembre)");
    expect(text).toContain("Alpha — fiche envoyée à temps · 1 correction");
    expect(text).toContain("sujet à écrire");
    expect(text).toContain("2 envies du client");
    expect(text).toContain("Montauban");
    expect(text).toContain("Rappeler Alpha");
    expect(text).toContain("https://app.test/reunion");
  });

  it("dit l'état du brief de chaque shooting, et reste court", () => {
    const text = buildMeetingAgendaText({
      ...input,
      shootings: [
        shooting({ clientName: "Alpha", date: "2026-12-17", briefComplete: true }),
        shooting({
          lineId: "l2",
          clientName: "Bêta",
          date: "2026-12-18",
          briefComplete: false,
          briefMissing: ["Adresse complète du tournage à renseigner.", "Date de livraison attendue à renseigner."],
        }),
      ],
    });
    expect(text).toContain("Alpha — brief complet");
    expect(text).toContain("Bêta — brief incomplet : adresse complète du tournage à renseigner");
    /*
     * Le mail ne recopie pas le brief : les motifs sont déjà tronqués par la
     * règle, et la ligne d'un shooting tient sur une ligne.
     */
    const line = text.split("\n").find((entry) => entry.includes("Bêta"))!;
    expect(line.length).toBeLessThan(200);
  });

  it("dit l'heure dans son objet, sans marqueur d'urgence réservé aux fiches", () => {
    const subject = buildMeetingAgendaSubject(input);
    expect(subject).toContain("Réunion du lundi 14 décembre");
    expect(subject).toContain("14 h");
    expect(subject).not.toContain("🚨");
  });

  it("ne fait pas la morale, et ne cite aucun montant", () => {
    const text = buildMeetingAgendaText(input);
    expect(text).not.toMatch(/€|retard inacceptable|vous n'avez pas/i);
  });
});

describe("le compte rendu de clôture", () => {
  const input = {
    week: { isoYear: 2026, isoWeek: 51, weekStart: "2026-12-14" },
    reviewed: { isoYear: 2026, isoWeek: 50, weekStart: "2026-12-07" },
    prepared: { isoYear: 2026, isoWeek: 52, weekStart: "2026-12-21" },
    closedByName: "Théo",
    reviews: [
      review({ clientId: "c1", clientName: "Alpha", verdict: "ca_roule" }),
      review({ clientId: "c2", clientName: "Bêta", verdict: "probleme", note: "deux coquilles de suite" }),
    ],
    teamNotes: [{ name: "Robin", note: "charge haute jusqu'à jeudi" }],
    actions: [action({ title: "Resserrer la relecture", ownerName: "Théo", dueOn: "2026-12-17" })],
    subjects: [{ clientName: "Alpha", topic: "Carte d'hiver" }],
    shootings: [shooting({ clientName: "Alpha", date: "2026-12-17" })],
    meetingUrl: "https://app.test/reunion/42",
  };

  it("ne reprend que les verdicts qui demandent une suite", () => {
    const text = buildMeetingMinutesText(input);
    expect(text).toContain("Bêta — Problème — deux coquilles de suite");
    expect(text).not.toContain("Alpha — Ça roule");
  });

  it("porte les actions avec leur responsable, les sujets écrits et les shootings", () => {
    const text = buildMeetingMinutesText(input);
    expect(text).toContain("Resserrer la relecture — Théo — pour le 17 décembre");
    expect(text).toContain("Alpha — Carte d'hiver");
    expect(text).toContain("Alpha");
    expect(text).toContain("Robin — charge haute jusqu'à jeudi");
    // Les shootings du compte rendu portent l'état de leur brief.
    expect(text).toContain("brief complet");
    expect(text).toContain("https://app.test/reunion/42");
    expect(buildMeetingMinutesSubject(input)).toContain("lundi 14 décembre");
  });

  it("dit explicitement qu'il n'y a rien à signaler quand tout roule", () => {
    const text = buildMeetingMinutesText({
      ...input,
      reviews: [review({ clientName: "Alpha", verdict: "ca_roule" })],
    });
    expect(text).toContain("rien à signaler");
  });
});

describe("à qui part le compte rendu", () => {
  it("vise l'équipe qui produit, et jamais le commercial", () => {
    expect(MEETING_MINUTES_ROLES).toContain("super_admin");
    expect(MEETING_MINUTES_ROLES).toContain("community_manager");
    expect(MEETING_MINUTES_ROLES).toContain("graphic_designer");
    expect(MEETING_MINUTES_ROLES).not.toContain("commercial");
    expect(MEETING_MINUTES_ROLES).not.toContain("observer");
  });
});
