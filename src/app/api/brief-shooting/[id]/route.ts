import { NextResponse, type NextRequest } from "next/server";
import { briefPdfFileName } from "@/lib/domain/shooting-brief";
import { EDITORIAL_ROLES } from "@/lib/internal/authorization";
import {
  readShootingBriefDesk,
  resolveAccessibleShooting,
} from "@/lib/internal/shooting-brief-read";
import { renderShootingBriefPdf } from "@/lib/pdf/shooting-brief-pdf";
import { createSupabaseServerClient, getCurrentProfile } from "@/lib/supabase/server";

/**
 * Le PDF du brief d'un shooting : `GET /api/brief-shooting/<ligne de budget>`.
 *
 * Une route, et non une action serveur : le cadreur doit pouvoir **enregistrer
 * le fichier**, l'imprimer, l'ouvrir sur son téléphone, le transférer à un
 * prestataire. C'est un lien qu'on garde, pas un bouton qui ne marche que dans
 * l'application.
 *
 * ## Les mêmes barrières que le reste, dans le même ordre
 *
 * 1. une session, et un rôle éditorial — comme l'onglet de la réunion ;
 * 2. une **lecture soumise à la RLS** d'abord : si la politique de
 *    `shooting_briefs` et `clients` ne rend rien, le tournage n'existe pas pour
 *    cette personne, et la réponse est la même qu'une ligne inconnue. C'est
 *    `resolveAccessibleShooting` qui le tranche, et elle ne touche à la clé
 *    service que pour lire la date du tournage — table du budget, fermée à la
 *    production — après ce contrôle ;
 * 3. aucun montant n'est lu, donc aucun ne peut figurer sur la feuille.
 *
 * Un brief incomplet se télécharge quand même, et le PDF le dit en tête : priver
 * le cadreur de l'adresse et du téléphone parce qu'il manque deux thèmes
 * n'aurait aidé personne. C'est la clôture de la réunion du lundi qui tient
 * l'exigence de complétude, pas ce téléchargement.
 */

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const profile = await getCurrentProfile();
  if (!profile) return NextResponse.json({ error: "Session expirée." }, { status: 401 });
  if (!EDITORIAL_ROLES.includes(profile.role)) {
    // Le commercial est hors périmètre par construction : même réponse qu'un rôle de lecture.
    return NextResponse.json({ error: "Accès refusé." }, { status: 403 });
  }

  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "Shooting invalide." }, { status: 400 });

  const supabase = await createSupabaseServerClient();
  const shooting = await resolveAccessibleShooting(supabase, id);
  // Ne pas distinguer « inexistant » de « hors périmètre » : même message partout.
  if (!shooting) return NextResponse.json({ error: "Shooting introuvable." }, { status: 404 });

  const desk = await readShootingBriefDesk(supabase, {
    lineId: shooting.lineId,
    clientId: shooting.clientId,
    date: shooting.date,
  });
  if (!desk) return NextResponse.json({ error: "Shooting introuvable." }, { status: 404 });

  let pdf: Uint8Array;
  try {
    pdf = await renderShootingBriefPdf(desk.record.draft, desk.context);
  } catch (error) {
    /*
     * La génération est censée ne jamais échouer — chaque dessin est enveloppé
     * et le texte est translittéré pour les polices WinAnsi. Si elle échoue
     * malgré tout, on le dit : un PDF vide téléchargé en silence se découvre
     * sur le tournage.
     */
    const message = error instanceof Error ? error.message : String(error);
    console.error("[brief PDF] génération impossible", message);
    return NextResponse.json({ error: `PDF non généré : ${message}` }, { status: 500 });
  }

  const filename = briefPdfFileName(desk.context.clientName, desk.context.date);
  return new NextResponse(Buffer.from(pdf), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      // `inline` : sur un téléphone, le cadreur veut le lire, pas le chercher
      // dans ses téléchargements. Le nom reste celui du fichier enregistré.
      "Content-Disposition": `inline; filename="${filename}"`,
      "Content-Length": String(pdf.byteLength),
      // Un brief change jusqu'au départ : jamais de cache.
      "Cache-Control": "no-store, max-age=0",
    },
  });
}
