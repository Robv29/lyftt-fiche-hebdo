import Link from "next/link";
import { notFound } from "next/navigation";
import { createSupabaseServerClient, getCurrentProfile } from "@/lib/supabase/server";
import { getTicketTypeDefinition } from "@/lib/domain/ticket-types";
import { availableTransitions, contributorAssignment } from "@/lib/domain/workflow";
import { diffWords, summarizeDiff } from "@/lib/domain/text-diff";
import {
  appRoleLabel,
  ticketPriorityLabel,
  ticketStatusLabel,
  itemApprovalStatusLabel
} from "@/lib/domain/types";
import { TicketActions } from "./TicketActions";
import { isHashtagCorrection, isServiceRequest } from "@/lib/domain/ticket-types";
import { resolveMediaUrl } from "@/lib/media/signed-url";
import { requiresProduction } from "@/lib/domain/routing";
import { AssignContributor } from "./AssignContributor";
import { RequalifyTicketType } from "./RequalifyTicketType";
import { EDITORIAL_ROLES } from "@/lib/internal/authorization";

/** §9 / §12 — Vue détail d'un ticket, avec comparatif du texte. */
export default async function TicketDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const profile = await getCurrentProfile();
  const supabase = await createSupabaseServerClient();

  const { data: ticket } = await supabase
    .from("client_tickets")
    .select(
      `id, ticket_number, title, description, client_suggestion, details, ticket_type,
       category, status, priority, due_at, submitted_at, resolved_at, created_by_name, created_by_email,
       reopen_count, weekly_sheet_id, client_id,
       clients ( id, name ),
       weekly_sheets ( iso_week, iso_year ),
       weekly_sheet_items ( id, caption, hashtags, scheduled_date, approval_status,
         media_assets:media_asset_id ( kind, file_name, storage_path, preview_path, purged_at, preview_purged_at ) ),
       client_ticket_assignments ( assignment_role, accepted_at, completed_at, profile_id, profiles ( full_name, role ) ),
       client_ticket_comments ( id, body, visibility, author_name, author_type, created_at ),
       client_ticket_attachments ( id, media_assets ( file_name, storage_path, kind ) ),
       weekly_sheet_staff_validations ( validated_by_name, created_at )`,
    )
    .eq("id", id)
    .maybeSingle();

  if (!ticket || !profile) notFound();

  const client = ticket.clients as unknown as { name: string } | null;
  const week = ticket.weekly_sheets as unknown as { iso_week: number } | null;
  const item = ticket.weekly_sheet_items as unknown as {
    id: string;
    caption: string;
    hashtags: string[];
    scheduled_date: string;
    approval_status: string;
    media_assets: {
      kind: string; file_name: string; storage_path: string;
      preview_path: string | null; purged_at: string | null; preview_purged_at: string | null;
    } | null;
  } | null;

  /*
   * Le média rattaché à la publication, signé pour l'affichage. C'est lui que
   * la production a déposé : sans cet aperçu, le community manager ouvrait un
   * ticket corrigé sans aucune trace du travail fait.
   */
  const itemMedia = item?.media_assets
    ? await resolveMediaUrl({
        storagePath: item.media_assets.storage_path,
        previewPath: item.media_assets.preview_path,
        purgedAt: item.media_assets.purged_at,
        previewPurgedAt: item.media_assets.preview_purged_at,
      })
    : null;

  const assignments = (ticket.client_ticket_assignments ?? []) as unknown as {
    profile_id: string;
    assignment_role: string;
    profiles: { full_name: string; role: string } | null;
  }[];
  const comments = (ticket.client_ticket_comments ?? []) as unknown as {
    id: string;
    body: string;
    visibility: string;
    author_name: string | null;
    created_at: string;
  }[];
  const attachments = (ticket.client_ticket_attachments ?? []) as unknown as {
    id: string;
    media_assets: { file_name: string; kind: string } | null;
  }[];

  const definition = getTicketTypeDefinition(ticket.ticket_type);
  const transitions = availableTransitions(ticket.status, profile.role);
  const details = (ticket.details ?? {}) as Record<string, string>;
  /*
   * Ce que le client a coché dans le formulaire des hashtags : les tags
   * retirés, les ajouts, et la liste qui en résulte. Même objet `details`, lu à
   * part parce que ces trois clés portent des listes et non du texte.
   */
  const hashtagDetails = (ticket.details ?? {}) as {
    hashtagsRemoved?: string[];
    hashtagsAdded?: string[];
    hashtagsProposed?: string[];
  };

  // §12 — comparatif entre le texte actuel et la proposition du client.
  /*
   * Candidats à la production. Une demande éditoriale n'en a pas besoin : elle
   * ne passe pas par l'écran de production.
   */
  const needsProduction = requiresProduction(ticket.ticket_type);
  const { data: producers } = needsProduction
    ? await supabase
        .from("profiles")
        .select("id, full_name, role")
        .in("role", ["graphic_designer", "video_editor", "production_manager"])
        .eq("is_active", true)
        .order("full_name")
    : { data: [] };
  const contributor = assignments.find((assignment) => assignment.assignment_role === "contributor");
  const assignment = contributorAssignment(ticket.status);

  /*
   * Requalification : réservée à l'encadrement éditorial, et sans objet sur une
   * demande hors publication (son écran se résume à « c'est fait ») ou déjà
   * clôturée.
   */
  const canRequalify = EDITORIAL_ROLES.includes(profile.role)
    && !isServiceRequest(ticket.ticket_type)
    && !["closed", "cancelled", "rejected", "approved_by_client"].includes(ticket.status);

  const showDiff = Boolean(item && ticket.client_suggestion);
  const segments = showDiff ? diffWords(item!.caption, ticket.client_suggestion!) : [];
  const summary = showDiff ? summarizeDiff(segments) : null;

  return (
    <div className="space-y-6">
      <div>
        <Link href="/retours" className="text-sm text-ink-soft hover:text-ink">
          ← Retours clients
        </Link>
        <h1 className="page-title mt-2">
          {ticket.ticket_number} — {definition.label}
        </h1>
        <p className="mt-1 text-sm text-ink-soft">
          {client?.name}
          {week && ` · semaine ${week.iso_week}`}
          {" · "}
          reçue le{" "}
          {new Intl.DateTimeFormat("fr-FR", {
            dateStyle: "long",
            timeStyle: "short",
            timeZone: "Europe/Paris",
          }).format(new Date(ticket.submitted_at))}
        </p>
        <div className="mt-3 flex flex-wrap gap-2 text-xs">
          <span className="badge bg-canvas text-ink-soft">
            {ticketStatusLabel(ticket.status)}
          </span>
          <span className="badge bg-canvas text-ink-soft">
            {ticketPriorityLabel(ticket.priority)}
          </span>
          {ticket.reopen_count > 0 && (
            <span className="badge bg-state-progress/10 text-state-progress-ink">
              Rouvert {ticket.reopen_count} fois
            </span>
          )}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="space-y-6">
          <section className="card p-4">
            <h2 className="text-sm font-semibold">Demande du client</h2>
            <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed">
              {ticket.description}
            </p>

            {(details.option || details.timecode || details.selection) && (
              <dl className="mt-3 space-y-1 border-t border-line pt-3 text-sm">
                {details.option && (
                  <Detail label="Précision">{labelForOption(definition, details.option)}</Detail>
                )}
                {details.timecode && <Detail label="Timecode">{details.timecode}</Detail>}
                {details.selection && (
                  <Detail label="Passage visé">« {details.selection} »</Detail>
                )}
              </dl>
            )}

            {ticket.created_by_name && (
              <p className="mt-3 text-xs text-ink-faint">
                Envoyée par {ticket.created_by_name}
                {ticket.created_by_email && ` (${ticket.created_by_email})`}
              </p>
            )}

            {Boolean(hashtagDetails.hashtagsRemoved?.length || hashtagDetails.hashtagsAdded?.length) && (
              <dl className="mt-3 space-y-1 border-t border-line pt-3 text-sm">
                {hashtagDetails.hashtagsRemoved?.length ? (
                  <Detail label="Hashtags à retirer">
                    {hashtagDetails.hashtagsRemoved.join(" ")}
                  </Detail>
                ) : null}
                {hashtagDetails.hashtagsAdded?.length ? (
                  <Detail label="Hashtags à ajouter">
                    {hashtagDetails.hashtagsAdded.join(" ")}
                  </Detail>
                ) : null}
                {hashtagDetails.hashtagsProposed?.length ? (
                  <Detail label="Liste demandée">
                    {hashtagDetails.hashtagsProposed.join(" ")}
                  </Detail>
                ) : null}
              </dl>
            )}

            {attachments.length > 0 && (
              <ul className="mt-3 space-y-1 border-t border-line pt-3 text-sm">
                {attachments.map((attachment) => (
                  <li key={attachment.id} className="text-ink-soft">
                    Pièce jointe : {attachment.media_assets?.file_name}
                  </li>
                ))}
              </ul>
            )}
            {/*
              Le type vient du client, qui se trompe souvent. Tant que la
              demande est ouverte, l'encadrement peut la remettre dans la bonne
              famille : c'est ce qui fait apparaître « Confié à » ci-dessous.
            */}
            {canRequalify && (
              <RequalifyTicketType
                ticketId={ticket.id}
                currentType={ticket.ticket_type}
                hasItem={Boolean(item)}
              />
            )}
            {needsProduction && (
              <AssignContributor
                ticketId={ticket.id}
                currentProfileId={contributor?.profile_id ?? null}
                awaitingAssignment={assignment.allowed && assignment.path.length > 0}
                locked={!assignment.allowed}
                candidates={(producers ?? []).map((producer) => ({
                  id: producer.id as string,
                  name: producer.full_name as string,
                  roleLabel: appRoleLabel(producer.role as never),
                }))}
              />
            )}
          </section>

          {item && (
            <section className="card p-4">
              <h2 className="text-sm font-semibold">Contenu concerné</h2>
              <p className="mt-1 text-xs text-ink-faint">
                Publication du {item.scheduled_date} ·{" "}
                {itemApprovalStatusLabel(item.approval_status)}
              </p>
              <p className="mt-2 whitespace-pre-wrap rounded-md bg-canvas px-3 py-2 text-sm">
                {item.caption || "—"}
              </p>
              {item.hashtags?.length > 0 && (
                <p className="mt-2 text-sm text-ink-soft">{item.hashtags.join(" ")}</p>
              )}
            </section>
          )}

          {showDiff && summary && (
            <section className="card p-4">
              <h2 className="text-sm font-semibold">
                Proposition du client
                <span className="ml-2 font-normal text-ink-faint">
                  +{summary.wordsAdded} / −{summary.wordsRemoved} mots
                </span>
              </h2>
              <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed">
                {segments.map((segment, index) => (
                  <span
                    key={index}
                    className={
                      segment.op === "insert"
                        ? "bg-state-approved/15 text-state-approved-ink"
                        : segment.op === "delete"
                          ? "bg-state-changes/15 text-state-changes-ink line-through"
                          : undefined
                    }
                  >
                    {segment.value}
                  </span>
                ))}
              </p>
            </section>
          )}

          <section className="card p-4">
            <h2 className="text-sm font-semibold">Historique interne</h2>
            {comments.length === 0 ? (
              <p className="mt-2 text-sm text-ink-faint">Aucun commentaire.</p>
            ) : (
              <ul className="mt-3 space-y-3">
                {comments.map((comment) => (
                  <li key={comment.id} className="border-l-2 border-line pl-3">
                    <p className="text-xs text-ink-faint">
                      {comment.author_name ?? "Système"} ·{" "}
                      {new Intl.DateTimeFormat("fr-FR", {
                        dateStyle: "short",
                        timeStyle: "short",
                        timeZone: "Europe/Paris",
                      }).format(new Date(comment.created_at))}
                      {comment.visibility === "client_visible" && " · visible client"}
                    </p>
                    <p className="mt-1 whitespace-pre-wrap text-sm">{comment.body}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <aside className="space-y-6">
          <section className="card p-4">
            <h2 className="text-sm font-semibold">Affectations</h2>
            {assignments.length === 0 ? (
              <p className="mt-2 text-sm text-ink-faint">Aucune affectation.</p>
            ) : (
              <ul className="mt-2 space-y-1 text-sm">
                {assignments.map((assignment, index) => (
                  <li key={index} className="text-ink-soft">
                    {assignment.profiles?.full_name}
                    <span className="text-ink-faint">
                      {" "}
                      — {roleLabel(assignment.assignment_role)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <TicketActions
            serviceRequest={isServiceRequest(ticket.ticket_type)}
            ticketType={ticket.ticket_type}
            submittedAt={ticket.submitted_at}
            resolvedAt={ticket.resolved_at}
            ticketId={ticket.id}
            ticketNumber={ticket.ticket_number}
            sheetId={ticket.weekly_sheet_id}
            clientId={ticket.client_id}
            status={ticket.status}
            category={ticket.category}
            clientName={client?.name ?? "Client"}
            staffValidation={(() => {
              // Validée par l'agence : le ticket le dit, au lieu de « le client a validé ».
              const rows = (ticket.weekly_sheet_staff_validations ?? []) as unknown as { validated_by_name: string; created_at: string }[];
              const last = rows.sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
              return last ? { byName: last.validated_by_name, at: last.created_at } : null;
            })()}
            hashtagCorrection={isHashtagCorrection({
              type: ticket.ticket_type,
              clientSuggestion: ticket.client_suggestion,
            })}
            proposedHashtags={hashtagDetails.hashtagsProposed ?? []}
            item={item ? {
              id:item.id,
              caption:item.caption,
              hashtags:item.hashtags ?? [],
              scheduledDate:item.scheduled_date,
              mediaUrl:itemMedia?.url ?? null,
              mediaFileName:item.media_assets?.file_name ?? null,
              mediaKind:item.media_assets?.kind ?? null,
            } : null}
            transitions={transitions.map((t) => ({
              to: t.to,
              label: t.label,
              requiresReason: Boolean(t.requiresReason),
            }))}
          />
        </aside>
      </div>
    </div>
  );
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-2">
      <dt className="font-medium">{label} :</dt>
      <dd className="text-ink-soft">{children}</dd>
    </div>
  );
}

function labelForOption(
  definition: ReturnType<typeof getTicketTypeDefinition>,
  value: string,
): string {
  return definition.options?.find((option) => option.value === value)?.label ?? value;
}

function roleLabel(role: string): string {
  switch (role) {
    case "owner":
      return "référent";
    case "contributor":
      return "production";
    case "reviewer":
      return "contrôle";
    default:
      return "notifié";
  }
}
