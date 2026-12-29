import { describe, expect, it } from "vitest";
import {
  MEETING_RUN_STAGES,
  MEETING_RUN_STAGE_KEYS,
  firstPendingFolder,
  meetingAdvance,
  meetingRun,
  meetingRunStage,
  nextFolder,
  nextStageKey,
  previousStageKey,
  splitMeetingClients,
  stageOfStep,
  stepsWithoutStage,
  type MeetingFolder,
  type MeetingRunInput,
  meetingStageReached,
  meetingFurthestStage,
} from "@/lib/domain/meeting-run";
import { MEETING_STEPS, type MeetingClientReview, type MeetingShooting } from "@/lib/domain/weekly-meeting";

/*
 * La réunion tenue en plein écran : un moment à l'écran, et ce qui mène au
 * suivant. Trois règles nouvelles sont couvertes ici — où reprendre, ce que dit
 * le bouton qui avance, quel dossier vient ensuite — et une quatrième est
 * vérifiée sans être nouvelle : ce qui retient la clôture reste la seule
 * affaire des shootings.
 */

function shooting(overrides: Partial<MeetingShooting> = {}): MeetingShooting {
  return {
    lineId: overrides.lineId ?? "l1",
    clientId: overrides.clientId ?? "c1",
    clientName: overrides.clientName ?? "Chez Marcel",
    date: overrides.date ?? "2025-01-15",
    label: overrides.label ?? "Shooting",
    place: overrides.place ?? null,
    kindLabel: overrides.kindLabel ?? null,
    cancelled: overrides.cancelled ?? false,
    briefComplete: overrides.briefComplete ?? false,
    briefMissing: overrides.briefMissing ?? ["l’heure d’arrivée"],
  };
}

function input(overrides: Partial<MeetingRunInput> = {}): MeetingRunInput {
  return {
    status: overrides.status ?? "en_cours",
    shootings: overrides.shootings ?? [],
    verdicts: overrides.verdicts ?? { done: 0, total: 0 },
    topics: overrides.topics ?? { done: 0, total: 0 },
    teamNotes: overrides.teamNotes ?? { done: 0, total: 0 },
    actions: overrides.actions ?? 0,
    startedHere: overrides.startedHere ?? {
      clients: false,
      equipe: false,
      sujets: false,
      shootings: false,
    },
  };
}

function stageOf(run: ReturnType<typeof meetingRun>, key: (typeof MEETING_RUN_STAGE_KEYS)[number]) {
  return run.stages.find((stage) => stage.key === key)!;
}

function review(overrides: Partial<MeetingClientReview> = {}): MeetingClientReview {
  return {
    clientId: overrides.clientId ?? "c1",
    clientName: overrides.clientName ?? "Chez Marcel",
    sheet: overrides.sheet ?? null,
    assessment: overrides.assessment ?? null,
    corrections: overrides.corrections ?? [],
    correctionsTotal: overrides.correctionsTotal ?? 0,
    correctionsBefore: overrides.correctionsBefore ?? [],
    correctionsResent: overrides.correctionsResent ?? 0,
    rating: overrides.rating ?? null,
    confirmedPublications: overrides.confirmedPublications ?? 0,
    publicationsNotSent: overrides.publicationsNotSent ?? 0,
    unconfirmedPublications: overrides.unconfirmedPublications ?? 0,
    awaitingApproval: overrides.awaitingApproval ?? 0,
    shootingsDelivered: overrides.shootingsDelivered ?? 0,
    shootingsPending: overrides.shootingsPending ?? 0,
    trackingReportsToFill: overrides.trackingReportsToFill ?? 0,
    verdict: overrides.verdict ?? null,
    note: overrides.note ?? null,
  };
}

function folders(...done: boolean[]): MeetingFolder[] {
  return done.map((state, index) => ({ key: `f${index}`, done: state }));
}

