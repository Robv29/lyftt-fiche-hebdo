import { describe, expect, it } from "vitest";
import { LYFTT_CLIENT_TYPE_IDS, parseLyfttClientType } from "@/lib/domain/hashtags";
import {
  BRIEF_FAMILY_BY_CLIENT_TYPE,
  HOOK_MIN_LENGTH,
  LIEU_COVERAGE_FLOOR,
  THEME_ANGLES,
  DEFAULT_COVERAGE_WEEKS,
  SUGGESTION_CAP,
  briefCoverage,
  briefFamilyFor,
  briefFormulaLine,
  briefMediaOf,
  briefPdfFileName,
  briefProgressLabel,
  briefPushLine,
  briefQuantityPlan,
  briefShortfallLine,
  briefThemeScope,
  buildBriefRecap,
  emptyBriefDraft,
  emptyTheme,
  expectedThemeCount,
  filledThemeCount,
  filledThemesOf,
  isThemeFilled,
  quantitiesForMedia,
  repeatedThemes,
  shootingBriefComplete,
  shotPresetsFor,
  suggestedQuantity,
  type BriefFamily,
  type ShootingBriefContext,
  type ShootingBriefDraft,
} from "@/lib/domain/shooting-brief";
import { toWinAnsi } from "@/lib/pdf/winansi";

/*
 * Le brief d'un shooting. Ce que ces tests tiennent, ce sont les promesses
 * faites au propriétaire : un chemin qui s'adapte à la typologie du client, un
 * compte de thèmes dérivé de ce qui doit sortir du tournage, une liste de ce
 * qui manque dite en français, et un récapitulatif que le cadreur peut emporter
 * — sans un seul montant.
 */

function context(overrides: Partial<ShootingBriefContext> = {}): ShootingBriefContext {
  return {
    clientName: overrides.clientName ?? "VGS Autos",
    date: overrides.date ?? "2026-12-17",
    clientType: overrides.clientType === undefined ? "automobile" : overrides.clientType,
    kind: overrides.kind === undefined ? "photo_video" : overrides.kind,
    place: overrides.place ?? null,
    leadName: overrides.leadName ?? null,
    monthlyVideos: overrides.monthlyVideos ?? 4,
    monthlyPhotos: overrides.monthlyPhotos ?? 8,
    nextShootingOn: overrides.nextShootingOn ?? null,
    shootingEveryMonths: overrides.shootingEveryMonths ?? null,
  };
}

/**
 * Un brief rempli de bout en bout, sauf les thèmes : le socle des cas.
 *
 * `photosExpected: 0` — tournage vidéo seule. Il valait 10 avant que la série
 * photo reçoive sa propre question (« un thème global, ou un thème par
 * photo ») : dix photos annoncées sans le moindre thème photo sont désormais un
 * brief incomplet, et c'est la demande du propriétaire. Les cas qui veulent des
 * photos les demandent donc explicitement, et écrivent leurs thèmes.
 */
function filledBrief(family: BriefFamily, overrides: Partial<ShootingBriefDraft> = {}): ShootingBriefDraft {
  return {
    ...emptyBriefDraft(family),
    arrivalTime: "08:30",
    address: "12 rue des Carmes, 82000 Montauban",
    accessNotes: "Parking derrière, code 4512A, deuxième étage.",
    contactName: "Karim",
    contactPhone: "06 12 34 56 78",
    constraints: "Pas de tournage en salle pendant le service de 12 h à 14 h.",
    photosExpected: 0,
    videosExpected: 2,
    deliveryOn: "2026-12-22",
    ...overrides,
  };
}

function theme(index: number) {
  return emptyTheme(`t${index}`, {
    title: `Sujet ${index}`,
    hook: "Arrête de laver ta voiture en plein soleil. Je t’explique pourquoi.",
    angle: "erreur_frequente",
    promise: "Tu sauras quand laver.",
    media: "video",
  });
}

/** Un thème de la série photo : pas de hook, c'est la règle. */
function photoTheme(index: number, global = false) {
  return emptyTheme(`p${index}`, { title: `Photo ${index}`, media: "photo", global });
}

