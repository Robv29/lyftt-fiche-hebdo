"use server";

import { revalidatePath } from "next/cache";
import { clientFormula } from "@/lib/domain/client-formula";
import { ANNOUNCED_RHYTHM_MAX } from "@/lib/domain/client-dossier";
import { z } from "zod";
import { createSupabaseServerClient, getCurrentProfile } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { sanitizeText } from "@/lib/security/sanitize";
import { SOCIAL_NETWORKS } from "@/lib/domain/types";
import {
  buildClientHashtagLibrary,
  hashtagsForClientType,
  LYFTT_CLIENT_TYPE_IDS,
  normalizeHashtag,
} from "@/lib/domain/hashtags";
import { removeClientLogo, uploadClientLogo } from "@/lib/media/client-logo";
import { rescheduleClientDrafts } from "@/lib/planning/reschedule";
import { syncClientLocation } from "@/lib/geo/client-location";
import {
  syncManagementMonths,
} from "@/lib/budget/management-months";
import { normalizeWeekdays } from "@/lib/domain/planning";
import {
  SHOOTING_PLAN_SERVICES,
  parseShootingPlan,
  type ShootingPlan,
  parseCustomMonthly,
  type CustomMonthlyService,
  parseBaseFee,
  plannedShootingDates,
  shootingForfaitLineRow,
} from "@/lib/domain/budget";
import { todayInParis } from "@/lib/domain/client-lifecycle";

export interface ClientActionResult {
  ok: boolean;
  message?: string;
  clientId?: string;
  /**
   * Erreurs rattachées à leur champ, pour les signaler sur place plutôt que
   * de renvoyer un message unique en haut du formulaire.
   */
  fieldErrors?: Record<string, string>;
}

/**
 * Première erreur par champ, indexée par son chemin complet
 * (« contacts.1.email », « customHashtags.3 ») pour viser le bon champ
 * jusque dans les listes répétées.
 */
function fieldErrorsFrom(error: z.ZodError): Record<string, string> {
  const result: Record<string, string> = {};
  for (const issue of error.issues) {
    const field = issue.path.length > 0 ? issue.path.join(".") : "_";
    if (!(field in result)) result[field] = issue.message;
  }
  return result;
}

const EDITORIAL_ROLES = ["super_admin", "production_manager", "community_manager"];

async function requireEditorial() {
  const profile = await getCurrentProfile();
  if (!profile || !EDITORIAL_ROLES.includes(profile.role)) return null;
  return profile;
}

const clientSchema = z.object({
  name: z.string().trim().min(2, "Le nom du client est requis.").max(120, "Nom de client trop long (120 caractères maximum)."),
  contacts: z.array(z.object({
    firstName: z.string().trim().min(1, "Le prénom du contact est requis."),
    lastName: z.string().trim().min(1, "Le nom du contact est requis."),
    phone: z.string().trim().min(8, "Le téléphone du contact est requis.").max(30, "Téléphone trop long (30 caractères maximum)."),
    email: z.string().trim().email("E-mail invalide."),
  })).min(1, "Au moins un contact est requis."),
  activity: z.string().trim().min(2, "L’activité est requise.").max(120, "Activité trop longue (120 caractères maximum)."),
  /*
   * Facultatif : beaucoup de commerces n'ont qu'une page Instagram, et refuser
   * la création pour un site qui n'existe pas bloquait l'ouverture du dossier.
   * Saisi, il reste vérifié — la même règle que la modification de la fiche.
   */
  website: z.string().trim().url("L’adresse du site internet est invalide.").optional().or(z.literal("")),
  city: z.string().trim().min(2, "La ville est requise.").max(100, "Ville trop longue (100 caractères maximum)."),
  postalCode: z.string().regex(/^\d{5}$/, "Le code postal doit contenir 5 chiffres."),
  audience: z.string().trim().min(3, "La clientèle cible est requise.").max(300, "Clientèle cible trop longue (300 caractères maximum)."),
  brandTone: z.enum(["chaleureux", "premium", "expert", "dynamique", "institutionnel"]),
  keywords: z.string().trim().min(3, "Ajoutez au moins un mot-clé.").max(1000, "Mots-clés trop longs : 1000 caractères maximum."),
  clientType: z.enum(LYFTT_CLIENT_TYPE_IDS),
  customHashtags: z.array(z.string().trim().min(2, "Les 5 hashtags client sont obligatoires.").max(60, "Hashtag trop long (60 caractères maximum).")).length(5),
  networks: z.array(z.enum(SOCIAL_NETWORKS as unknown as [string, ...string[]])).min(1,
    "Sélectionnez au moins un réseau."),
  deadlineWeekday: z.coerce.number().int().min(1).max(7),
  deadlineTime: z.string().regex(/^\d{2}:\d{2}$/, "Heure invalide."),
  approvalPolicy: z.enum(["explicit_required", "tacit_allowed"]),
  tacitNotice: z.string().trim().max(500, "Mention contractuelle trop longue (500 caractères maximum).").optional(),
  whatsappGroup: z.string().trim().min(2, "Le nom du groupe WhatsApp est requis.").max(120, "Nom de groupe trop long (120 caractères maximum)."),
  communityManagerId: z.string().uuid("Sélectionnez un community manager."),
  publicationWeekdays: z.array(z.coerce.number().int().min(1).max(7))
    .min(1, "Choisissez au moins un jour de publication."),
  photoPerMonth: z.coerce.number().int().min(0).max(31),
  videoPerMonth: z.coerce.number().int().min(0).max(31),
  storyPerMonth: z.coerce.number().int().min(0).max(31),
  visualPerMonth: z.coerce.number().int().min(0).max(31),
  postSignature: z.string().trim().max(300, "Signature trop longue (300 caractères maximum).").optional(),
  /*
   * Forfait shooting vendu dans la formule : une prestation du catalogue et sa
   * périodicité. Les deux vont ensemble — un shooting sans rythme ne peut être
   * ni lissé sur les factures ni programmé.
   */
  shootingService: z.enum(["", ...SHOOTING_PLAN_SERVICES]).default(""),
  shootingEveryMonths: z.coerce.number()
    .int("Indiquez un nombre entier de mois.")
    .min(1, "Le shooting revient au minimum chaque mois.")
    .max(24, "Périodicité trop longue (24 mois maximum).")
    .optional(),
  /*
   * Prestation sur mesure vendue dans la formule mensuelle : ce qui est négocié
   * hors carte — un post LinkedIn une semaine sur deux, une newsletter. Le nom
   * et le prix vont ensemble, comme le shooting et sa périodicité.
   */
  customServiceLabel: z.string().trim().max(120, "Description trop longue (120 caractères maximum).").optional(),
  customServicePriceEuros: z.coerce.number()
    .min(0, "Le prix ne peut pas être négatif.")
    .max(100_000, "Prix trop élevé.")
    .optional(),
  /*
   * Forfait de base négocié. Il vaut 50 € pour tout le monde ; certains
   * comptes ont obtenu autre chose, et cela se saisit plutôt que de se
   * déduire du rythme — une demi-base ne se calcule pas, elle se décide.
   * Vide = tarif courant.
   */
  baseFeeEuros: z.coerce.number()
    .min(0, "Le forfait de base ne peut pas être négatif.")
    .max(10_000, "Forfait de base trop élevé.")
    .optional(),
}).superRefine((input, context) => {
  if (input.shootingService && !input.shootingEveryMonths) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["shootingEveryMonths"],
      message: "Indiquez tous les combien de mois ce shooting est vendu.",
    });
  }
  // Un nom sans prix ne facture rien ; un prix sans nom serait illisible sur
  // l'addition du client. L'un sans l'autre est toujours une saisie inachevée.
  if (input.customServiceLabel && !input.customServicePriceEuros) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["customServicePriceEuros"],
      message: "Indiquez le prix mensuel de cette prestation.",
    });
  }
  if (!input.customServiceLabel && input.customServicePriceEuros) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["customServiceLabel"],
      message: "Nommez la prestation pour qu'elle soit lisible sur l'addition.",
    });
  }
});

