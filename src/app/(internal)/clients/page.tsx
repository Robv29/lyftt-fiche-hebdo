import { redirect } from "next/navigation";
import { parseClientKind, todayInParis } from "@/lib/domain/client-lifecycle";
import { createSupabaseServerClient, getCurrentProfile } from "@/lib/supabase/server";
import { ClientAdmin } from "./ClientAdmin";
import { resolveClientLogoUrl } from "@/lib/media/client-logo";
import { clientDossierGaps, parseDossierSettings } from "@/lib/domain/client-dossier";
import { cadenceMonthlyCostCents, parseBaseFee, parseCustomMonthly, parseShootingPlan } from "@/lib/domain/budget";
import { readMonthlyPoints } from "@/lib/internal/monthly-point-read";

export default async function ClientsPage({
  searchParams,
}: {
  /*
   * `nom` et `transmission` viennent de l'écran « Transmission client » : le
   * formulaire d'onboarding demande une vingtaine de champs que le CRM ne
   * connaît pas, on ne peut donc pas créer le client tout seul — mais on peut
   * au moins ouvrir le formulaire avec le nom déjà saisi.
   */
  searchParams: Promise<{ nom?: string; transmission?: string }>;
}) {
  const profile = await getCurrentProfile();
  if (!profile) redirect("/login");
  const { nom, transmission } = await searchParams;
  // Le commercial consulte : la page s'affiche sans aucun levier d'écriture.
  const readOnly = profile.role === "commercial";
  const supabase = await createSupabaseServerClient();

  /*
   * Les points mensuels de suivi : réservés par le client sur l'agenda de
   * Théo, ou notés à la main. Lus ici pour toute la page en une fois — une
   * requête par carte aurait fait trente-sept allers-retours.
   */
  const [{ data: clients }, { data: managers }, monthlyPoints] = await Promise.all([
    supabase.from("clients").select("id, name, logo_url, notes, whatsapp_group_name, is_active, client_kind, validation_deadline_weekday, validation_deadline_time, approval_policy, contract_start_date, contract_end_date, pause_start_date, pause_end_date, client_contacts ( first_name, last_name, phone, email ), client_assignments ( role, profiles ( full_name ) )").order("name"),
    supabase.from("profiles").select("id, full_name").in("role", ["community_manager", "super_admin", "production_manager"]).eq("is_active", true).order("full_name"),
    readMonthlyPoints(),
  ]);

  return <div className="space-y-7">
    <header><p className="eyebrow">Portefeuille</p><h1 className="page-title mt-1">Clients</h1><p className="mt-2 text-sm text-ink-soft">{readOnly ? "Consultation du portefeuille : contacts, rythme vendu et responsable de chaque client." : "Cadrez les contacts, échéances et règles de validation avant de produire."}</p></header>
    <ClientAdmin clients={await Promise.all((clients ?? []).map(async (c) => {
      const contact = (c.client_contacts as unknown as { first_name:string; last_name:string|null; phone:string|null; email:string|null }[])?.[0];
      const assignments = (c.client_assignments as unknown as { role:string; profiles:{full_name:string}|null }[]) ?? [];
      let settings: { monthlyCadence?: { photo?:number; video?:number; story?:number; visual?:number }; shootingPlan?: unknown; customMonthlyService?: unknown; baseMonthlyFeeCents?: unknown } = {};
      try { settings = typeof c.notes === "string" ? JSON.parse(c.notes) : {}; } catch { settings = {}; }
      const cadence = settings.monthlyCadence ?? {};
      /*
       * Ce qui manque à la fiche, déduit des champs vides par la règle du
       * domaine — jamais lu dans une colonne « incomplet » qui finirait par
       * mentir le jour où quelqu'un remplit la fiche sans passer par l'écran
       * qui éteint le drapeau.
       */
      const dossierGaps = clientDossierGaps({
        kind: parseClientKind(c.client_kind),
        hasLogo: typeof c.logo_url === "string" && c.logo_url.trim().length > 0,
        contactCount: (c.client_contacts as unknown as unknown[] | null)?.length ?? 0,
        hasManager: assignments.some((assignment) => assignment.role === "community_manager"),
        whatsappGroup: (c as { whatsapp_group_name?: string | null }).whatsapp_group_name ?? null,
        contractStartDate: c.contract_start_date ?? null,
        settings: parseDossierSettings(typeof c.notes === "string" ? c.notes : null),
      });
      /*
       * Montant mensuel de la formule : forfait de base, rythme vendu, et
       * shooting du forfait lissé sur sa période. C'est ce que le client règle
       * chaque mois, la donnée qui manquait le plus sur cette carte.
       *
       * Réservé à la direction, comme tout l'écran budget : un montant lisible
       * par toute l'équipe n'était pas le choix fait jusqu'ici.
       */
      // Un client ponctuel n'a pas d'abonnement : aucun montant mensuel à afficher.
      const monthlyCostCents = profile.role === "super_admin" && parseClientKind(c.client_kind) === "gestion"
        ? cadenceMonthlyCostCents(
            cadence,
            parseShootingPlan(settings.shootingPlan),
            parseCustomMonthly(settings.customMonthlyService),
            parseBaseFee(settings.baseMonthlyFeeCents),
          )
        : null;
      return { id:c.id, name:c.name, kind:parseClientKind(c.client_kind), isActive:c.is_active, deadlineWeekday:c.validation_deadline_weekday, deadlineTime:c.validation_deadline_time, approvalPolicy:c.approval_policy, contactName:contact ? `${contact.first_name} ${contact.last_name ?? ""}`.trim() : null, contactEmail:contact?.email ?? null, contactPhone:contact?.phone ?? null, managerName:assignments.find((assignment)=>assignment.role==="community_manager")?.profiles?.full_name ?? "Non assigné", contractStartDate:c.contract_start_date, contractEndDate:c.contract_end_date, pauseStartDate:c.pause_start_date, pauseEndDate:c.pause_end_date, logoUrl:await resolveClientLogoUrl(c.logo_url), cadenceLabel:`${Number(cadence.photo??0)} photo · ${Number(cadence.video??0)} vidéo · ${Number(cadence.story??0)} story · ${Number(cadence.visual??0)} visuel`, monthlyCostCents, dossierGaps, monthlyPoint: monthlyPoints.get(c.id) ?? { points: [], proposedThisMonth: false } };
    }))} managers={(managers ?? []).map((m) => ({ id:m.id, name:m.full_name }))} readOnly={readOnly} canSetPoint={profile.role === "super_admin" || profile.role === "production_manager"} prefillName={(nom ?? "").slice(0, 120)} transmissionId={transmission ?? ""} today={todayInParis()}/>
  </div>;
}
