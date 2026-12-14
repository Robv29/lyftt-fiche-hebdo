import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { SHOOTING_LINE_KEYS } from "@/lib/domain/budget";
import { clientFormula, CLIENT_FORMULA_COLUMNS, type ClientFormulaRow } from "@/lib/domain/client-formula";
import { buildClientHashtagLibrary, parseLyfttClientType, type LyfttClientType } from "@/lib/domain/hashtags";
import {
  briefFamilyFor,
  briefFormulaLine,
  emptyBriefDraft,
  shootingBriefComplete,
  type BriefFamily,
  type ShootingBriefContext,
  type ShootingBriefDraft,
  type ShootingBriefTheme,
} from "@/lib/domain/shooting-brief";
import type { ShootingKind } from "@/lib/domain/shootings";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * Lecture des briefs de shooting, et de la matière du chemin de pensée.
 *
 * **Soumise à RLS, et c'est tout le point** : la politique de `shooting_briefs`
 * ouvre la ligne aux trois rôles qui produisent, bornée par `can_access_client`.
 * Il n'y a donc aucun contrôle de rôle à recopier ici — la base répond ce que la
 * personne a le droit de lire, et une seconde barrière dans le code aurait fini
 * par diverger de la première. Même argument que `weekly-meeting-read.ts`.
 *
 * Une seule exception, et elle est bornée : la **date** du tournage vit dans
 * `client_budget_lines`, table fermée à la production par RLS. Elle se lit donc
 * avec la clé service — après une vérification de périmètre soumise à RLS, et
 * sans jamais demander la moindre colonne de prix. C'est exactement le chemin
 * qu'empruntent déjà la fiche du shooting et son action serveur.
 *
 * Aucune règle ici : la famille, le compte attendu, ce qui manque et le contenu
 * du récapitulatif vivent dans `@/lib/domain/shooting-brief`. Ce module ramène
 * des lignes.
 */

const BRIEF_COLUMNS = `budget_line_id, client_id, family, arrival_time, address, access_notes,
  contact_name, contact_phone, constraints, avoid, gear_notes, photos_expected, videos_expected,
  delivery_on, themes, notes, updated_at`;

/** Le brief d'un tournage, prêt pour l'écran comme pour la règle. */
export interface ShootingBriefRecord {
  lineId: string;
  clientId: string;
  draft: ShootingBriefDraft;
  /** Faux quand aucune ligne n'existe : le brief n'a jamais été ouvert. */
  exists: boolean;
  updatedAt: string | null;
}

/**
 * La matière proposée par le chemin de pensée.
 *
 * « Tu canalises à la fin toutes les pensées et tu amènes à sortir tous les
 * sujets. » On ne canalise pas une page blanche : chaque entrée vient de ce que
 * l'application sait déjà du client, et sert à écrire un thème sans partir de
 * rien — ni à le remplir automatiquement, ce qui ramènerait au formulaire que
 * personne ne lit.
 */
export interface BriefMaterial {
  /** Sujets des fiches récentes : ce qu'on raconte en ce moment chez ce client. */
  topics: { isoWeek: number; topic: string }[];
  /** Envies déposées par le client sur son lien de validation, encore ouvertes. */
  wishes: { id: string; description: string }[];
  /** Thèmes des briefs précédents de ce client : pour ne pas se répéter. */
  previousThemes: string[];
  /** Bibliothèque de hashtags de la typologie : le vocabulaire du métier. */
  hashtags: string[];
  /** Le rythme vendu, en clair. Aucun montant. */
  formulaLine: string;
}

/** Tout ce qu'un éditeur de brief affiche, pour un tournage. */
export interface ShootingBriefDesk {
  record: ShootingBriefRecord;
  context: ShootingBriefContext;
  material: BriefMaterial;
  /** Famille proposée par la typologie, avant tout choix de l'équipe. */
  suggestedFamily: BriefFamily;
}

/** Un tournage à briefer : le minimum que l'appelant connaît déjà. */
export interface BriefLineRef {
  lineId: string;
  clientId: string;
  /** Date civile du tournage, `AAAA-MM-JJ`. */
  date: string;
}