/** Prestation sur mesure telle qu'elle sera stockée dans les réglages. */
function customMonthlyFromInput(input: z.infer<typeof clientSchema>): CustomMonthlyService | null {
  if (!input.customServiceLabel || !input.customServicePriceEuros) return null;
  return parseCustomMonthly({
    label: sanitizeText(input.customServiceLabel, 120),
    priceCents: Math.round(input.customServicePriceEuros * 100),
  });
}

/** Forfait shooting tel qu'il sera stocké dans les réglages du client. */
function shootingPlanFromInput(input: z.infer<typeof clientSchema>): ShootingPlan | null {
  if (!input.shootingService) return null;
  return parseShootingPlan({
    serviceKey: input.shootingService,
    everyMonths: input.shootingEveryMonths,
  });
}

/**
 * Réglages du client tels qu'ils sont stockés dans `notes`.
 *
 * Une seule construction pour la création et la modification : les deux blocs
 * étaient recopiés, et un réglage ajouté d'un côté manquait de l'autre. C'est
 * arrivé avec la prestation sur mesure — enregistrée à la création, perdue à
 * chaque modification.
 *
 * La modification conserve le profil de marque existant, d'où le paramètre :
 * elle enrichit ce qui est là plutôt que de le remplacer.
 */
function clientSettings(
  input: z.infer<typeof clientSchema>,
  hashtags: { baseHashtags: string[]; customHashtags: string[]; recommendedHashtags: string[] },
  existingBrandProfile: Record<string, unknown> = {},
) {
  return {
    defaultNetworks: input.networks,
    brandProfile: {
      ...existingBrandProfile,
      clientType: input.clientType,
      activity: sanitizeText(input.activity, 120),
      website: input.website ?? "",
      city: sanitizeText(input.city, 100),
      postalCode: input.postalCode,
      audience: sanitizeText(input.audience, 300),
      tone: input.brandTone,
      keywords: sanitizeText(input.keywords, 1000),
    },
    baseHashtags: hashtags.baseHashtags,
    customHashtags: hashtags.customHashtags,
    recommendedHashtags: hashtags.recommendedHashtags,
    publicationWeekdays: normalizeWeekdays(input.publicationWeekdays),
    monthlyCadence: {
      photo: input.photoPerMonth,
      video: input.videoPerMonth,
      story: input.storyPerMonth,
      visual: input.visualPerMonth,
    },
    shootingPlan: shootingPlanFromInput(input),
    customMonthlyService: customMonthlyFromInput(input),
    /*
     * `null` quand rien n'est saisi : c'est le tarif courant qui s'applique,
     * et l'absence se distingue ainsi d'un forfait volontairement mis à zéro.
     */
    baseMonthlyFeeCents: input.baseFeeEuros === undefined
      ? null
      : parseBaseFee(Math.round(input.baseFeeEuros * 100)),
  };
}

function clientFormValues(formData: FormData) {
  return {
    name: formData.get("name"),
    contacts: formData.getAll("contactFirstName").map((firstName, index) => ({
      firstName,
      lastName: formData.getAll("contactLastName")[index],
      phone: formData.getAll("contactPhone")[index],
      email: formData.getAll("contactEmail")[index],
    })),
    activity: formData.get("activity"),
    website: normalizeWebsite(formData.get("website")),
    city: formData.get("city"),
    postalCode: formData.get("postalCode"),
    audience: formData.get("audience"),
    brandTone: formData.get("brandTone"),
    keywords: formData.get("keywords"),
    clientType: formData.get("clientType"),
    customHashtags: Array.from({ length: 5 }, (_, index) => formData.get(`customHashtag${index + 1}`)),
    networks: formData.getAll("networks").map(String),
    deadlineWeekday: formData.get("deadlineWeekday"),
    deadlineTime: formData.get("deadlineTime"),
    approvalPolicy: formData.get("approvalPolicy"),
    tacitNotice: formData.get("tacitNotice") ?? undefined,
    whatsappGroup: formData.get("whatsappGroup") ?? undefined,
    communityManagerId: formData.get("communityManagerId") ?? undefined,
    publicationWeekdays: formData.getAll("publicationWeekdays").map(Number),
    photoPerMonth: formData.get("photoPerMonth"),
    videoPerMonth: formData.get("videoPerMonth"),
    storyPerMonth: formData.get("storyPerMonth"),
    visualPerMonth: formData.get("visualPerMonth"),
    postSignature: formData.get("postSignature") ?? undefined,
    shootingService: formData.get("shootingService") ?? "",
    // Champ laissé vide quand aucun shooting n'est vendu : pas de valeur, pas d'erreur.
    shootingEveryMonths: formData.get("shootingEveryMonths") || undefined,
    customServiceLabel: formData.get("customServiceLabel") ?? undefined,
    customServicePriceEuros: formData.get("customServicePriceEuros") || undefined,
    baseFeeEuros: formData.get("baseFeeEuros") || undefined,
  };
}