describe("les deux familles", () => {
  it("classe les quatorze typologies du référentiel, sans trou", () => {
    for (const clientType of LYFTT_CLIENT_TYPE_IDS) {
      expect(BRIEF_FAMILY_BY_CLIENT_TYPE[clientType]).toBeDefined();
    }
    expect(Object.keys(BRIEF_FAMILY_BY_CLIENT_TYPE)).toHaveLength(LYFTT_CLIENT_TYPE_IDS.length);
  });

  it("met du côté « lieu & récit » les clients dont le lieu raconte", () => {
    // Le propriétaire : « des clients typés restauration, où on va faire des
    // films de salle, de service, de cuisine, rien de très technique ».
    for (const clientType of ["restaurant", "bar", "boite_de_nuit", "hotel", "commerce", "boucherie"] as const) {
      expect(briefFamilyFor(clientType)).toBe("lieu_recit");
    }
  });

  it("met du côté « thème & hook » les clients dont le sujet s'écrit", () => {
    // « Plus personal branding ou B2B, qui ont besoin de hooks, de thèmes très
    // précis, travaillés pour chaque vidéo. »
    for (const clientType of ["automobile", "design", "artisan", "cuisiniste", "beaute", "loisirs", "paysagiste", "lyftt"] as const) {
      expect(briefFamilyFor(clientType)).toBe("theme_hook");
    }
  });

  it("retient la famille la plus exigeante quand la typologie manque", () => {
    // Un dossier mal renseigné ne doit pas gagner le chemin le plus léger.
    expect(briefFamilyFor(null)).toBe("theme_hook");
    expect(parseLyfttClientType("pizzeria")).toBeNull();
    expect(parseLyfttClientType("restaurant")).toBe("restaurant");
  });

  it("propose les plans du métier avant les plans communs", () => {
    const restaurant = shotPresetsFor("restaurant");
    expect(restaurant[0]!.label).toContain("salle");
    expect(restaurant.map((preset) => preset.key)).toContain("cuisine");
    expect(restaurant.map((preset) => preset.key)).toContain("dressage");
    // Le socle est toujours là, en fin de liste.
    expect(restaurant.map((preset) => preset.key)).toContain("facade");
    expect(restaurant.map((preset) => preset.key)).toContain("coupe");
    // Chaque plan dit ce qu'il faut en ramener : une liste muette se saute.
    for (const preset of restaurant) expect(preset.hint.length).toBeGreaterThan(20);
  });

  it("donne à chaque angle un hook écrit en entier, pour montrer le niveau", () => {
    expect(THEME_ANGLES.length).toBeGreaterThan(5);
    for (const angle of THEME_ANGLES) {
      expect(angle.hookExample.length).toBeGreaterThanOrEqual(HOOK_MIN_LENGTH);
      expect(angle.hint.length).toBeGreaterThan(20);
    }
  });
});

describe("la période à tenir", () => {
  it("va jusqu'au prochain tournage quand une date est posée", () => {
    const coverage = briefCoverage({
      date: "2026-12-17",
      nextShootingOn: "2027-01-14",
      shootingEveryMonths: 3,
    });
    expect(coverage.source).toBe("prochain_tournage");
    expect(coverage.weeks).toBe(4);
    expect(coverage.label).toBe("prochain tournage dans 4 semaines");
  });

  it("retombe sur le rythme de tournage vendu, et le dit", () => {
    const coverage = briefCoverage({ date: "2026-12-17", nextShootingOn: null, shootingEveryMonths: 2 });
    expect(coverage.source).toBe("rythme_vendu");
    // Deux mois : neuf semaines, à la moyenne de 52 semaines pour 12 mois.
    expect(coverage.weeks).toBe(9);
    expect(coverage.label).toContain("tous les 2 mois");
  });

  it("retombe sur quatre semaines en dernier recours, sans le cacher", () => {
    const coverage = briefCoverage({ date: "2026-12-17", nextShootingOn: null, shootingEveryMonths: null });
    expect(coverage.source).toBe("defaut");
    expect(coverage.weeks).toBe(DEFAULT_COVERAGE_WEEKS);
    // « dis-le à l'écran plutôt que de deviner en silence ».
    expect(coverage.label).toContain("aucune date ni rythme");
  });

  it("ignore une date de prochain tournage antérieure au tournage en cours", () => {
    // Une ligne de budget plus ancienne n'est pas « le prochain » : elle est passée.
    const coverage = briefCoverage({
      date: "2026-12-17",
      nextShootingOn: "2026-11-01",
      shootingEveryMonths: null,
    });
    expect(coverage.source).toBe("defaut");
  });
});