function settingsOf(notes: string | null): Record<string, unknown> {
  try {
    const parsed = typeof notes === "string" ? JSON.parse(notes) : {};
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function clientTypeOf(notes: string | null): LyfttClientType | null {
  const brandProfile = settingsOf(notes).brandProfile;
  return brandProfile && typeof brandProfile === "object"
    ? parseLyfttClientType((brandProfile as Record<string, unknown>).clientType)
    : null;
}

/** Un thème tel qu'il est rangé en JSON, ramené à la forme du domaine. */
function parseThemes(raw: unknown): ShootingBriefTheme[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry, index) => {
    if (!entry || typeof entry !== "object") return [];
    const row = entry as Record<string, unknown>;
    const text = (key: string): string => (typeof row[key] === "string" ? (row[key] as string) : "");
    return [{
      id: typeof row.id === "string" && row.id ? row.id : `t${index + 1}`,
      title: text("title"),
      hook: text("hook"),
      angle: text("angle"),
      promise: text("promise"),
      note: text("note"),
      /*
       * Série et portée, absentes des briefs écrits avant qu'on distingue les
       * photos des vidéos. L'absence est rendue telle quelle : le domaine lit
       * une série vide comme la série vidéo, qui était alors la seule — un
       * brief déjà rempli ne change donc pas de sens en rechargeant la page.
       */
      media: row.media === "photo" || row.media === "video" ? row.media : "",
      global: row.global === true,
    }];
  });
}

/** `09:30:00` en base, `09:30` à l'écran : un champ `time` ne porte pas de secondes utiles. */
function parseTime(raw: unknown): string | null {
  return typeof raw === "string" && raw.length >= 4 ? raw.slice(0, 5) : null;
}

function rowToRecord(row: Record<string, unknown>, fallbackFamily: BriefFamily): ShootingBriefRecord {
  const family: BriefFamily = row.family === "lieu_recit" || row.family === "theme_hook"
    ? row.family
    : fallbackFamily;
  return {
    lineId: row.budget_line_id as string,
    clientId: row.client_id as string,
    exists: true,
    updatedAt: (row.updated_at as string | null) ?? null,
    draft: {
      family,
      arrivalTime: parseTime(row.arrival_time),
      address: (row.address as string | null) ?? null,
      accessNotes: (row.access_notes as string | null) ?? null,
      contactName: (row.contact_name as string | null) ?? null,
      contactPhone: (row.contact_phone as string | null) ?? null,
      constraints: (row.constraints as string | null) ?? null,
      avoid: (row.avoid as string | null) ?? null,
      gearNotes: (row.gear_notes as string | null) ?? null,
      photosExpected: (row.photos_expected as number | null) ?? null,
      videosExpected: (row.videos_expected as number | null) ?? null,
      deliveryOn: row.delivery_on ? String(row.delivery_on).slice(0, 10) : null,
      themes: parseThemes(row.themes),
      notes: (row.notes as string | null) ?? null,
    },
  };
}

/**
 * L'état des briefs d'un ensemble de tournages, en une poignée de requêtes.
 *
 * Appelée par la réunion du lundi pour tous les tournages de la semaine, et par
 * la fiche d'un shooting pour un seul : la même lecture, parce que deux
 * lectures auraient fini par juger deux fois le même brief — et l'une des deux
 * aurait dit « complet » là où l'autre bloque la clôture.
 *
 * Les lignes absentes n'en sont pas moins rendues : un tournage sans brief est
 * un tournage incomplet, et la réunion doit le nommer.
 */
