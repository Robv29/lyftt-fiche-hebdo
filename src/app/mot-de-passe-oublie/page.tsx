import Link from "next/link";
import { redirect } from "next/navigation";
import { BrandLogo } from "@/components/BrandLogo";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/notifications/resend";
import { accessResetEmail, generateAccessLinkForExisting } from "@/lib/internal/access-recovery";
import {
  RESET_NEUTRAL_MESSAGE,
  RESET_NEUTRAL_TITLE,
  looksLikeEmail,
  normalizeEmail,
  resetThrottled,
} from "@/lib/domain/password-reset";

/**
 * « J'ai oublié mon mot de passe ».
 *
 * Hors de l'espace équipe, et sans session : c'est précisément la personne qui
 * n'arrive pas à entrer qui vient ici. Un lien à usage unique part par
 * courrier, et elle choisit son mot de passe sur nos écrans — personne d'autre
 * ne le connaît, à aucun moment.
 *
 * La réponse est la même quoi qu'il arrive : adresse connue, inconnue, compte
 * désactivé, envoi trop rapproché. Varier la réponse transformerait ce
 * formulaire en annuaire de l'agence.
 */
export default async function ForgottenPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ envoye?: string; erreur?: string }>;
}) {
  const { envoye, erreur } = await searchParams;

  async function requestReset(formData: FormData) {
    "use server";

    const email = normalizeEmail(String(formData.get("email") ?? ""));
    // Seule erreur qu'on montre : une saisie qui n'est pas une adresse. Elle ne
    // dit rien sur l'existence d'un compte.
    if (!looksLikeEmail(email)) redirect("/mot-de-passe-oublie?erreur=adresse");

    const supabase = createSupabaseAdminClient();
    const { data: profile } = await supabase
      .from("profiles")
      .select("id, full_name, email, is_active")
      .eq("email", email)
      .maybeSingle();

    // Adresse inconnue ou compte désactivé : rien ne part, et l'écran répond
    // comme si quelque chose était parti.
    if (profile?.id && profile.is_active) {
      const { data: last } = await supabase
        .from("password_reset_requests")
        .select("requested_at")
        .eq("profile_id", profile.id)
        .maybeSingle();

      const lastSentAt = last?.requested_at ? new Date(last.requested_at as string) : null;

      if (!resetThrottled(lastSentAt, new Date())) {
        const fullName = (profile.full_name as string) ?? "";
        const link = await generateAccessLinkForExisting(supabase, profile.email as string, fullName);

        if (link) {
          const outcome = await sendEmail(accessResetEmail(fullName, profile.email as string, link.url));
          /*
           * On ne note l'envoi que s'il est parti. Le noter avant ferait
           * attendre deux minutes à quelqu'un qui n'a rien reçu, pour un
           * courrier qui n'existe pas.
           */
          if (outcome.sent) {
            await supabase
              .from("password_reset_requests")
              .upsert(
                { profile_id: profile.id, requested_at: new Date().toISOString(), sent_count: 1 },
                { onConflict: "profile_id" },
              );
          }
        }
      }
    }

    redirect("/mot-de-passe-oublie?envoye=1");
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#edf3f9] px-4 py-10 sm:px-6">
      <section
        className="arrive w-full max-w-[420px] rounded-[26px] border border-white bg-white p-6 shadow-[0_28px_70px_rgba(36,76,116,.13)] sm:p-8"
        aria-labelledby="oubli-title"
      >
        <BrandLogo variant="ink" className="w-[112px]" priority />

        {envoye ? (
          <>
            <h1 id="oubli-title" className="mt-8 text-2xl font-semibold tracking-[-.03em]">
              {RESET_NEUTRAL_TITLE}
            </h1>
            <p role="status" className="mt-3 text-sm leading-relaxed text-ink-soft">
              {RESET_NEUTRAL_MESSAGE}
            </p>
            <p className="mt-3 text-sm leading-relaxed text-ink-soft">
              Le lien ne fonctionne qu’une fois. Tant qu’il n’est pas suivi, votre mot de passe actuel reste valable.
            </p>
            <Link href="/login" className="btn-primary mt-7 w-full justify-center">
              Revenir à la connexion
            </Link>
          </>
        ) : (
          <>
            <p className="mt-8 text-[11px] font-bold uppercase tracking-[.14em] text-ink-faint">Espace équipe</p>
            <h1 id="oubli-title" className="mt-1 text-2xl font-semibold tracking-[-.03em]">
              Mot de passe oublié
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-ink-soft">
              Indiquez votre adresse : un lien part par courrier, et vous choisissez un nouveau mot de passe.
            </p>

            {erreur && (
              <p
                role="alert"
                className="mt-5 rounded-xl border border-state-changes/30 bg-state-changes/5 px-4 py-3 text-sm text-state-changes-ink"
              >
                Cette adresse n’a pas la forme d’une adresse e-mail.
              </p>
            )}

            <form action={requestReset} className="mt-7 space-y-4">
              <div>
                <label className="label" htmlFor="email">
                  E-mail
                </label>
                <input id="email" name="email" type="email" required autoComplete="email" className="field" />
              </div>
              <button type="submit" className="btn-primary mt-2 w-full">
                Envoyer le lien
              </button>
            </form>

            <p className="mt-6 text-center text-xs">
              <Link href="/login" className="text-ink-soft hover:underline">
                Revenir à la connexion
              </Link>
            </p>
          </>
        )}
      </section>
    </main>
  );
}