/** Accepte aussi « exemple.fr » : l'interface complète le protocole attendu. */
function normalizeWebsite(value: FormDataEntryValue | null): string {
  const website = String(value ?? "").trim();
  if (!website || /^[a-z][a-z0-9+.-]*:\/\//i.test(website)) return website;
  return `https://${website}`;
}

function prepareHashtags(input: z.infer<typeof clientSchema>): {
  baseHashtags: string[];
  customHashtags: string[];
  recommendedHashtags: string[];
} | null {
  const baseHashtags = hashtagsForClientType(input.clientType);
  const customHashtags = input.customHashtags.map(normalizeHashtag);
  const baseHashtagKeys = new Set(baseHashtags.map((hashtag) => hashtag.toLocaleLowerCase("fr")));
  const customHashtagKeys = customHashtags.map((hashtag) => hashtag.toLocaleLowerCase("fr"));
  const valid = customHashtagKeys.every((key, index) =>
    Boolean(key) && !baseHashtagKeys.has(key) && customHashtagKeys.indexOf(key) === index,
  );
  if (!valid) return null;
  return {
    baseHashtags,
    customHashtags,
    recommendedHashtags: buildClientHashtagLibrary(input.clientType, customHashtags),
  };
}

/** Identifiant lisible et unique, dérivé du nom. */
function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "client";
}

/*
 * Prestation ponctuelle : ce qu'il faut, et rien de ce qui ne sert qu'à la
 * gestion. Pas de hashtags, de réseaux, de groupe WhatsApp, de jours de
 * publication, d'échéance de validation ni de rythme — tout cela alimente les
 * fiches hebdomadaires, qu'un one-shot n'aura jamais.
 *
 * Schéma séparé plutôt que champs rendus facultatifs dans celui de la gestion :
 * le chemin de la gestion reste ainsi identique à l'octet près, et un client en
 * gestion ne peut pas se retrouver créé à moitié parce qu'une case serait
 * devenue facultative.
 */
const oneShotSchema = z.object({
  name: z.string().trim().min(2, "Le nom du client est requis.").max(120, "Nom de client trop long (120 caractères maximum)."),
  contacts: z.array(z.object({
    firstName: z.string().trim().min(1, "Le prénom du contact est requis."),
    lastName: z.string().trim().min(1, "Le nom du contact est requis."),
    phone: z.string().trim().min(8, "Le téléphone du contact est requis.").max(30, "Téléphone trop long (30 caractères maximum)."),
    email: z.string().trim().email("E-mail invalide."),
  })).min(1, "Au moins un contact est requis."),
  activity: z.string().trim().min(2, "L’activité est requise.").max(120, "Activité trop longue (120 caractères maximum)."),
  // Facultatif : un client venu pour un seul shooting n'a pas toujours de site.
  website: z.string().trim().url("L’adresse du site internet est invalide.").optional().or(z.literal("")),
  // La commune place le client sur la carte des implantations.
  city: z.string().trim().min(2, "La ville est requise.").max(100, "Ville trop longue (100 caractères maximum)."),
  postalCode: z.string().regex(/^\d{5}$/, "Le code postal doit contenir 5 chiffres."),
  clientType: z.enum(LYFTT_CLIENT_TYPE_IDS),
  prestation: z.string().trim().min(3, "Décrivez la prestation vendue.").max(300, "Description trop longue (300 caractères maximum)."),
});

export async function createOneShotClient(formData: FormData): Promise<ClientActionResult> {
  const profile = await requireEditorial();
  if (!profile) return { ok: false, message: "Action non autorisée." };

  const contacts = clientFormValues(formData).contacts;
  const parsed = oneShotSchema.safeParse({
    name: formData.get("name"),
    contacts,
    activity: formData.get("activity"),
    // Même normalisation que la gestion : « monsite.fr » devient une adresse valide.
    website: normalizeWebsite(formData.get("website")) ?? "",
    city: formData.get("city"),
    postalCode: formData.get("postalCode"),
    clientType: formData.get("clientType"),
    prestation: formData.get("prestation"),
  });
  if (!parsed.success) {
    return {
      ok: false,
      message: parsed.error.issues[0]?.message ?? "Formulaire invalide.",
      fieldErrors: fieldErrorsFrom(parsed.error),
    };
  }
  const input = parsed.data;
  const admin = createSupabaseAdminClient();

  let slug = slugify(input.name);
  const { data: taken, error: slugError } = await admin.from("clients").select("id").eq("slug", slug).maybeSingle();
  if (slugError) return { ok: false, message: `Création impossible : ${slugError.message}` };
  if (taken) slug = `${slug}-${Date.now().toString(36).slice(-4)}`;

  /*
   * Aucun réglage de gestion n'est écrit : pas de rythme, pas de forfait.
   * Seul le profil utile ailleurs est conservé — l'activité et la commune
   * pour la carte, le secteur pour ses filtres, et la prestation vendue.
   */
  const { data: client, error } = await admin
    .from("clients")
    .insert({
      name: sanitizeText(input.name, 120),
      slug,
      client_kind: "ponctuel",
      notes: JSON.stringify({
        brandProfile: {
          clientType: input.clientType,
          activity: sanitizeText(input.activity, 120),
          website: input.website || "",
          city: sanitizeText(input.city, 100),
          postalCode: input.postalCode,
        },
        prestationPonctuelle: sanitizeText(input.prestation, 300),
      }),
    })
    .select("id")
    .single();
  if (error || !client) return { ok: false, message: `Client non créé : ${error?.message ?? "erreur"}` };

  // Le logo est facultatif pour un one-shot : on le prend s'il est fourni.
  const logo = await uploadClientLogo(client.id, formData.get("logo"), false);
  if (logo.error) {
    await admin.from("clients").delete().eq("id", client.id);
    return { ok: false, message: logo.error };
  }
  if (logo.path) {
    await admin.from("clients").update({ logo_url: logo.path }).eq("id", client.id);
  }

  const { error: contactError } = await admin.from("client_contacts").insert(
    input.contacts.map((contact) => ({
      client_id: client.id,
      first_name: sanitizeText(contact.firstName, 80),
      last_name: sanitizeText(contact.lastName, 80),
      phone: contact.phone || null,
      email: contact.email || null,
      is_primary: true,
      // Aucun planning n'est envoyé à un client ponctuel.
      receives_planning: false,
    })),
  );
  if (contactError) {
    if (logo.path) await removeClientLogo(logo.path);
    await admin.from("clients").delete().eq("id", client.id);
    return { ok: false, message: `Contact non enregistré : ${contactError.message}` };
  }

  /*
   * La personne qui crée le client en devient le référent : sans rattachement,
   * seule la direction le verrait, et le commercial qui a vendu la prestation
   * perdrait la trace de son propre client.
   */
  const { error: assignmentError } = await admin.from("client_assignments").insert({
    client_id: client.id,
    profile_id: profile.id,
    role: "community_manager",
  });
  if (assignmentError) {
    if (logo.path) await removeClientLogo(logo.path);
    await admin.from("clients").delete().eq("id", client.id);
    return { ok: false, message: `Référent non enregistré : ${assignmentError.message}` };
  }

  await syncClientLocation(admin, client.id, input.city, input.postalCode);

  const transmissionId = z.string().uuid().safeParse(formData.get("transmissionId"));
  if (transmissionId.success) {
    const { error: transmissionError } = await admin
      .from("client_transmissions")
      .update({ client_id: client.id, statut: "traite" })
      .eq("id", transmissionId.data);
    if (transmissionError) console.error("[clients] fiche transmise non rattachée", transmissionError.message);
    else revalidatePath("/transmission");
  }

  revalidatePath("/clients");
  revalidatePath("/implantations");
  return {
    ok: true,
    message: `${input.name} a été créé en prestation ponctuelle. Ajoutez la prestation vendue dans son budget.`,
    clientId: client.id,
  };
}