describe("les moments du déroulé", () => {
  it("traversent les trois étapes déclarées, et aucune n'est oubliée", () => {
    expect(stepsWithoutStage()).toEqual([]);
    for (const step of MEETING_STEPS) {
      expect(MEETING_RUN_STAGE_KEYS).toContain(stageOfStep(step.key));
    }
  });

  it("commencent par l'ouverture et finissent par la clôture", () => {
    expect(MEETING_RUN_STAGE_KEYS[0]).toBe("mise_en_route");
    expect(MEETING_RUN_STAGE_KEYS[MEETING_RUN_STAGE_KEYS.length - 1]).toBe("cloture");
    expect(previousStageKey("mise_en_route")).toBeNull();
    expect(nextStageKey("cloture")).toBeNull();
    expect(nextStageKey("sujets")).toBe("shootings");
    expect(previousStageKey("shootings")).toBe("sujets");
  });

  it("n'inventent aucune étape qui retienne la clôture, et laissent la note libre", () => {
    /*
     * Les trois étapes déclarées bloquent, mais un moment ne bloque que s'il
     * porte ce que son étape compte. « Côté équipe » partage l'étape de la
     * semaine passée et reste pourtant facultatif : il compte des notes, et le
     * refus de clôture ne regarde que les verdicts.
     */
    const run = meetingRun(input({ shootings: [shooting()] }));
    expect(run.stages.filter((stage) => stage.blocking).map((stage) => stage.key))
      .toEqual(["clients", "sujets", "shootings"]);
    expect(stageOf(run, "clients").optional).toBe(false);
    expect(stageOf(run, "equipe").optional).toBe(true);
    expect(stageOf(run, "sujets").optional).toBe(false);
    expect(stageOf(run, "shootings").optional).toBe(false);
    // Les moments qui n'attendent rien ne sont ni bloquants ni facultatifs.
    expect(stageOf(run, "mise_en_route").blocking).toBe(false);
    expect(stageOf(run, "nouveaux_clients").blocking).toBe(false);
  });

  it("partagent une étape à deux : la revue client et le côté équipe", () => {
    expect(meetingRunStage("clients").step).toBe("semaine_passee");
    expect(meetingRunStage("equipe").step).toBe("semaine_passee");
    /*
     * « Un nouveau client ? » s'ajoute à cette liste : ce n'est pas une des
     * trois étapes déclarées de la réunion. Le test figeait trois moments hors
     * étape ; il en fige maintenant quatre, parce qu'inscrire un client arrivé
     * en cours de semaine n'est pas un travail à abattre sur la semaine passée,
     * ni un sujet, ni un tournage — et surtout, cela ne doit jamais retenir la
     * clôture : la plupart des lundis, personne n'est arrivé.
     */
    expect(MEETING_RUN_STAGES.filter((stage) => stage.step === null).map((stage) => stage.key))
      .toEqual(["mise_en_route", "nouveaux_clients", "decisions", "cloture"]);
  });

  it("comptent les briefs comme le fil d'avancement, et non à leur façon", () => {
    const run = meetingRun(input({
      shootings: [
        shooting({ lineId: "a", briefComplete: true }),
        shooting({ lineId: "b" }),
        shooting({ lineId: "c", cancelled: true }),
      ],
    }));
    const shootings = stageOf(run, "shootings");
    const fromProgress = run.progress.steps.find((step) => step.key === "shootings")!;
    expect(shootings.done).toBe(fromProgress.done);
    expect(shootings.total).toBe(fromProgress.total);
    // Le tournage annulé ne se briefe pas : deux briefables, un fait.
    expect(shootings.total).toBe(2);
    expect(shootings.left).toBe(1);
  });

  it("disent ce qui reste, sans jargon et avec le bon pluriel", () => {
    const run = meetingRun(input({
      verdicts: { done: 35, total: 37 },
      shootings: [shooting({ lineId: "a" }), shooting({ lineId: "b" })],
    }));
    // « à finir » depuis que les verdicts retiennent la clôture : « sans
    // réponse » se lisait comme une invitation à passer.
    expect(stageOf(run, "clients").remaining).toBe("2 verdicts à finir");
    expect(stageOf(run, "shootings").remaining).toBe("2 briefs à finir");
    const one = meetingRun(input({ verdicts: { done: 36, total: 37 } }));
    expect(stageOf(one, "clients").remaining).toBe("1 verdict à finir");
    // La note d'équipe, elle, reste une invitation : rien ne la réclame.
    const note = meetingRun(input({ teamNotes: { done: 0, total: 3 } }));
    expect(stageOf(note, "equipe").remaining).toBe("3 notes sans réponse");
  });

  it("tiennent un moment sans rien d'attendu pour fini", () => {
    const run = meetingRun(input());
    expect(stageOf(run, "shootings").complete).toBe(true);
    expect(stageOf(run, "shootings").remaining).toBe("");
    expect(stageOf(run, "mise_en_route").complete).toBe(true);
  });
});