describe("la quantité proposée", () => {
  it("propose l'exemple du propriétaire, au chiffre près", () => {
    // « 4 vidéos par mois, prochain tournage dans 4 semaines, +20 % de sécurité → 5 »
    const coverage = briefCoverage({ date: "2026-12-17", nextShootingOn: "2027-01-14", shootingEveryMonths: null });
    const videos = suggestedQuantity({ monthlyPublished: 4, coverage, media: "video" });
    expect(videos.value).toBe(5);
    expect(videos.known).toBe(true);
    expect(videos.explanation).toBe("4 vidéos par mois, prochain tournage dans 4 semaines, +20 % de sécurité → 5");
  });

  it("ajoute au moins une unité, même quand 20 % ne pèsent rien", () => {
    // 1 × 1,2 = 1,2, qui s'arrondirait à 2 par chance ; 2 × 1,2 = 2,4 → 3. Le
    // « +1 » rend la marge réelle sur les petits comptes, qui sont la majorité.
    const coverage = briefCoverage({ date: "2026-12-17", nextShootingOn: "2027-01-14", shootingEveryMonths: null });
    expect(suggestedQuantity({ monthlyPublished: 1, coverage, media: "video" }).value).toBe(2);
    expect(suggestedQuantity({ monthlyPublished: 2, coverage, media: "video" }).value).toBe(3);
  });

  it("couvre une période longue au prorata", () => {
    // Trois mois entre deux tournages, soit treize semaines, huit photos par
    // mois : vingt-quatre photos de besoin, plus 20 % → 29.
    const coverage = briefCoverage({ date: "2026-12-17", nextShootingOn: null, shootingEveryMonths: 3 });
    const photos = suggestedQuantity({ monthlyPublished: 8, coverage, media: "photo" });
    expect(coverage.weeks).toBe(13);
    expect(photos.value).toBe(29);
  });

  it("ne prétend pas savoir quand rien n'est vendu", () => {
    // Le client tout neuf, ajouté le matin même : on propose 1 et on le dit.
    const coverage = briefCoverage({ date: "2026-12-17", nextShootingOn: null, shootingEveryMonths: null });
    const videos = suggestedQuantity({ monthlyPublished: 0, coverage, media: "video" });
    expect(videos.value).toBe(1);
    expect(videos.known).toBe(false);
    expect(videos.explanation).toContain("à vous de dire combien");
  });

  it("plafonne la proposition : un brief n'est pas un planning", () => {
    const coverage = briefCoverage({ date: "2026-12-17", nextShootingOn: null, shootingEveryMonths: 24 });
    expect(suggestedQuantity({ monthlyPublished: 31, coverage, media: "video" }).value).toBe(SUGGESTION_CAP.video);
    expect(suggestedQuantity({ monthlyPublished: 31, coverage, media: "photo" }).value).toBe(SUGGESTION_CAP.photo);
  });

  it("pose zéro, et non « non renseigné », sur le média qu'on exclut", () => {
    const plan = briefQuantityPlan(context());
    expect(quantitiesForMedia("video", plan)).toEqual({ photosExpected: 0, videosExpected: plan.videos.value });
    expect(quantitiesForMedia("photo", plan)).toEqual({ photosExpected: plan.photos.value, videosExpected: 0 });
    expect(quantitiesForMedia("photo_video", plan))
      .toEqual({ photosExpected: plan.photos.value, videosExpected: plan.videos.value });
  });

  it("lit ce qu'il faut produire dans les deux comptes, sans colonne de plus", () => {
    expect(briefMediaOf({ photosExpected: null, videosExpected: null })).toBeNull();
    expect(briefMediaOf({ photosExpected: 0, videosExpected: 4 })).toBe("video");
    expect(briefMediaOf({ photosExpected: 12, videosExpected: 0 })).toBe("photo");
    expect(briefMediaOf({ photosExpected: 12, videosExpected: 4 })).toBe("photo_video");
    // Les deux à zéro : une saisie, mais rien à produire. Rien à affirmer.
    expect(briefMediaOf({ photosExpected: 0, videosExpected: 0 })).toBeNull();
  });
});