/**
 * L'ajout express de la réunion : **le nom, et le rythme annoncé**.
 *
 * Le propriétaire l'a posé ainsi — « ça permet de l'ajouter rapidement avec les
 * informations, on va dire, les plus basiques, juste le nom de client, le
 * rythme à la limite, c'est tout ». Un onboarding de vingt champs au milieu
 * d'une réunion ne se remplit pas : il se reporte, et le client disparaît.
 *
 * Ce que ce mode **relâche** par rapport à l'onboarding complet, et qui
 * reviendra donc dans la liste de ce qui manque à la fiche : le logo, les
 * contacts, l'activité, la ville et le code postal, la typologie, la clientèle
 * cible, le ton, les mots-clés, les 5 hashtags, les réseaux, les jours de
 * publication, le rythme vendu par média, le groupe WhatsApp et le community
 * manager référent.
 *
 * Le rythme annoncé est rangé **à part** du rythme vendu (`monthlyCadence`) :
 * personne n'a encore dit comment ces publications se répartissent entre
 * photos, vidéos, stories et visuels, et le répartir au jugé aurait nourri les
 * fiches hebdomadaires et les quantités du brief d'un chiffre que personne n'a
 * vendu. Le brief d'un tournage dira donc honnêtement qu'il ne connaît pas le
 * rythme de ce client — ce qui est exactement vrai.
 */
const sketchSchema = z.object({
  name: z.string().trim()
    .min(2, "Le nom du client est requis.")
    .max(120, "Nom de client trop long (120 caractères maximum)."),
  announcedMonthlyPublications: z.coerce.number()
    .int("Indiquez un nombre entier de publications par mois.")
    .min(1, "Indiquez au moins une publication par mois.")
    .max(ANNOUNCED_RHYTHM_MAX, "Rythme trop élevé : vérifiez la saisie."),
});

/** Un slug libre pour ce nom. Un slug déjà pris est suffixé, pas refusé. */
async function reserveSlug(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  name: string,
): Promise<{ slug: string } | { error: string }> {
  const slug = slugify(name);
  const { data: taken, error } = await admin.from("clients").select("id").eq("slug", slug).maybeSingle();
  if (error) return { error: error.message };
  return { slug: taken ? `${slug}-${Date.now().toString(36).slice(-4)}` : slug };
}

async function createClientSketch(formData: FormData): Promise<ClientActionResult> {
  const parsed = sketchSchema.safeParse({
    name: formData.get("name"),
    announcedMonthlyPublications: formData.get("announcedMonthlyPublications"),
  });
  if (!parsed.success) {
    return {
      ok: false,
      message: parsed.error.issues[0]?.message ?? "Formulaire invalide.",
      fieldErrors: fieldErrorsFrom(parsed.error),
    };
  }

  const admin = createSupabaseAdminClient();
  const reserved = await reserveSlug(admin, parsed.data.name);
  if ("error" in reserved) return { ok: false, message: `Création impossible : ${reserved.error}` };

  const { data: client, error } = await admin
    .from("clients")
    .insert({
      name: sanitizeText(parsed.data.name, 120),
      slug: reserved.slug,
      notes: JSON.stringify({ announcedMonthlyPublications: parsed.data.announcedMonthlyPublications }),
    })
    .select("id")
    .single();

  if (error || !client) {
    return { ok: false, message: `Client non créé : ${error?.message ?? "erreur"}` };
  }

  revalidatePath("/clients");
  revalidatePath("/reunion");
  revalidatePath("/");
  return {
    ok: true,
    message: `${parsed.data.name} est ajouté. Sa fiche reste à compléter : elle est signalée dans Clients.`,
    clientId: client.id,
  };
}

