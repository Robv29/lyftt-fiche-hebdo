import { describe, expect, it } from "vitest";
import {
  meetingClosingLabel,
  type MeetingBlocker,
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
  meetingClientWeight,
  meetingEscalatesAt,
  meetingOpensAt,
  meetingProgress,
  meetingReviewStats,
  meetingShootingAnchor,
  meetingShootingBriefLabel,
  meetingStep,
  meetingTopicState,
  meetingWeekPreparing,
  meetingTotals,
  meetingTotalsLine,
  meetingWeek,
  repeatedClientCorrections,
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
  meetingCounts,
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
    correctionsBefore: overrides.correctionsBefore ?? [],
    rating: overrides.rating ?? null,
    confirmedPublications: overrides.confirmedPublications ?? 0,
    publicationsNotSent: overrides.publicationsNotSent ?? 0,
    unconfirmedPublications: overrides.unconfirmedPublications ?? 0,
    awaitingApproval: overrides.awaitingApproval ?? 0,
    shootingsDelivered: overrides.shootingsDelivered ?? 0,
    shootingsPending: overrides.shootingsPending ?? 0,
    correctionsResent: overrides.correctionsResent ?? 0,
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

/**
 * Étapes 1 et 2 déjà faites.
 *
 * Les tests de cette section portent sur les briefs de shooting : sans ce
 * neutre, chacun d'eux échouerait pour un motif qu'il ne teste pas.
 */
const FAIT = { done: 0, total: 0 } as const;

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
    expect(shootings.says.join(" ")).toContain("brief de chaque shooting se remplit dans la réunion");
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
  /*
   * Le verdict par client bloquait la clôture. Le propriétaire a tranché :
   * « on n'est pas obligé de tout traiter pendant la réunion », et les
   * chiffres lui donnent raison — 37 clients actifs entrent à l'étape 1, dont
   * 22 sans aucune fiche la semaine passée. Les deux tests qui exigeaient un
   * verdict étaient écrits pour être retournés : les voici.
   */
  it("ne retient plus la clôture sur un verdict manquant", () => {
    const closing = meetingClosing({ status: "en_cours", shootings: [], verdicts: FAIT, topics: FAIT });
    expect(closing.canClose).toBe(true);
    expect(closing.blockers).toEqual([]);
  });

  it("accepte quand les briefs de la semaine sont complets", () => {
    const closing = meetingClosing({ status: "en_cours", shootings: [shooting()], verdicts: FAIT, topics: FAIT });
    expect(closing.canClose).toBe(true);
    expect(closing.blockers).toEqual([]);
  });

  it("ne bloque pas sur les sujets : un lundi matin, tous ne sont pas arrêtés", () => {
    const closing = meetingClosing({ status: "a_remplir", shootings: [], verdicts: FAIT, topics: FAIT });
    expect(closing.canClose).toBe(true);
  });

  it("refuse de clôturer deux fois", () => {
    const closing = meetingClosing({ status: "cloturee", shootings: [], verdicts: FAIT, topics: FAIT });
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

    const closing = meetingClosing({ status: "en_cours", shootings: [incomplet], verdicts: FAIT, topics: FAIT });
    expect(closing.canClose).toBe(false);
    expect(closing.blockers).toHaveLength(1);
    expect(closing.blockers[0].step).toBe("shootings");
    // Le motif nomme le tournage ET ce qui manque, pas « brief incomplet ».
    expect(closing.blockers[0].message).toContain("Alpha du 2026-12-17");
    expect(closing.blockers[0].message).toContain("téléphone de l’interlocuteur");
    expect(closing.blockers[0].message).toContain("il en manque 3");
    // Et il porte le lien vers le brief : on ne le cherche pas devant l'équipe.
    /*
     * L'adresse reste DANS la page : le panneau du brief est quelques
     * centaines de pixels plus haut. Renvoyer sur `/shootings/{id}#brief`
     * était la dernière survivance du « va sur la page shooting ».
     */
    expect(closing.blockers[0].href).toBe(meetingShootingAnchor("l1"));
    expect(shootingBriefHref("l1")).toBe("/shootings/l1#brief");
  });

  it("ne réclame pas de brief pour un tournage annulé", () => {
    // On ne briefe pas un shooting qui n'a pas lieu. Seule exception, et c'est
    // un fait consigné sur la fiche, pas une appréciation.
    const annule = shooting({ cancelled: true, briefComplete: false, briefMissing: ["Brief non ouvert."] });
    expect(shootingsBlockingClosure([annule])).toEqual([]);
    expect(meetingClosing({ status: "en_cours", shootings: [annule], verdicts: FAIT, topics: FAIT }).canClose).toBe(true);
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
    /*
     * Les comptes rendus de suivi mensuel sortent de la phrase : administratif
     * mensuel, pas production de la semaine. Le champ reste mesuré pour
     * l'e-mail et les totaux, mais il ne pèse plus dans la réunion.
     */
    expect(line).not.toContain("compte rendu");
    // Les shootings livrés non plus : un constat sans décision attachée.
    expect(meetingClientHeadline(facts({ shootingsDelivered: 2 }))).not.toContain("livré");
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

describe("le fil d'avancement", () => {
  it("mesure les trois étapes à parts égales, et dit laquelle retient la clôture", () => {
    /*
     * Chaque étape vaut un tiers, quel que soit son volume : l'unique shooting
     * ne doit pas être écrasé par vingt-trois verdicts. Et les trois retiennent
     * désormais la clôture — un seul verdict manquant suffit à la refuser.
     */
    const progress = meetingProgress({
      status: "en_cours",
      verdicts: { done: 1, total: 4 },
      topics: { done: 2, total: 2 },
      shootings: [shooting({ briefComplete: false, briefMissing: ["Heure d’arrivée."] })],
    });

    expect(progress.steps.map((step) => step.percentage)).toEqual([25, 100, 0]);
    expect(progress.percentage).toBe(42);
    expect(progress.steps.every((step) => step.blocking)).toBe(true);
    expect(progress.steps[0].remaining).toContain("retient la clôture");
    expect(progress.steps[2].remaining).toContain("retient la clôture");
    expect(progress.canClose).toBe(false);
    // Les motifs suivent l'ordre de la réunion, pas celui du calcul.
    expect(progress.blockers.map((blocker) => blocker.step)).toEqual(["semaine_passee", "shootings"]);
    expect(progress.blockers[0].message).toBe("3 clients sans verdict sur 4.");
  });

  it("compte une étape sans rien d'attendu comme faite, et ne réclame rien", () => {
    const progress = meetingProgress({
      status: "a_remplir",
      verdicts: { done: 0, total: 0 },
      topics: { done: 0, total: 0 },
      shootings: [],
    });
    expect(progress.percentage).toBe(100);
    expect(progress.steps.every((step) => step.remaining === "")).toBe(true);
    expect(progress.canClose).toBe(true);
  });

  it("ne compte pas un tournage annulé parmi les briefs attendus", () => {
    const progress = meetingProgress({
      status: "en_cours",
      verdicts: { done: 0, total: 0 },
      topics: { done: 0, total: 0 },
      shootings: [shooting({ cancelled: true, briefComplete: false })],
    });
    expect(progress.steps[2].total).toBe(0);
    expect(progress.canClose).toBe(true);
  });
});

describe("le sujet de la semaine : laquelle fait foi", () => {
  it("garde le sujet sur la réunion tant que la fiche n'existe pas, et le dit reporté", () => {
    /*
     * Le cas que le propriétaire refuse : lundi prochain, AUCUNE fiche
     * n'existe sur la semaine préparée. Il faut un endroit où écrire.
     */
    const state = meetingTopicState({
      sheetExists: false,
      sheetTopic: null,
      sheetEditable: true,
      meetingTopic: "Carte d'hiver",
    });
    expect(state.authority).toBe("meeting");
    expect(state.value).toBe("Carte d'hiver");
    expect(state.carriedOver).toBe(true);
    expect(state.readOnly).toBe(false);
    expect(state.notice).toContain("reporté");
  });

  it("donne la main à la fiche dès qu'elle existe", () => {
    const state = meetingTopicState({
      sheetExists: true,
      sheetTopic: "Terrasse chauffée",
      sheetEditable: true,
      meetingTopic: "Carte d'hiver",
    });
    expect(state.authority).toBe("sheet");
    expect(state.value).toBe("Terrasse chauffée");
    expect(state.carriedOver).toBe(false);
    // La consigne écartée est dite, jamais perdue en silence.
    expect(state.superseded).toBe("Carte d'hiver");
  });

  it("préremplit la fiche encore vide avec ce qui a été dicté, sans concurrence", () => {
    const state = meetingTopicState({
      sheetExists: true,
      sheetTopic: null,
      sheetEditable: true,
      meetingTopic: "Carte d'hiver",
    });
    expect(state.authority).toBe("sheet");
    expect(state.value).toBe("Carte d'hiver");
    expect(state.superseded).toBeNull();
    expect(state.notice).toContain("fiche");
  });

  it("ferme la porte sur une fiche refusée ou périmée", () => {
    const state = meetingTopicState({
      sheetExists: true,
      sheetTopic: "Carte d'hiver",
      sheetEditable: false,
      meetingTopic: null,
    });
    expect(state.readOnly).toBe(true);
    expect(state.carriedOver).toBe(false);
    expect(state.notice).toContain("plus modifiable");
  });

  it("retrouve la réunion qui a préparé une fiche : l'inverse exact de subjectWeek", () => {
    const meeting = meetingWeek(new Date("2026-12-14T09:00:00Z"));
    const prepared = subjectWeek(meeting.weekStart);
    expect(meetingWeekPreparing(prepared.weekStart)).toEqual(meeting);
  });
});

describe("ce qui revient d'une semaine sur l'autre", () => {
  it("ne retient que les motifs présents les deux semaines, et dit les deux comptes", () => {
    const repeats = repeatedClientCorrections(facts({
      corrections: [{ label: "Modifier le texte", count: 3 }, { label: "Hashtags", count: 1 }],
      correctionsBefore: [{ label: "Modifier le texte", count: 2 }],
    }));
    expect(repeats).toEqual([{ label: "Modifier le texte", now: 3, before: 2 }]);
  });

  it("pèse plus lourd qu'une correction isolée dans l'ordre de passage", () => {
    const repeating = facts({
      clientId: "c1",
      corrections: [{ label: "Modifier le texte", count: 1 }],
      correctionsTotal: 1,
      correctionsBefore: [{ label: "Modifier le texte", count: 1 }],
    });
    const isolated = facts({ clientId: "c2", correctionsTotal: 4 });
    expect(meetingClientWeight(repeating)).toBeGreaterThan(meetingClientWeight(isolated));
  });

  it("ne fait plus peser les comptes rendus de suivi mensuel", () => {
    expect(meetingClientWeight(facts({ trackingReportsToFill: 5 })))
      .toBe(meetingClientWeight(facts()));
  });
});

describe("les chiffres qui servent à décider", () => {
  const stats = () => meetingReviewStats(
    [
      facts({
        clientId: "c1",
        clientName: "Alpha",
        sheet: { id: "s1", sentAt: "2026-12-04T10:00:00Z", sentOnTime: true, approved: true },
        corrections: [{ label: "Modifier le texte", count: 2 }],
        correctionsTotal: 2,
        correctionsBefore: [{ label: "Modifier le texte", count: 1 }],
        correctionsResent: 1,
        confirmedPublications: 3,
        unconfirmedPublications: 1,
        awaitingApproval: 2,
      }),
      facts({ clientId: "c2", clientName: "Bêta", sheet: null }),
    ],
    {
      load: [{
        key: "p1", name: "Théo", orders: 2, onTime: 1, late: 1, pending: 0, overdue: 0,
        openActions: 0, overdueActions: 0,
      }],
      openActions: [
        action({ id: "a1", ownerId: "p1", ownerName: "Théo", dueOn: "2026-12-10" }),
        // Sans responsable : le fixture par défaut en met un, on le retire ici.
        { ...action({ id: "a2" }), ownerId: null, ownerName: null, dueOn: null },
        action({ id: "a3", ownerId: "p1", ownerName: "Théo", status: "faite", dueOn: "2026-12-10" }),
      ],
      today: "2026-12-14",
      motifWeeks: 2,
    },
  );

  it("additionne le rythme de la semaine sans perdre son dénominateur", () => {
    expect(stats()).toMatchObject({
      clients: 2,
      sheetsOnTime: 1,
      sheetsMissing: 1,
      sheetsLate: 0,
      publicationsConfirmed: 3,
      publicationsUnconfirmed: 1,
      publicationsAwaiting: 2,
      correctionsTotal: 2,
      correctionsResent: 1,
      motifWeeks: 2,
    });
  });

  it("compare chaque motif aux deux semaines lues", () => {
    expect(stats().motifs).toEqual([{ label: "Modifier le texte", now: 2, before: 1 }]);
    expect(stats().repeats).toEqual([
      { clientName: "Alpha", repeats: [{ label: "Modifier le texte", now: 2, before: 1 }] },
    ]);
  });

  it("pose les actions ouvertes sur la même ligne que les commandes, et ignore les faites", () => {
    const load = stats().load;
    const theo = load.find((person) => person.key === "p1")!;
    expect(theo).toMatchObject({ orders: 2, openActions: 1, overdueActions: 1 });
    // « Non renseigné » existe, et ferme la liste.
    expect(load[load.length - 1].key).toBeNull();
  });

  it("ne cite aucun montant, et n'importe aucune mesure financière", () => {
    const serialized = JSON.stringify(stats());
    /*
     * « satisfaction » a quitté cette liste : le propriétaire l'a demandée
     * nommément dans la réunion. Les montants, le budget et la note de santé,
     * eux, n'y entrent toujours pas — c'est la part de cette garde qui tient.
     */
    expect(serialized).not.toMatch(/€|euro|budget|health/i);
  });

  it("ne donne une moyenne de satisfaction que si quelqu'un a noté, et nomme les mécontents", () => {
    const vide = stats().satisfaction;
    // Une fiche validée (Alpha), aucune note : surtout pas un zéro.
    expect(vide).toMatchObject({ percentage: null, answers: 0, eligible: 1, unhappyClients: [] });

    const noted = meetingReviewStats(
      [
        facts({
          clientId: "c1",
          clientName: "Alpha",
          sheet: { id: "s1", sentAt: null, sentOnTime: true, approved: true },
          rating: { score: 1, comment: "Trop de retouches" },
        }),
        facts({
          clientId: "c2",
          clientName: "Bêta",
          sheet: { id: "s2", sentAt: null, sentOnTime: true, approved: true },
          rating: { score: 3, comment: null },
        }),
      ],
      { load: [], openActions: [], today: "2026-12-14", motifWeeks: 2 },
    ).satisfaction;

    expect(noted).toMatchObject({ answers: 2, eligible: 2, responseRate: 100, percentage: 50 });

    /*
     * Une fiche notée compte dans le dénominateur même si elle n'est plus
     * marquée validée : renvoyer une version chez le client remet
     * `approved_at` à nul alors que la note, elle, reste. Sans ce rattrapage,
     * l'écran annonçait « 1 réponse sur 0 fiche validée ».
     */
    const reopened = meetingReviewStats(
      [
        facts({
          clientId: "c1",
          clientName: "Alpha",
          sheet: { id: "s1", sentAt: null, sentOnTime: true, approved: false },
          rating: { score: 3, comment: null },
        }),
      ],
      { load: [], openActions: [], today: "2026-12-14", motifWeeks: 2 },
    ).satisfaction;
    expect(reopened).toMatchObject({ answers: 1, eligible: 1, responseRate: 100 });
    expect(noted.unhappyClients).toEqual([
      { clientName: "Alpha", score: 1, comment: "Trop de retouches" },
    ]);
  });
});

describe("meetingClosingLabel", () => {
  it("dit l'état de la clôture, avec le bon accord", () => {
    const base = { steps: [], percentage: 0, canClose: false, blockers: [] as MeetingBlocker[] };
    expect(meetingClosingLabel({ ...base, canClose: true })).toBe("Clôture possible");
    expect(meetingClosingLabel({
      ...base,
      blockers: [{ step: "shootings", message: "Shooting Alpha — brief incomplet" }],
    })).toBe("1 point retient la clôture");
    expect(meetingClosingLabel({
      ...base,
      blockers: [
        { step: "shootings", message: "Shooting Alpha — brief incomplet" },
        { step: "shootings", message: "Shooting Beta — brief incomplet" },
      ],
    })).toBe("2 points retiennent la clôture");
  });
});

describe("la clôture exige cent pour cent", () => {
  /*
   * Le cas qui a provoqué la règle : la réunion du 28 décembre s'est clôturée
   * avec un seul verdict posé sur vingt-trois, tous les sujets écrits et tous
   * les briefs faits. Le caractère facultatif le permettait.
   */
  it("refuse de clore une revue client laissée en plan", () => {
    const closing = meetingClosing({
      status: "en_cours",
      shootings: [],
      verdicts: { done: 1, total: 23 },
      topics: { done: 23, total: 23 },
    });
    expect(closing.canClose).toBe(false);
    expect(closing.blockers).toHaveLength(1);
    expect(closing.blockers[0].step).toBe("semaine_passee");
    expect(closing.blockers[0].message).toBe("22 clients sans verdict sur 23.");
  });

  it("refuse de clore un sujet manquant, et le dit au singulier", () => {
    const closing = meetingClosing({
      status: "en_cours",
      shootings: [],
      verdicts: { done: 23, total: 23 },
      topics: { done: 22, total: 23 },
    });
    expect(closing.canClose).toBe(false);
    expect(closing.blockers[0].message).toBe("1 sujet à écrire sur 23.");
  });

  it("énumère les trois motifs dans l'ordre de la réunion", () => {
    /*
     * Celui qui clôt remonte le fil comme il l'a vécu : la semaine passée, les
     * sujets, les shootings. Un ordre dicté par le calcul l'obligerait à
     * chercher.
     */
    const closing = meetingClosing({
      status: "en_cours",
      shootings: [shooting({ briefComplete: false, briefMissing: ["Heure d’arrivée."] })],
      verdicts: { done: 0, total: 2 },
      topics: { done: 0, total: 2 },
    });
    expect(closing.blockers.map((blocker) => blocker.step))
      .toEqual(["semaine_passee", "sujets", "shootings"]);
  });

  it("laisse clore quand tout est posé", () => {
    const closing = meetingClosing({
      status: "en_cours",
      shootings: [shooting({ briefComplete: true })],
      verdicts: { done: 23, total: 23 },
      topics: { done: 23, total: 23 },
    });
    expect(closing.canClose).toBe(true);
    expect(closing.blockers).toEqual([]);
  });

  it("ne réclame rien quand il n'y a rien à réclamer", () => {
    // Une semaine sans client attendu ni tournage : la réunion se clôt.
    expect(meetingClosing({
      status: "en_cours", shootings: [],
      verdicts: { done: 0, total: 0 }, topics: { done: 0, total: 0 },
    }).canClose).toBe(true);
  });

  it("déclare les trois étapes bloquantes, et le catalogue fait foi", () => {
    /*
     * `blocks` est lu par l'écran, par l'e-mail d'ordre du jour et par le refus
     * de clôture. Si le catalogue disait autre chose que la règle, l'un des
     * trois mentirait.
     */
    expect(MEETING_STEPS.every((step) => step.blocks)).toBe(true);
  });
});

describe("meetingCounts : un seul calcul pour trois lecteurs", () => {
  it("compte un verdict posé, quel qu'il soit", () => {
    const counts = meetingCounts({
      reviews: [{ verdict: "ca_roule" }, { verdict: "a_surveiller" }, { verdict: null }],
      subjects: [],
    });
    expect(counts.verdicts).toEqual({ done: 2, total: 3 });
  });

  it("tient le sujet de la fiche comme celui de la réunion", () => {
    /*
     * Les deux destinations valent : la fiche quand elle existe, la réunion
     * sinon. N'en compter qu'une aurait réclamé un sujet déjà écrit. La
     * consigne de réalisation suit la même préséance, parce qu'elles voyagent
     * ensemble.
     */
    const counts = meetingCounts({
      reviews: [],
      subjects: [
        { topic: "Les huîtres de Noël", meetingTopic: null, how: "Plan large du banc", meetingHow: null },
        { topic: null, meetingTopic: "La galette", how: null, meetingHow: "Gros plan sur la fève" },
        { topic: "   ", meetingTopic: "  ", how: " ", meetingHow: null },
        { topic: null, meetingTopic: null, how: null, meetingHow: null },
      ],
    });
    expect(counts.topics).toEqual({ done: 2, total: 4 });
  });

  it("ne compte pas un sujet qui ne dit pas comment le faire", () => {
    /*
     * La demande, mot pour mot : « il faut que théo explique plus comment
     * faire ». Un titre seul laissait le graphiste et le vidéaste inventer
     * l'angle, les plans et le ton — et ils inventaient autre chose que ce qui
     * avait été dit à voix haute.
     */
    const counts = meetingCounts({
      reviews: [],
      subjects: [
        { topic: "La carte d’hiver", meetingTopic: null, how: null, meetingHow: null },
        { topic: "La terrasse chauffée", meetingTopic: null, how: "Fin de journée, lumière chaude", meetingHow: null },
      ],
    });
    expect(counts.topics).toEqual({ done: 1, total: 2 });
  });

  it("croise les deux destinations : sujet sur la fiche, consigne sur la réunion", () => {
    /*
     * Le cas qui arrive quand la fiche a été créée entre-temps : le sujet est
     * passé sur la fiche, la consigne dictée avant est restée sur la réunion.
     * Compter ce croisement comme un manque aurait fait réécrire une consigne
     * déjà écrite.
     */
    const counts = meetingCounts({
      reviews: [],
      subjects: [{ topic: "Le menu de janvier", meetingTopic: null, how: null, meetingHow: "Plans serrés sur les plats" }],
    });
    expect(counts.topics).toEqual({ done: 1, total: 1 });
  });
});

describe("la consigne de réalisation suit son sujet", () => {
  it("garde les deux sur la réunion tant que la fiche n'existe pas", () => {
    const state = meetingTopicState({
      sheetExists: false,
      sheetTopic: null,
      sheetHow: null,
      sheetEditable: false,
      meetingTopic: "La carte d’hiver",
      meetingHow: "Plan large de la salle, puis gros plan sur l’assiette.",
    });
    expect(state.authority).toBe("meeting");
    expect(state.value).toBe("La carte d’hiver");
    expect(state.how).toBe("Plan large de la salle, puis gros plan sur l’assiette.");
    expect(state.carriedOver).toBe(true);
  });

  it("fait foi par la fiche dès qu'elle existe, pour les deux à la fois", () => {
    /*
     * La même autorité pour les deux textes : c'est ce qui empêche un sujet de
     * vivre sur la fiche pendant que sa consigne serait restée sur la réunion.
     */
    const state = meetingTopicState({
      sheetExists: true,
      sheetTopic: "Le menu de janvier",
      sheetHow: "Lumière du matin.",
      sheetEditable: true,
      meetingTopic: "La carte d’hiver",
      meetingHow: "Lumière du soir.",
    });
    expect(state.authority).toBe("sheet");
    expect(state.value).toBe("Le menu de janvier");
    expect(state.how).toBe("Lumière du matin.");
    expect(state.superseded).toBe("La carte d’hiver");
  });

  it("préremplit la consigne de la réunion quand la fiche n'en porte aucune", () => {
    // On ne retape pas ce qui a été dicté la semaine d'avant.
    const state = meetingTopicState({
      sheetExists: true,
      sheetTopic: null,
      sheetHow: null,
      sheetEditable: true,
      meetingTopic: "La carte d’hiver",
      meetingHow: "Plans serrés.",
    });
    expect(state.value).toBe("La carte d’hiver");
    expect(state.how).toBe("Plans serrés.");
  });

  it("reste vide sans rien casser quand personne n'a écrit de consigne", () => {
    /*
     * Les sujets écrits avant ce lot n'en portent pas : l'ancien appel, sans
     * les deux nouveaux arguments, doit continuer de répondre.
     */
    const state = meetingTopicState({
      sheetExists: true,
      sheetTopic: "Un sujet d’avant",
      sheetEditable: true,
      meetingTopic: null,
    });
    expect(state.how).toBe("");
  });
});
