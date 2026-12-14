import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { MEETING_STATUS_LABELS } from "@/lib/domain/weekly-meeting";
import { EDITORIAL_ROLES, denyCommercial } from "@/lib/internal/authorization";
import { readMeetingById, readMeetingWorkspace } from "@/lib/internal/weekly-meeting-read";
import { createSupabaseServerClient, getCurrentProfile } from "@/lib/supabase/server";
import { MeetingView } from "../MeetingView";

/**
 * Une réunion passée, relue telle qu'elle a été tenue.
 *
 * Lecture seule, et le même composant que la réunion du jour : deux écrans
 * distincts auraient fini par ne plus montrer la même chose selon la porte
 * d'entrée, et c'est précisément ce qu'on demande à un compte rendu de ne
 * jamais faire.
 *
 * Les chiffres de la semaine, eux, sont recalculés à la lecture : ils ne sont
 * pas stockés. Deux conséquences qu'il faut dire — ils tiennent compte de ce qui
 * a été rattrapé depuis (une publication cochée mardi n'apparaît plus comme
 * manquante), et la purge nocturne efface les fiches passées de plus de quinze
 * jours : au-delà, une vieille réunion ne montre plus que ce qu'elle a produit —
 * verdicts, notes, actions. C'est assumé : ce qu'on relit six mois plus tard,
 * ce sont les décisions, pas les compteurs.
 */
export const dynamic = "force-dynamic";

export default async function ReunionPasseePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await denyCommercial();
  const profile = await getCurrentProfile();
  if (!profile) redirect("/login");
  if (!EDITORIAL_ROLES.includes(profile.role)) redirect("/production");

  const { id } = await params;
  const supabase = await createSupabaseServerClient();

  let workspace;
  let meeting;
  try {
    // Lecture soumise à la RLS : hors périmètre, la ligne n'existe pas.
    meeting = await readMeetingById(supabase, id);
    if (!meeting) {
      return (
        <div className="space-y-6">
          <PageHeader eyebrow="Réunion" title="Réunion introuvable"/>
          <p className="card px-4 py-8 text-center text-sm text-ink-faint">
            Cette réunion n’existe pas, ou elle est hors de votre périmètre.{" "}
            <Link href="/reunion" className="font-semibold text-[#0b63ad] hover:underline">
              Revenir à la réunion de la semaine
            </Link>
          </p>
        </div>
      );
    }
    workspace = await readMeetingWorkspace(supabase, meeting, new Date());
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[réunion passée] chargement impossible", message);
    return (
      <div className="space-y-6">
        <PageHeader eyebrow="Réunion" title="Réunion passée"/>
        <p className="card px-4 py-8 text-center text-sm text-state-changes-ink">
          La réunion n’a pas pu être chargée. L’erreur technique est : {message}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={`Semaine ${meeting.week.isoWeek} · lundi ${meeting.week.weekStart.split("-").reverse().join("/")}`}
        title="Réunion passée"
        description="Lecture seule. Les chiffres sont recalculés à l’ouverture ; les verdicts, les notes et les actions sont ceux de la réunion."
        actions={
          <Link href="/reunion" className="btn-secondary">
            Réunion de la semaine
          </Link>
        }
      />
      <p className="card px-5 py-3 text-xs text-ink-faint">
        {MEETING_STATUS_LABELS[meeting.status]}
        {meeting.closedByName && <> · clôturée par {meeting.closedByName}</>}
      </p>
      <MeetingView workspace={workspace} readOnly/>
    </div>
  );
}