export async function createClient(formData: FormData): Promise<ClientActionResult> {
  const profile = await requireEditorial();
  if (!profile) return { ok: false, message: "Action non autorisée." };

  /*
   * Deux formes de création, **une seule action**. Le mode est une donnée du
   * formulaire, pas une seconde action jumelle : deux actions auraient fini par
   * diverger — l'une assainissant le nom, l'autre non, l'une suffixant le slug,
   * l'autre tombant sur un conflit en réunion.
   */
  if (formData.get("mode") === "esquisse") {
    return createClientSketch(formData);
  }

  const parsed = clientSchema.safeParse(clientFormValues(formData));

  if (!parsed.success) {
    return {
      ok: false,
      message: parsed.error.issues[0]?.message ?? "Formulaire invalide.",
      fieldErrors: fieldErrorsFrom(parsed.error),
    };
  }

  const input = parsed.data;
  const hashtags = prepareHashtags(input);
  if (!hashtags) {
    return { ok: false, message: "Les 5 hashtags client doivent être différents entre eux et des hashtags métier." };
  }

  const admin = createSupabaseAdminClient();

  /*
   * Dates de shooting calées dès la création. Vérifiées avant toute écriture :
   * refusées après coup, elles laisseraient un client à moitié créé.
   */
  const shootingPlan = shootingPlanFromInput(input);
  const shootingDates = plannedShootingDates(formData.getAll("shootingDates"), {
    plan: shootingPlan,
    today: todayInParis(),
  });
  if (!shootingDates.ok) {
    return {
      ok: false,
      message: shootingDates.message,
      fieldErrors: { shootingDates: shootingDates.message },
    };
  }

  const notes = JSON.stringify(clientSettings(input, hashtags));

  const reserved = await reserveSlug(admin, input.name);
  if ("error" in reserved) {
    return { ok: false, message: `Création impossible : ${reserved.error}` };
  }
  const slug = reserved.slug;

  const { data: client, error } = await admin
    .from("clients")
    .insert({
      name: sanitizeText(input.name, 120),
      slug,
      validation_deadline_weekday: input.deadlineWeekday,
      validation_deadline_time: input.deadlineTime,
      approval_policy: input.approvalPolicy,
      // La mention n'a de sens que si la validation tacite est activée (§16).
      tacit_approval_notice:
        input.approvalPolicy === "tacit_allowed" && input.tacitNotice
          ? sanitizeText(input.tacitNotice, 500)
          : null,
      whatsapp_group_name: sanitizeText(input.whatsappGroup, 120),
      post_signature: input.postSignature ? sanitizeText(input.postSignature, 300) : null,
      // Enregistrer le profil éditorial dès la création évite un client vide si
      // une requête suivante est interrompue.
      notes,
    })
    .select("id")
    .single();

  if (error || !client) {
    return { ok: false, message: `Client non créé : ${error?.message ?? "erreur"}` };
  }

  const logo = await uploadClientLogo(client.id, formData.get("logo"), true);
  if (!logo.path) {
    await admin.from("clients").delete().eq("id", client.id);
    return { ok: false, message: logo.error ?? "Le logo du client est requis." };
  }

  const { error: logoError } = await admin
    .from("clients")
    .update({ logo_url: logo.path })
    .eq("id", client.id);
  if (logoError) {
    await removeClientLogo(logo.path);
    await admin.from("clients").delete().eq("id", client.id);
    return { ok: false, message: `Logo non enregistré : ${logoError.message}` };
  }

  // Tous les contacts saisis reçoivent le planning ; le premier fait office de
  // référent pour l'affichage et pour le prénom des messages préremplis.
  const { error: contactError } = await admin.from("client_contacts").insert(
    input.contacts.map((contact) => ({
      client_id: client.id,
      first_name: sanitizeText(contact.firstName, 80),
      last_name: sanitizeText(contact.lastName, 80),
      phone: contact.phone || null,
      email: contact.email || null,
      is_primary: true,
      receives_planning: true,
    })),
  );
  if (contactError) {
    await removeClientLogo(logo.path);
    await admin.from("clients").delete().eq("id", client.id);
    return { ok: false, message: `Contact non enregistré : ${contactError.message}` };
  }

  // Rattachement du community manager : c'est ce qui lui donne accès au client
  // et ce qui alimente le routage des tickets (§7).
  const managerId = input.communityManagerId;
  // Position sur la carte des implantations. Silencieux en cas d'échec.
  await syncClientLocation(admin, client.id, input.city, input.postalCode);

  const { error: assignmentError } = await admin.from("client_assignments").insert({
    client_id: client.id,
    profile_id: managerId,
    role: "community_manager",
  });
  if (assignmentError) {
    await removeClientLogo(logo.path);
    await admin.from("clients").delete().eq("id", client.id);
    return { ok: false, message: `Responsable non enregistré : ${assignmentError.message}` };
  }

  /*
   * Dates de shooting calées d'avance. Un échec n'annule pas la création : le
   * client existe, et le rappel du tableau de bord reprend la main à chaque
   * échéance — alors qu'annuler obligerait à ressaisir tout l'onboarding.
   *
   * « Compris au forfait » n'est pas tranché ici : c'est une décision de la
   * direction, prise une fois chaque shooting tourné.
   */
  let shootingNotice = "";
  if (shootingPlan && shootingDates.dates.length > 0) {
    const { error: shootingError } = await admin.from("client_budget_lines").insert(
      shootingDates.dates.map((date) => shootingForfaitLineRow({
        clientId: client.id,
        plan: shootingPlan,
        performedOn: date,
        note: "Date calée à la création du client. Prestation déjà lissée sur la gestion mensuelle.",
        createdBy: profile.id,
      })),
    );
    const count = shootingDates.dates.length;
    if (shootingError) {
      console.error("[clients] dates de shooting non enregistrées", shootingError.message);
      shootingNotice = " Les dates de shooting n'ont pas pu être enregistrées : le tableau de bord rappellera de les caler.";
    } else {
      shootingNotice = ` ${count} shooting${count > 1 ? "s" : ""} calé${count > 1 ? "s" : ""}.`;
      revalidatePath("/shootings");
      revalidatePath("/");
    }
  }

  /*
   * Fiche transmise par le CRM à l'origine de cette création, s'il y en a une.
   * Le rattachement échoue en silence : le client, lui, existe bel et bien, et
   * une fiche restée « à traiter » se referme d'un clic — alors qu'annuler la
   * création obligerait à ressaisir tout l'onboarding.
   */
  const transmissionId = z.string().uuid().safeParse(formData.get("transmissionId"));
  if (transmissionId.success) {
    const { error: transmissionError } = await admin
      .from("client_transmissions")
      .update({ client_id: client.id, statut: "traite" })
      .eq("id", transmissionId.data);
    if (transmissionError) {
      console.error("[clients] fiche transmise non rattachée", transmissionError.message);
    } else {
      revalidatePath("/transmission");
    }
  }

  revalidatePath("/clients");
  // La carte gagne un point : elle doit le montrer sans qu'on ait à recharger.
  revalidatePath("/implantations");
  return { ok: true, message: `${input.name} a été créé.${shootingNotice}`, clientId: client.id };
}

