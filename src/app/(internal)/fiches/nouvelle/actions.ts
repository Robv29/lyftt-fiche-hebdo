"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  ACCESS_DENIED_MESSAGE,
  canAccessClient,
  requireEditorialProfile,
} from "@/lib/internal/authorization";
import { isoWeekStart } from "@/lib/domain/deadline";
import { productionBlockedMessage } from "@/lib/domain/client-lifecycle";
import { weekLifecycle } from "@/lib/domain/week-expectation";
import { meetingWeekPreparing } from "@/lib/domain/weekly-meeting";
import { normalizeHashtags, sanitizeText } from "@/lib/security/sanitize";
import { SOCIAL_NETWORKS } from "@/lib/domain/types";

export interface SheetActionResult {
  ok: boolean;
  message?: string;
  sheetId?: string;
}

const itemSchema = z.object({
  scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  scheduledTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  publicationType: z.enum(["post", "reel", "story", "carousel", "video", "article", "other"]),
  format: z.enum(["visuel", "photo", "reels", "video", "story", "carrousel", "texte_seul"]),
  caption: z.string().max(5000).default(""),
  hashtags: z.string().max(1000).default(""),
  mediaPendingNote: z.string().max(200).optional(),
  mediaAssetId: z.string().uuid().nullable().optional(),
  /** Carrousel complet, dans l'ordre. La première image sert de couverture. */
  mediaAssetIds: z.array(z.string().uuid()).max(20).optional(),
});

const sheetSchema = z.object({
  clientId: z.string().uuid(),
  isoYear: z.coerce.number().int().min(2020).max(2100),
  isoWeek: z.coerce.number().int().min(1).max(53),
  networks: z.array(z.enum(SOCIAL_NETWORKS as unknown as [string, ...string[]])).min(1,
    "Sélectionnez au moins un réseau."),
  items: z.array(itemSchema).min(1, "Ajoutez au moins une publication."),
  // Consigne lue par la production avant de produire.
  topic: z.string().trim().max(300, "Sujet trop long (300 caractères maximum).").optional(),
});

