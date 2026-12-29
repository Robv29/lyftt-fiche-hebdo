import { describe, expect, it } from "vitest";
import {
  ANNOUNCED_RHYTHM_MAX,
  announcedRhythm,
  announcedRhythmLine,
  clientDossierComplete,
  dossierGaps,
  clientDossierGaps,
  clientDossierLine,
  parseDossierSettings,
  type ClientDossierRow,
} from "@/lib/domain/client-dossier";

/** Une fiche de gestion complète : le point de départ de chaque manque. */
function complete(overrides: Partial<ClientDossierRow> = {}): ClientDossierRow {
  return {
    kind: "gestion",
    hasLogo: true,
    contactCount: 1,
    hasManager: true,
    whatsappGroup: "LYFTT × Garage des Carmes",
    contractStartDate: "2026-09-01",
    settings: {
      clientType: "garage",
      activity: "Garage automobile",
      city: "Toulouse",
      postalCode: "31000",
      audience: "Automobilistes de l’agglomération",
      tone: "chaleureux",
      keywords: "révision, pneus, vidange",
      customHashtags: ["#garagecarmes", "#toulouse", "#revision", "#pneus", "#vidange"],
      defaultNetworks: ["instagram"],
      publicationWeekdays: [2, 5],
      monthlyCadence: { photo: 4, video: 2, story: 0, visual: 0 },
    },
    ...overrides,
  };
}

describe("la complétude d'une fiche client", () => {
  it("ne réclame rien à une fiche d'onboarding complète", () => {
    // Sans cela, le point rouge serait allumé pour tout le portefeuille — et
    // une pastille qu'on ne peut pas éteindre s'apprend à ignorer.
    expect(clientDossierGaps(complete())).toEqual([]);
    expect(clientDossierComplete(complete())).toBe(true);
  });

  it("n'exige pas le site internet, qui est facultatif à la création", () => {
    // Exiger ici ce que le formulaire n'exige pas allumerait une pastille que
    // personne ne peut éteindre.
    const row = complete();
    expect(clientDossierGaps({ ...row, settings: { ...row.settings, activity: row.settings.activity } }))
      .toEqual([]);
  });

  it("réclame tout ce que l'ajout express n'a pas demandé", () => {
    /*
     * Le client esquissé en réunion : un nom, un rythme annoncé, rien d'autre.
     * C'est précisément ce que le chef de projet doit venir remplir.
     */
    const sketch: ClientDossierRow = {
      kind: "gestion",
      hasLogo: false,
      contactCount: 0,
      hasManager: false,
      whatsappGroup: null,
      contractStartDate: null,
      settings: { announcedMonthlyPublications: 8 },
    };
    const gaps = clientDossierGaps(sketch);
    expect(gaps).toContain("le contact du client");
    expect(gaps).toContain("son logo");
    expect(gaps).toContain("son community manager référent");
    expect(gaps).toContain("ses 5 hashtags");
    expect(gaps).toContain("son rythme mensuel vendu");
    expect(clientDossierComplete(sketch)).toBe(false);
  });

  it("ne réclame pas une gestion à une prestation ponctuelle", () => {
    // Ni rythme, ni jours de publication, ni groupe WhatsApp : les lui demander
    // reviendrait à lui prêter un abonnement qu'elle n'a pas.
    const oneShot: ClientDossierRow = {
      kind: "ponctuel",
      hasLogo: true,
      contactCount: 1,
      hasManager: false,
      whatsappGroup: null,
      contractStartDate: null,
      settings: {
        clientType: "garage",
        activity: "Garage automobile",
        city: "Toulouse",
        postalCode: "31000",
        prestationPonctuelle: "Shooting de la nouvelle façade",
      },
    };
    expect(clientDossierGaps(oneShot)).toEqual([]);
  });

  it("compte un rythme tout à zéro comme un rythme à renseigner", () => {
    // Un client en gestion qui ne vend rien par mois n'a rien à produire :
    // c'est une fiche inachevée, pas une formule.
    const row = complete();
    const gaps = clientDossierGaps({
      ...row,
      settings: { ...row.settings, monthlyCadence: { photo: 0, video: 0, story: 0, visual: 0 } },
    });
    expect(gaps).toEqual(["son rythme mensuel vendu"]);
  });

  it("exige bien cinq hashtags, comme le formulaire", () => {
    const row = complete();
    const gaps = clientDossierGaps({
      ...row,
      settings: { ...row.settings, customHashtags: ["#un", "#deux", "#trois"] },
    });
    expect(gaps).toEqual(["ses 5 hashtags"]);
  });
});