export async function updateClient(formData: FormData): Promise<ClientActionResult> {
  const profile = await requireEditorial();
  if (!profile) return { ok: false, message: "Action non autorisée." };

  const clientId = z.string().uuid().safeParse(formData.get("clientId"));
  const parsed = clientSchema.safeParse(clientFormValues(formData));
  if (!clientId.success) return { ok: false, message: "Client invalide." };
  if (!parsed.success) {
    return {
      ok: false,
      message: parsed.error.issues[0]?.message ?? "Formulaire invalide.",
      fieldErrors: fieldErrorsFrom(parsed.error),
    };
  }

  const scopedClient = await createSupabaseServerClient();
  const { data: accessibleClient } = await scopedClient
    .from("clients")
    .select("id")
    .eq("id", clientId.data)
    .maybeSingle();
  if (!accessibleClient) return { ok: false, message: "Client introuvable ou accès refusé." };

  const input = parsed.data;
  const hashtags = prepareHashtags(input);
  if (!hashtags) {
    return { ok: false, message: "Les 5 hashtags client doivent être différents entre eux et des hashtags métier." };
  }

  const admin = createSupabaseAdminClient();
  const { data: current } = await admin
    .from("clients")
    .select("id, is_active, client_kind, notes, logo_url, latitude, contract_start_date, contract_end_date, pause_start_date, pause_end_date, client_contacts ( id, is_primary )")
    .eq("id", clientId.data)
    .maybeSingle();
  if (!current) return { ok: false, message: "Client introuvable." };

  const newLogo = await uploadClientLogo(clientId.data, formData.get("logo"), false);
  if (newLogo.error) return { ok: false, message: newLogo.error };
  if (!current.logo_url && !newLogo.path) {
    return { ok: false, message: "Ajoutez le logo du client avant d’enregistrer." };
  }

  let currentNotes: Record<string, unknown> = {};
  try { currentNotes = typeof current.notes === "string" ? JSON.parse(current.notes) : {}; } catch { currentNotes = {}; }
  const existingBrandProfile = typeof currentNotes.brandProfile === "object" && currentNotes.brandProfile
    ? currentNotes.brandProfile as Record<string, unknown>
    : {};

  const notes = { ...currentNotes, ...clientSettings(input, hashtags, existingBrandProfile) };

  /*
   * Les jours de publication viennent peut-être de changer : les brouillons du
   * client se recalent dessus. Fait avant l'écriture du client pour rien —
   * l'ordre importe peu, ces contenus ne dépendent pas de la fiche elle-même.
   */
  const { error: clientError } = await admin.from("clients").update({
    name: sanitizeText(input.name, 120),
    validation_deadline_weekday: input.deadlineWeekday,
    validation_deadline_time: input.deadlineTime,
    approval_policy: input.approvalPolicy,
    tacit_approval_notice: input.approvalPolicy === "tacit_allowed" && input.tacitNotice
      ? sanitizeText(input.tacitNotice, 500)
      : null,
    whatsapp_group_name: sanitizeText(input.whatsappGroup, 120),
    post_signature: input.postSignature ? sanitizeText(input.postSignature, 300) : null,
    logo_url: newLogo.path ?? current.logo_url,
    notes: JSON.stringify(notes),
  }).eq("id", clientId.data);
  if (clientError) {
    if (newLogo.path) await removeClientLogo(newLogo.path);
    return { ok: false, message: `Client non modifié : ${clientError.message}` };
  }
  if (newLogo.path) await removeClientLogo(current.logo_url);

  // La liste des contacts est remplacée par celle du formulaire : c'est le seul
  // moyen simple de gérer ajouts, modifications et retraits en une opération.
  const { error: clearError } = await admin
    .from("client_contacts")
    .delete()
    .eq("client_id", clientId.data);
  if (clearError) {
    return { ok: false, message: `Contacts non modifiés : ${clearError.message}` };
  }

  const { error: contactError } = await admin.from("client_contacts").insert(
    input.contacts.map((contact) => ({
      client_id: clientId.data,
      first_name: sanitizeText(contact.firstName, 80),
      last_name: sanitizeText(contact.lastName, 80),
      phone: contact.phone,
      email: contact.email,
      is_primary: true,
      receives_planning: true,
    })),
  );
  if (contactError) return { ok: false, message: `Contacts non modifiés : ${contactError.message}` };

  const { error: assignmentError } = await admin.from("client_assignments").upsert({
    client_id: clientId.data,
    profile_id: input.communityManagerId,
    role: "community_manager",
  }, { onConflict: "client_id,profile_id,role" });
  if (assignmentError) return { ok: false, message: `Référent non modifié : ${assignmentError.message}` };
  await admin.from("client_assignments")
    .delete()
    .eq("client_id", clientId.data)
    .eq("role", "community_manager")
    .neq("profile_id", input.communityManagerId);

  /*
   * Recalage des brouillons sur les jours de publication.
   *
   * Les dates sont posées à la création d'une fiche : sans cela, changer les
   * jours laissait les fiches déjà créées sur l'ancien rythme, et le planning
   * affichait un mardi pour un client passé au jeudi. Seuls les brouillons
   * bougent — une fiche envoyée porte des dates que le client a vues.
   */
  /*
   * La commune a peut-être changé : la carte des implantations suit. Le
   * géocodeur n'est sollicité que si la ville ou le code postal ont bougé.
   */
  await syncClientLocation(admin, clientId.data, input.city, input.postalCode, {
    city: existingBrandProfile.city,
    postalCode: existingBrandProfile.postalCode,
    located: current.latitude !== null,
  });

  /*
   * Le budget suit la formule sans attendre la nuit.
   *
   * Les mois de gestion étaient inscrits et recalés par la tâche planifiée, ou
   * à l'ouverture de l'écran budget. Changer un forfait ici laissait donc
   * l'addition à l'ancien tarif jusqu'au lendemain, sans que rien ne l'indique.
   * Les mois déjà facturés restent hors de portée, comme partout ailleurs.
   */
  await syncManagementMonths(admin, {
    id: clientId.data,
    ...clientFormula({
      client_kind: current.client_kind,
      notes: JSON.stringify(notes),
      contract_start_date: current.contract_start_date,
      contract_end_date: current.contract_end_date,
      pause_start_date: current.pause_start_date,
      pause_end_date: current.pause_end_date,
    }),
  });

  /*
   * La ligne telle qu'enregistrée : jours de publication et rythme viennent
   * des réglages tout juste écrits, et chaque semaine est jugée par la même
   * règle que le planning — fin de contrat comprise.
   */
  const resync = await rescheduleClientDrafts(admin, {
    id: clientId.data,
    is_active: current.is_active,
    client_kind: current.client_kind,
    notes: JSON.stringify(notes),
    contract_start_date: current.contract_start_date,
    contract_end_date: current.contract_end_date,
    pause_start_date: current.pause_start_date,
    pause_end_date: current.pause_end_date,
  });

  revalidatePath("/clients");
  revalidatePath(`/clients/${clientId.data}`);
  revalidatePath("/fiches");
  // Le tableau de bord porte le rappel des shootings : il suit le forfait vendu.
  revalidatePath("/");
  // Le budget affiche le nom du client : il doit suivre un renommage.
  revalidatePath("/budget");
  revalidatePath(`/budget/${clientId.data}`);
  // La commune, le nom ou le secteur ont pu changer : la carte suit.
  revalidatePath("/implantations");
  return {
    ok: true,
    // Un déplacement de dates ne doit pas se faire en silence : on dit combien.
    /*
     * Ce qui a bougé se dit : ajouter, retirer ou déplacer des publications
     * dans le dos de l'utilisateur lui ferait découvrir un planning changé
     * sans savoir pourquoi.
     */
    message: [
      "Modifications enregistrées.",
      resync.added > 0 ? `${resync.added} publication${resync.added > 1 ? "s" : ""} ajoutée${resync.added > 1 ? "s" : ""}.` : null,
      resync.removed > 0 ? `${resync.removed} vide${resync.removed > 1 ? "s" : ""} retiré${resync.removed > 1 ? "s" : ""}.` : null,
      resync.moved > 0 ? `${resync.moved} date${resync.moved > 1 ? "s" : ""} replanifiée${resync.moved > 1 ? "s" : ""}.` : null,
      resync.keptFilled > 0
        ? `${resync.keptFilled} publication${resync.keptFilled > 1 ? "s" : ""} en trop conservée${resync.keptFilled > 1 ? "s" : ""} : elle${resync.keptFilled > 1 ? "s sont déjà remplies" : " est déjà remplie"}.`
        : null,
      /*
       * Le silence sur les semaines figées se lisait comme une panne : on
       * change le rythme, la semaine en cours ne bouge pas, et rien n'explique
       * pourquoi. La fiche est partie chez le client — on le dit.
       */
      resync.lockedWeeks.length > 0
        ? `Semaine${resync.lockedWeeks.length > 1 ? "s" : ""} ${resync.lockedWeeks.join(", ")} : fiche déjà envoyée au client, le nombre de publications n'a pas été touché.`
        : null,
      /*
       * Un brouillon posé sur une semaine creuse du rythme n'est ni vidé ni
       * complété : il a pu être créé exprès. Le dire laisse l'utilisateur
       * trancher, au lieu de découvrir plus tard une publication non vendue.
       */
      resync.offWeekDrafts.length > 0
        ? `Semaine${resync.offWeekDrafts.length > 1 ? "s" : ""} ${resync.offWeekDrafts.join(", ")} : aucune publication prévue au rythme vendu, les publications du brouillon existant ont été conservées — supprimez-le si rien ne doit sortir.`
        : null,
      /*
       * Même chose hors gestion : un brouillon posé après la fin du contrat,
       * avant son début ou pendant une pause n'est pas complété d'après le
       * rythme — ce serait réclamer une publication que le contrat ne couvre
       * pas.
       */
      resync.offContractDrafts.length > 0
        ? `Semaine${resync.offContractDrafts.length > 1 ? "s" : ""} ${resync.offContractDrafts.join(", ")} : hors période de gestion, le brouillon existant n'a pas été complété — supprimez-le si rien ne doit sortir.`
        : null,
    ].filter(Boolean).join(" "),
    clientId: clientId.data,
  };
}

