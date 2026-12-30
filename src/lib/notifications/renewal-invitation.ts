import { RENEWAL_BOOKING_URL, RENEWAL_DURATION_LABEL } from "@/lib/domain/renewal";
import { emailAction, emailShell, emailWordmark } from "./email-html";
import { escape } from "./ticket-email";

/**
 * L'invitation de reconduction, envoyée au contact d'un client dont
 * l'accompagnement arrive à échéance.
 *
 * ## Ce message ne vend pas la reconduction, il vend vingt minutes
 *
 * C'est toute sa construction. Un client relancé sur « est-ce qu'on
 * continue ? » répond par oui ou par non, souvent par rien ; un client invité à
 * décider de ses six prochains mois vient en parler. La signature se joue au
 * rendez-vous, pas dans un e-mail — donc un seul bouton, un seul créneau à
 * choisir, et la promesse tenue d'en ressortir avec un plan « que vous signiez
 * ou non ».
 *
 * ## Il ne fait aucun bilan
 *
 * Pas un mot sur ce qui a été livré, ou ne l'a pas été. Un décompte de ce qu'on
 * a fait appelle le décompte de ce qui manque, et la conversation se déplace
 * vers le passé, là où elle ne peut plus rien décider. L'échéance est
 * l'occasion, pas le sujet.
 *
 * L'urgence, elle, est **factuelle** : au {endsOn}, le fil de publication
 * s'arrête. C'est une date vraie, pas une offre qui expire — une rareté
 * inventée se retourne contre celui qui l'écrit dès le rendez-vous suivant.
 *
 * Logique pure, sans réseau : l'objet et le corps se testent sans rien envoyer.
 */

/** Espace insécable avant les deux-points et les points d'interrogation. */
const NBSP = " ";

const SIGNATURE = "Lyftt";
const DEFAULT_SENDER = "Robin";
const DEFAULT_HORIZON = "six mois";
const CTA_LABEL = `Réserver vos ${RENEWAL_DURATION_LABEL}`;

export interface RenewalEmailInput {
  /** Dossiers portés par ce contact : presque toujours un seul. */
  clientNames: string[];
  firstName: string | null;
  /** Dernier jour de l'accompagnement, en ISO (« 2027-02-28 »). */
  endsOn: string;
  /** Durée que couvre la reconduction, en toutes lettres : « six mois », « douze mois ». */
  horizonLabel?: string;
  /** Qui signe le message, et qui reçoit au rendez-vous. Défaut : « Robin ». */
  senderName?: string;
  /** Lien de réservation. Défaut : l'événement « EN ROUTE POUR 2027 ». */
  bookingUrl?: string;
}

const dayLabel = new Intl.DateTimeFormat("fr-FR", {
  day: "numeric", month: "long", timeZone: "UTC",
});

/** « 28 février » : l'échéance se lit sans calcul. */
function endDay(input: RenewalEmailInput): string {
  return dayLabel.format(new Date(`${input.endsOn}T12:00:00Z`));
}

function horizon(input: RenewalEmailInput): string {
  return input.horizonLabel?.trim() || DEFAULT_HORIZON;
}

function booking(input: RenewalEmailInput): string {
  return input.bookingUrl?.trim() || RENEWAL_BOOKING_URL;
}

function sender(input: RenewalEmailInput): string {
  return input.senderName?.trim() || DEFAULT_SENDER;
}

/** « A », « A et B », « A, B et C ». */
function joinNames(names: string[]): string {
  const kept = names.map((name) => name.trim()).filter(Boolean);
  if (kept.length <= 1) return kept[0] ?? "";
  return `${kept.slice(0, -1).join(", ")} et ${kept[kept.length - 1]}`;
}

function salutation(input: RenewalEmailInput): string {
  const firstName = (input.firstName ?? "").trim();
  return firstName ? `Bonjour ${firstName},` : "Bonjour,";
}

/**
 * Objet.
 *
 * Le nom du dossier d'abord, parce qu'un client qui en suit plusieurs doit
 * savoir duquel on parle avant d'ouvrir ; puis la durée, qui dit le coût de
 * l'ouverture. Aucun mot de contrat, d'échéance ni de renouvellement : ils
 * rangent le message au rayon administratif, et il y meurt.
 */
export function buildRenewalSubject(input: RenewalEmailInput): string {
  const clients = joinNames(input.clientNames);
  const duration = RENEWAL_DURATION_LABEL;
  return clients
    ? `${clients} — ${duration} pour la suite`
    : `${duration.charAt(0).toUpperCase()}${duration.slice(1)} pour la suite`;
}

function deadline(input: RenewalEmailInput): string {
  return `Votre accompagnement se termine le ${endDay(input)}.`;
}

function question(input: RenewalEmailInput): string {
  return `La vraie question n’est pas de le reconduire. C’est de savoir ce que vous attendez`
    + ` de vos réseaux sur les ${horizon(input)} qui viennent — et si ce qu’on fait aujourd’hui`
    + " y répond encore.";
}

const PROMISE = `Donnons-nous ${RENEWAL_DURATION_LABEL}. Vous repartez avec un plan clair${NBSP}: les objectifs,`
  + " le rythme, les formats, le budget en face. Que vous signiez ou non.";

const INVITATION = `${CTA_LABEL}${NBSP}:`;

const POSTSCRIPT = `Rien ne vous va dans l’agenda${NBSP}? Répondez «${NBSP}appelez-moi${NBSP}»`
  + " et je m’occupe du reste.";

/** Version texte — certaines messageries n'affichent que celle-ci. */
export function buildRenewalText(input: RenewalEmailInput): string {
  return [
    salutation(input),
    "",
    deadline(input),
    "",
    question(input),
    "",
    PROMISE,
    "",
    INVITATION,
    booking(input),
    "",
    sender(input),
    SIGNATURE,
    "",
    `PS — ${POSTSCRIPT}`,
  ].join("\n");
}

export function buildRenewalHtml(input: RenewalEmailInput): string {
  const url = escape(booking(input));

  return emailShell(`${emailWordmark()}

    <h1 style="margin:0 0 16px;font-size:18px;line-height:1.4;">${escape(salutation(input))}</h1>
    <p style="margin:0 0 16px;font-size:15px;line-height:1.6;">${escape(deadline(input))}</p>
    <p style="margin:0 0 16px;font-size:15px;line-height:1.6;">${escape(question(input))}</p>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;">${escape(PROMISE)}</p>

    ${emailAction(url, escape(CTA_LABEL), { margin: "0 0 4px" })}

    <p style="margin:24px 0 0;padding-top:16px;border-top:1px solid #e4e4e4;
       font-size:15px;line-height:1.6;">
      <strong>${escape(sender(input))}</strong><br>
      <span style="font-size:13px;color:#8a8a8a;">${escape(SIGNATURE)}</span>
    </p>

    <p style="margin:16px 0 0;font-size:13px;line-height:1.6;color:#8a8a8a;">
      ${escape(`PS — ${POSTSCRIPT}`)}
    </p>
`);
}