describe("le compte attendu", () => {
  it("se dérive des vidéos à livrer", () => {
    // La demande : « le nombre de thèmes attendus est dérivé de ce qui doit
    // sortir du tournage ».
    expect(expectedThemeCount({ family: "theme_hook", videosExpected: 6, photosExpected: 20, suggestedVideos: 2 })).toBe(6);
    expect(expectedThemeCount({ family: "theme_hook", videosExpected: 1, photosExpected: 0, suggestedVideos: 8 })).toBe(1);
  });

  it("ne gonfle jamais le compte en famille « thème & hook »", () => {
    // Demander huit thèmes pour quatre vidéos apprendrait à remplir des cases.
    expect(expectedThemeCount({ family: "theme_hook", videosExpected: 4, photosExpected: 0, suggestedVideos: 12 })).toBe(4);
  });

  it("tient un plancher de couverture en famille « lieu & récit »", () => {
    // On ne monte pas un film de service avec deux plans.
    expect(expectedThemeCount({ family: "lieu_recit", videosExpected: 2, photosExpected: 0, suggestedVideos: 2 }))
      .toBe(LIEU_COVERAGE_FLOOR);
    // Au-delà du plancher, c'est le nombre de vidéos qui commande.
    expect(expectedThemeCount({ family: "lieu_recit", videosExpected: 15, photosExpected: 0, suggestedVideos: 2 })).toBe(15);
  });

  it("suit la quantité proposée tant que rien n'est saisi", () => {
    /*
     * Ce test figeait le **rythme mensuel brut** : huit vidéos par mois
     * donnaient huit thèmes attendus, quelle que soit la période à tenir. Le
     * propriétaire a tranché autrement — « le compte attendu de thèmes se déduit
     * des vidéos à produire, pas des vidéos de la journée » : c'est donc la
     * quantité proposée, période et sécurité comprises, qui commande.
     */
    expect(expectedThemeCount({ family: "theme_hook", videosExpected: null, photosExpected: null, suggestedVideos: 5 })).toBe(5);
    // Rien de vendu : la proposition vaut 1, et au moins un thème s'écrit.
    expect(expectedThemeCount({ family: "theme_hook", videosExpected: null, photosExpected: null, suggestedVideos: 1 })).toBe(1);
  });

  it("fait répondre les photos d'un tournage photo seule", () => {
    // Sans cette règle, un shooting photo passerait sans aucun sujet écrit.
    expect(expectedThemeCount({ family: "theme_hook", videosExpected: 0, photosExpected: 30, suggestedVideos: 0 })).toBe(3);
    expect(expectedThemeCount({ family: "theme_hook", videosExpected: 0, photosExpected: 80, suggestedVideos: 0 })).toBe(8);
  });

  it("se contente d'un thème quand la série est couverte globalement", () => {
    // Réclamer dix thèmes après avoir répondu « un thème global » aurait
    // transformé une question en piège.
    expect(expectedThemeCount({
      family: "theme_hook", videosExpected: 6, photosExpected: 0, suggestedVideos: 6, videoScope: "global",
    })).toBe(1);
    expect(expectedThemeCount({
      family: "theme_hook", videosExpected: 0, photosExpected: 12, suggestedVideos: 0, photoScope: "global",
    })).toBe(1);
  });

  it("additionne les deux séries quand chacune va à l'unité", () => {
    // Douze photos une par une et trois vidéos une par une font quinze thèmes.
    expect(expectedThemeCount({
      family: "theme_hook",
      videosExpected: 3,
      photosExpected: 12,
      suggestedVideos: 3,
      videoScope: "unitaire",
      photoScope: "unitaire",
    })).toBe(15);
  });

  it("plafonne : au-delà, ce n'est plus un brief mais un planning", () => {
    expect(expectedThemeCount({ family: "lieu_recit", videosExpected: 200, photosExpected: 0, suggestedVideos: 0 })).toBe(30);
  });

  it("affiche le compte avec les mots du propriétaire", () => {
    const brief = filledBrief("theme_hook", { themes: [theme(1), theme(2), theme(3)] });
    expect(briefProgressLabel(brief, 6)).toBe("6 thèmes attendus, 3 écrits");
    expect(briefPushLine(brief, 6)).toContain("Il en manque 3");
    expect(briefPushLine(brief, 3)).toContain("Compte atteint");

    const plans = filledBrief("lieu_recit", {
      themes: [emptyTheme("p1", { title: "La salle dressée" })],
    });
    expect(briefProgressLabel(plans, 6)).toBe("6 plans attendus, 1 cochés");
    expect(briefPushLine(plans, 6)).toContain("Il en manque 5");
  });
});