export async function setClientActive(
  clientId: string,
  isActive: boolean,
): Promise<ClientActionResult> {
  const profile = await requireEditorial();
  if (!profile) return { ok: false, message: "Action non autorisée." };

  /*
   * L'écriture passe par le client soumis à RLS, dont la politique réserve les
   * modifications de la table `clients` à l'encadrement. Un community manager
   * a le rôle éditorial exigé ci-dessus, mais pas ce droit-là : sa requête ne
   * touchait aucune ligne — et PostgREST ne lève pas d'erreur pour autant. Le
   * client n'était pas archivé, et l'écran affichait « Client archivé ».
   *
   * On lit donc ce qui a réellement changé. Rien de modifié vaut refus.
   */
  const supabase = await createSupabaseServerClient();
  const { data: changed, error } = await supabase
    .from("clients")
    .update({ is_active: isActive })
    .eq("id", clientId)
    .select("id");

  if (error) return { ok: false, message: error.message };
  if (!changed || changed.length === 0) {
    return {
      ok: false,
      message: "Archivage réservé à la direction et au responsable de production.",
    };
  }

  revalidatePath("/clients");
  // Archiver retire le client de la carte ; le réactiver l'y remet.
  revalidatePath("/implantations");
  return { ok: true, message: isActive ? "Client réactivé." : "Client archivé." };
}

const lifecycleSchema = z.object({
  clientId: z.string().uuid(),
  contractStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  contractEndDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  pauseStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  pauseEndDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
});

/**
 * Fin de gestion et pause.
 *
 * Réservé à l'encadrement : ce sont des décisions contractuelles, pas
 * éditoriales. Les dates ne sont pas recopiées dans un indicateur d'état —
 * celui-ci est recalculé à chaque lecture par `clientLifecycle`, ce qui évite
 * toute dérive si une date change ou si une tâche planifiée ne tourne pas.
 */
export async function updateClientLifecycle(formData: FormData): Promise<ClientActionResult> {
  const profile = await getCurrentProfile();
  if (!profile || !["super_admin", "production_manager"].includes(profile.role)) {
    return { ok: false, message: "Seul un administrateur peut modifier la gestion d'un client." };
  }

  const readDate = (name: string) => {
    const value = formData.get(name);
    return typeof value === "string" && value.trim() !== "" ? value : null;
  };

  const parsed = lifecycleSchema.safeParse({
    clientId: formData.get("clientId"),
    contractStartDate: readDate("contractStartDate"),
    contractEndDate: readDate("contractEndDate"),
    pauseStartDate: readDate("pauseStartDate"),
    pauseEndDate: readDate("pauseEndDate"),
  });
  if (!parsed.success) return { ok: false, message: "Dates invalides." };

  const input = parsed.data;
  if (input.pauseEndDate && input.pauseStartDate && input.pauseEndDate < input.pauseStartDate) {
    return { ok: false, message: "La fin de pause précède son début." };
  }
  if (input.pauseEndDate && !input.pauseStartDate) {
    return { ok: false, message: "Indiquez la date de début de pause." };
  }
  if (input.contractStartDate && input.contractEndDate
    && input.contractEndDate < input.contractStartDate) {
    return { ok: false, message: "La fin de gestion précède son début." };
  }

  const scoped = await createSupabaseServerClient();
  const { data: accessible } = await scoped
    .from("clients")
    .select("id")
    .eq("id", input.clientId)
    .maybeSingle();
  if (!accessible) return { ok: false, message: "Client introuvable ou accès refusé." };

  const { error } = await createSupabaseAdminClient()
    .from("clients")
    .update({
      contract_start_date: input.contractStartDate,
      contract_end_date: input.contractEndDate,
      pause_start_date: input.pauseStartDate,
      pause_end_date: input.pauseEndDate,
    })
    .eq("id", input.clientId);

  if (error) return { ok: false, message: `Modification impossible : ${error.message}` };

  revalidatePath("/clients");
  revalidatePath("/fiches");
  /*
   * Les dates de gestion décident de la présence sur la carte : une fin de
   * gestion l'en retire dès le lendemain, une pause change sa couleur.
   */
  revalidatePath("/implantations");
  return { ok: true, message: "Gestion du client mise à jour." };
}