describe("où l'immersion reprend", () => {
  it("ouvre sur la semaine dernière quand rien n'a été posé", () => {
    expect(meetingRun(input({ verdicts: { done: 0, total: 37 } })).resume).toBe("mise_en_route");
  });

  it("revient au moment le plus avancé où quelque chose a été posé en réunion", () => {
    expect(meetingRun(input({
      verdicts: { done: 3, total: 37 },
      startedHere: { clients: true, equipe: false, sujets: false, shootings: false },
    })).resume).toBe("clients");

    expect(meetingRun(input({
      verdicts: { done: 3, total: 37 },
      topics: { done: 2, total: 12 },
      startedHere: { clients: true, equipe: false, sujets: true, shootings: false },
    })).resume).toBe("sujets");
  });

  it("ignore ce qui a été rempli ailleurs qu'en réunion", () => {
    /*
     * Un sujet s'écrit depuis le planning, un brief depuis la fiche du
     * tournage, des jours avant le lundi. Les compteurs sont donc déjà garnis
     * à l'ouverture : s'y fier ouvrait l'immersion au milieu de la réunion —
     * et, briefs faits le vendredi, directement sur la clôture, la réunion
     * sautée en entier.
     */
    expect(meetingRun(input({
      topics: { done: 1, total: 12 },
      verdicts: { done: 0, total: 37 },
    })).resume).toBe("mise_en_route");

    expect(meetingRun(input({
      shootings: [shooting({ lineId: "a", briefComplete: true })],
      verdicts: { done: 0, total: 37 },
    })).resume).toBe("mise_en_route");
  });

  it("ne ramène pas en arrière celui qui a fini un moment : il passe au suivant", () => {
    expect(meetingRun(input({
      teamNotes: { done: 6, total: 6 },
      topics: { done: 0, total: 12 },
      startedHere: { clients: false, equipe: true, sujets: false, shootings: false },
    })).resume).toBe("sujets");
  });

  it("mène aux décisions quand tout ce qui suit est fini", () => {
    expect(meetingRun(input({
      verdicts: { done: 37, total: 37 },
      teamNotes: { done: 6, total: 6 },
      topics: { done: 12, total: 12 },
      shootings: [shooting({ lineId: "a", briefComplete: true })],
      startedHere: { clients: true, equipe: true, sujets: true, shootings: false },
    })).resume).toBe("decisions");
  });

  it("ne prend pas une action posée pendant la revue pour la fin de la réunion", () => {
    /*
     * Un verdict « problème » ouvre le formulaire d'action juste dessous : une
     * action peut donc exister alors que la revue commence à peine.
     */
    expect(meetingRun(input({ actions: 2, verdicts: { done: 0, total: 37 } })).resume).toBe("clients");
    expect(meetingRun(input({ actions: 2, verdicts: { done: 0, total: 0 }, topics: { done: 0, total: 12 } })).resume)
      .toBe("sujets");
  });

  it("ouvre sur la clôture quand la réunion est clôturée", () => {
    expect(meetingRun(input({
      status: "cloturee",
      verdicts: { done: 1, total: 37 },
      startedHere: { clients: true, equipe: false, sujets: false, shootings: false },
    })).resume).toBe("cloture");
  });
});