describe("ce qui fait un thème", () => {
  it("exige un hook écrit en entier, un angle et une promesse", () => {
    expect(isThemeFilled(theme(1), "theme_hook")).toBe(true);
    expect(isThemeFilled({ ...theme(1), hook: "à voir sur place" }, "theme_hook")).toBe(false);
    expect(isThemeFilled({ ...theme(1), angle: "" }, "theme_hook")).toBe(false);
    expect(isThemeFilled({ ...theme(1), promise: "" }, "theme_hook")).toBe(false);
    expect(isThemeFilled({ ...theme(1), title: "x" }, "theme_hook")).toBe(false);
  });

  it("se contente d'un plan nommé en famille « lieu & récit »", () => {
    // Un plan coché est un plan ramené : on ne lui demande pas de hook.
    expect(isThemeFilled(emptyTheme("p1", { title: "La cuisine" }), "lieu_recit")).toBe(true);
    expect(isThemeFilled(emptyTheme("p1"), "lieu_recit")).toBe(false);
  });

  it("ne compte que les thèmes finis", () => {
    const brief = filledBrief("theme_hook", {
      themes: [theme(1), { ...theme(2), hook: "" }, theme(3)],
    });
    expect(filledThemeCount(brief)).toBe(2);
  });

  it("n'exige jamais de hook d'une photo : une photo n'a pas d'accroche parlée", () => {
    // La règle du propriétaire : le hook est une exigence de la vidéo.
    expect(isThemeFilled(photoTheme(1), "theme_hook")).toBe(true);
    expect(isThemeFilled(emptyTheme("p0", { media: "photo" }), "theme_hook")).toBe(false);
  });

  it("range chaque thème dans sa série, et lit la portée dans les thèmes", () => {
    const brief = filledBrief("theme_hook", {
      photosExpected: 12,
      themes: [theme(1), photoTheme(1, true)],
    });
    expect(filledThemesOf(brief, "video")).toBe(1);
    expect(filledThemesOf(brief, "photo")).toBe(1);
    expect(briefThemeScope(brief, "photo")).toBe("global");
    expect(briefThemeScope(brief, "video")).toBe("unitaire");
    // Rien d'ouvert : aucune portée affirmée.
    expect(briefThemeScope(filledBrief("theme_hook"), "photo")).toBeNull();
  });

  it("lit les thèmes d'un brief d'avant comme la série vidéo", () => {
    // `media` vide : les briefs écrits avant la séparation des deux séries ne
    // doivent pas perdre leurs thèmes ni changer de sens en rechargeant.
    const legacy = filledBrief("theme_hook", { themes: [{ ...theme(1), media: "" }] });
    expect(filledThemesOf(legacy, "video")).toBe(1);
    expect(filledThemesOf(legacy, "photo")).toBe(0);
  });
});

describe("la phrase qui justifie la quantité", () => {
  /*
   * Le plafond doit se dire. Huit vidéos par mois et un tournage tous les trois
   * mois demandent vingt-neuf vidéos ; on en propose vingt. Annoncer « +20 % de
   * sécurité → 20 » aurait affirmé un calcul qui ne donne pas ce nombre, et la
   * phrase est tout ce qui distingue une proposition d'une affirmation.
   */
  it("dit que le nombre a été ramené quand le plafond mord", () => {
    const coverage = briefCoverage(context({ nextShootingOn: null, shootingEveryMonths: 3 }));
    const suggestion = suggestedQuantity({ monthlyPublished: 8, coverage, media: "video" });
    expect(suggestion.value).toBe(SUGGESTION_CAP.video);
    expect(suggestion.explanation).toContain(`ramené à ${SUGGESTION_CAP.video}`);
    expect(suggestion.explanation).not.toMatch(/de sécurité → 20$/);
  });

  it("annonce le calcul tel quel tant que le plafond ne mord pas", () => {
    const coverage = briefCoverage(context({ nextShootingOn: null, shootingEveryMonths: 1 }));
    const suggestion = suggestedQuantity({ monthlyPublished: 4, coverage, media: "video" });
    expect(suggestion.explanation).toContain(`→ ${suggestion.value}`);
    expect(suggestion.explanation).not.toContain("ramené");
  });
});

