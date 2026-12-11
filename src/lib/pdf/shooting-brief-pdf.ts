import "server-only";

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import {
  buildBriefRecap,
  type ShootingBriefContext,
  type ShootingBriefDraft,
} from "@/lib/domain/shooting-brief";
import { toAscii, toWinAnsi } from "./winansi";

/**
 * Le récapitulatif du cadreur, en PDF.
 *
 * « Presque un récapitulatif PDF à imprimer pour le cadreur, pour qu'il le
 * prenne et l'amène avec lui sur chaque tournage. » Donc un **vrai fichier** :
 * il s'imprime, il s'ouvre sur un téléphone en voiture, il s'envoie à un
 * prestataire. Pas une impression de page web, qui dépend du navigateur, qui
 * réclame une session et qui perd la mise en page.
 *
 * Ce module **dessine, il ne décide pas** : l'ordre des blocs, les libellés, ce
 * qu'on écrit quand un champ est vide et la liste de ce qui manque viennent de
 * `buildBriefRecap` (domain/shooting-brief.ts). C'est ce qui permet de vérifier
 * par un test, sans produire un octet, que la feuille porte bien l'adresse, le
 * téléphone et les hooks.
 *
 * ## Les polices standard sont en WinAnsi
 *
 * Helvetica embarquée par pdf-lib n'encode que WinAnsi : les accents français
 * passent, mais un emoji, un guillemet courbe exotique, une apostrophe
 * typographique dans certaines positions, un caractère cyrillique collé depuis
 * un message — tout cela **lève une exception au dessin**. Un brief qui refuse
 * de se générer parce qu'un community manager a collé un emoji serait un défaut
 * coûteux et parfaitement invisible en test. Deux garde-fous, donc :
 *
 * 1. tout texte passe par `toWinAnsi`, qui translittère ce qui a un équivalent
 *    (apostrophes courbes, tirets longs, points de suspension, espaces
 *    insécables) et remplace le reste par un point d'interrogation ;
 * 2. chaque dessin est malgré tout enveloppé : si pdf-lib refuse encore, on
 *    retombe sur une version purement ASCII de la même ligne. Le PDF sort
 *    toujours — un brief illisible à 9 h du matin ne rend service à personne.
 *
 * Aucun montant n'est dessiné : le récapitulatif n'en reçoit aucun.
 */

const PAGE = { width: 595.28, height: 841.89 };
const MARGIN = 46;
const BOTTOM = 56;
const INK = rgb(0.07, 0.07, 0.07);
const SOFT = rgb(0.38, 0.38, 0.38);
const RULE = rgb(0.85, 0.85, 0.85);
const WARN = rgb(0.72, 0.18, 0.12);

interface Cursor {
  doc: PDFDocument;
  page: PDFPage;
  y: number;
  regular: PDFFont;
  bold: PDFFont;
}

function newPage(cursor: Cursor): void {
  cursor.page = cursor.doc.addPage([PAGE.width, PAGE.height]);
  cursor.y = PAGE.height - MARGIN;
}

function ensure(cursor: Cursor, needed: number): void {
  if (cursor.y - needed < BOTTOM) newPage(cursor);
}

/**
 * Dessine une ligne, et ne lève jamais.
 *
 * C'est le second garde-fou décrit en tête : `toWinAnsi` suffit en principe,
 * mais une police standard refusant un caractère ne doit pas faire échouer la
 * génération entière d'un brief — ni, pire, retourner un 500 à quelqu'un qui
 * part en tournage dans l'heure.
 */
function draw(cursor: Cursor, text: string, options: { x: number; size: number; font: PDFFont; color?: ReturnType<typeof rgb> }): void {
  const base = { x: options.x, y: cursor.y, size: options.size, font: options.font, color: options.color ?? INK };
  try {
    cursor.page.drawText(toWinAnsi(text), base);
  } catch {
    try {
      cursor.page.drawText(toAscii(text), base);
    } catch {
      // Trois échecs de suite : la ligne est perdue, le document continue.
      console.error("[brief PDF] ligne non dessinable, ignorée");
    }
  }
}

/**
 * Découpe un texte à la largeur utile, mot par mot.
 *
 * Les sauts de ligne sont traités **avant** la translittération : un `\n`
 * n'existe pas en WinAnsi, et le sanitiser d'abord l'aurait transformé en
 * « ? » au milieu d'une phrase — un contrainte écrite sur deux lignes serait
 * devenue « … pendant.?Le second ne veut pas apparaître ».
 */
function wrap(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const block of text.split("\n")) {
    const words = toWinAnsi(block).split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push("");
      continue;
    }
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      let width: number;
      try {
        width = font.widthOfTextAtSize(candidate, size);
      } catch {
        width = candidate.length * size * 0.5;
      }
      if (width <= maxWidth || !current) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

const CONTENT_WIDTH = PAGE.width - MARGIN * 2;