describe("la phrase de ce qui manque", () => {
  it("dit trois manques, puis combien d'autres : jamais une liste tronquée en silence", () => {
    const line = clientDossierLine(["le contact du client", "son logo", "son activité", "sa ville", "sa typologie"]);
    expect(line).toBe(
      "Fiche à compléter : il manque le contact du client, son logo, son activité, et 2 autres points",
    );
  });

  it("ne dit rien de plus quand la fiche est complète", () => {
    expect(clientDossierLine([])).toBe("Fiche complète");
  });
});

describe("le rythme annoncé à l'ajout express", () => {
  it("se lit quand il est exploitable, et se tait sinon", () => {
    expect(announcedRhythm({ announcedMonthlyPublications: 8 })).toBe(8);
    expect(announcedRhythm({})).toBeNull();
    // Une saisie fantaisiste ne doit pas afficher « NaN publications par mois ».
    expect(announcedRhythm({ announcedMonthlyPublications: "beaucoup" })).toBeNull();
    expect(announcedRhythm({ announcedMonthlyPublications: 0 })).toBeNull();
    expect(announcedRhythm({ announcedMonthlyPublications: ANNOUNCED_RHYTHM_MAX + 1 })).toBeNull();
  });

  it("dit qu'il reste à répartir, parce que personne ne l'a encore fait", () => {
    expect(announcedRhythmLine({ announcedMonthlyPublications: 8 }))
      .toBe("8 publications par mois annoncées, répartition à préciser");
    expect(announcedRhythmLine({ announcedMonthlyPublications: 1 }))
      .toBe("1 publication par mois annoncée, répartition à préciser");
    expect(announcedRhythmLine({})).toBeNull();
  });
});

describe("la lecture des réglages", () => {
  it("ne lève jamais sur des notes illisibles", () => {
    // `clients.notes` porte du JSON écrit par l'application ; une note saisie à
    // la main autrefois ne doit pas faire tomber l'écran du portefeuille.
    expect(parseDossierSettings("pas du json")).toEqual({});
    expect(parseDossierSettings(null).activity).toBeUndefined();
    expect(parseDossierSettings("[1,2,3]").activity).toBeUndefined();
    // Et une fiche sans notes est bien une fiche à compléter, pas une fiche prête.
    expect(clientDossierGaps(complete({ settings: parseDossierSettings(null) })).length).toBeGreaterThan(0);
  });

  it("remonte le profil de marque à plat, là où la complétude le lit", () => {
    const settings = parseDossierSettings(JSON.stringify({
      brandProfile: { activity: "Garage", city: "Toulouse", postalCode: "31000" },
      customHashtags: ["#a"],
      announcedMonthlyPublications: 6,
    }));
    expect(settings.activity).toBe("Garage");
    expect(settings.city).toBe("Toulouse");
    expect(settings.customHashtags).toEqual(["#a"]);
    expect(settings.announcedMonthlyPublications).toBe(6);
  });
});

