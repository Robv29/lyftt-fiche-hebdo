/**
 * Le rendez-vous de reconduction.
 *
 * ## Une seule source pour l'adresse et pour la durée
 *
 * Le mail d'invitation promet une durée, la page de réservation en affiche une
 * autre : le client le voit au premier clic, et ce qu'il en retient n'est pas
 * « cinq minutes de moins », c'est que le message a été écrit à la légère. La
 * durée vit donc **ici**, à côté de l'adresse, et le gabarit la cite au lieu de
 * l'écrire en toutes lettres.
 *
 * Si l'événement change de durée sur Cal.com, c'est cette constante qui change,
 * et le mail suit — objet compris.
 */

/**
 * L'événement « EN ROUTE POUR 2027 » de Robin, sur Cal.com.
 *
 * Vérifié le 30 décembre 2026 : la page répond, 15 minutes, Google Meet,
 * fuseau Europe/Paris.
 */
export const RENEWAL_BOOKING_URL = "https://cal.com/robin-vergnes/en-route-pour-2027";

/**
 * La durée annoncée, en toutes lettres.
 *
 * Elle doit dire **ce que dit la page de réservation**, pas ce qu'on aimerait
 * qu'elle dise.
 */
export const RENEWAL_DURATION_LABEL = "quinze minutes";