function paragraph(
  cursor: Cursor,
  text: string,
  options: { size?: number; font?: PDFFont; indent?: number; color?: ReturnType<typeof rgb>; leading?: number } = {},
): void {
  const size = options.size ?? 10;
  const font = options.font ?? cursor.regular;
  const indent = options.indent ?? 0;
  const leading = options.leading ?? size + 3.5;
  for (const line of wrap(text, font, size, CONTENT_WIDTH - indent)) {
    ensure(cursor, leading);
    draw(cursor, line, { x: MARGIN + indent, size, font, color: options.color });
    cursor.y -= leading;
  }
}

/**
 * Le PDF du brief, en octets.
 *
 * Rendu en mémoire : un brief fait une à trois pages, et l'écrire sur disque
 * sur une plate-forme sans système de fichiers durable n'aurait servi à rien.
 */
export async function renderShootingBriefPdf(
  brief: ShootingBriefDraft,
  context: ShootingBriefContext,
): Promise<Uint8Array> {
  const recap = buildBriefRecap(brief, context);

  const doc = await PDFDocument.create();
  doc.setTitle(toWinAnsi(recap.title));
  doc.setSubject(toWinAnsi(recap.subtitle));
  doc.setCreator("LYFTT");
  doc.setProducer("LYFTT");

  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const cursor: Cursor = { doc, page: doc.addPage([PAGE.width, PAGE.height]), y: 0, regular, bold };
  cursor.y = PAGE.height - MARGIN;

  // En-tête : à qui et quand, en gros, parce que c'est ce qu'on vérifie en voiture.
  paragraph(cursor, "lyftt.", { size: 13, font: bold, leading: 18 });
  paragraph(cursor, recap.title, { size: 19, font: bold, leading: 24 });
  paragraph(cursor, recap.subtitle, { size: 10.5, color: SOFT, leading: 18 });

  /*
   * Un brief tiré avant d'être complet le dit sur la feuille, en tête.
   * L'alternative — refuser de générer le PDF — aurait privé le cadreur de
   * l'adresse et du téléphone parce qu'il manquait deux thèmes.
   */
  if (recap.missing.length > 0) {
    cursor.y -= 2;
    paragraph(cursor, "Brief incomplet au moment de l'impression :", { size: 10, font: bold, color: WARN, leading: 14 });
    for (const reason of recap.missing) {
      paragraph(cursor, `- ${reason}`, { size: 9.5, color: WARN, indent: 8, leading: 12.5 });
    }
    cursor.y -= 4;
  }

  for (const section of recap.sections) {
    ensure(cursor, 48);
    cursor.y -= 8;
    ensure(cursor, 40);

    // Un filet, puis le titre : les blocs se repèrent d'un coup d'œil sur papier.
    cursor.page.drawLine({
      start: { x: MARGIN, y: cursor.y + 10 },
      end: { x: PAGE.width - MARGIN, y: cursor.y + 10 },
      thickness: 0.7,
      color: RULE,
    });
    paragraph(cursor, section.title.toLocaleUpperCase("fr"), { size: 10, font: bold, leading: 16 });

    for (const field of section.fields ?? []) {
      ensure(cursor, 14);
      const labelSize = 9;
      const label = `${toWinAnsi(field.label)} : `;
      let labelWidth: number;
      try {
        labelWidth = bold.widthOfTextAtSize(label, labelSize);
      } catch {
        labelWidth = label.length * labelSize * 0.52;
      }
      draw(cursor, label, { x: MARGIN, size: labelSize, font: bold, color: SOFT });

      const lines = wrap(field.value, regular, 10.5, CONTENT_WIDTH - labelWidth);
      const [first, ...rest] = lines.length > 0 ? lines : [""];
      draw(cursor, first ?? "", { x: MARGIN + labelWidth, size: 10.5, font: regular });
      cursor.y -= 14;
      for (const line of rest) {
        ensure(cursor, 14);
        draw(cursor, line, { x: MARGIN + labelWidth, size: 10.5, font: regular });
        cursor.y -= 14;
      }
    }

    for (const line of section.lines ?? []) {
      /*
       * Un thème tient sur plusieurs lignes — titre, angle, hook, promesse —
       * et ses sous-lignes arrivent indentées par le récapitulatif. On rend
       * cette indentation à l'écrit : sur papier, c'est ce qui distingue « le
       * thème 2 » de « le hook du thème 1 ».
       */
      for (const part of line.split("\n")) {
        const indented = /^\s+/.test(part);
        // Un thème ou un plan commence par son rang : c'est ce qu'on cherche
        // des yeux sur la feuille, donc c'est ce qui est en gras.
        const numbered = /^\d+\./.test(part.trim());
        paragraph(cursor, part.trim(), {
          size: indented ? 10 : 10.5,
          font: numbered ? bold : regular,
          indent: indented ? 14 : 0,
          color: indented ? SOFT : INK,
          leading: 13.5,
        });
      }
      cursor.y -= 3;
    }
  }

  // Pied de page : le brief se relit, il ne se devine pas.
  ensure(cursor, 30);
  cursor.y -= 10;
  paragraph(cursor, "Brief de tournage LYFTT. Document de production : aucun montant n'y figure.", {
    size: 8.5,
    color: SOFT,
    leading: 11,
  });

  return doc.save();
}
