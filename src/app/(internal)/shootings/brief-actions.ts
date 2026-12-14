"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { BRIEF_FAMILIES, BRIEF_LIMITS } from "@/lib/domain/shooting-brief";
import { requireEditorialProfile } from "@/lib/internal/authorization";
import { resolveAccessibleShooting } from "@/lib/internal/shooting-brief-read";
import { sanitizeText } from "@/lib/security/sanitize";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * L'écriture d'un brief de shooting : **une seule action, deux portes**.
 *
 * Le brief se remplit depuis la réunion du lundi (étape 3) et depuis la fiche
 * d'un shooting ajouté en cours de semaine. Les deux écrans montent le même
 * composant et appellent cette fonction : deux actions auraient fini par ne pas
 * valider la même chose, et c'est la plus permissive qui aurait servi.
 *
 * **Tout passe par le client soumis à la RLS.** La politique de
 * `shooting_briefs` dit déjà qui écrit — les trois rôles qui produisent, dans
 * le périmètre de leurs dossiers. Le contrôle de rôle qui reste ne sert qu'à
 * répondre une phrase utile au lieu d'une erreur de base. La clé service
 * n'apparaît qu'une fois, dans `resolveAccessibleShooting`, pour lire la date
 * du tournage — table du budget, fermée à la production — et seulement **après**
 * la vérification de périmètre sous RLS.
 *
 * Aucun montant n'est lu ni écrit ici.
 */

export interface BriefActionResult {
  ok: boolean;
  message?: string;
}

/** Un thème, ou un plan coché : les mêmes bornes qu'à l'écran et qu'en base. */
const themeSchema = z.object({
  id: z.string().trim().min(1).max(40),
  title: z.string().trim().max(BRIEF_LIMITS.themeTitle),
  hook: z.string().trim().max(BRIEF_LIMITS.themeHook),
  angle: z.string().trim().max(BRIEF_LIMITS.themeAngle),
  promise: z.string().trim().max(BRIEF_LIMITS.themePromise),
  note: z.string().trim().max(BRIEF_LIMITS.themeNote),
  /*
   * La série du thème, et s'il couvre toute la série.
   *
   * Par défaut vides : un brief enregistré par une version antérieure de
   * l'écran, ou rejoué depuis un onglet resté ouvert, ne doit pas être refusé
   * pour deux champs qui n'existaient pas. Le domaine lit une série vide comme
   * la série vidéo, qui était alors la seule.
   */
  media: z.enum(["photo", "video", ""]).default(""),
  global: z.boolean().default(false),
});

/**
 * Le schéma du brief.
 *
 * Tout est facultatif, et ce n'est pas un relâchement : **le brief
 * s'enregistre à tout moment, même incomplet**. C'est la complétude — règle
 * pure, un seul endroit — qui dit ce qui manque et qui retient la clôture de la
 * réunion. Refuser l'enregistrement d'un brief à moitié rempli aurait fait
 * perdre la saisie d'une réunion de neuf heures à la première interruption.
 */
const briefSchema = z.object({
  budgetLineId: z.string().uuid(),
  family: z.enum(BRIEF_FAMILIES),
  arrivalTime: z.string().regex(/^\d{2}:\d{2}$/, "Heure d'arrivée invalide.").nullable(),
  address: z.string().trim().max(BRIEF_LIMITS.address).nullable(),
  accessNotes: z.string().trim().max(BRIEF_LIMITS.accessNotes).nullable(),
  contactName: z.string().trim().max(BRIEF_LIMITS.contactName).nullable(),
  contactPhone: z.string().trim().max(BRIEF_LIMITS.contactPhone).nullable(),
  constraints: z.string().trim().max(BRIEF_LIMITS.constraints).nullable(),
  avoid: z.string().trim().max(BRIEF_LIMITS.avoid).nullable(),
  gearNotes: z.string().trim().max(BRIEF_LIMITS.gearNotes).nullable(),
  photosExpected: z.number().int().min(0).max(BRIEF_LIMITS.photos).nullable(),
  videosExpected: z.number().int().min(0).max(BRIEF_LIMITS.videos).nullable(),
  deliveryOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date de livraison invalide.").nullable(),
  themes: z.array(themeSchema).max(
    BRIEF_LIMITS.themes,
    `Au-delà de ${BRIEF_LIMITS.themes} thèmes, ce n'est plus un brief mais un planning.`,
  ),
  notes: z.string().trim().max(BRIEF_LIMITS.notes).nullable(),
});

