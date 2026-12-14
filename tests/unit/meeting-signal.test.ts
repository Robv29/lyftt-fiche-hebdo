import { describe, expect, it } from "vitest";
import {
  SIGNAL_LEVELS,
  SIGNAL_SCALE,
  countSignal,
  rateSignal,
  sharePercent,
  signalStyle,
} from "@/lib/domain/meeting-signal";

/*
 * L'échelle d'état est déclarée une fois. Ces tests tiennent les deux
 * promesses faites au propriétaire : « une seule échelle de couleurs,
 * déclarée une fois, employée partout », et l'exigence d'accessibilité du
 * dépôt — un état ne se dit jamais par la seule couleur.
 */

describe("l'échelle d'état", () => {
  it("porte un mot et une icône à chaque niveau : la couleur ne suffit jamais", () => {
    for (const level of SIGNAL_LEVELS) {
      const style = signalStyle(level);
      expect(style.word.length).toBeGreaterThan(2);
      expect(style.icon.length).toBeGreaterThan(2);
    }
  });

  it("n'écrit aucune teinte en dur : elle n'emploie que les jetons déclarés", () => {
    /*
     * L'ancien écran codait l'ambre en dur (`#9a5708`, `#fff4e5`) faute de
     * jeton, alors que `state.progress` existait et ne servait nulle part.
     * Une couleur hexadécimale ici annoncerait une cinquième échelle.
     */
    for (const level of SIGNAL_LEVELS) {
      const style = signalStyle(level);
      const classes = [style.badge, style.text, style.panel, style.bar].join(" ");
      expect(classes).not.toMatch(/#[0-9a-f]{3,6}/i);
      expect(classes).toMatch(/state-(approved|progress|changes|pending)|ink|canvas|line/);
    }
  });

  it("distingue les quatre niveaux : rien à juger n'est pas une bonne nouvelle", () => {
    // « Aucun tournage » s'affichait en vert, ce qui se lisait « briefs faits ».
    expect(SIGNAL_SCALE.neutral.badge).not.toBe(SIGNAL_SCALE.ok.badge);
    expect(new Set(SIGNAL_LEVELS.map((level) => SIGNAL_SCALE[level].bar)).size).toBe(4);
  });
});

describe("un compte de choses à traiter", () => {
  it("met zéro au vert, et ne devient rouge qu'au seuil annoncé", () => {
    expect(countSignal(0)).toBe("ok");
    expect(countSignal(1)).toBe("alert");
    expect(countSignal(1, 3)).toBe("watch");
    expect(countSignal(3, 3)).toBe("alert");
  });
});

describe("une part de bonnes nouvelles", () => {
  it("rend gris quand rien n'a été mesuré : une barre vide à 100 % serait un mensonge", () => {
    expect(rateSignal(0, 0)).toBe("neutral");
    expect(sharePercent(1, 0)).toBe(0);
  });

  it("suit les deux seuils annoncés", () => {
    expect(rateSignal(10, 10)).toBe("ok");
    expect(rateSignal(9, 10)).toBe("ok");
    expect(rateSignal(7, 10)).toBe("watch");
    expect(rateSignal(5, 10)).toBe("alert");
  });

  it("borne la part entre 0 et 100, quoi qu'on lui passe", () => {
    expect(sharePercent(5, 10)).toBe(50);
    expect(sharePercent(20, 10)).toBe(100);
    expect(sharePercent(-3, 10)).toBe(0);
  });
});