describe("ce que dit le bouton qui avance", () => {
  const run = (overrides: Partial<MeetingRunInput> = {}) => meetingRun(input(overrides));

  it("tourne la page du dossier suivant, avec le compte", () => {
    const advance = meetingAdvance({
      run: run({ verdicts: { done: 1, total: 12 } }),
      stage: "clients",
      folders: folders(true, false, false),
      cursor: 0,
    });
    expect(advance.label).toBe("Client suivant · 2 sur 3");
    expect(advance.folder).toBe(1);
    expect(advance.stage).toBeNull();
  });

  it("nomme le dossier du moment : un sujet, un shooting", () => {
    expect(meetingAdvance({
      run: run(), stage: "sujets", folders: folders(false, false), cursor: 0,
    }).label).toBe("Sujet suivant · 2 sur 2");
    expect(meetingAdvance({
      run: run({ shootings: [shooting({ lineId: "a" }), shooting({ lineId: "b" })] }),
      stage: "shootings",
      folders: folders(false, false),
      cursor: 0,
    }).label).toBe("Shooting suivant · 2 sur 2");
  });

  it("quitte le moment au dernier dossier", () => {
    const advance = meetingAdvance({
      run: run({ topics: { done: 2, total: 2 } }),
      stage: "sujets",
      folders: folders(true, true),
      cursor: 1,
    });
    expect(advance.folder).toBeNull();
    expect(advance.stage).toBe("shootings");
    expect(advance.label).toBe("Passer aux shootings");
  });

  it("dit ce qui reste quand le moment retient la clôture", () => {
    const advance = meetingAdvance({
      run: run({ shootings: [shooting({ lineId: "a" }), shooting({ lineId: "b" })] }),
      stage: "shootings",
      folders: folders(false, false),
      cursor: 1,
    });
    expect(advance.label).toBe("Il reste 2 briefs à finir");
    // Il avance quand même : seule la clôture est retenue, pas le déroulé.
    expect(advance.stage).toBe("decisions");
    expect(advance.skipping).toBe(false);
  });

  it("se saute explicitement quand le moment est facultatif", () => {
    const advance = meetingAdvance({
      run: run({ teamNotes: { done: 0, total: 6 } }),
      stage: "equipe",
      folders: [],
      cursor: 0,
    });
    expect(advance.label).toBe("Passer — on y reviendra si le temps le permet");
    expect(advance.skipping).toBe(true);
    // Le moment qui suit le côté équipe est désormais « Un nouveau client ? ».
    expect(advance.stage).toBe("nouveaux_clients");
  });

  it("ne parle pas de sauter un moment facultatif qui est fini", () => {
    const advance = meetingAdvance({
      run: run({ teamNotes: { done: 6, total: 6 } }),
      stage: "equipe",
      folders: [],
      cursor: 0,
    });
    expect(advance.label).toBe("Passer aux nouveaux clients");
    expect(advance.skipping).toBe(false);
  });

  it("annonce la clôture avant d'y mener", () => {
    const advance = meetingAdvance({ run: run(), stage: "decisions", folders: [], cursor: 0 });
    expect(advance.label).toBe("Clôturer la réunion");
    expect(advance.stage).toBe("cloture");
  });

  it("n'a plus rien à dire une fois sur la clôture", () => {
    const advance = meetingAdvance({ run: run(), stage: "cloture", folders: [], cursor: 0 });
    expect(advance).toEqual({ label: "", folder: null, stage: null, skipping: false });
  });

  it("mène de l'ouverture aux clients", () => {
    expect(meetingAdvance({ run: run(), stage: "mise_en_route", folders: [], cursor: 0 }).label)
      .toBe("Passer aux clients");
  });

  it("ne propose pas de tourner la page quand le moment n'a aucun dossier", () => {
    const advance = meetingAdvance({ run: run(), stage: "sujets", folders: [], cursor: 0 });
    expect(advance.folder).toBeNull();
    expect(advance.stage).toBe("shootings");
  });
});