describe("le guide de la fiche à compléter", () => {
  const empty = {
    kind: "gestion" as const,
    hasLogo: false,
    contactCount: 0,
    hasManager: false,
    whatsappGroup: null,
    contractStartDate: null,
    settings: {},
  };

  /*
   * Le guide conduit au champ au lieu de le décrire. Un identifiant faux n'est
   * pas une erreur visible : le bouton ne fait rien, et c'est exactement ce
   * qu'un guide ne doit jamais faire.
   */
  it("donne à chaque manque un champ, une section, un pourquoi et un exemple", () => {
    const gaps = dossierGaps(empty);
    expect(gaps.length).toBeGreaterThan(10);
    for (const gap of gaps) {
      expect(gap.key.length).toBeGreaterThan(0);
      expect(gap.section.length).toBeGreaterThan(2);
      expect(gap.why.length).toBeGreaterThan(20);
      expect(gap.example.length).toBeGreaterThan(5);
      /*
       * Deux manques seulement se corrigent ailleurs que sur cet écran : la
       * prestation d'un client ponctuel, figée à la création, et la date de
       * début de gestion, qui se saisit sur la ligne du client dans la liste.
       * Ceux-là portent un champ vide — jamais un identifiant qui n'existe
       * pas, car un bouton qui ne fait rien est pire que pas de bouton.
       */
      if (gap.key === "prestation" || gap.key === "date_debut") {
        expect(gap.field).toBe("");
      } else {
        expect(gap.field.startsWith("edit-")).toBe(true);
      }
    }
  });

  it("dit quand un manque ne se corrige pas sur cet écran", () => {
    const gaps = dossierGaps({ ...empty, kind: "ponctuel" });
    const prestation = gaps.find((gap) => gap.key === "prestation");
    expect(prestation).toBeDefined();
    expect(prestation!.field).toBe("");
    expect(prestation!.section).toContain("non modifiable");
  });

  it("garde les libellés de la pastille identiques au guide", () => {
    expect(clientDossierGaps(empty)).toEqual(dossierGaps(empty).map((gap) => gap.label));
  });

  it("ne nomme jamais deux fois la même clé", () => {
    const keys = dossierGaps(empty).map((gap) => gap.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("date de début de gestion", () => {
  /*
   * La règle est née d'un vrai trou : dix dossiers en gestion sans date de
   * début, dont neuf actifs, réclamaient une fiche chaque semaine sans qu'un
   * seul écran le signale.
   */
  it("réclame la date de début à un dossier de gestion qui n'en a pas", () => {
    const gaps = clientDossierGaps(complete({ contractStartDate: null }));
    expect(gaps).toEqual(["sa date de début de gestion"]);
  });

  it("ne la réclame plus dès qu'elle est posée", () => {
    expect(clientDossierGaps(complete({ contractStartDate: "2027-01-01" }))).toEqual([]);
    expect(clientDossierComplete(complete({ contractStartDate: "2027-01-01" }))).toBe(true);
  });

  it("refuse une date tronquée, qui ne situe rien", () => {
    // « 2027-01 » passerait un test d'existence et échouerait à dater quoi que
    // ce soit : la gestion commencerait un jour indéterminé de janvier.
    expect(clientDossierGaps(complete({ contractStartDate: "2027-01" })))
      .toEqual(["sa date de début de gestion"]);
    expect(clientDossierGaps(complete({ contractStartDate: "   " })))
      .toEqual(["sa date de début de gestion"]);
  });

  it("ne la réclame pas à une prestation ponctuelle", () => {
    /*
     * Un one-shot n'a pas de gestion : `clientLifecycle` le classe « prestation
     * ponctuelle » sans jamais lire ses dates. La lui demander serait réclamer
     * le début d'un abonnement qu'il n'a pas.
     */
    const oneShot = complete({
      kind: "ponctuel",
      contractStartDate: null,
      settings: { clientType: "garage", activity: "Garage", city: "Toulouse", postalCode: "31000", prestationPonctuelle: "Shooting d'une demi-journée" },
    });
    expect(clientDossierGaps(oneShot)).not.toContain("sa date de début de gestion");
  });

  it("n'offre aucun bouton, parce que le champ n'est pas sur cet écran", () => {
    /*
     * La date se saisit sur la ligne du client dans la liste, pas dans l'écran
     * de modification où le guide s'affiche. Un bouton y mènerait dans le vide.
     */
    const gap = dossierGaps(complete({ contractStartDate: null }))
      .find((entry) => entry.key === "date_debut");
    expect(gap?.field).toBe("");
    expect(gap?.section).toBe("Liste des clients, ligne du client");
  });

  it("ne réclame pas de date de fin : une gestion sans terme est la normale", () => {
    // Flamand et Temple Bar tournent sans date de fin. Les signaler aurait
    // appris à fermer l'alerte.
    expect(clientDossierGaps(complete({ contractStartDate: "2026-01-01" }))).toEqual([]);
  });
});