describe("la complétude", () => {
  it("accepte un brief rempli jusqu'au compte", () => {
    const brief = filledBrief("theme_hook", { themes: [theme(1), theme(2)] });
    const verdict = shootingBriefComplete(brief, context());
    expect(verdict.complete).toBe(true);
    expect(verdict.missing).toEqual([]);
    expect(verdict.expectedThemes).toBe(2);
    expect(verdict.filledThemes).toBe(2);
  });

  it("dit ce qui manque en français, et pas « brief incomplet »", () => {
    const verdict = shootingBriefComplete(emptyBriefDraft("theme_hook"), context());
    const reasons = verdict.missing.map((gap) => gap.reason).join(" | ");
    expect(verdict.complete).toBe(false);
    expect(reasons).toContain("Heure d’arrivée sur place à renseigner.");
    expect(reasons).toContain("Adresse complète du tournage à renseigner.");
    expect(reasons).toContain("Accès à préciser");
    expect(reasons).toContain("Interlocuteur sur place à nommer.");
    expect(reasons).toContain("Téléphone de l’interlocuteur");
    expect(reasons).toContain("Contraintes sur place à écrire");
    expect(reasons).toContain("Nombre de photos à livrer");
    expect(reasons).toContain("Nombre de vidéos à livrer");
    expect(reasons).toContain("Date de livraison attendue");
    expect(reasons).toContain("thèmes attendus");
  });

  it("demande d'abord ce qu'il faut produire, avant toute logistique", () => {
    // « Ce que le propriétaire veut voir d'abord, c'est ce qu'il faut produire. »
    const verdict = shootingBriefComplete(emptyBriefDraft("theme_hook"), context());
    expect(verdict.missing[0]!.field).toBe("media");
    expect(verdict.missing[0]!.reason).toContain("des photos, des vidéos, ou les deux");
    // Une fois dit, le motif disparaît sans qu'on ait touché à l'adresse.
    const said = shootingBriefComplete(
      { ...emptyBriefDraft("theme_hook"), photosExpected: 0, videosExpected: 3 },
      context(),
    );
    expect(said.missing.some((gap) => gap.field === "media")).toBe(false);
  });

  it("réclame un thème à la série photo, globalement ou photo par photo", () => {
    // « En face de chaque photo qui sont demandées, tu peux demander un thème
    // global ou un thème très précis par photo. »
    const noThemes = filledBrief("theme_hook", { photosExpected: 6, themes: [theme(1), theme(2)] });
    expect(shootingBriefComplete(noThemes, context()).missing.map((gap) => gap.reason).join(" | "))
      .toContain("Les photos n’ont pas encore de thème");

    const global = filledBrief("theme_hook", {
      photosExpected: 6,
      themes: [theme(1), theme(2), photoTheme(1, true)],
    });
    expect(shootingBriefComplete(global, context()).complete).toBe(true);

    const perPhoto = filledBrief("theme_hook", {
      photosExpected: 3,
      themes: [theme(1), theme(2), photoTheme(1), photoTheme(2)],
    });
    const reasons = shootingBriefComplete(perPhoto, context()).missing.map((gap) => gap.reason).join(" | ");
    expect(reasons).toContain("Thème par photo : 2 écrits sur 3, il en manque 1");
  });

  /*
   * Le panneau par étapes ne range aucun thème dans une série : il n'a jamais
   * posé la question. Réclamer une série photo sans distinction rendait
   * définitivement incomplet tout brief photo rempli depuis la fiche du
   * tournage — et la clôture du lundi bloque sur les briefs, donc la réunion
   * n'aurait plus pu se fermer. Tous les briefs déjà enregistrés étaient dans ce
   * cas.
   */
  it("ne réclame pas de série à un brief qui n'est pas passé par l'arbre", () => {
    const panneau = filledBrief("theme_hook", {
      photosExpected: 12,
      videosExpected: 0,
      themes: [
        emptyTheme("a", { title: "Sujet A", hook: "Arrête de laver ta voiture en plein soleil, voilà pourquoi.", angle: "erreur_frequente", promise: "Tu sauras quand." }),
        emptyTheme("b", { title: "Sujet B", hook: "Arrête de laver ta voiture en plein soleil, voilà pourquoi.", angle: "erreur_frequente", promise: "Tu sauras quand." }),
        emptyTheme("c", { title: "Sujet C", hook: "Arrête de laver ta voiture en plein soleil, voilà pourquoi.", angle: "erreur_frequente", promise: "Tu sauras quand." }),
      ],
    });
    const verdict = shootingBriefComplete(panneau, context());
    expect(verdict.missing.map((gap) => gap.reason).join(" | "))
      .not.toContain("Les photos n’ont pas encore de thème");
    expect(verdict.complete).toBe(true);
  });

  /*
   * Trente-six photos sont atteignables par la seule proposition, alors que ni
   * l'écran ni l'action serveur n'acceptent plus de trente thèmes : « 30 écrits
   * sur 36 » était un motif que personne ne pouvait satisfaire.
   */
  it("ne réclame jamais plus de thèmes par photo que le plafond n'en accepte", () => {
    const themes = [theme(1), ...Array.from({ length: 29 }, (_, index) => photoTheme(index + 1))];
    const brief = filledBrief("theme_hook", { photosExpected: 36, videosExpected: 1, themes });
    const reasons = shootingBriefComplete(brief, context()).missing.map((gap) => gap.reason).join(" | ");
    // Trente thèmes au total, dont un vidéo : la série photo ne peut en porter
    // que vingt-neuf, et c'est ce qu'on lui demande — pas trente-six.
    expect(reasons).not.toContain("sur 36");
    expect(reasons).not.toContain("Thème par photo");
    expect(shootingBriefComplete(brief, context()).complete).toBe(true);
  });

  it("marque la série de chaque motif, pour que l'arbre n'affiche que la sienne", () => {
    const brief = filledBrief("theme_hook", { photosExpected: 6, themes: [theme(1), theme(2)] });
    const photoGap = shootingBriefComplete(brief, context()).missing
      .find((gap) => gap.reason.includes("Les photos n’ont pas encore de thème"));
    expect(photoGap?.series).toBe("photo");
  });

  it("renvoie chaque motif à l'étape où on le corrige", () => {
    const verdict = shootingBriefComplete(emptyBriefDraft("theme_hook"), context());
    const byField = new Map(verdict.missing.map((gap) => [gap.field, gap.step]));
    expect(byField.get("media")).toBe("livrables");
    expect(byField.get("arrivalTime")).toBe("lieu");
    expect(byField.get("contactPhone")).toBe("lieu");
    expect(byField.get("constraints")).toBe("contraintes");
    expect(byField.get("deliveryOn")).toBe("livrables");
    expect(byField.get("themes")).toBe("themes");
  });

  it("accepte zéro photo ou zéro vidéo, mais pas « non renseigné »", () => {
    const video = filledBrief("theme_hook", { photosExpected: 0, themes: [theme(1), theme(2)] });
    expect(shootingBriefComplete(video, context()).complete).toBe(true);

    const unset = filledBrief("theme_hook", { photosExpected: null, themes: [theme(1), theme(2)] });
    expect(shootingBriefComplete(unset, context()).missing.some((gap) => gap.field === "photosExpected")).toBe(true);
  });

  it("nomme les thèmes commencés et laissés en route, trois au plus", () => {
    const started = [1, 2, 3, 4, 5].map((index) => ({ ...theme(index), hook: "à voir" }));
    const brief = filledBrief("theme_hook", { videosExpected: 5, themes: started });
    const reasons = shootingBriefComplete(brief, context()).missing.map((gap) => gap.reason);

    expect(reasons.some((reason) => reason.includes("Thème 1 (Sujet 1)") && reason.includes("hook reste à écrire"))).toBe(true);
    expect(reasons.some((reason) => reason.includes("Thème 3 (Sujet 3)"))).toBe(true);
    // Au-delà de trois, la liste reste lisible devant l'équipe — et le reste se compte.
    expect(reasons.some((reason) => reason.includes("Thème 4"))).toBe(false);
    expect(reasons.some((reason) => reason.includes("Et 2 autres thèmes commencés"))).toBe(true);
  });

  it("ne bloque ni sur « à éviter », ni sur le matériel, ni sur les notes", () => {
    // Trois champs qu'on remplit par « rien » apprennent à remplir les autres
    // de la même façon. Ils existent, ils ne retiennent pas la clôture.
    const brief = filledBrief("theme_hook", {
      avoid: null,
      gearNotes: null,
      notes: null,
      themes: [theme(1), theme(2)],
    });
    expect(shootingBriefComplete(brief, context()).complete).toBe(true);
  });

  it("résume l'état en une ligne courte, le reste compté", () => {
    expect(briefShortfallLine([])).toBe("brief complet");
    const line = briefShortfallLine(["Un point.", "Deux points.", "Trois points.", "Quatre points."]);
    expect(line).toContain("brief incomplet : un point · deux points · trois points");
    expect(line).toContain("et 1 autre point");
  });
});

