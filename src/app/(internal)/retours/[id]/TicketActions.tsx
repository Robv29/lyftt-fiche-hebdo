"use client";

import { useRef, useState, useTransition } from "react";
import { addTicketComment, correctAndValidateWithoutClient, pinClientHashtags, prepareCorrectionForClient, resolveServiceRequest, sendCorrectionToClient, transitionTicket, validateWithoutClient, type InternalActionResult } from "@/lib/internal/actions";
import { isServiceRequestOverdue, serviceRequestAgeInDays, serviceRequestAlertDays, type TicketType } from "@/lib/domain/ticket-types";
import { Icon } from "@/components/Icon";
import { deliverTicketMedia } from "../../production/actions";
import { uploadMediaDirect } from "@/lib/media/direct-upload";

interface Transition { to:string; label:string; requiresReason:boolean }

export function TicketActions({ ticketId, ticketNumber, sheetId, clientId, item, category, status, clientName, transitions, serviceRequest, ticketType, submittedAt, resolvedAt, staffValidation, hashtagCorrection, proposedHashtags }: {
  ticketId:string; ticketNumber:string; sheetId:string; clientId:string; category:string; status:string; clientName:string;
  /** La demande porte sur les hashtags — par son type, ou par le « # » de la proposition client. */
  hashtagCorrection:boolean;
  /** Liste résultant de ce que le client a coché dans le formulaire des hashtags. */
  proposedHashtags:string[];
  /** Correction validée par l'agence, sans renvoi au client : qui et quand. */
  staffValidation:{ byName:string; at:string } | null;
  item:{
    id:string; caption:string; hashtags:string[]; scheduledDate:string;
    /** Média actuellement rattaché : c'est celui que verra le client. */
    mediaUrl:string|null; mediaFileName:string|null; mediaKind:string|null;
  } | null;
  transitions:Transition[];
  /** Demande hors publication : ni correction, ni renvoi pour revalidation. */
  serviceRequest:boolean;
  /** Le délai d'alerte et les mots employés dépendent de la nature exacte. */
  ticketType:TicketType;
  submittedAt:string;
  resolvedAt:string|null;
}) {
  const [pending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<InternalActionResult | null>(null);
  const [message, setMessage] = useState("");
  const [copied, setCopied] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [reviewUrl, setReviewUrl] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const correctionFormRef = useRef<HTMLFormElement>(null);
  const [dragging, setDragging] = useState(false);
  const [deposited, setDeposited] = useState(false);
  const prepared = Boolean(message) || ["new_version_generated", "sent_back_to_client", "approved_by_client", "closed"].includes(status);
  const sent = ["sent_back_to_client", "approved_by_client", "closed"].includes(status);
  const approved = ["approved_by_client", "closed"].includes(status);

  const run = (action:()=>Promise<InternalActionResult>, onSuccess?:(result:InternalActionResult)=>void) => startTransition(async()=>{
    const result = await action(); setFeedback(result); if (result.ok) onSuccess?.(result);
  });

  /*
   * Valider à la place du client : deux confirmations, dont la seconde dit
   * noir sur blanc ce que le geste engage. L'action serveur refuse d'agir sans
   * elles, et l'historique gardera qui a validé.
   */
  const confirmStaffValidation = () =>
    window.confirm(`Valider cette correction sans la renvoyer à ${clientName} ?`)
    && window.confirm(`Seconde confirmation : ${clientName} ne reverra pas ce texte avant publication. Ce contenu sera marqué validé — la fiche ne l’est que si tous ses autres contenus le sont déjà — et l’historique indiquera qu’il l’a été par vous, sans renvoi au client.`);

  /*
   * Dépôt du fichier corrigé. Ouvert à tout le monde : le graphiste depuis la
   * production, le community manager depuis ici quand il corrige lui-même une
   * broutille. C'est la même action serveur dans les deux cas — un seul chemin
   * pour un seul fichier.
   */
  const deposit = async (file:File) => {
    /*
     * Le fichier part au stockage depuis le navigateur, puis seul son
     * identifiant rejoint l'action : une vidéo dépasse le corps admis.
     */
    const upload = await uploadMediaDirect({ file, clientId, sheetId });
    if (!upload.ok || !upload.mediaAssetId) {
      setFeedback({ ok:false, message: upload.message ?? "Envoi impossible." });
      return;
    }
    const formData = new FormData();
    formData.set("ticketId", ticketId);
    formData.set("mediaAssetId", upload.mediaAssetId);
    startTransition(async()=>{
      const result = await deliverTicketMedia(formData);
      setFeedback(result);
      if (result.ok) setDeposited(true);
    });
  };

  /*
   * Une demande hors publication n'a rien à corriger ni à renvoyer : le
   * parcours en quatre étapes ne s'y applique pas. Un seul geste suffit —
   * dire que c'est traité — et l'attente se signale au-delà de trois jours.
   */
  if (serviceRequest) {
    const done = Boolean(resolvedAt) || status === "closed";
    const overdue = isServiceRequestOverdue({ type: ticketType, submittedAt, resolvedAt });
    const days = Math.floor(serviceRequestAgeInDays(submittedAt));
    /*
     * Une envie ne se « traite » pas : elle se prend en compte en écrivant la
     * fiche de la semaine suivante. Même geste, mêmes écrans — d'autres mots,
     * et un délai d'alerte qui est celui de la fiche à venir, pas celui d'une
     * réponse due.
     */
    const wish = ticketType === "weekly_wish";
    const alertDays = serviceRequestAlertDays(ticketType);

    return <div className="space-y-5">
      {feedback?.message && <p className={`rounded-xl border px-4 py-3 text-sm ${feedback.ok ? "border-state-approved/30 bg-state-approved/5 text-state-approved-ink" : "border-state-changes/30 bg-state-changes/5 text-state-changes-ink"}`}>{feedback.message}</p>}

      <section className={`card p-5 ${overdue ? "border-2 border-state-changes bg-state-changes/5" : done ? "border-state-approved/40 bg-[#f6fdf9]" : ""}`}>
        <p className="eyebrow">{wish ? "Envie pour la semaine suivante" : "Demande hors publication"}</p>
        <h2 className="mt-1 font-semibold">
          {done
            ? wish ? "Envie prise en compte" : "Demande traitée"
            : overdue
              ? wish ? `En attente depuis ${days} jours` : `Sans réponse depuis ${days} jours`
              : wish ? "À prendre en compte" : "À traiter"}
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-ink-soft">
          {done
            ? wish
              ? "Rien de plus à faire : l’envie est prise en compte."
              : "Rien de plus à faire : le client a eu sa réponse."
            : overdue
              ? wish
                ? `Passé ${alertDays} jours, l’envie de ${clientName} porte sur une semaine déjà commencée. Intégrez-la à la fiche à venir ou dites-lui pourquoi ce ne sera pas possible, puis marquez-la prise en compte.`
                : `Passé ${alertDays} jours sans réponse, une demande client se transforme en reproche. Répondez à ${clientName}, puis marquez-la traitée.`
              : wish
                ? `Tenez-en compte en préparant la fiche de ${clientName}, puis marquez l’envie prise en compte.`
                : `Répondez à ${clientName} par le canal habituel, puis marquez la demande comme traitée.`}
        </p>

        {!done && (
          <button
            type="button"
            className="btn-primary mt-4"
            disabled={pending}
            onClick={() => run(() => resolveServiceRequest(ticketId))}
          >
            <Icon name="check" className="h-4 w-4"/>
            {pending ? "Enregistrement…" : wish ? "C’est noté" : "C’est fait"}
          </button>
        )}
      </section>
    </div>;
  }

  return <div className="space-y-5">
    <section className="card overflow-hidden">
      <div className="border-b p-4"><p className="eyebrow">Parcours de correction</p><h2 className="mt-1 font-semibold">4 étapes, sans changement d’écran</h2></div>
      <ol className="grid grid-cols-4 gap-1 p-3" aria-label="Progression du ticket">
        <Step number="1" label="Demande" complete />
        <Step number="2" label="Correction" complete={prepared}/>
        <Step number="3" label="Envoi" complete={sent}/>
        <Step number="4" label="Validation" complete={approved}/>
      </ol>
    </section>

    {feedback?.message && <p role="status" className={`rounded-xl border px-4 py-3 text-sm ${feedback.ok ? "border-state-approved/30 bg-state-approved/5 text-state-approved-ink" : "border-state-changes/30 bg-state-changes/5 text-state-changes-ink"}`}>{feedback.message}</p>}

    {!sent && <section className="card p-4 sm:p-5">
      <div className="flex items-start gap-3"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#edf4ff] text-sm font-bold text-[#0759e6]">2</span><div><h2 className="font-semibold">Appliquer la correction</h2><p className="mt-1 text-xs text-ink-faint">Modifiez directement les éléments concernés. La nouvelle version et le lien client seront créés ensemble.</p></div></div>
      <form action={(formData)=>{ formData.set("ticketId",ticketId); formData.set("sheetId",sheetId); if(item) formData.set("itemId",item.id); run(()=>prepareCorrectionForClient(formData),(result)=>{setMessage(result.messageBody ?? "");setReviewUrl(result.reviewUrl ?? "");}); }} ref={correctionFormRef} className="mt-5 space-y-4">
        {!item && <><input type="hidden" name="caption" value=""/><input type="hidden" name="hashtags" value=""/></>}
        {item && <>
          <div><label className="label" htmlFor="correctedCaption">Texte corrigé</label><textarea id="correctedCaption" name="caption" rows={7} className="field" lang="fr" spellCheck defaultValue={item.caption}/></div>
          <div>
            <label className="label" htmlFor="correctedHashtags">Hashtags corrigés</label>
            {/* La liste cochée par le client, quand il en a coché une : c'est elle qu'il attend, pas celle d'aujourd'hui. */}
            <textarea id="correctedHashtags" name="hashtags" rows={2} className="field" defaultValue={(proposedHashtags.length ? proposedHashtags : item.hashtags).join(" ")}/>
            {proposedHashtags.length > 0 && <p className="mt-1 text-[11px] text-ink-faint">Liste demandée par le client, reprise telle quelle.</p>}
            {/*
              Corriger la publication ne suffisait pas : la fiche suivante
              repartait de la bibliothèque du client, qui contient toujours les
              hashtags qu'il a fait retirer. AUDIOPTIC a redemandé la même
              correction treize fois. Un geste, ici, pour que la liste devienne
              sa référence — jamais en silence, et tracé sur le ticket.
            */}
            {hashtagCorrection && (
              <div className="mt-3 rounded-xl border border-[#cfe0ff] bg-[#f4f8ff] p-3">
                <p className="text-xs leading-relaxed text-ink-soft">
                  Ce sont les hashtags habituels de {clientName} ? Retenez-les dans sa fiche :
                  les prochaines fiches partiront de cette liste au lieu d’en retirer une autre
                  chaque semaine.
                </p>
                <button
                  type="button"
                  className="btn-secondary mt-2"
                  disabled={pending}
                  onClick={()=>{
                    const form = correctionFormRef.current;
                    if (!form) return;
                    const list = String(new FormData(form).get("hashtags") ?? "").trim();
                    if (!list) { setFeedback({ ok:false, message:"La liste est vide : il n’y a rien à retenir." }); return; }
                    if (!window.confirm(`Retenir ces hashtags comme référence de ${clientName} ?\n\n${list}\n\nLes prochaines fiches partiront de cette liste. L’historique du ticket en gardera la trace.`)) return;
                    const data = new FormData();
                    data.set("ticketId", ticketId); data.set("clientId", clientId);
                    data.set("hashtags", list); data.set("confirmation", "double");
                    run(()=>pinClientHashtags(data));
                  }}
                >
                  <Icon name="check" className="h-4 w-4"/>Retenir ces hashtags pour {clientName}
                </button>
              </div>
            )}
          </div>
          <div><label className="label" htmlFor="correctedDate">Date de publication</label><input id="correctedDate" name="scheduledDate" type="date" className="field" defaultValue={item.scheduledDate}/></div>
        </>}
        {["graphic","video"].includes(category) && <div className="rounded-2xl border border-line bg-canvas p-4">
          <p className="label">Média corrigé</p>
          {/*
            Le fichier se dépose ici comme dans l'écran de production : c'est le
            même geste, le même fichier, et le community manager voit enfin ce
            que la production a livré au lieu d'un champ vide.
          */}
          {item?.mediaUrl && !deposited && (
            <figure className="mt-3 overflow-hidden rounded-xl border border-line bg-white">
              {item.mediaKind === "video"
                ? <video src={item.mediaUrl} controls playsInline className="block max-h-48 w-full bg-black object-contain"/>
                // eslint-disable-next-line @next/next/no-img-element
                : <img src={item.mediaUrl} alt={item.mediaFileName ?? "Média de la publication"} className="block max-h-48 w-full object-contain"/>}
              <figcaption className="truncate border-t px-3 py-2 text-[11px] text-ink-faint">{item.mediaFileName}</figcaption>
            </figure>
          )}
          <div
            role="presentation"
            onDragOver={(event)=>{event.preventDefault();setDragging(true);}}
            onDragLeave={()=>setDragging(false)}
            onDrop={(event)=>{event.preventDefault();setDragging(false);const file=event.dataTransfer.files?.[0];if(file)void deposit(file);}}
            onClick={()=>fileRef.current?.click()}
            className={`mt-3 cursor-pointer rounded-xl border-2 border-dashed px-4 py-5 text-center transition-colors ${dragging ? "border-[#1468ff] bg-[#f0f6ff]" : deposited ? "border-state-approved/50 bg-state-approved/5" : "border-line bg-white hover:bg-canvas"}`}
          >
            <Icon name={deposited ? "check" : "upload"} className={`mx-auto h-5 w-5 ${deposited ? "text-state-approved-ink" : "text-ink-faint"}`}/>
            <p className="mt-2 text-xs font-semibold">{deposited ? "Nouveau fichier déposé" : item?.mediaUrl ? "Déposer un fichier corrigé" : "Déposer le fichier corrigé"}</p>
            <p className="mt-1 text-[11px] text-ink-faint">ou cliquez pour le choisir</p>
            <input
              ref={fileRef}
              type="file"
              accept={category === "video" ? "video/*" : "image/*"}
              className="hidden"
              onChange={(event)=>{const file=event.target.files?.[0];if(file)void deposit(file);event.target.value="";}}
            />
          </div>
          <details className="mt-3">
            <summary className="cursor-pointer text-[11px] text-ink-faint">Le fichier est hébergé ailleurs</summary>
            <input id="mediaExternalUrl" name="mediaExternalUrl" type="url" className="field mt-2" placeholder="https://drive.google.com/…"/>
          </details>
        </div>}
        {/*
          Deux issues à une correction : la renvoyer au client pour qu'il la
          valide, ou la valider soi-même quand c'est une broutille — la même
          correction est enregistrée dans les deux cas.
        */}
        <div className="grid gap-2 sm:grid-cols-2">
          <button type="submit" className="btn-primary w-full" disabled={pending}><Icon name="send" className="h-4 w-4"/>{pending ? "Préparation…" : "Enregistrer et renvoyer au client"}</button>
          {/*
            Pas de soumission du formulaire : React le vide à chaque envoi, et
            une confirmation annulée effaçait le texte corrigé. On lit les champs
            sans soumettre ; le texte reste en place tant que rien n'est validé.
          */}
          <button
            type="button"
            className="btn-secondary w-full"
            disabled={pending}
            onClick={()=>{
              const form = correctionFormRef.current;
              if (!form || !form.reportValidity() || !confirmStaffValidation()) return;
              const formData = new FormData(form);
              formData.set("ticketId",ticketId); formData.set("sheetId",sheetId); if(item) formData.set("itemId",item.id);
              formData.set("confirmation","double");
              run(()=>correctAndValidateWithoutClient(formData));
            }}
          >
            <Icon name="check" className="h-4 w-4"/>Enregistrer et valider sans renvoi
          </button>
        </div>
        <p className="text-[11px] text-ink-faint">
          « Valider sans renvoi » marque ce contenu validé à la place du client, après une double confirmation. L’historique le distingue d’une validation du client.
        </p>
      </form>
    </section>}

    {message && !sent && <section className="card reveal-panel border-[#b9d2ff] p-4 sm:p-5">
      <div className="flex items-start gap-3"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#edf4ff] text-sm font-bold text-[#0759e6]">3</span><div><h2 className="font-semibold">Envoyer au client</h2><p className="mt-1 text-xs text-ink-faint">Le message contient déjà le lien de validation de la nouvelle version.</p></div></div>
      <textarea className="field mt-4 font-mono text-xs" rows={11} value={message} onChange={(event)=>{setMessage(event.target.value);setCopied(false)}} aria-label="Message WhatsApp prêt à envoyer"/>
      {/*
        On copie ce qu'on veut — le lien seul ou le message entier — on l'envoie
        par le canal habituel, puis on déclare l'envoi fait. Ouvrir WhatsApp à
        la place du community manager enregistrait un envoi avant qu'il ait eu
        lieu : le ticket disait « envoyé » et le client n'avait rien reçu.
      */}
      <div className="mt-3 grid gap-2 sm:grid-cols-3">
        <button type="button" className="btn-secondary" disabled={!reviewUrl} onClick={async()=>{await navigator.clipboard.writeText(reviewUrl);setLinkCopied(true);setCopied(false)}}>{linkCopied ? "Lien copié" : "Copier le lien"}</button>
        <button type="button" className="btn-secondary" onClick={async()=>{await navigator.clipboard.writeText(message);setCopied(true);setLinkCopied(false)}}>{copied ? "Message copié" : "Copier le message"}</button>
        <button type="button" className="btn-primary" disabled={pending} onClick={()=>{ const formData=new FormData();formData.set("ticketId",ticketId);formData.set("sheetId",sheetId);formData.set("body",message);formData.set("recipientLabel",clientName);run(()=>sendCorrectionToClient(formData)) }}><Icon name="check" className="h-4 w-4"/>C&apos;est envoyé</button>
      </div>
      {/* Correction déjà préparée : on peut encore choisir de la valider soi-même plutôt que de l'envoyer. */}
      <button
        type="button"
        className="mt-3 text-xs font-semibold text-[#0759e6] hover:underline disabled:opacity-50"
        disabled={pending}
        onClick={()=>{
          if (!confirmStaffValidation()) return;
          const formData=new FormData(); formData.set("ticketId",ticketId); formData.set("sheetId",sheetId); formData.set("confirmation","double");
          run(()=>validateWithoutClient(formData));
        }}
      >
        Ne pas l’envoyer : valider sans renvoi au client
      </button>
    </section>}

    {sent && !approved && <section className="rounded-2xl border border-[#cfe0ff] bg-[#f4f8ff] p-5"><p className="eyebrow text-[#0759e6]">Étape 4</p><h2 className="mt-1 font-semibold">En attente du client</h2><p className="mt-2 text-sm text-ink-soft">Le client a reçu la nouvelle version. Dès qu’il clique sur « Valider », le ticket et la fiche se mettent à jour automatiquement.</p></section>}
    {approved && (staffValidation
      ? <section className="rounded-2xl border border-[#f5d9a8] bg-[#fff8ec] p-5 text-[#8a5700]"><Icon name="check" className="h-6 w-6"/><h2 className="mt-3 font-semibold">Correction validée par l’agence</h2><p className="mt-1 text-sm">Validée par {staffValidation.byName} le {new Intl.DateTimeFormat("fr-FR", { dateStyle:"long", timeStyle:"short", timeZone:"Europe/Paris" }).format(new Date(staffValidation.at))}, sans renvoi au client. L’historique en garde la trace.</p></section>
      : <section className="rounded-2xl border border-state-approved/30 bg-state-approved/5 p-5 text-state-approved-ink"><Icon name="check" className="h-6 w-6"/><h2 className="mt-3 font-semibold">Correction validée</h2><p className="mt-1 text-sm">Le client a validé la nouvelle fiche. Ce ticket peut être archivé.</p></section>)}

    <details className="card p-4"><summary className="cursor-pointer text-sm font-semibold">Actions avancées et notes internes</summary><div className="mt-4 space-y-4 border-t pt-4">
      <div className="flex flex-col gap-2">{transitions.map((transition)=><button key={transition.to} type="button" className="btn-secondary justify-start" disabled={pending || transition.requiresReason} onClick={()=>{const data=new FormData();data.set("ticketId",ticketId);data.set("nextStatus",transition.to);run(()=>transitionTicket(data))}}>{transition.label}{transition.requiresReason && " — depuis la vue avancée"}</button>)}</div>
      <form action={(data)=>{data.set("ticketId",ticketId);run(()=>addTicketComment(data))}} className="space-y-2"><label className="label" htmlFor="internalComment">Note interne</label><textarea id="internalComment" name="body" rows={3} className="field"/><input type="hidden" name="visibility" value="internal"/><button className="btn-secondary" disabled={pending}>Ajouter la note</button></form>
      <p className="text-xs text-ink-faint">Ticket {ticketNumber}</p>
    </div></details>
  </div>;
}

function Step({number,label,complete}:{number:string;label:string;complete:boolean}) { return <li className="min-w-0 text-center"><span className={`mx-auto grid h-8 w-8 place-items-center rounded-full text-xs font-bold ${complete ? "bg-[#1468ff] text-white" : "bg-canvas text-ink-faint"}`}>{complete ? <Icon name="check" className="h-4 w-4"/> : number}</span><span className="mt-1 block truncate text-[10px] text-ink-faint">{label}</span></li> }
