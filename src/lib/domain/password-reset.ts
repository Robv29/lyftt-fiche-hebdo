/**
 * La remise d'accès : réinitialisation demandée par la personne elle-même, ou
 * renvoyée par un administrateur.
 *
 * Deux règles seulement, mais elles décident de ce que voit un inconnu devant
 * le formulaire, et de ce qu'il peut provoquer dans la boîte de quelqu'un
 * d'autre. Elles vivent donc ici, testées, et pas dans l'écran.
 */

/**
 * Délai minimal entre deux envois pour une même personne.
 *
 * Le formulaire est public : sans ce délai, n'importe qui peut en faire un
 * robinet à courrier dans la boîte d'un membre dont il connaît l'adresse. Deux
 * minutes laissent le temps de recevoir le premier message — c'est l'attente
 * normale d'un courrier — sans transformer une faute de frappe en blocage.
 */
export const RESET_THROTTLE_SECONDS = 120;

/**
 * Ce que l'écran répond, toujours, quoi qu'il se soit passé.
 *
 * Dire « adresse inconnue » renseignerait un inconnu sur qui travaille ici :
 * il lui suffirait d'essayer des adresses jusqu'à en trouver une qui réponde
 * autre chose. La phrase est donc la même pour une adresse connue, une adresse
 * inconnue, un compte désactivé et un envoi trop rapproché.
 */
export const RESET_NEUTRAL_MESSAGE =
  "Si un compte existe pour cette adresse, un lien vient de partir. Regardez votre boîte, et vos indésirables.";

/** La même phrase, en version courte, pour le titre de la page de retour. */
export const RESET_NEUTRAL_TITLE = "Message envoyé, si le compte existe";

/**
 * Une adresse telle qu'on la compare : sans espaces, en minuscules.
 *
 * La saisie arrive d'un clavier de téléphone, qui met volontiers une majuscule
 * à la première lettre et un espace à la fin. Chercher la ligne telle quelle
 * ne trouverait rien, et la personne conclurait qu'elle n'a pas de compte.
 */
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/** L'adresse a-t-elle la forme d'une adresse ? Le reste est l'affaire du courrier. */
export function looksLikeEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
}

/**
 * L'envoi précédent est-il trop récent pour en refaire un ?
 *
 * @param lastSentAt instant du dernier envoi, ou null si aucun.
 * @param now instant courant.
 */
export function resetThrottled(lastSentAt: Date | null, now: Date): boolean {
  if (!lastSentAt) return false;
  const elapsed = (now.getTime() - lastSentAt.getTime()) / 1000;
  /*
   * Une horloge en avance — la base et le serveur ne sont pas réglées au même
   * instant — rendrait l'écart négatif. On traite ce cas comme « vient de
   * partir » : mieux vaut attendre deux minutes de trop qu'ouvrir le robinet.
   */
  if (elapsed < 0) return true;
  return elapsed < RESET_THROTTLE_SECONDS;
}
