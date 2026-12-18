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
      // Seule la prestation d'un client ponctuel n'a pas de champ modifiable.
      expect(gap.field.startsWith("edit-")).toBe(true);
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