export async function readShootingBriefs(
  supabase: SupabaseClient,
  lines: readonly BriefLineRef[],
): Promise<Map<string, ShootingBriefDesk>> {
  const desks = new Map<string, ShootingBriefDesk>();
  if (lines.length === 0) return desks;

  const lineIds = [...new Set(lines.map((line) => line.lineId))];
  const clientIds = [...new Set(lines.map((line) => line.clientId))];

  const [clientsRead, briefsRead, shootingsRead, previousRead, topicsRead, wishesRead] = await Promise.all([
    supabase
      .from("clients")
      .select(`id, name, ${CLIENT_FORMULA_COLUMNS}`)
      .in("id", clientIds),
    supabase.from("shooting_briefs").select(BRIEF_COLUMNS).in("budget_line_id", lineIds),
    supabase
      .from("shootings")
      .select("budget_line_id, kind, place, lead_name")
      .in("budget_line_id", lineIds),
    /*
     * Les thèmes déjà écrits chez ce client — tous ses briefs, celui-ci compris,
     * qui sera retiré à la comparaison. « Les thèmes utilisés dans les briefs
     * précédents, pour que rien ne se répète » : c'est la demande, et c'est un
     * avertissement à l'écran, jamais un blocage.
     */
    supabase.from("shooting_briefs").select("budget_line_id, client_id, themes").in("client_id", clientIds),
    /*
     * Les sujets des fiches récentes : la consigne que la production lit déjà
     * pour ce client. Un thème de tournage qui ignore le sujet de la semaine
     * produit des rushes qu'on ne publiera pas.
     */
    supabase
      .from("weekly_sheets")
      .select("client_id, iso_week, topic, period_start")
      .in("client_id", clientIds)
      .not("topic", "is", null)
      .order("period_start", { ascending: false })
      .limit(60),
    supabase
      .from("client_tickets")
      .select("id, client_id, description, submitted_at")
      .eq("ticket_type", "weekly_wish")
      .in("client_id", clientIds)
      .not("status", "in", "(closed,cancelled,rejected,approved_by_client)")
      .order("submitted_at", { ascending: false })
      .limit(40),
  ]);

  /*
   * Le client et le brief sont indispensables : sans eux, un brief complet
   * passerait pour vide — et à l'inverse la réunion se laisserait clôturer sur
   * un tournage non briefé. On lève plutôt que de rendre un état faux.
   */
  const unreadable = clientsRead.error ?? briefsRead.error;
  if (unreadable) throw new Error(`Briefs illisibles : ${unreadable.message}`);
  // La matière, elle, est un confort : son absence n'invalide aucun brief.
  for (const read of [shootingsRead, previousRead, topicsRead, wishesRead]) {
    if (read.error) console.error("[brief shooting] matière partielle", read.error.message);
  }

  const clientById = new Map((clientsRead.data ?? []).map((row) => [row.id as string, row]));

  /*
   * Les dates des **autres** tournages de ces clients : c'est ce qui borne la
   * période à produire.
   *
   * « Les quantités à produire pour tenir jusqu'au prochain shooting » n'a de
   * sens qu'avec la date du prochain, et elle vit dans `client_budget_lines` —
   * table fermée à la production par RLS. Lue donc avec la clé service, par le
   * même chemin que la date du tournage courant : **après** la lecture sous RLS
   * des clients, et bornée aux clients qu'elle a rendus. Aucune colonne de prix
   * n'est demandée : un champ qu'on ne lit pas ne peut pas fuir.
   *
   * Un échec est silencieux et sans conséquence fausse : sans date, la règle de
   * quantité retombe sur le rythme de tournage vendu, puis sur quatre semaines,
   * et elle **le dit à l'écran**.
   */
  const accessibleClientIds = [...clientById.keys()];
  const nextShootingByClient = new Map<string, string>();
  if (accessibleClientIds.length > 0) {
    const { data: otherLines, error: otherLinesError } = await createSupabaseAdminClient()
      .from("client_budget_lines")
      .select("client_id, performed_on, service_key")
      .in("service_key", SHOOTING_LINE_KEYS)
      .in("client_id", accessibleClientIds)
      .not("performed_on", "is", null);
    if (otherLinesError) {
      console.error("[brief shooting] prochains tournages illisibles", otherLinesError.message);
    }
    for (const line of lines) {
      const after = (otherLines ?? [])
        .filter((row) => row.client_id === line.clientId)
        .map((row) => String(row.performed_on).slice(0, 10))
        .filter((date) => date > line.date)
        .sort();
      if (after.length > 0) nextShootingByClient.set(line.lineId, after[0]!);
    }
  }
  const briefByLine = new Map((briefsRead.data ?? []).map((row) => [row.budget_line_id as string, row]));
  const detailsByLine = new Map((shootingsRead.data ?? []).map((row) => [row.budget_line_id as string, row]));

  const topicsByClient = new Map<string, { isoWeek: number; topic: string }[]>();
  for (const row of topicsRead.data ?? []) {
    const topic = String(row.topic ?? "").trim();
    if (!topic) continue;
    const key = row.client_id as string;
    const list = topicsByClient.get(key) ?? [];
    if (list.length < 6) list.push({ isoWeek: row.iso_week as number, topic });
    topicsByClient.set(key, list);
  }

  const wishesByClient = new Map<string, { id: string; description: string }[]>();
  for (const row of wishesRead.data ?? []) {
    const description = String(row.description ?? "").trim();
    if (!description) continue;
    const key = row.client_id as string;
    const list = wishesByClient.get(key) ?? [];
    if (list.length < 6) list.push({ id: row.id as string, description });
    wishesByClient.set(key, list);
  }

  const previousByClient = new Map<string, { lineId: string; titles: string[] }[]>();
  for (const row of previousRead.data ?? []) {
    const key = row.client_id as string;
    const list = previousByClient.get(key) ?? [];
    list.push({
      lineId: row.budget_line_id as string,
      titles: parseThemes(row.themes).map((theme) => theme.title.trim()).filter(Boolean),
    });
    previousByClient.set(key, list);
  }

  for (const line of lines) {
    const client = clientById.get(line.clientId);
    // Hors périmètre : la RLS n'a rien rendu, il n'y a rien à montrer.
    if (!client) continue;

    const clientType = clientTypeOf((client.notes as string | null) ?? null);
    const suggestedFamily = briefFamilyFor(clientType);
    const row = briefByLine.get(line.lineId);
    const record = row
      ? rowToRecord(row, suggestedFamily)
      : {
          lineId: line.lineId,
          clientId: line.clientId,
          exists: false,
          updatedAt: null,
          draft: emptyBriefDraft(suggestedFamily),
        };

    const details = detailsByLine.get(line.lineId);
    const formula = clientFormula(client as unknown as ClientFormulaRow);
    const context: ShootingBriefContext = {
      clientName: client.name as string,
      date: line.date,
      clientType,
      kind: (details?.kind as ShootingKind | null) ?? null,
      place: (details?.place as string | null) ?? null,
      leadName: (details?.lead_name as string | null) ?? null,
      monthlyVideos: Math.max(0, Math.trunc(Number(formula.cadence.video ?? 0)) || 0),
      monthlyPhotos: Math.max(0, Math.trunc(Number(formula.cadence.photo ?? 0)) || 0),
      nextShootingOn: nextShootingByClient.get(line.lineId) ?? null,
      shootingEveryMonths: formula.shooting?.everyMonths ?? null,
    };

    const material: BriefMaterial = {
      topics: topicsByClient.get(line.clientId) ?? [],
      wishes: wishesByClient.get(line.clientId) ?? [],
      // Le brief en cours ne se compare pas à lui-même.
      previousThemes: [
        ...new Set(
          (previousByClient.get(line.clientId) ?? [])
            .filter((entry) => entry.lineId !== line.lineId)
            .flatMap((entry) => entry.titles),
        ),
      ].slice(0, 40),
      hashtags: clientType
        ? buildClientHashtagLibrary(clientType, (settingsOf(client.notes as string | null).customHashtags as string[]) ?? []).slice(0, 15)
        : [],
      formulaLine: briefFormulaLine({
        photos: formula.cadence.photo,
        videos: formula.cadence.video,
        stories: formula.cadence.story,
        visuals: formula.cadence.visual,
      }),
    };

    desks.set(line.lineId, { record, context, material, suggestedFamily });
  }

  return desks;
}

