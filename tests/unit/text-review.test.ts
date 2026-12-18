import { describe, expect, it } from "vitest";
import {
  applySafeFixes,
  fixableCount,
  groupFindings,
  groupLabel,
  reviewSummary,
  reviewText,
} from "@/lib/domain/text-review";

const rules = (text: string) => reviewText(text).map((entry) => entry.rule);

describe("la relecture des textes de publication", () => {
  it("ne dit rien d'un texte propre", () => {
    const clean = "Nouvelle carte d’automne ! Réservations ouvertes au 04 68 00 00 00.\n\nÀ très vite.";
    expect(reviewText(clean)).toEqual([]);
    expect(reviewSummary([])).toBe("Rien à signaler");
    // Et surtout : corriger un texte propre ne le change pas.
    expect(applySafeFixes(clean)).toBe(clean);
  });

  it("ne dit rien d'un texte vide", () => {
    expect(reviewText("")).toEqual([]);
    expect(reviewText("   \n ")).toEqual([]);
  });

  it("voit l'espace manquante avant la ponctuation double", () => {
    expect(rules("Ouvert ce soir!")).toContain("espace_avant_ponctuation");
    expect(applySafeFixes("Ouvert ce soir!")).toBe("Ouvert ce soir !");
  });

  /*
   * « 12:30 » n'est pas une phrase : y poser une espace avant les deux-points
   * abîmerait tous les horaires, qui sont dans la moitié des publications.
   */
  it("épargne les horaires", () => {
    expect(rules("Service à 12:30 et 19:30")).not.toContain("espace_avant_ponctuation");
    expect(applySafeFixes("Service à 12:30")).toBe("Service à 12:30");
  });

  it("voit le mot écrit deux fois — la faute qu'on relit sans la voir", () => {
    expect(rules("Venez découvrir la la nouvelle carte.")).toContain("mot_repete");
    expect(applySafeFixes("Venez découvrir la la nouvelle carte."))
      .toBe("Venez découvrir la nouvelle carte.");
  });

  it("corrige l'apostrophe droite, les trois points et la ponctuation répétée", () => {
    expect(applySafeFixes("C'est prêt... enfin !!"))
      .toBe("C’est prêt… enfin !");
  });

  it("remet les accents dont la forme nue n'existe pas", () => {
    expect(applySafeFixes("Deja une qualite tres rare")).toBe("Déjà une qualité très rare");
    expect(rules("Deja")).toContain("accent");
  });

  /*
   * « ou » et « à » sont deux mots justes : les corriger au jugé abîmerait une
   * phrase sur trois. La règle ne touche que les formes fausses dans tous les cas.
   */
  it("ne touche jamais aux mots justes sans accent", () => {
    const text = "Il a ou bien sur place ou a emporter";
    expect(reviewText(text).filter((entry) => entry.rule === "accent")).toEqual([]);
    expect(applySafeFixes(text)).toBe(text);
  });

  it("corrige les fautes fréquentes en gardant la majuscule", () => {
    expect(applySafeFixes("Parmis nos plats")).toBe("Parmi nos plats");
    expect(applySafeFixes("connection impossible")).toBe("Connexion impossible");
  });

  it("met la majuscule au début du texte et après un point", () => {
    expect(applySafeFixes("bonjour. nouvelle carte.")).toBe("Bonjour. Nouvelle carte.");
  });

  /*
   * « Je ne sais pas… peut-être demain » est une seule phrase : une majuscule
   * après des points de suspension serait une faute ajoutée par la machine.
   */
  it("ne met pas de majuscule après des points de suspension", () => {
    expect(applySafeFixes("Je ne sais pas… peut-être demain")).toBe("Je ne sais pas… peut-être demain");
  });

  /*
   * Une correction dans une adresse la casse, et un hashtag corrigé n'est plus
   * celui du client. C'est la garantie qui rend le bouton « Corriger » utilisable.
   */
  it("ne touche ni aux adresses, ni aux comptes, ni aux hashtags, ni aux e-mails", () => {
    const text = "Réservez sur https://exemple.fr/menu?a=1&b=2 ou écrivez à contact@exemple.fr #lecomptoir @lecomptoir";
    expect(applySafeFixes(text)).toContain("https://exemple.fr/menu?a=1&b=2");
    expect(applySafeFixes(text)).toContain("contact@exemple.fr");
    expect(applySafeFixes(text)).toContain("#lecomptoir");
    expect(applySafeFixes(text)).toContain("@lecomptoir");
    expect(reviewText(text).filter((entry) => entry.rule === "espace_apres_ponctuation")).toEqual([]);
  });

  it("signale les majuscules criées sans jamais les corriger : ce peut être la marque", () => {
    const text = "Venez chez FLAMAND ce soir.";
    const shouted = reviewText(text).filter((entry) => entry.rule === "majuscules");
    expect(shouted).toHaveLength(1);
    expect(shouted[0]!.fixable).toBe(false);
    expect(applySafeFixes(text)).toBe(text);
  });

  /*
   * La promesse du bouton : après une correction, il ne doit plus rester un
   * seul point réparable. Sans cette convergence, « Corriger » laisserait des
   * alertes derrière lui et personne ne lui ferait plus confiance.
   */
  it("ne laisse aucun point réparable derrière elle", () => {
    const messy = [
      "bonjour!! voici la la nouvelle carte...",
      "Deja  tres bon , et parmis les meilleurs!",
      "Ouvert   ce soir :19h30\n\n\n\nRéservations ",
      "C'est prêt!Venez vite,c'est chaud",
    ];
    for (const text of messy) {
      const fixed = applySafeFixes(text);
      expect(fixableCount(reviewText(fixed))).toBe(0);
      // Et une seconde passe ne change plus rien.
      expect(applySafeFixes(fixed)).toBe(fixed);
    }
  });

  it("résume ce qu'elle a trouvé", () => {
    const findings = reviewText("bonjour!! la la carte FLAMAND");
    expect(reviewSummary(findings)).toMatch(/faute|typographie|relire/);
    expect(fixableCount(findings)).toBeGreaterThan(0);
  });
});

describe("le regroupement", () => {
  /*
   * Un texte dont toutes les apostrophes sont droites en compte une dizaine :
   * autant de lignes identiques noieraient les points qu'il fallait lire.
   */
  it("compte les répétitions d'une même règle en une seule ligne", () => {
    const text = "S'occuper de vous comme on aimerait qu'on s'occupe de nous";
    const groups = groupFindings(reviewText(text));
    expect(groups).toHaveLength(1);
    expect(groups[0]!.rule).toBe("apostrophe");
    expect(groups[0]!.count).toBe(3);
    expect(groupLabel(groups[0]!)).toContain("(3 fois)");
    // Deux extraits au plus : trois lignes d'exemples suffisent à situer.
    expect(groups[0]!.excerpts.length).toBeLessThanOrEqual(2);
  });

  it("garde une ligne par règle, dans l'ordre", () => {
    const groups = groupFindings(reviewText("bonjour!! la la carte"));
    expect(new Set(groups.map((group) => group.rule)).size).toBe(groups.length);
    expect(groupLabel(groups[0]!)).not.toContain("fois");
  });
});