describe("ne pas se répéter", () => {
  it("signale un thème déjà tourné chez ce client, accents et casse ignorés", () => {
    const brief = filledBrief("theme_hook", {
      themes: [emptyTheme("t1", { title: "Avant / après jantes" })],
    });
    expect(repeatedThemes(brief, ["avant apres JANTES"])).toEqual(["Avant / après jantes"]);
    expect(repeatedThemes(brief, ["Lavage intérieur"])).toEqual([]);
  });

  it("ne signale rien en famille « lieu & récit » : une salle se refilme", () => {
    const brief = filledBrief("lieu_recit", {
      themes: [emptyTheme("p1", { title: "La salle dressée" })],
    });
    expect(repeatedThemes(brief, ["La salle dressée"])).toEqual([]);
  });
});

describe("le récapitulatif du cadreur", () => {
  const brief = filledBrief("theme_hook", {
    avoid: "Ne pas montrer la zone de stockage.",
    gearNotes: "Micro-cravate pour la prise de parole.",
    notes: "Le patron parle vite : deux prises.",
    themes: [theme(1), theme(2)],
  });

  it("porte tout ce dont le cadreur a besoin sur place", () => {
    const recap = buildBriefRecap(brief, context({ leadName: "Robin" }));
    const flat = JSON.stringify(recap);

    expect(recap.title).toContain("VGS Autos");
    expect(recap.subtitle).toContain("jeudi 17 décembre 2026");
    expect(flat).toContain("08:30");
    expect(flat).toContain("12 rue des Carmes");
    expect(flat).toContain("code 4512A");
    expect(flat).toContain("Karim");
    expect(flat).toContain("06 12 34 56 78");
    expect(flat).toContain("Robin");
    expect(flat).toContain("Pas de tournage en salle");
    expect(flat).toContain("zone de stockage");
    expect(flat).toContain("Micro-cravate");
    expect(flat).toContain("mardi 22 décembre 2026");
    expect(flat).toContain("deux prises");
  });

  it("porte les thèmes avec leur hook, leur angle et leur promesse", () => {
    const recap = buildBriefRecap(brief, context());
    const themes = recap.sections.find((section) => section.title.includes("thèmes"));
    expect(themes?.lines?.[0]).toContain("1. Sujet 1");
    expect(themes?.lines?.[0]).toContain("Hook : Arrête de laver ta voiture");
    expect(themes?.lines?.[0]).toContain("Angle : L’erreur que tout le monde fait");
    expect(themes?.lines?.[0]).toContain("Promesse :");
  });

  it("liste les plans à ramener en famille « lieu & récit »", () => {
    const plans = filledBrief("lieu_recit", {
      videosExpected: 1,
      themes: [emptyTheme("p1", { title: "La cuisine", note: "Feu, découpe, mains du chef." })],
    });
    const recap = buildBriefRecap(plans, context({ clientType: "restaurant" }));
    const section = recap.sections.find((entry) => entry.title.includes("plans"));
    expect(section?.lines?.[0]).toBe("1. La cuisine — Feu, découpe, mains du chef.");
  });

  it("dit en tête qu'il est incomplet, au lieu de refuser de sortir", () => {
    // Priver le cadreur de l'adresse parce qu'il manque deux thèmes n'aiderait
    // personne : c'est la clôture de la réunion qui tient l'exigence.
    const recap = buildBriefRecap(filledBrief("theme_hook", { themes: [theme(1)] }), context());
    expect(recap.missing.length).toBeGreaterThan(0);
    expect(recap.missing.join(" ")).toContain("il en manque 1");
  });

  it("ne porte aucun montant, nulle part", () => {
    const recap = buildBriefRecap(brief, context());
    expect(JSON.stringify(recap)).not.toMatch(/€|euro|montant|tarif|prix|cents/i);
  });

  it("nomme le fichier par le client et la date, en ASCII", () => {
    expect(briefPdfFileName("Brasserie l’Été", "2026-12-17")).toBe("brief-brasserie-l-ete-2026-12-17.pdf");
    expect(briefPdfFileName("", "2026-12-17")).toBe("brief-shooting-2026-12-17.pdf");
  });

  it("dit le rythme vendu sans jamais dire un prix", () => {
    expect(briefFormulaLine({ photos: 8, videos: 4, stories: 12 })).toBe("8 photos, 4 vidéos, 12 stories par mois");
    expect(briefFormulaLine({ videos: 1 })).toBe("1 vidéo par mois");
    expect(briefFormulaLine({})).toBe("aucun rythme mensuel vendu");
  });
});

