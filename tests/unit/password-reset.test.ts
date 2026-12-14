import { describe, expect, it } from "vitest";
import {
  RESET_NEUTRAL_MESSAGE,
  RESET_THROTTLE_SECONDS,
  looksLikeEmail,
  normalizeEmail,
  resetThrottled,
} from "@/lib/domain/password-reset";

const NOW = new Date("2026-12-14T10:00:00Z");

function secondsAgo(seconds: number): Date {
  return new Date(NOW.getTime() - seconds * 1000);
}

describe("normalizeEmail", () => {
  it("retire les espaces et met en minuscules", () => {
    expect(normalizeEmail("  Theo.Simbert@Lyftt.FR \n")).toBe("theo.simbert@lyftt.fr");
  });
});

describe("looksLikeEmail", () => {
  it("accepte une adresse ordinaire", () => {
    expect(looksLikeEmail("theo@lyftt.fr")).toBe(true);
  });

  it("refuse ce qui n'a pas la forme d'une adresse", () => {
    for (const value of ["theo", "theo@", "@lyftt.fr", "theo@lyftt", "theo @lyftt.fr", ""]) {
      expect(looksLikeEmail(value)).toBe(false);
    }
  });
});

describe("resetThrottled", () => {
  it("laisse passer un premier envoi", () => {
    expect(resetThrottled(null, NOW)).toBe(false);
  });

  it("retient un envoi fait à l'instant", () => {
    expect(resetThrottled(secondsAgo(1), NOW)).toBe(true);
    expect(resetThrottled(secondsAgo(RESET_THROTTLE_SECONDS - 1), NOW)).toBe(true);
  });

  it("laisse repartir une fois le délai écoulé", () => {
    expect(resetThrottled(secondsAgo(RESET_THROTTLE_SECONDS), NOW)).toBe(false);
    expect(resetThrottled(secondsAgo(3600), NOW)).toBe(false);
  });

  it("traite une horloge en avance comme un envoi à l'instant", () => {
    // La base et le serveur ne sont pas réglés à la milliseconde près : un
    // écart négatif ne doit pas rouvrir le robinet.
    expect(resetThrottled(new Date(NOW.getTime() + 5000), NOW)).toBe(true);
  });
});

describe("la réponse rendue à l'écran", () => {
  it("ne dit jamais si le compte existe", () => {
    expect(RESET_NEUTRAL_MESSAGE).toContain("Si un compte existe");
    expect(RESET_NEUTRAL_MESSAGE.toLowerCase()).not.toContain("inconnu");
    expect(RESET_NEUTRAL_MESSAGE.toLowerCase()).not.toContain("introuvable");
  });
});
