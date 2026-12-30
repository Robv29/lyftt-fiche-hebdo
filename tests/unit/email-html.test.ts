import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { emailAction, emailButton, emailPanel, emailShell } from "@/lib/notifications/email-html";

/**
 * La couleur de fond d'un e-mail ne tient qu'à un attribut.
 *
 * Constat du 30 décembre 2026 : Gmail garde l'attribut HTML `bgcolor` et peut
 * jeter la déclaration CSS `background`. Un bouton écrit en
 * `background:#111;color:#fff` finit alors en texte blanc sur fond blanc, et
 * l'action disparaît sans que personne ne s'en aperçoive — ni l'expéditeur, ni
 * le destinataire qui ne voit rien à cliquer.
 *
 * D'où les deux garde-fous de ce fichier : les briques communes posent bien les
 * deux écritures de la couleur, et **aucun gabarit** ne colore une surface au
 * seul CSS. Le second test lit les sources : c'est le seul moyen d'attraper le
 * prochain gabarit, celui qui n'existe pas encore.
 */

const NOTIFICATIONS = fileURLToPath(new URL("../../src/lib/notifications", import.meta.url));

describe("les briques communes", () => {
  it("double chaque couleur de fond d'un attribut bgcolor", () => {
    const html = emailShell("<p>Bonjour</p>");
    expect(html).toContain(`<body bgcolor="#fafaf9"`);
    expect(html).toContain(`<td bgcolor="#ffffff"`);
    expect(html).toContain("<p>Bonjour</p>");
  });

  it("donne au bouton un fond, une bordure de la même couleur et du texte blanc", () => {
    const html = emailButton("https://exemple.fr", "Remplir");
    expect(html).toContain(`bgcolor="#111111"`);
    expect(html).toContain("border:2px solid #111111");
    expect(html).toContain("color:#ffffff");
    expect(html).toContain(`href="https://exemple.fr"`);
  });

  it("pose sous le bouton le lien en clair, qui reste cliquable sans couleur", () => {
    const html = emailAction("https://exemple.fr/reunion", "Remplir");
    expect(html).toContain("Copiez ce lien");
    // Deux fois l'adresse : celle du bouton, puis celle du lien de secours.
    expect(html.match(/https:\/\/exemple\.fr\/reunion/g)).toHaveLength(3);
  });

  it("colore un encadré par le td, pas par le paragraphe", () => {
    const html = emailPanel({ bgcolor: "#f6f8fb", body: "<p>Du texte</p>" });
    expect(html).toContain(`<td bgcolor="#f6f8fb"`);
    expect(html).toContain("background:#f6f8fb");
  });
});

describe("les gabarits d'e-mail", () => {
  const files = readdirSync(NOTIFICATIONS).filter((name) => name.endsWith(".ts"));

  /** Les balises ouvrantes du fichier, telles qu'elles sont écrites dans le source. */
  function tags(source: string): string[] {
    return source.match(/<(?:body|td|div|section|p|a|span)\b[^>]*>/g) ?? [];
  }

  it.each(files)("%s — aucune surface de bloc colorée au seul CSS", (name) => {
    const source = readFileSync(`${NOTIFICATIONS}/${name}`, "utf8");
    const guilty = tags(source).filter(
      (tag) => /^<(?:body|td)\b/.test(tag) && tag.includes("background:") && !tag.includes("bgcolor="),
    );
    expect(guilty).toEqual([]);
  });

  it.each(files)("%s — aucun lien transformé en bouton par le CSS seul", (name) => {
    const source = readFileSync(`${NOTIFICATIONS}/${name}`, "utf8");
    // Un `<a>` qui porte lui-même un aplat est le cas perdu : le fond saute,
    // le texte blanc reste. Le bouton se construit avec `emailButton`.
    const guilty = tags(source).filter((tag) => /^<a\b/.test(tag) && tag.includes("background:"));
    expect(guilty).toEqual([]);
  });
});
