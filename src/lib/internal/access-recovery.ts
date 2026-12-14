import "server-only";

import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/supabase/env";

/**
 * Remettre un accès : le jeton, l'adresse de nos écrans, et le courrier.
 *
 * Trois chemins mènent ici — l'invitation d'un nouveau membre, le bouton
 * « Renvoyer un accès » de l'écran Équipe, et le formulaire public
 * « mot de passe oublié ». Ils posent exactement le même geste : un jeton à
 * usage unique, une adresse chez nous, un courrier de notre expéditeur. Écrit
 * une fois ici, pour qu'un des trois ne diverge pas en silence.
 */

export type AccessLinkType = "invite" | "recovery";

export interface AccessLink {
  url: string;
  userId: string;
}

/**
 * Fabrique le lien à usage unique.
 *
 * On garde le jeton et on reconstruit l'adresse : le lien fourni par Supabase
 * passe par son propre point de vérification, qui renvoie les jetons dans le
 * fragment de l'URL — invisible côté serveur. Notre route les reçoit en clair
 * et ouvre la session elle-même.
 */
export async function generateAccessLink(
  supabase: ReturnType<typeof createSupabaseAdminClient>,
  type: AccessLinkType,
  email: string,
  fullName?: string,
): Promise<AccessLink | null> {
  const { data, error } = await supabase.auth.admin.generateLink(
    type === "invite"
      ? { type, email, options: { data: { full_name: fullName ?? "" } } }
      : { type, email },
  );

  const token = data?.properties?.hashed_token;
  const userId = data?.user?.id;
  if (error || !token || !userId) return null;

  const url = new URL("/invitation", env.appUrl);
  url.searchParams.set("token_hash", token);
  url.searchParams.set("type", type);
  return { url: url.toString(), userId };
}

/**
 * Le lien d'un compte qui existe déjà.
 *
 * « recovery » d'abord : c'est le geste juste sur un compte ouvert. S'il
 * échoue — compte connu du profil mais pas de l'authentification, ce qui
 * arrive après une reprise de données —, « invite » le crée au passage plutôt
 * que de laisser la personne devant une porte close.
 */
export async function generateAccessLinkForExisting(
  supabase: ReturnType<typeof createSupabaseAdminClient>,
  email: string,
  fullName?: string,
): Promise<AccessLink | null> {
  return (await generateAccessLink(supabase, "recovery", email, fullName))
    ?? (await generateAccessLink(supabase, "invite", email, fullName));
}

/** Le courrier d'une première ouverture de compte. */
export function invitationEmail(fullName: string, email: string, link: string) {
  return accessEmail({
    email,
    subject: "Votre accès à l'espace équipe LYFTT",
    intro: `Bonjour ${fullName}, votre accès à l'espace équipe LYFTT est prêt.`,
    consigne: "Choisissez votre mot de passe en suivant ce lien. Il ne fonctionne qu'une fois.",
    bouton: "Choisir mon mot de passe",
    link,
  });
}

/**
 * Le courrier d'une remise d'accès.
 *
 * Le texte ne dit pas « vous avez oublié votre mot de passe » : l'envoi peut
 * aussi venir d'un administrateur, et surtout la demande peut ne pas venir de
 * la personne. La dernière ligne lui dit quoi faire dans ce cas — ignorer, et
 * son mot de passe actuel continue de fonctionner.
 */
export function accessResetEmail(fullName: string, email: string, link: string) {
  return accessEmail({
    email,
    subject: "Reprendre la main sur votre accès LYFTT",
    intro: `Bonjour ${fullName}, voici de quoi choisir un nouveau mot de passe.`,
    consigne: "Ce lien ne fonctionne qu'une fois. Tant qu'il n'est pas suivi, votre mot de passe actuel reste valable.",
    bouton: "Choisir un nouveau mot de passe",
    link,
  });
}

function accessEmail(parts: {
  email: string;
  subject: string;
  intro: string;
  consigne: string;
  bouton: string;
  link: string;
}) {
  const { email, subject, intro, consigne, bouton, link } = parts;
  const pied = "Si vous n'avez rien demandé, ignorez ce message : rien ne change tant que le lien n'est pas suivi.";

  return {
    to: [email],
    subject,
    text: `${intro}\n\n${consigne}\n\n${link}\n\n${pied}`,
    html: `<p>${intro}</p><p>${consigne}</p><p><a href="${link}">${bouton}</a></p>`
      + `<p style="color:#667085;font-size:13px">${pied}</p>`,
  };
}