export type SaveShootingBriefInput = z.input<typeof briefSchema>;

/** Texte nettoyé, ou `null` : un champ vide ne se range pas comme une chaîne vide. */
function text(value: string | null, max: number): string | null {
  const cleaned = sanitizeText(value ?? "", max).trim();
  return cleaned.length > 0 ? cleaned : null;
}

export async function saveShootingBrief(input: SaveShootingBriefInput): Promise<BriefActionResult> {
  const profile = await requireEditorialProfile();
  if (!profile) return { ok: false, message: "Action réservée à l'équipe de production." };

  const parsed = briefSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0]?.message ?? "Brief invalide." };
  }
  const brief = parsed.data;

  const supabase = await createSupabaseServerClient();
  const shooting = await resolveAccessibleShooting(supabase, brief.budgetLineId);
  if (!shooting) return { ok: false, message: "Shooting introuvable ou accès refusé." };

  /*
   * Les thèmes vides sont retirés à l'enregistrement : une ligne ouverte puis
   * abandonnée ne doit pas rester dans le PDF du cadreur. Le texte est nettoyé
   * champ par champ — ce brief sort de React pour aller dans un PDF, donc les
   * caractères de contrôle et les marques de direction n'y ont rien à faire.
   *
   * **Une ligne rangée dans une série est gardée, même vide.** C'est elle qui
   * porte la réponse « un thème global » ou « un thème par photo » : il n'existe
   * aucune autre colonne où cette réponse se range. Les jeter revenait à perdre
   * la réponse dès qu'on quittait le dossier — on revenait sur la question avec
   * les deux boutons décochés et le motif « les photos n'ont pas encore de
   * thème », alors qu'on venait d'y répondre.
   */
  const themes = brief.themes
    .map((theme) => ({
      id: theme.id,
      title: sanitizeText(theme.title, BRIEF_LIMITS.themeTitle).trim(),
      hook: sanitizeText(theme.hook, BRIEF_LIMITS.themeHook).trim(),
      angle: sanitizeText(theme.angle, BRIEF_LIMITS.themeAngle).trim(),
      promise: sanitizeText(theme.promise, BRIEF_LIMITS.themePromise).trim(),
      note: sanitizeText(theme.note, BRIEF_LIMITS.themeNote).trim(),
      media: theme.media,
      global: theme.global,
    }))
    .filter((theme) => theme.title.length > 0 || theme.hook.length > 0 || theme.media !== "");

  const { error } = await supabase
    .from("shooting_briefs")
    .upsert(
      {
        budget_line_id: brief.budgetLineId,
        client_id: shooting.clientId,
        family: brief.family,
        arrival_time: brief.arrivalTime,
        address: text(brief.address, BRIEF_LIMITS.address),
        access_notes: text(brief.accessNotes, BRIEF_LIMITS.accessNotes),
        contact_name: text(brief.contactName, BRIEF_LIMITS.contactName),
        contact_phone: text(brief.contactPhone, BRIEF_LIMITS.contactPhone),
        constraints: text(brief.constraints, BRIEF_LIMITS.constraints),
        avoid: text(brief.avoid, BRIEF_LIMITS.avoid),
        gear_notes: text(brief.gearNotes, BRIEF_LIMITS.gearNotes),
        photos_expected: brief.photosExpected,
        videos_expected: brief.videosExpected,
        delivery_on: brief.deliveryOn,
        themes,
        notes: text(brief.notes, BRIEF_LIMITS.notes),
        updated_by: profile.id,
      },
      { onConflict: "budget_line_id" },
    );

  if (error) return { ok: false, message: `Brief non enregistré : ${error.message}` };

  revalidatePath(`/shootings/${brief.budgetLineId}`);
  revalidatePath("/shootings");
  /*
   * La réunion du lundi affiche l'état du brief et s'en sert pour refuser la
   * clôture : elle doit se relire après chaque enregistrement, sans quoi
   * l'animateur verrait un blocage déjà levé.
   */
  revalidatePath("/reunion");

  return { ok: true, message: "Brief enregistré." };
}