export async function createSheet(formData: FormData): Promise<SheetActionResult> {
  const profile = await requireEditorialProfile();
  if (!profile) {
    return { ok: false, message: "Action non autorisée." };
  }

  let rawItems: unknown;
  try {
    rawItems = JSON.parse(String(formData.get("items") ?? "[]"));
  } catch {
    return { ok: false, message: "Publications illisibles." };
  }

  const parsed = sheetSchema.safeParse({
    clientId: formData.get("clientId"),
    isoYear: formData.get("isoYear"),
    isoWeek: formData.get("isoWeek"),
    networks: formData.getAll("networks").map(String),
    items: rawItems,
    topic: formData.get("topic") ?? undefined,
  });

  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0]?.message ?? "Formulaire invalide." };
  }

  const input = parsed.data;

  // Le client visé vient du formulaire : on refuse de créer une fiche pour un
  // client hors du périmètre de l'utilisateur.
  if (!(await canAccessClient(input.clientId))) {
    return { ok: false, message: ACCESS_DENIED_MESSAGE };
  }

  // La période est déduite de la semaine ISO : l'échéance de validation est
  // ensuite calculée par la base à partir du paramétrage du client (§3).
  const monday = isoWeekStart(input.isoYear, input.isoWeek);

  /*
   * Un client en pause ou dont la gestion est terminée ne reçoit plus de fiche.
   * Le contrôle est fait ici, pas seulement dans l'interface : le formulaire
   * reste atteignable par son adresse.
   *
   * La question porte sur la semaine demandée, pas sur aujourd'hui. Juger le
   * jour présent refusait de préparer la fiche de la semaine suivante pendant
   * une pause qui s'y terminait : il fallait attendre la reprise pour s'y
   * mettre, donc produire en retard.
   *
   * Les réglages (`notes`) sont lus pour les jours de publication : la fin du
   * contrat se juge sur eux, comme au planning.
   */
  const admin = createSupabaseAdminClient();
  const { data: clientRow } = await admin
    .from("clients")
    .select("is_active, client_kind, notes, contract_start_date, contract_end_date, pause_start_date, pause_end_date")
    .eq("id", input.clientId)
    .maybeSingle();

  if (clientRow) {
    const lifecycle = weekLifecycle(clientRow, monday.toISOString().slice(0, 10));
    if (!lifecycle.canProduce) {
      return { ok: false, message: productionBlockedMessage(lifecycle) };
    }
  }
  const sunday = new Date(monday);
  sunday.setUTCDate(monday.getUTCDate() + 6);

  /*
   * Le sujet dicté en réunion, reporté sur la fiche qui naît.
   *
   * La fiche de la semaine N a été décidée à la réunion de N-1
   * (`meetingWeekPreparing`, l'inverse exact de `subjectWeek`). Tant que la
   * fiche n'existait pas, la consigne était gardée sur la réunion : c'est ici
   * qu'elle rejoint l'endroit que la production lit. À partir de maintenant,
   * la fiche fait foi — c'est la règle de préséance, et elle n'a qu'un seul
   * énoncé (`meetingTopicState`).
   *
   * Le sujet saisi dans le formulaire gagne : celui qui crée la fiche a la
   * consigne sous les yeux et vient de la relire. Le report ne comble qu'un
   * champ laissé vide.
   *
   * Lecture rattrapée : une consigne illisible ne doit pas empêcher de créer
   * la fiche. On le dit dans les traces, et la fiche part sans sujet — ce qui
   * est exactement l'état d'avant ce lot.
   */
  let carriedTopic: string | null = null;
  let carriedHow: string | null = null;
  if (!input.topic?.trim()) {
    try {
      const meetingWeek = meetingWeekPreparing(monday.toISOString().slice(0, 10));
      const { data: meeting } = await admin
        .from("weekly_meetings")
        .select("id")
        .eq("iso_year", meetingWeek.isoYear)
        .eq("iso_week", meetingWeek.isoWeek)
        .maybeSingle();
      if (meeting?.id) {
        const { data: dictated } = await admin
          .from("weekly_meeting_topics")
          .select("topic, topic_how")
          .eq("meeting_id", meeting.id as string)
          .eq("client_id", input.clientId)
          .maybeSingle();
        const topic = (dictated?.topic as string | null | undefined)?.trim() ?? "";
        if (topic) carriedTopic = sanitizeText(topic, 300);
        /*
         * La consigne suit son sujet, et seulement avec lui : reportée seule,
         * elle dirait comment réaliser quelque chose que la fiche ne nomme pas.
         */
        const how = (dictated?.topic_how as string | null | undefined)?.trim() ?? "";
        if (topic && how) carriedHow = sanitizeText(how, 1200);
      }
    } catch (error) {
      console.error("[fiche] report du sujet de réunion impossible", error);
    }
  }

  const { data: existing } = await admin
    .from("weekly_sheets")
    .select("id")
    .eq("client_id", input.clientId)
    .eq("iso_year", input.isoYear)
    .eq("iso_week", input.isoWeek)
    .maybeSingle();

  if (existing) {
    return {
      ok: false,
      message: "Une fiche existe déjà pour ce client sur cette semaine.",
    };
  }

  const { data: sheet, error } = await admin
    .from("weekly_sheets")
    .insert({
      client_id: input.clientId,
      iso_year: input.isoYear,
      iso_week: input.isoWeek,
      period_start: monday.toISOString().slice(0, 10),
      period_end: sunday.toISOString().slice(0, 10),
      networks: input.networks,
      topic: input.topic?.trim() ? sanitizeText(input.topic, 300) : carriedTopic,
      // La consigne ne se reporte qu'avec le sujet qu'elle accompagne.
      topic_how: input.topic?.trim() ? null : carriedHow,
      status: "draft",
      community_manager_id: profile.id,
      created_by: profile.id,
    })
    .select("id")
    .single();

  if (error || !sheet) {
    return { ok: false, message: `Fiche non créée : ${error?.message ?? "erreur"}` };
  }

  const rows = input.items.map((item, index) => ({
    weekly_sheet_id: sheet.id,
    position: index + 1,
    scheduled_date: item.scheduledDate,
    scheduled_time: item.scheduledTime || null,
    publication_type: item.publicationType,
    format: item.format,
    networks: input.networks,
    caption: sanitizeText(item.caption, 5000),
    hashtags: normalizeHashtags(item.hashtags),
    media_pending_note: item.mediaPendingNote
      ? sanitizeText(item.mediaPendingNote, 200)
      : null,
    // Le fichier a déjà été téléversé depuis le navigateur : on ne reçoit ici
    // que son identifiant. Sur un carrousel, la couverture est la première
    // image de la série : c'est elle que lisent les écrans à vignette unique.
    media_asset_id: item.mediaAssetIds?.[0] ?? item.mediaAssetId ?? null,
  }));

  const { data: insertedItems, error: itemsError } = await admin
    .from("weekly_sheet_items")
    .insert(rows)
    .select("id, position");
  if (itemsError) {
    await admin.from("weekly_sheets").delete().eq("id", sheet.id);
    return { ok: false, message: `Publications non enregistrées : ${itemsError?.message ?? "erreur"}` };
  }

  /*
   * Carrousels : la série est rattachée après coup, une fois les publications
   * créées et leurs identifiants connus. Le rapprochement se fait sur la
   * position, pas sur l'ordre de retour de la base, qui ne garantit rien.
   */
  const itemIdByPosition = new Map(
    (insertedItems ?? []).map((row) => [row.position as number, row.id as string]),
  );
  const galleryRows = input.items.flatMap((item, index) => {
    const gallery = item.mediaAssetIds ?? [];
    const itemId = itemIdByPosition.get(index + 1);
    if (!itemId || gallery.length < 2) return [];
    return gallery.map((mediaAssetId, position) => ({
      weekly_sheet_item_id: itemId,
      media_asset_id: mediaAssetId,
      position,
    }));
  });

  if (galleryRows.length > 0) {
    const { error: galleryError } = await admin
      .from("weekly_sheet_item_media")
      .insert(galleryRows);
    // La couverture est déjà enregistrée : une série incomplète ne doit pas
    // faire perdre la fiche, elle se recompose dans l'éditeur.
    if (galleryError) {
      return {
        ok: true,
        message: `Fiche créée, mais le carrousel n'a pas été enregistré : ${galleryError.message}`,
        sheetId: sheet.id,
      };
    }
  }

  revalidatePath("/fiches");
  // La réunion affiche désormais le sujet de la fiche : elle doit le relire.
  revalidatePath("/reunion");
  return {
    ok: true,
    message: carriedTopic
      ? (carriedHow
        ? "Fiche créée, sujet et consigne de la réunion reportés."
        : "Fiche créée, sujet de la réunion reporté.")
      : "Fiche créée.",
    sheetId: sheet.id,
  };
}