describe("les polices WinAnsi du PDF", () => {
  it("garde les accents français : c'est la langue de la feuille", () => {
    expect(toWinAnsi("À quelle heure ? Thème, cuisiniste, dressage — ça tourne.")).toContain("À quelle heure");
    expect(toWinAnsi("élève çà où ùû")).toBe("élève çà où ùû");
  });

  it("translittère ce que WinAnsi n'encode pas, sans jamais lever", () => {
    // Apostrophes et tirets typographiques : la saisie réelle en est pleine.
    expect(toWinAnsi("l’Été — « oui »… ")).toBe("l'Été - << oui >>... ");
    // Un emoji collé depuis un message ne doit pas faire échouer la génération.
    expect(toWinAnsi("Top 🎬 départ")).toBe("Top ? départ");
    // Espace insécable : invisible, et refusée par la police.
    expect(toWinAnsi("12 h 30")).toBe("12 h 30");
    // Caractères hors alphabet latin : réduits, jamais perdus en silence.
    expect(toWinAnsi("Привет")).toBe("??????");
  });

  it("ne rend que des caractères encodables", () => {
    const sample = toWinAnsi("Mélange 🎥 ā ż 中文 \u0000 ok");
    for (const char of sample) {
      const code = char.codePointAt(0)!;
      expect((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)).toBe(true);
    }
  });
});
