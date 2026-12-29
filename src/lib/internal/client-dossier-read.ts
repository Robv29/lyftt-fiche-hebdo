import "server-only";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import { parseClientKind } from "@/lib/domain/client-lifecycle";
import {
  clientDossierGaps,
  parseDossierSettings,
  type ClientDossierRow,
} from "@/lib/domain/client-dossier";

/**
 * Les dossiers clients encore incomplets, **dans le périmètre de la personne**.
 *
 * Lecture bornée par RLS : c'est le client serveur ordinaire, pas le client
 * d'administration. Un community manager ne voit donc le point rouge que pour
 * les clients qu'il peut ouvrir — une pastille qui compte des dossiers qu'on ne
 * peut pas atteindre est une pastille qu'on apprend à ignorer.
 *
 * La complétude n'est pas rangée en base : elle se déduit des champs vides, par
 * `clientDossierGaps`. Voir ce module pour le pourquoi.
 */
export interface IncompleteDossier {
  id: string;
  name: string;
  gaps: string[];
}

export async function readIncompleteDossiers(): Promise<IncompleteDossier[]> {
  const supabase = await createSupabaseServerClient();

  const { data, error } = await supabase
    .from("clients")
    .select("id, name, client_kind, logo_url, whatsapp_group_name, notes, is_active, contract_start_date, client_contacts(id), client_assignments(role)")
    .eq("is_active", true)
    .order("name");

  if (error || !data) {
    if (error) console.error("[clients] dossiers incomplets : lecture impossible", error.message);
    return [];
  }

  return data.flatMap((row) => {
    const contacts = Array.isArray(row.client_contacts) ? row.client_contacts : [];
    const assignments = Array.isArray(row.client_assignments) ? row.client_assignments : [];
    const dossier: ClientDossierRow = {
      kind: parseClientKind(row.client_kind),
      hasLogo: typeof row.logo_url === "string" && row.logo_url.trim().length > 0,
      contactCount: contacts.length,
      hasManager: assignments.some((entry) => entry?.role === "community_manager"),
      whatsappGroup: row.whatsapp_group_name ?? null,
      contractStartDate: (row.contract_start_date as string | null) ?? null,
      settings: parseDossierSettings(row.notes ?? null),
    };
    const gaps = clientDossierGaps(dossier);
    return gaps.length === 0 ? [] : [{ id: row.id as string, name: row.name as string, gaps }];
  });
}
