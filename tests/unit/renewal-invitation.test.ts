import { describe, expect, it } from "vitest";
import {
  buildRenewalHtml,
  buildRenewalSubject,
  buildRenewalText,
  type RenewalEmailInput,
} from "@/lib/notifications/renewal-invitation";

/**
 * L'invitation de reconduction.
 *
 * Ce que ces tests tiennent, ce n'est pas la jolie phrase : c'est la promesse
 * commerciale du message. Il vend un rendez-vous, il ne fait aucun bilan, et il
 * ne porte qu'un seul lien. Chacune de ces trois règles se perd en une seule
 * retouche distraite.
 */

const input: RenewalEmailInput = {
  clientNames: ["Muratet"],
  firstName: "Jean",
  endsOn: "2027-02-28",
  bookingUrl: "https://cal.com/theo-simbert-ffrr2b/agence-lyftt-bilan-mensuel",
};

describe("objet de l'invitation de reconduction", () => {
  it("nomme le dossier et le coût d'un oui : vingt minutes", () => {
    expect(buildRenewalSubject(input)).toBe("Muratet — vingt minutes pour la suite");
  });

  it("réunit les dossiers d'un même contact", () => {
    expect(buildRenewalSubject({ ...input, clientNames: ["Muratet", "Bellac", "Oradour"] }))
      .toBe("Muratet, Bellac et Oradour — vingt minutes pour la suite");
  });

  it("tient sans nom de dossier", () => {
    expect(buildRenewalSubject({ ...input, clientNames: [] })).toBe("Vingt minutes pour la suite");
  });

  it("ne range pas le message au rayon administratif", () => {
    expect(buildRenewalSubject(input)).not.toMatch(/contrat|échéance|renouvellement|reconduction/i);
  });
});

describe("corps de l'invitation de reconduction", () => {
  it("dit la date de fin en toutes lettres", () => {
    expect(buildRenewalText(input)).toContain("se termine le 28 février");
    expect(buildRenewalHtml(input)).toContain("se termine le 28 février");
  });

  it("ne fait aucun bilan de ce qui a été livré", () => {
    // L'adresse de réservation est hors sujet ici : elle pointe aujourd'hui
    // vers l'événement « bilan mensuel », faute d'un créneau de reconduction
    // dédié. C'est la prose du message qui ne doit rien bilanter.
    const prose = (body: string) => body.replace(/https?:\/\/\S+/g, "");
    for (const body of [buildRenewalText(input), buildRenewalHtml(input)]) {
      expect(prose(body)).not.toMatch(/bilan|publications? livrée?s?|ce qui a été fait|retard|manqué/i);
    }
  });

  it("promet un plan même sans signature : c'est ce qui fait venir au rendez-vous", () => {
    expect(buildRenewalText(input)).toContain("Que vous signiez ou non.");
  });

  it("n'ouvre qu'un seul chemin : le créneau", () => {
    const html = buildRenewalHtml(input);
    const links = html.match(/href="[^"]+"/g) ?? [];
    expect(new Set(links)).toEqual(new Set([`href="${input.bookingUrl}"`]));
    // Le bouton, puis le lien de secours sous lui.
    expect(links).toHaveLength(2);
  });

  it("porte la durée de la période reconduite, six mois par défaut", () => {
    expect(buildRenewalText(input)).toContain("sur les six mois qui viennent");
    expect(buildRenewalText({ ...input, horizonLabel: "douze mois" }))
      .toContain("sur les douze mois qui viennent");
  });

  it("signe Théo par défaut, un autre nom si on le passe", () => {
    expect(buildRenewalText(input)).toContain("Théo");
    expect(buildRenewalText({ ...input, senderName: "Robin" })).toContain("Robin");
  });

  it("salue sans prénom quand le contact n'en a pas", () => {
    expect(buildRenewalText({ ...input, firstName: null })).toContain("Bonjour,");
  });

  it("échappe ce qui vient du dossier", () => {
    const html = buildRenewalHtml({ ...input, firstName: "<b>Jean</b>" });
    expect(html).not.toContain("<b>Jean</b>");
    expect(html).toContain("&lt;b&gt;Jean&lt;/b&gt;");
  });

  it("colore son bouton par l'attribut, comme les autres gabarits", () => {
    expect(buildRenewalHtml(input)).toContain(`bgcolor="#111111"`);
  });
});
