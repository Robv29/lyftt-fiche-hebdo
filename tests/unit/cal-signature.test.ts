import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { CAL_NO_SECRET, verifyCalSignature } from "@/lib/security/cal-signature";

const SECRET = "secret-de-test";
const BODY = '{"triggerEvent":"BOOKING_CREATED","payload":{"uid":"abc"}}';
const GOOD = createHmac("sha256", SECRET).update(BODY).digest("hex");

describe("la signature Cal.com", () => {
  it("accepte une signature juste, quelle que soit la casse", () => {
    expect(verifyCalSignature({ header: GOOD, body: BODY, secret: SECRET })).toBe(true);
    expect(verifyCalSignature({ header: GOOD.toUpperCase(), body: BODY, secret: SECRET })).toBe(true);
  });

  it("refuse un corps modifié, fût-ce d'un octet", () => {
    expect(verifyCalSignature({ header: GOOD, body: `${BODY} `, secret: SECRET })).toBe(false);
  });

  it("refuse un autre secret", () => {
    expect(verifyCalSignature({ header: GOOD, body: BODY, secret: "autre" })).toBe(false);
  });

  /*
   * Sans secret côté Cal.com, l'en-tête arrive quand même avec cette valeur
   * littérale. La prendre pour une signature laisserait entrer n'importe qui.
   */
  it("refuse l'en-tête sans secret et l'en-tête absent", () => {
    expect(verifyCalSignature({ header: CAL_NO_SECRET, body: BODY, secret: SECRET })).toBe(false);
    expect(verifyCalSignature({ header: null, body: BODY, secret: SECRET })).toBe(false);
    expect(verifyCalSignature({ header: "   ", body: BODY, secret: SECRET })).toBe(false);
  });

  it("refuse ce qui n'est pas de l'hexadécimal, sans jeter", () => {
    expect(verifyCalSignature({ header: "pas-une-signature", body: BODY, secret: SECRET })).toBe(false);
    expect(verifyCalSignature({ header: GOOD.slice(0, 32), body: BODY, secret: SECRET })).toBe(false);
  });
});
