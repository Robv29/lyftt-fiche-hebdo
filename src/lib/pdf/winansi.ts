/**
 * Textes sûrs pour les polices standard d'un PDF.
 *
 * Les polices embarquées par pdf-lib (Helvetica et compagnie) n'encodent que
 * **WinAnsi** : les accents français passent, mais un emoji, un guillemet
 * exotique, un caractère cyrillique collé depuis un message — tout cela **lève
 * une exception au moment de dessiner**. Un brief de tournage qui refuse de se
 * générer parce qu'un community manager a collé un emoji serait un défaut
 * coûteux, et parfaitement invisible jusqu'au matin où le cadreur en a besoin.
 *
 * Module séparé du générateur, et sans `server-only` : c'est ce qui permet de
 * le tester, et c'est la même raison qui met `security/sanitize.ts` à part — un
 * nettoyage de texte se vérifie sans rien produire.
 *
 * Même esprit que `sanitizeText` : on ne refuse pas une saisie, on la rend
 * représentable. Ce qui a un équivalent est translittéré, ce qui a une lettre
 * de base la garde, le reste devient « ? » — visible, et donc corrigeable.
 */

/** Équivalents ASCII des caractères que WinAnsi n'encode pas de façon fiable. */
const TRANSLITERATIONS: Record<string, string> = {
  "‘": "'", "’": "'", "‚": "'", "‛": "'",
  "“": '"', "”": '"', "„": '"',
  "«": "<<", "»": ">>",
  "–": "-", "—": "-", "―": "-", "−": "-",
  "…": "...", "•": "-", "→": "->",
  " ": " ", " ": " ", " ": " ", " ": " ", "​": "",
  "Œ": "OE", "œ": "oe", "Ÿ": "Y", "€": "EUR",
  "\t": "    ",
};

/**
 * Un texte sûr à dessiner avec une police standard.
 *
 * Les lettres accentuées (0xA0–0xFF) sont **conservées** : « à quelle heure »,
 * « thème », « dressage » doivent se lire tels quels sur la feuille du cadreur.
 * Tout ce qui sort de cette plage est translittéré, ou réduit à sa lettre de
 * base quand il en a une (« ā » → « a »), ou remplacé par « ? ».
 */
export function toWinAnsi(input: string): string {
  let out = "";
  for (const char of input.normalize("NFC")) {
    const replacement = TRANSLITERATIONS[char];
    if (replacement !== undefined) {
      out += replacement;
      continue;
    }
    const code = char.codePointAt(0) ?? 0;
    if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) {
      out += char;
      continue;
    }
    const stripped = char.normalize("NFD").replace(/[̀-ͯ]/g, "");
    const base = stripped.codePointAt(0) ?? 0;
    out += stripped.length === 1 && base >= 0x20 && base <= 0xff ? stripped : "?";
  }
  return out;
}

/** Dernier filet : de l'ASCII pur, si WinAnsi était encore refusé. */
export function toAscii(input: string): string {
  return toWinAnsi(input)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\x20-\x7E]/g, "?");
}