/**
 * L'état du brief d'un tournage, pour la règle de clôture.
 *
 * Rendu sous la forme que `MeetingShooting` attend : complet ou non, et ce qui
 * manque, en français. La règle est celle du domaine, appelée une fois.
 */
export function briefStateOf(desk: ShootingBriefDesk | undefined): {
  complete: boolean;
  missing: string[];
} {
  if (!desk) {
    /*
     * Pas de brief lisible : incomplet, et on le dit sans inventer de détail.
     * Un tournage hors périmètre n'arrive pas ici — la réunion ne liste que des
     * clients déjà lus sous la RLS de celui qui regarde.
     */
    return { complete: false, missing: ["Brief non ouvert : rien n’est renseigné."] };
  }
  if (!desk.record.exists) {
    return { complete: false, missing: ["Brief non ouvert : rien n’est renseigné."] };
  }
  const completeness = shootingBriefComplete(desk.record.draft, desk.context);
  return { complete: completeness.complete, missing: completeness.missing.map((gap) => gap.reason) };
}

/**
 * Le tournage désigné, s'il est dans le périmètre de la personne connectée.
 *
 * L'ordre est celui que suivent déjà la fiche du shooting et son action
 * serveur, et il compte : la ligne de budget se lit avec la clé service parce
 * que le budget est fermé à la production, **puis** le périmètre est vérifié
 * par une lecture soumise à RLS. La politique SQL reste seule juge, et aucune
 * colonne de prix n'est demandée — un champ qu'on ne lit pas ne peut pas fuir.
 */
export async function resolveAccessibleShooting(
  supabase: SupabaseClient,
  budgetLineId: string,
): Promise<{ lineId: string; clientId: string; date: string; label: string } | null> {
  const { data: line } = await createSupabaseAdminClient()
    .from("client_budget_lines")
    .select("id, client_id, performed_on, label")
    .eq("id", budgetLineId)
    .maybeSingle();
  if (!line) return null;

  const { data: allowed } = await supabase
    .from("clients")
    .select("id")
    .eq("id", line.client_id as string)
    .maybeSingle();
  if (!allowed) return null;

  return {
    lineId: line.id as string,
    clientId: line.client_id as string,
    date: String(line.performed_on).slice(0, 10),
    label: (line.label as string | null) ?? "Shooting",
  };
}

/** Le brief d'un seul tournage : la même lecture, pour un élément. */
export async function readShootingBriefDesk(
  supabase: SupabaseClient,
  line: BriefLineRef,
): Promise<ShootingBriefDesk | null> {
  return (await readShootingBriefs(supabase, [line])).get(line.lineId) ?? null;
}
