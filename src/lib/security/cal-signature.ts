import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Vérification de la signature des webhooks Cal.com.
 *
 * Cal.com signe chaque appel avec l'en-tête `x-cal-signature-256` : un
 * HMAC-SHA256 du **corps brut**, en hexadécimal minuscule, sans préfixe et
 * sans horodatage. Le corps *brut*, avant tout `JSON.parse()` : re-sérialiser
 * le JSON réordonne les clés et change les espaces, donc la signature ne
 * correspondrait jamais.
 *
 * **Deux différences avec Calendly**, et elles comptent :
 *
 * 1. Aucun horodatage n'est signé, donc **aucune protection contre le rejeu**
 *    n'est possible ici. C'est le protocole qui est ainsi, pas un oubli. Cette
 *    route n'écrit qu'un état de rendez-vous, rejouable sans dommage : un même
 *    appel rejoué repose exactement la même ligne.
 * 2. Quand aucun secret n'est configuré côté Cal.com, l'en-tête arrive quand
 *    même, avec la valeur littérale `no-secret-provided`. Elle ne vaut pas
 *    signature et doit être traitée comme une absence.
 */

/** Valeur envoyée par Cal.com quand le webhook n'a pas de secret. */
export const CAL_NO_SECRET = "no-secret-provided";

export function verifyCalSignature({
  header,
  body,
  secret,
}: {
  header: string | null | undefined;
  body: string;
  secret: string;
}): boolean {
  const received = header?.trim().toLowerCase() ?? "";
  if (received.length === 0 || received === CAL_NO_SECRET) return false;
  // Ce qui n'est pas de l'hexadécimal ne vient pas de Cal.com.
  if (!/^[0-9a-f]+$/.test(received)) return false;

  const expected = createHmac("sha256", secret).update(body).digest("hex");

  // Comparaison à temps constant : une comparaison naïve laisse deviner la
  // signature attendue caractère par caractère. `timingSafeEqual` exige des
  // longueurs égales, d'où le test préalable.
  if (expected.length !== received.length) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(received));
}