describe("quel dossier vient ensuite", () => {
  it("saute ceux qui viennent d'être traités", () => {
    expect(nextFolder(folders(false, true, true, false), 0)).toBe(3);
  });

  it("reste le suivant tout court quand tout ce qui suit est traité", () => {
    expect(nextFolder(folders(false, true, true), 0)).toBe(1);
  });

  it("n'en a plus quand on est au bout", () => {
    expect(nextFolder(folders(false, false), 1)).toBeNull();
    expect(nextFolder([], 0)).toBeNull();
  });

  it("ouvre le moment sur le premier dossier qui attend une réponse", () => {
    expect(firstPendingFolder(folders(true, true, false))).toBe(2);
    expect(firstPendingFolder(folders(true, true))).toBe(0);
    expect(firstPendingFolder([])).toBe(0);
  });
});

describe("l'ordre des dossiers clients", () => {
  it("met devant ce qui a accroché, et garde les dossiers déjà tranchés", () => {
    const calm = review({ clientId: "calme", clientName: "Calme" });
    const hooked = review({ clientId: "accroche", clientName: "Accroché", unconfirmedPublications: 2 });
    const judged = review({ clientId: "juge", clientName: "Jugé", verdict: "ca_roule" });

    const split = splitMeetingClients([calm, hooked, judged]);
    expect(split.pressing.map((line) => line.clientId)).toEqual(["accroche", "juge"]);
    expect(split.quiet.map((line) => line.clientId)).toEqual(["calme"]);
  });

  it("n'oublie aucun client : les deux listes font le tout, sans doublon", () => {
    const lines = [
      review({ clientId: "a" }),
      review({ clientId: "b", correctionsTotal: 3 }),
      review({ clientId: "c" }),
    ];
    const split = splitMeetingClients(lines);
    const all = [...split.pressing, ...split.quiet].map((line) => line.clientId).sort();
    expect(all).toEqual(["a", "b", "c"]);
  });
});

describe("la navigation est linéaire", () => {
  it("ouvre ce qui est derrière et le moment où l'on se tient, rien devant", () => {
    expect(meetingStageReached("sujets", "mise_en_route")).toBe(true);
    expect(meetingStageReached("sujets", "clients")).toBe(true);
    expect(meetingStageReached("sujets", "sujets")).toBe(true);
    expect(meetingStageReached("sujets", "shootings")).toBe(false);
    expect(meetingStageReached("sujets", "cloture")).toBe(false);
  });

  it("ferme tout sauf le premier moment au début de la réunion", () => {
    /*
     * Le cas visé : « La semaine dernière » ne compte rien et ne retient pas la
     * clôture. Tant qu'elle était ouvrable par un onglet, la réunion pouvait
     * commencer aux sujets.
     */
    const ouverts = MEETING_RUN_STAGE_KEYS
      .filter((key) => meetingStageReached("mise_en_route", key));
    expect(ouverts).toEqual(["mise_en_route"]);
  });

  it("ne recule jamais la borne atteinte quand on revient en arrière", () => {
    /*
     * Revenir corriger un verdict ne doit pas refermer les moments déjà vus :
     * l'animateur serait prisonnier de son propre retour en arrière.
     */
    expect(meetingFurthestStage("shootings", "clients")).toBe("shootings");
    expect(meetingFurthestStage("clients", "shootings")).toBe("shootings");
    expect(meetingFurthestStage("clients", "clients")).toBe("clients");
  });

  it("fait défiler les cartes de mesures une à une, même sans rien à y répondre", () => {
    /*
     * C'est ce qui rend la navigation linéaire tenable : on atteint le moment
     * suivant par le bouton, et le bouton passe par chaque carte. Si
     * `nextFolder` sautait les dossiers déjà faits, l'étape des mesures se
     * traverserait d'un seul clic et le verrou ne servirait à rien.
     */
    const cartes = [
      { key: "a", done: true },
      { key: "b", done: true },
      { key: "c", done: true },
    ];
    expect(nextFolder(cartes, 0)).toBe(1);
    expect(nextFolder(cartes, 1)).toBe(2);
    expect(nextFolder(cartes, 2)).toBe(null);
  });
});
