/**
 * Les briques HTML communes à tous les e-mails.
 *
 * ## Pourquoi des tableaux là où un `<div>` suffirait
 *
 * Les messageries nettoient le HTML qu'elles reçoivent, et elles ne gardent pas
 * tout. Le cas vérifié le 30 décembre 2026 sur Gmail : l'attribut HTML
 * `bgcolor` survit, la déclaration CSS `background` peut sauter. Un bouton noir
 * écrit en `background:#111;color:#fff` devient alors du texte blanc sur fond
 * blanc — invisible, donc une action perdue sans la moindre alerte.
 *
 * D'où la règle de ce fichier : **toute surface colorée est un `<td>` qui porte
 * `bgcolor`**, la déclaration CSS restant à côté pour les clients qui la lisent.
 * Les deux disent la même couleur ; celui qui en garde une l'affiche.
 *
 * ## Et si même `bgcolor` saute
 *
 * Deux filets en plus sur le bouton, parce qu'il porte l'action :
 *
 * - une **bordure** de la couleur du fond, qui dessine la forme du bouton même
 *   sans aplat ;
 * - le **lien en clair** juste en dessous, en petit et en gris
 *   (`emailFallbackLink`), qui reste cliquable quoi qu'il arrive au bouton.
 *
 * Ces fonctions reçoivent du HTML **déjà échappé** : c'est l'appelant qui passe
 * ses valeurs par `escape`, comme partout ailleurs dans ces gabarits.
 */

/** Police de tous les e-mails : la pile système, rien à télécharger. */
const FONT = "-apple-system,BlinkMacSystemFont,'Helvetica Neue',Arial,sans-serif";

/** Fond de la page, autour de la carte. */
const PAGE_BG = "#fafaf9";

/** Fond de la carte qui porte le message. */
const CARD_BG = "#ffffff";

/** Noir des boutons — fond, et bordure du même noir. */
const BUTTON_BG = "#111111";

/**
 * Le squelette : la page, puis la carte centrée qui porte le message.
 *
 * `width` en attribut et `max-width` en CSS : la première largeur est celle
 * qu'Outlook applique, la seconde laisse le message se réduire sur téléphone.
 */
export function emailShell(body: string, options: { maxWidth?: number } = {}): string {
  const maxWidth = options.maxWidth ?? 560;

  return `<!doctype html>
<html lang="fr"><body bgcolor="${PAGE_BG}" style="margin:0;padding:24px;background:${PAGE_BG};
  font-family:${FONT};color:#111;">
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"
         style="width:100%;border-collapse:collapse;">
    <tr><td align="center" style="padding:0;">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="${maxWidth}"
             style="width:100%;max-width:${maxWidth}px;border-collapse:collapse;">
        <tr><td bgcolor="${CARD_BG}" style="background:${CARD_BG};border:1px solid #e4e4e4;
            border-radius:10px;padding:28px;font-family:${FONT};color:#111;">
${body}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
}

/** La signature visuelle en tête de carte. */
export function emailWordmark(): string {
  return `<p style="margin:0 0 20px;font-size:20px;font-weight:700;letter-spacing:-0.02em;">lyftt.</p>`;
}

/**
 * Le bouton d'action.
 *
 * `label` est du HTML déjà échappé : certains libellés portent une apostrophe
 * typographique en entité.
 */
export function emailButton(href: string, label: string, options: { margin?: string } = {}): string {
  const margin = options.margin ?? "24px 0 0";

  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:${margin};border-collapse:separate;">
      <tr><td bgcolor="${BUTTON_BG}" align="center" style="background:${BUTTON_BG};
          border:2px solid ${BUTTON_BG};border-radius:6px;">
        <a href="${href}" style="display:inline-block;padding:12px 24px;color:#ffffff;
           text-decoration:none;font-family:${FONT};font-size:14px;font-weight:600;">${label}</a>
      </td></tr>
    </table>`;
}

/**
 * Le lien en clair sous le bouton : la seule chose qui marche encore si la
 * messagerie a mangé l'aplat **et** la bordure.
 */
export function emailFallbackLink(href: string, options: { margin?: string } = {}): string {
  const margin = options.margin ?? "12px 0 0";

  return `<p style="margin:${margin};font-size:12px;line-height:1.5;color:#8a8a8a;">
      Le bouton ne s’ouvre pas&#8239;? Copiez ce lien&#8239;:
      <a href="${href}" style="color:#8a8a8a;">${href}</a>
    </p>`;
}

/** Bouton et lien de secours, dans cet ordre : l'appel normal des gabarits. */
export function emailAction(href: string, label: string, options: { margin?: string } = {}): string {
  return `${emailButton(href, label, options)}
    ${emailFallbackLink(href)}`;
}

/**
 * Un encadré de couleur : citation du client, bloc d'escalade, rappel.
 *
 * `cell` complète le style du `<td>` quand l'encadré a sa propre bordure ou son
 * propre espacement.
 */
export function emailPanel(input: {
  bgcolor: string;
  body: string;
  margin?: string;
  padding?: string;
  cell?: string;
}): string {
  const margin = input.margin ?? "4px 0 0";
  const padding = input.padding ?? "12px 14px";

  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"
         style="width:100%;border-collapse:collapse;margin:${margin};">
      <tr><td bgcolor="${input.bgcolor}" style="background:${input.bgcolor};padding:${padding};
          border-radius:6px;${input.cell ?? ""}">${input.body}</td></tr>
    </table>`;
}