/**
 * Suppression définitive d'un client.
 *
 * L'effacement se propage à tout ce qui lui est rattaché : fiches, contenus,
 * validations données par le client, tickets, budget et facturation. Il n'y a
 * pas de corbeille — d'où la double barrière, le rôle et la saisie du nom.
 *
 * Archiver suffit dans presque tous les cas : le client sort des écrans de
 * production sans qu'on perde la trace de ce qui a été fait pour lui. La
 * suppression sert aux doublons et aux essais.
 */
export async function deleteClient(
  clientId: string,
  confirmation: string,
): Promise<ClientActionResult> {
  const profile = await getCurrentProfile();
  if (profile?.role !== "super_admin") {
    return { ok: false, message: "Seul un administrateur peut supprimer un client." };
  }
  if (!z.string().uuid().safeParse(clientId).success) {
    return { ok: false, message: "Client invalide." };
  }

  const admin = createSupabaseAdminClient();
  const { data: client } = await admin
    .from("clients")
    .select("id, name, logo_url")
    .eq("id", clientId)
    .maybeSingle();
  if (!client) return { ok: false, message: "Client introuvable." };

  // Le nom saisi doit correspondre : on ne supprime pas par inadvertance.
  if (confirmation.trim().toLocaleLowerCase("fr") !== client.name.trim().toLocaleLowerCase("fr")) {
    return { ok: false, message: "Le nom saisi ne correspond pas à celui du client." };
  }

  /*
   * Les fichiers d'abord : la cascade efface les lignes `media_assets`, et
   * sans leurs chemins plus rien ne permettrait de retrouver les fichiers
   * correspondants dans le stockage. Ils y resteraient indéfiniment.
   */
  const { data: assets } = await admin
    .from("media_assets")
    .select("storage_path, preview_path")
    .eq("client_id", clientId);

  const paths = [
    ...(assets ?? []).flatMap((asset) => [asset.storage_path, asset.preview_path]),
    client.logo_url,
  ].filter((path): path is string => Boolean(path) && !/^https?:\/\//i.test(String(path)));

  if (paths.length > 0) {
    await admin.storage.from("media").remove(paths);
  }

  const { error } = await admin.from("clients").delete().eq("id", clientId);
  if (error) return { ok: false, message: `Suppression impossible : ${error.message}` };

  revalidatePath("/clients");
  revalidatePath("/fiches");
  revalidatePath("/budget");
  revalidatePath("/publications");
  revalidatePath("/implantations");
  return { ok: true, message: `${client.name} a été supprimé.` };
}


/**
 * Passe un client ponctuel en gestion des réseaux sociaux.
 *
 * Seul le type change. Les réglages de gestion — rythme, jours, hashtags —
 * se saisissent ensuite dans l'éditeur habituel, qui apparaît dès que le
 * client est en gestion. Rien n'est inventé à sa place.
 *
 * L'inverse n'est pas proposé ici : retirer la gestion d'un client en cours
 * ferait disparaître ses mois non facturés et ses fiches du planning, un
 * geste trop lourd pour un simple bouton.
 */
export async function convertToManagement(clientId: string): Promise<ClientActionResult> {
  const profile = await requireEditorial();
  if (!profile) return { ok: false, message: "Action non autorisée." };

  const id = z.string().uuid().safeParse(clientId);
  if (!id.success) return { ok: false, message: "Client invalide." };

  // Périmètre vérifié sous RLS, comme partout ailleurs.
  const scoped = await createSupabaseServerClient();
  const { data: allowed } = await scoped.from("clients").select("id").eq("id", id.data).maybeSingle();
  if (!allowed) return { ok: false, message: "Client introuvable ou accès refusé." };

  const admin = createSupabaseAdminClient();
  const { data: converted, error } = await admin
    .from("clients")
    /*
     * Dates de gestion remises à zéro : d'anciennes dates, restées d'un passage
     * en gestion antérieur, feraient inscrire d'un coup tous les mois écoulés
     * depuis — des mois jamais produits. La gestion commence quand on le dit.
     */
    .update({
      client_kind: "gestion",
      contract_start_date: null,
      contract_end_date: null,
      pause_start_date: null,
      pause_end_date: null,
    })
    .eq("id", id.data)
    .eq("client_kind", "ponctuel")
    .select("id");
  if (error) return { ok: false, message: `Conversion impossible : ${error.message}` };

  /*
   * En gestion, les contacts reçoivent le planning — et la proposition de bilan
   * du 5 du mois. Créés en ponctuel, ils n'y étaient pas inscrits : le client
   * converti n'aurait reçu ni l'un ni l'autre tant que personne ne rouvrait sa
   * fiche. Seulement si la conversion a bien eu lieu à l'instant.
   */
  if ((converted ?? []).length > 0) {
    const { error: contactsError } = await admin
      .from("client_contacts")
      .update({ receives_planning: true })
      .eq("client_id", id.data);
    if (contactsError) {
      return {
        ok: false,
        message: `Client passé en gestion, mais ses contacts ne recevront pas le planning : ${contactsError.message}. Enregistrez sa fiche pour corriger.`,
      };
    }
  }

  revalidatePath("/clients");
  revalidatePath(`/clients/${id.data}`);
  revalidatePath("/fiches");
  revalidatePath("/");
  return { ok: true, message: "Client passé en gestion. Renseignez maintenant sa date de début de gestion, son rythme et ses jours de publication." };
}
