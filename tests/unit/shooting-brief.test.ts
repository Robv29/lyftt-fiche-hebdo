import { describe, expect, it } from "vitest";
import { LYFTT_CLIENT_TYPE_IDS, parseLyfttClientType } from "@/lib/domain/hashtags";
import {
  BRIEF_FAMILY_BY_CLIENT_TYPE,
  HOOK_MIN_LENGTH,
  LIEU_COVERAGE_FLOOR,
  THEME_ANGLES,
  briefFamilyFor,
  briefFormulaLine,
  briefPdfFileName,
  briefProgressLabel,
  briefPushLine,
  briefShortfallLine,
  buildBriefRecap,
  emptyBriefDraft,
  emptyTheme,
  expectedThemeCount,
  filledThemeCount,
  isThemeFilled,
  repeatedThemes,
  shootingBriefComplete,
  shotPresetsFor,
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
  };
}

/** Un brief rempli de bout en bout, sauf les thèmes : le socle des cas. */
function filledBrief(family: BriefFamily, overrides: Partial<ShootingBriefDraft> = {}): ShootingBriefDraft {
  return {
    ...emptyBriefDraft(family),
    arrivalTime: "08:30",
    address: "12 rue des Carmes, 82000 Montauban",
    accessNotes: "Parking derrière, code 4512A, deuxième étage.",
    contactName: "Karim",
    contactPhone: "06 12 34 56 78",
    constraints: "Pas de tournage en salle pendant le service de 12 h à 14 h.",
    photosExpected: 10,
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
  });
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

describe("le compte attendu", () => {
  it("se dérive des vidéos à livrer", () => {
    // La demande : « le nombre de thèmes attendus est dérivé de ce qui doit
    // sortir du tournage ».
    expect(expectedThemeCount({ family: "theme_hook", videosExpected: 6, photosExpected: 20, monthlyVideos: 2 })).toBe(6);
    expect(expectedThemeCount({ family: "theme_hook", videosExpected: 1, photosExpected: 0, monthlyVideos: 8 })).toBe(1);
  });

  it("ne gonfle jamais le compte en famille « thème & hook »", () => {
    // Demander huit thèmes pour quatre vidéos apprendrait à remplir des cases.
    expect(expectedThemeCount({ family: "theme_hook", videosExpected: 4, photosExpected: 0, monthlyVideos: 12 })).toBe(4);
  });

  it("tient un plancher de couverture en famille « lieu & récit »", () => {
    // On ne monte pas un film de service avec deux plans.
    expect(expectedThemeCount({ family: "lieu_recit", videosExpected: 2, photosExpected: 0, monthlyVideos: 2 }))
      .toBe(LIEU_COVERAGE_FLOOR);
    // Au-delà du plancher, c'est le nombre de vidéos qui commande.
    expect(expectedThemeCount({ family: "lieu_recit", videosExpected: 15, photosExpected: 0, monthlyVideos: 2 })).toBe(15);
  });

  it("prend le rythme vendu pour cible tant que rien n'est saisi", () => {
    expect(expectedThemeCount({ family: "theme_hook", videosExpected: null, photosExpected: null, monthlyVideos: 8 })).toBe(8);
    // Aucun rythme vendu non plus : au moins un thème, jamais zéro.
    expect(expectedThemeCount({ family: "theme_hook", videosExpected: null, photosExpected: null, monthlyVideos: 0 })).toBe(1);
  });

  it("fait répondre les photos d'un tournage photo seule", () => {
    // Sans cette règle, un shooting photo passerait sans aucun sujet écrit.
    expect(expectedThemeCount({ family: "theme_hook", videosExpected: 0, photosExpected: 30, monthlyVideos: 0 })).toBe(3);
    expect(expectedThemeCount({ family: "theme_hook", videosExpected: 0, photosExpected: 80, monthlyVideos: 0 })).toBe(8);
  });

  it("plafonne : au-delà, ce n'est plus un brief mais un planning", () => {
    expect(expectedThemeCount({ family: "lieu_recit", videosExpected: 200, photosExpected: 0, monthlyVideos: 0 })).toBe(30);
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

  it("renvoie chaque motif à l'étape où on le corrige", () => {
    const verdict = shootingBriefComplete(emptyBriefDraft("theme_hook"), context());
    const byField = new Map(verdict.missing.map((gap) => [gap.field, gap.step]));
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
