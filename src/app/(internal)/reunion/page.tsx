import Link from "next/link";
import { redirect } from "next/navigation";
import { Icon } from "@/components/Icon";
import { PageHeader } from "@/components/ui";
import { SIGNAL_SCALE } from "@/lib/domain/meeting-signal";
import {
  MEETING_ESCALATION_HOUR,
  MEETING_HOUR,
  MEETING_STATUS_LABELS,
  isMeetingClosed,
} from "@/lib/domain/weekly-meeting";
import { EDITORIAL_ROLES, denyCommercial } from "@/lib/internal/authorization";
import {
  ensureMeeting,
  readMeetingHistory,
  readMeetingWorkspace,
} from "@/lib/internal/weekly-meeting-read";
import { createSupabaseServerClient, getCurrentProfile } from "@/lib/supabase/server";
import { MeetingView } from "./MeetingView";

/**
 * La réunion de production du lundi 9 h.
 *
 * Un onglet, et pas un recoin d'un autre écran : la réunion est le briefing de
 * toute la semaine — ce qui a marché et ce qui a accroché la semaine passée,
 * les sujets de la semaine qui se prépare, les shootings à briefer. Elle se
 * signale dans la navigation à partir de 9 h le lundi et jusqu'à sa clôture, et
 * une escalade part à 14 h si elle n'est pas faite.
 *
 * La ligne de la semaine est créée ici, à l'ouverture : c'est la porte la plus
 * naturelle, et l'unicité de `(iso_year, iso_week)` fait que deux personnes qui
 * ouvrent l'onglet à la même seconde n'en créent pas deux.
 *
 * Le périmètre est tenu par la RLS : la politique de `weekly_meetings` ouvre la
 * ligne aux trois rôles qui produisent, et les verdicts sont bornés par
 * `can_access_client` — un community manager passe en revue ses dossiers,
 * l'encadrement les voit tous. Le `redirect` ci-dessous n'est pas la barrière :
 * il évite seulement d'afficher un écran vide à un graphiste, qui se lirait
 * comme une panne.
 */
export const dynamic = "force-dynamic";

export default async function ReunionPage() {
  await denyCommercial();
  const profile = await getCurrentProfile();
  if (!profile) redirect("/login");
  if (!EDITORIAL_ROLES.includes(profile.role)) redirect("/production");

  const supabase = await createSupabaseServerClient();
  const now = new Date();

  let workspace;
  let history;
  try {
    const meeting = await ensureMeeting(supabase, profile.id, now);
    [workspace, history] = await Promise.all([
      readMeetingWorkspace(supabase, meeting, now),
      readMeetingHistory(supabase, 12, now).catch((error) => {
        // L'historique est un confort : son échec ne doit pas emporter la réunion du jour.
        console.error("[réunion] historique illisible", error);
        return [];
      }),
    ]);
  } catch (error) {
    /*
     * Une lecture partielle ferait une réunion fausse : « aucune correction la
     * semaine passée » parce qu'une requête a échoué se lit exactement comme
     * « une semaine sans accroc », et c'est là-dessus que l'équipe déciderait
     * de sa semaine. On le dit plutôt que de montrer des zéros.
     */
    const message = error instanceof Error ? error.message : String(error);
    console.error("[réunion] chargement impossible", message);
    return (
      <div className="space-y-6">
        <PageHeader eyebrow={`Lundi ${MEETING_HOUR} h`} title="Réunion de production"/>
        <p className="card px-4 py-8 text-center text-sm text-state-changes-ink">
          La réunion n’a pas pu être chargée. Réessayez dans un instant ; si le problème persiste,
          l’erreur technique est : {message}
        </p>
      </div>
    );
  }

  const { meeting } = workspace;
  const closed = isMeetingClosed(meeting.status);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={`Semaine ${meeting.week.isoWeek} · lundi ${MEETING_HOUR} h`}
        title="Réunion de production"
        description={closed
          ? "Réunion clôturée : le compte rendu est parti à l’équipe. Elle reste modifiable en rouvrant une action, mais l’alerte est éteinte."
          : `Le briefing de la semaine. Une seule personne remplit pour le groupe. Sans clôture à ${MEETING_ESCALATION_HOUR} h, l’ordre du jour part par e-mail aux dirigeants.`}
        actions={
          <span className={`badge gap-1 ${SIGNAL_SCALE[closed ? "ok" : "alert"].badge}`}>
            <Icon name={SIGNAL_SCALE[closed ? "ok" : "alert"].icon} className="h-3.5 w-3.5"/>
            {MEETING_STATUS_LABELS[meeting.status]}
          </span>
        }
      />

      <MeetingView workspace={workspace} readOnly={closed}/>

      {/*
        L'historique, replié et en dernier.
        C'était une carte de douze lignes au même rang que les étapes : du
        reporting, pas du pilotage. On le garde — rouvrir une réunion sert —
        mais il ne dispute plus la place à ce qu'on doit décider ce matin.
      */}
      {history.length > 0 && (
        <details className="section-card">
          <summary className="cursor-pointer px-5 py-4 text-sm font-semibold text-ink-soft hover:text-ink">
            Réunions passées ({history.length})
          </summary>
          <ul className="divide-y divide-line border-t border-line">
            {history.map((entry) => (
              <li key={entry.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold">
                    Semaine {entry.isoWeek} — lundi {entry.weekStart.split("-").reverse().join("/")}
                  </p>
                  <p className="mt-0.5 text-xs text-ink-faint">
                    {MEETING_STATUS_LABELS[entry.status]}
                    {entry.closedByName && <> par {entry.closedByName}</>}
                    {entry.actionsOpen > 0 && <> · {entry.actionsOpen} action{entry.actionsOpen > 1 ? "s" : ""} ouverte{entry.actionsOpen > 1 ? "s" : ""}</>}
                  </p>
                </div>
                <Link
                  href={`/reunion/${entry.id}`}
                  className="shrink-0 text-xs font-semibold text-[#0b63ad] hover:text-[#07487f]"
                >
                  Rouvrir →
                </Link>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
