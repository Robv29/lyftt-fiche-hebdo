import { redirect } from "next/navigation";
import { createSupabaseServerClient, getCurrentProfile } from "@/lib/supabase/server";
import { appRoleLabel } from "@/lib/domain/types";
import { nextDay, todayInParis } from "@/lib/domain/client-lifecycle";
import { InternalShell } from "@/components/InternalShell";
import { withOverviewCounter, type NavEntry } from "@/lib/domain/internal-nav";
import { EDITORIAL_ROLES } from "@/lib/internal/authorization";
import { PRODUCTION_LEAD_ROLES } from "@/lib/domain/production-board";
import { countUnclassifiedShootings } from "@/lib/shootings/query";
import { readWeeklyAdviceForPopup } from "@/lib/internal/weekly-advice-read";
import { readLatePublications } from "@/lib/internal/late-publications-read";
import { readIncompleteDossiers } from "@/lib/internal/client-dossier-read";
import { readMeetingAlert } from "@/lib/internal/weekly-meeting-read";
import { isMeetingDay, meetingAlertActive } from "@/lib/domain/weekly-meeting";
import { WeeklyAdvicePopup } from "./WeeklyAdvicePopup";
import { LatePublicationsPopup } from "./LatePublicationsPopup";
import { MeetingPopup } from "./MeetingPopup";

/** §8 — La navigation porte la pastille des retours clients à traiter. */
export default async function InternalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const profile = await getCurrentProfile();
  if (!profile) redirect("/login");

  const supabase = await createSupabaseServerClient();

  /*
   * Une pastille ne doit jamais emporter l'application.
   *
   * Le principe était écrit plus bas et appliqué à une partie des lectures
   * seulement : les quatre premières — tickets ouverts, transmissions, les six
   * comptes de production et l'échéance de demain — levaient sans filet, donc
   * mettaient en écran blanc **tous** les écrans internes. Un compteur muet est
   * un désagrément, un écran blanc est une panne. `counted` applique le même
   * rattrapage à toutes.
   */
  const counted = (
    query: PromiseLike<{ count: number | null }>,
    name: string,
  ): Promise<{ count: number | null }> => Promise.resolve(query).then(
    (result) => result,
    (error) => {
      console.error(`[pastille ${name}] lecture impossible`, error);
      return { count: 0 };
    },
  );

  const { count: openTickets } = await counted(
    supabase
      .from("client_tickets")
      .select("id", { count: "exact", head: true })
      .not("status", "in", "(closed,cancelled,rejected,approved_by_client)"),
    "tickets clients",
  );

  const isProduction = ["graphic_designer", "video_editor"].includes(profile.role);
  const managesProduction = EDITORIAL_ROLES.includes(profile.role);

  /*
   * Pastille de la transmission : les fiches que le CRM a poussées et que
   * personne n'a encore prises en charge. C'est le seul endroit où un client
   * fraîchement signé se signale — sans ce compteur, l'onglet reste muet et on
   * découvre le client la veille de son rendez-vous.
   */
  const { count: pendingTransmissions } = managesProduction
    ? await counted(
        supabase
          .from("client_transmissions")
          .select("id", { count: "exact", head: true })
          .eq("statut", "a_traiter"),
        "transmission",
      )
    : { count: 0 };

  /*
   * Pastille de la production : ce qui attend un geste de la personne qui
   * regarde, et rien d'autre.
   *
   * Au studio, ce qu'il y a à produire — les commandes internes à faire et les
   * corrections clients qui lui sont affectées, jusqu'ici muettes. Au community
   * manager, ce qui lui revient : ses commandes livrées, les corrections
   * déposées qu'il doit contrôler, et les versions corrigées qui restent à
   * envoyer au client.
   *
   * Le périmètre des tickets est tenu par la RLS : un graphiste ne compte que
   * ceux qui lui sont affectés, sans que cette requête ait à le redire. Les
   * commandes de production, elles, se lisent en entier depuis que l'équipe
   * voit le plan de charge de l'agence : chaque compte dit donc explicitement
   * ce qui revient à la personne qui regarde. Sans cela, la pastille porterait
   * le travail et le retard de tout le monde.
   */
  // Confiée à moi, ou commandée par moi : le reste est le travail des autres.
  const mineOrAssigned = `assigned_to.eq.${profile.id},requested_by.eq.${profile.id}`;
  /*
   * L'encadrement voyait déjà le retard de toute l'agence — la RLS ne le
   * bornait pas. Seuls les rôles qui gagnent la lecture ont besoin d'être
   * ramenés à leurs propres commandes, sinon la pastille compterait le travail
   * des autres.
   */
  const scopeToMe = !(PRODUCTION_LEAD_ROLES as readonly string[]).includes(profile.role);
  const productionCounts = await Promise.all((
    isProduction
      ? [
          supabase
            .from("production_requests")
            .select("id", { count: "exact", head: true })
            .eq("status", "a_faire")
            .eq("assigned_to", profile.id),
          supabase
            .from("client_tickets")
            .select("id", { count: "exact", head: true })
            .in("category", ["graphic", "video"])
            .in("status", ["assigned", "in_progress", "reopened"]),
        ]
      : [
          supabase
            .from("production_requests")
            .select("id", { count: "exact", head: true })
            .eq("status", "livree")
            .eq("requested_by", profile.id),
          supabase
            .from("client_tickets")
            .select("id", { count: "exact", head: true })
            .in("category", ["graphic", "video"])
            .in("status", ["ready_for_review", "new_version_generated"]),
          /*
           * Commandes qui lui sont confiées. Le responsable de production
           * commande aussi : sans ce compte, ce qu'on lui confie restait muet.
           * Celles déjà en retard sont comptées juste en dessous, pas deux fois.
           */
          supabase
            .from("production_requests")
            .select("id", { count: "exact", head: true })
            .eq("status", "a_faire")
            .eq("assigned_to", profile.id)
            .gte("due_on", todayInParis()),
          // En retard : sans ça, un community manager ou un admin qui ne produit
          // pas lui-même ne voit jamais que la production a pris du retard.
          (() => {
            const overdue = supabase
              .from("production_requests")
              .select("id", { count: "exact", head: true })
              .eq("status", "a_faire")
              .lt("due_on", todayInParis());
            return scopeToMe ? overdue.or(mineOrAssigned) : overdue;
          })(),
          supabase
            .from("client_tickets")
            .select("id", { count: "exact", head: true })
            .in("category", ["graphic", "video"])
            .not("status", "in", "(closed,cancelled,rejected,approved_by_client)")
            .lt("due_at", new Date().toISOString()),
          // Corrections confiées à la personne qui regarde — un responsable de
          // production peut être désigné : sans ça, l'affectation ne se signale nulle part.
          supabase
            .from("client_tickets")
            .select("id, client_ticket_assignments!inner(profile_id, assignment_role)", { count: "exact", head: true })
            .in("category", ["graphic", "video"])
            .in("status", ["assigned", "in_progress", "reopened"])
            .eq("client_ticket_assignments.profile_id", profile.id)
            .eq("client_ticket_assignments.assignment_role", "contributor"),
        ]
  ).map((query, index) => counted(query, `production ${index + 1}`)));
  /*
   * Échéance de production qui tombe demain.
   *
   * Le compteur dit combien il reste à faire ; il ne dit pas quand. Une
   * commande découverte le jour de son terme est une commande livrée en
   * retard : la pastille prévient la veille, tant qu'il reste une journée
   * pour s'y mettre.
   */
  const dueTomorrowQuery = supabase
    .from("production_requests")
    .select("id", { count: "exact", head: true })
    .eq("status", "a_faire")
    .eq("due_on", nextDay(todayInParis()));
  const { count: dueTomorrow } = await counted(
    scopeToMe ? dueTomorrowQuery.or(mineOrAssigned) : dueTomorrowQuery,
    "échéance de demain",
  );

  /*
   * Pastille des comptes rendus de suivi mensuel.
   *
   * Le périmètre est tenu par la RLS : chacun ne compte que les clients qu'il
   * suit, l'encadrement les compte tous. La table ne porte aucun montant, la
   * pastille n'est donc pas réservée à la direction.
   */
  const trackingReportsQuery = counted(
    supabase
      .from("client_tracking_reports")
      .select("id", { count: "exact", head: true })
      .eq("status", "a_faire"),
    "comptes rendus",
  );

  /*
   * Pastille des shootings non classés.
   *
   * Un shooting tourné sans décision de facturation n'est ni facturé ni
   * écarté : c'est le trou par lequel une prestation part sans facture. Il ne
   * se voyait qu'en ouvrant l'onglet ; le point rouge le dit depuis n'importe
   * quel écran.
   *
   * Réservée à la direction, comme l'encart « à classer » de l'onglet :
   * trancher est une décision de facturation, et une pastille que la personne
   * qui la voit ne peut jamais éteindre s'apprend à ignorer — elle emporterait
   * les autres avec elle.
   *
   * Lancée avec la requête précédente : la navigation s'affiche sur chaque
   * écran, elle ne doit pas y ajouter un aller-retour de plus en file.
   */
  /*
   * Une pastille ne doit jamais emporter l'application : la navigation est
   * rendue par toutes les pages internes, donc une lecture qui lève ici les
   * met toutes en erreur. Un compteur muet est un désagrément, un écran blanc
   * est une panne.
   */
  /*
   * Conseils de la semaine.
   *
   * Deux lectures d'une ligne chacune, moins coûteuses que n'importe laquelle
   * des pastilles ci-dessus : la semaine ISO tape l'index d'unicité de
   * `weekly_advice`, et le « déjà vu » tape une clé primaire. Le périmètre est
   * tenu par la RLS, qui ouvre la ligne de la semaine aux trois rôles qui
   * produisent ; le filtre de rôle ici n'évite qu'un aller-retour inutile pour
   * les comptes que la politique laisserait de toute façon les mains vides —
   * commercial, graphiste, monteur.
   *
   * Même durcissement que les pastilles, et pour la même raison : la coquille
   * est rendue par tous les écrans internes. Une pop-up muette est un
   * désagrément, un écran blanc est une panne.
   */
  const weeklyAdviceQuery = EDITORIAL_ROLES.includes(profile.role)
    ? readWeeklyAdviceForPopup(supabase, profile.id).catch((error) => {
        console.error("[conseils hebdo] lecture impossible", error);
        return null;
      })
    : Promise.resolve(null);

  /*
   * Publications en retard.
   *
   * Dans la coquille, et non sur le seul écran Publications : le propriétaire
   * demande l'alerte « dans publication », mais celui qui n'ouvre jamais cet
   * onglet est précisément celui qu'il faut prévenir. C'est le même
   * déplacement que la pastille des shootings, montée dans la navigation parce
   * qu'« elle ne se voyait qu'en ouvrant l'onglet ».
   *
   * Bornée à `EDITORIAL_ROLES` parce que ce sont exactement les trois rôles
   * que `weekly_sheet_items_write` autorise à cocher. Réclamer à un graphiste
   * ou à un commercial un geste que la base lui refuse, c'est la fenêtre qu'on
   * apprend à ignorer.
   *
   * Même durcissement que les pastilles : une lecture qui lève ici met en
   * erreur tous les écrans internes.
   */
  const latePublicationsQuery = EDITORIAL_ROLES.includes(profile.role)
    ? readLatePublications(supabase).catch((error) => {
        console.error("[publications en retard] lecture impossible", error);
        return null;
      })
    : Promise.resolve(null);

  /*
   * Réunion du lundi.
   *
   * Une seule ligne, prise sur l'index d'unicité `(iso_year, iso_week)` : le
   * coût des deux lectures des conseils hebdo, et moins que n'importe laquelle
   * des pastilles de production ci-dessus. Bornée aux trois rôles qui
   * produisent — ce sont exactement ceux que la politique de `weekly_meetings`
   * autorise, le filtre n'évite donc qu'un aller-retour inutile pour les
   * comptes que la base laisserait les mains vides.
   *
   * Même durcissement que les pastilles, et pour la même raison : la coquille
   * est rendue par tous les écrans internes. Une pastille muette est un
   * désagrément, un écran blanc est une panne.
   */
  const meetingAlertQuery = EDITORIAL_ROLES.includes(profile.role)
    ? readMeetingAlert(supabase).catch((error) => {
        console.error("[réunion] lecture impossible", error);
        return null;
      })
    : Promise.resolve(null);

  const [{ count: trackingReports }, unclassifiedShootings, weeklyAdvice, latePublications, meetingAlert] = await Promise.all([
    trackingReportsQuery,
    profile.role === "super_admin"
      ? countUnclassifiedShootings(supabase).catch((error) => {
          console.error("[pastille shootings] lecture impossible", error);
          return 0;
        })
      : Promise.resolve(0),
    weeklyAdviceQuery,
    latePublicationsQuery,
    meetingAlertQuery,
  ]);

  const productionAlert = (dueTomorrow ?? 0) > 0
    ? {
        label: `${dueTomorrow} commande${dueTomorrow! > 1 ? "s" : ""} de production à rendre demain`,
      }
    : null;

  /*
   * Le point, pas le compteur : le geste est le même qu'il y en ait un ou six
   * — ouvrir l'onglet et trancher —, et un troisième nombre dans la barre se
   * lirait comme une charge de travail à abattre. Le compte est dans le
   * libellé, lu au survol et par le lecteur d'écran : une pastille muette se
   * lit « problème » sans dire lequel.
   */
  const shootingAlert = unclassifiedShootings > 0
    ? {
        label: `${unclassifiedShootings} shooting${unclassifiedShootings > 1 ? "s" : ""} sans décision de facturation`,
        // Rouge : une décision attendue, pas une échéance qui approche.
        tone: "decision" as const,
      }
    : null;

  /*
   * Le point rouge des fiches à compléter.
   *
   * Demandé par le propriétaire pour l'ajout express de la réunion : « ça
   * mettra un point rouge dans le côté client pour que du coup le chef de
   * projet vienne remplir complètement la fiche ». Il ne sert pas qu'à cela —
   * un client passé de ponctuel en gestion n'a ni rythme ni jours de
   * publication, et la même pastille le dit.
   *
   * Un point, pas un compteur : le geste est le même qu'il y en ait un ou cinq,
   * et le compte se lit dans le libellé, au survol et par le lecteur d'écran.
   * La lecture est bornée par RLS, et une lecture en échec rend une liste vide
   * — une pastille muette est un désagrément, un écran blanc est une panne.
   */
  /*
   * La pastille ne s'allume que pour ceux qui peuvent remplir la fiche.
   *
   * Remplir un client demande `is_staff_lead()` — direction et responsables de
   * production. Un commercial, lui, **voit** tous les clients de l'agence en
   * lecture : il aurait reçu un point rouge comptant des dossiers de tout le
   * portefeuille qu'il n'a pas le droit de compléter, c'est-à-dire exactement la
   * pastille qu'on apprend à ignorer. La lecture elle-même est économisée du
   * même coup, sur chaque navigation.
   */
  const canFillDossiers = profile.role === "super_admin" || profile.role === "production_manager";
  const incompleteDossiers = canFillDossiers
    ? await readIncompleteDossiers().catch((error: unknown) => {
        console.error("[pastille fiches à compléter] lecture impossible", error);
        return [];
      })
    : [];
  const dossierAlert = incompleteDossiers.length > 0
    ? {
        label: `${incompleteDossiers.length} fiche${incompleteDossiers.length > 1 ? "s" : ""} client${incompleteDossiers.length > 1 ? "s" : ""} à compléter`,
        tone: "decision" as const,
      }
    : null;

  /*
   * Pastille de la réunion du lundi.
   *
   * Rouge — le ton « decision » — et non une échéance qui approche : la réunion
   * attend un geste, aujourd'hui, de la personne qui la voit. Allumée le lundi
   * à partir de 9 h et éteinte par la clôture, jamais par un clic : c'est la
   * demande du propriétaire, et c'est aussi ce qui l'empêche de devenir la
   * pastille qu'on apprend à ignorer — elle ne tient qu'une journée par
   * semaine.
   *
   * L'heure est jugée au serveur, donc au dernier chargement : un onglet
   * ouvert à 8 h 55 garde une navigation éteinte jusqu'au chargement suivant.
   * C'est la pop-up, elle, qui ouvre à l'heure juste — elle compare des
   * instants dans le navigateur.
   */
  const now = new Date();
  const meetingNeedsAttention = Boolean(meetingAlert)
    && meetingAlertActive({ now, status: meetingAlert!.status });
  const meetingNavAlert = meetingNeedsAttention
    ? {
        label: "Réunion de production du lundi à remplir",
        tone: "decision" as const,
      }
    : null;

  /*
   * Pastille des publications en retard.
   *
   * Robin : « sur le menu publication faut mettre la notif rouge si y a
   * besoin ». Le retard n'était signalé que par la pop-up — une fenêtre qu'on
   * ferme, et qui ne revient qu'au chargement suivant. Après l'avoir fermée,
   * plus rien dans l'écran ne dit qu'il reste des publications à cocher.
   *
   * Rouge vif — le ton « decision » — et non une échéance qui approche : la
   * sortie était hier au plus tard, le geste est attendu maintenant.
   *
   * **Seul `late` l'allume.** `awaitingApproval` est en retard aussi, mais sa
   * case est grisée tant que le client n'a pas validé : réclamer un geste que
   * l'écran refuse, c'est la pastille qu'on apprend à ignorer. Même raison que
   * la pastille des fiches à compléter, bornée à ceux qui peuvent les remplir.
   * La lecture, elle, est déjà faite pour la pop-up et bornée aux trois rôles
   * que `weekly_sheet_items_write` autorise à cocher : aucune requête de plus.
   *
   * **Le chiffre est dans la pastille**, et non à côté d'elle — Robin : « avec
   * le chiffre sur le point rouge ». C'est l'exception assumée parmi les
   * alertes, et elle se justifie : un shooting à classer ou une fiche à
   * compléter demandent le même geste qu'il y en ait un ou six, alors qu'un
   * retard de publication se rattrape coche par coche. Le nombre dit donc
   * combien de gestes restent. L'étiquette reste lue au survol et par le
   * lecteur d'écran : un nombre seul se lit « problème » sans dire lequel.
   */
  const latePublicationsCount = latePublications?.late.length ?? 0;
  const publicationAlert = latePublicationsCount > 0
    ? {
        label: `${latePublicationsCount} publication${latePublicationsCount > 1 ? "s" : ""} en retard à confirmer`,
        tone: "decision" as const,
        count: latePublicationsCount,
      }
    : null;

  /*
   * La pop-up est montée dès le lundi, même avant 9 h : elle arme son propre
   * minuteur. La coquille ne décide que du jour — elle seule connaît l'heure de
   * Paris — et de l'état de la réunion.
   */
  const meetingPopup = meetingAlert
    && isMeetingDay(now)
    && meetingAlert.status !== "cloturee"
    ? meetingAlert
    : null;

  // Les requêtes n'ont pas toutes la même forme : seul le compte nous intéresse.
  const productionBadge = (productionCounts as { count: number | null }[]).reduce(
    (total, result) => total + (result.count ?? 0),
    0,
  );

  /*
   * Les entrées de navigation, **filtrées par rôle ici et regroupées ailleurs**.
   *
   * Ce fichier décide qui voit quoi ; `domain/internal-nav.ts` décide de
   * l'ordre et des sections. La séparation n'est pas cosmétique : le
   * regroupement s'applique après le filtrage, donc une section vide
   * disparaît et aucune entrée n'apparaît pour un rôle qui ne l'avait pas. La
   * réorganisation ne change **aucun droit** — un rôle voit exactement ce
   * qu'il voyait, rangé autrement. L'ordre de ce tableau n'a donc plus
   * d'importance pour l'affichage.
   *
   * Quatre jeux de droits, et le quatrième n'était écrit nulle part : le
   * commercial (deux entrées), la production (une), l'encadrement éditorial
   * (toutes), et `observer` — qui voit la liste complète **privée de Réunion
   * et de Transmission**, parce que `managesProduction` les réserve aux trois
   * rôles qui produisent.
   *
   * Le commercial ne produit rien : il prépare des rendez-vous. Sa navigation
   * se limite donc à la carte et aux fiches clients — lui proposer Planning ou
   * Production l'enverrait sur des écrans que la RLS lui laisse vides.
   */
  /*
   * Le compteur de la vue d'ensemble.
   *
   * Robin : « sur vue d'ensemble ajoute point rouge avec nombre d'alerte
   * dessus qu'elles soient rouges ou oranges. » Une alerte qui vit sur une
   * entrée repliée, ou sur un écran qu'on n'ouvre pas ce matin-là, ne se voit
   * pas — et la vue d'ensemble est la seule page que tout le monde ouvre.
   *
   * Le compte se fait **sur la liste déjà construite**, après filtrage par
   * rôle : chacun voit le nombre d'alertes qui le concernent, et personne ne
   * compte un écran que la RLS lui ferme. Recompter les règles ici en aurait
   * fait une seconde vérité, qui aurait divergé au premier ajout d'écran.
   *
   * Les deux teintes comptent pour une. La distinction rouge vif / rouge
   * sourd dit
   * l'urgence, pas l'existence : sur un compteur unique, les séparer
   * obligerait à lire deux chiffres pour savoir s'il se passe quelque chose.
   * La teinte la plus grave reste visible sur l'entrée elle-même.
   */
  const links: NavEntry[] = withOverviewCounter(profile.role === "commercial"
    ? [
        { href: "/implantations", label: "Nos implantations", icon: "map", badge: null },
        { href: "/clients", label: "Clients", icon: "users", badge: null, alert: dossierAlert },
      ]
    : isProduction
    ? [{ href: "/production", label: "Corrections clients", icon: "layers", badge: productionBadge, alert: productionAlert }]
    : [
        { href: "/", label: "Vue d’ensemble", icon: "dashboard", badge: null, overviewCounter: true },
        /*
         * La réunion est rangée dans « Le quotidien », juste après la vue
         * d'ensemble : c'est l'ordre dans lequel le lundi se déroule. Elle
         * n'est proposée qu'aux trois rôles qui produisent — un observateur n'y
         * lirait rien, la politique de `weekly_meetings` ne lui ouvre aucune
         * ligne, et un commercial n'a pas cette liste de liens du tout.
         */
        ...(managesProduction
          ? [{ href: "/reunion", label: "Réunion", icon: "bell", badge: null, alert: meetingNavAlert }]
          : []),
        { href: "/publications", label: "Publications", icon: "send", badge: null, alert: publicationAlert },
        { href: "/fiches", label: "Planning", icon: "calendar", badge: null },
        { href: "/clients", label: "Clients", icon: "users", badge: null, alert: dossierAlert },
        ...(managesProduction
          ? [{ href: "/transmission", label: "Transmission client", icon: "send", badge: pendingTransmissions ?? 0 }]
          : []),
        { href: "/retours", label: "Tickets clients", icon: "message", badge: openTickets ?? 0 },
        { href: "/production", label: "Production", icon: "layers", badge: productionBadge, alert: productionAlert },
        { href: "/comptes-rendus", label: "Comptes rendus", icon: "chart", badge: trackingReports ?? 0 },
        { href: "/shootings", label: "Shootings", icon: "camera", badge: null, alert: shootingAlert },
        { href: "/indicateurs", label: "Indicateurs", icon: "chart", badge: null },
        { href: "/historique", label: "Historique", icon: "clock", badge: null },
        { href: "/implantations", label: "Nos implantations", icon: "map", badge: null },
        /*
         * La liste des événements locaux se tient à la main, une fois par mois.
         * Toute l'équipe éditoriale la lit — savoir ce qui arrive dans la ville
         * d'un client sert à qui prépare les publications. Seuls le gérant et
         * le chef de projet y écrivent : la politique de la table le dit, et le
         * formulaire disparaît pour les autres plutôt que d'échouer au clic.
         */
        ...(managesProduction
          ? [{ href: "/evenements-locaux", label: "Événements locaux", icon: "calendar", badge: null }]
          : []),
        ...(profile.role === "super_admin"
          ? [
              { href: "/budget", label: "Budget", icon: "euro", badge: null },
              { href: "/utilisateurs", label: "Équipe", icon: "settings", badge: null },
            ]
          : []),
      ]);

  return (
    <>
      <InternalShell profile={{ name: profile.full_name, role: appRoleLabel(profile.role) }} links={links}>{children}</InternalShell>
      {/*
        Hors de la coquille : la pop-up se rend dans `<body>` par un portail, et
        la placer dans `<main>` l'aurait mêlée à la cascade d'animations des
        blocs de page pour rien.

        Elle ne décide pas elle-même si elle doit s'ouvrir un jour : c'est
        `seen`, lu en base, qui tranche. Elle décide seulement du moment, en
        comparant l'heure de l'appareil à l'instant d'ouverture.
      */}
      {/*
        Une seule modale à la fois, et les conseils gagnent.

        Trois raisons. Les conseils ne s'ouvrent qu'une fois par personne et par
        semaine, et s'éteignent par une ligne « déjà vu » : étouffés, ils sont
        perdus jusqu'au lundi suivant, alors que l'alerte de retard revient au
        chargement suivant. La collision ne dure qu'une après-midi par semaine.
        Et surtout, deux fenêtres de ce motif ouvertes ensemble laisseraient la
        page **non défilable** : chacune sauvegarde puis restaure
        `document.body.style.overflow`, donc la seconde capturerait la valeur
        déjà passée à `"hidden"` et la restaurerait en sortant — avec, en prime,
        deux pièges à focus sur le même écouteur `keydown`.

        L'enchaînement se règle seul, sans machinerie : fermer les conseils
        enregistre « vu » puis rafraîchit, la coquille se re-rend, `seen` passe
        à vrai, et l'alerte de retard s'ouvre juste après.

        Les deux îles sont montées ensemble : s'effacer l'une l'autre rendait
        l'alerte de retard muette tout le lundi matin — précisément la matinée
        où sa fenêtre porte le week-end. L'alerte s'ouvre donc tout de suite et
        se retire juste avant l'instant des conseils, qui prennent la place à
        14 h 30. Et l'île reste dans l'arbre même sans retard : la démonter
        quand le compte retombe à zéro la ferait resurgir au compte suivant,
        par-dessus la checklist en cours.
      */}
      {/*
        L'ordre d'urgence du lundi, et il est explicite :
        **réunion > publications en retard > conseils de la semaine**.

        La réunion passe devant parce qu'elle est le seul des trois à réclamer
        un geste collectif daté — l'équipe est dans la salle à 9 h, elle n'y est
        plus à 11 h — et parce qu'elle ne tient qu'une journée par semaine : son
        privilège ne peut pas devenir la règle. Les deux autres ne sont pas
        perdus pour autant, et c'est ce qui rend l'arbitrage honnête :

        - l'alerte de retard s'ouvre toujours le lundi avant 9 h — précisément
          la matinée où sa fenêtre porte le week-end — puis se retire une
          seconde avant l'ouverture de la réunion, par le même `yieldAt` qui la
          faisait déjà céder aux conseils. Elle revient au chargement suivant,
          une fois la réunion clôturée ;
        - les conseils ne sont pas montés du tout ce lundi-là. Leur instant
          d'ouverture est 14 h 30, soit en pleine escalade : ils ne seraient pas
          seulement en collision, ils passeraient par-dessus la fenêtre qui
          vient d'annoncer l'e-mail aux dirigeants. Rien n'est perdu — leur
          ligne « déjà vu » ne s'écrit qu'à la fermeture, et leur instant
          d'ouverture est déjà passé : ils s'ouvrent au chargement suivant, dès
          la réunion clôturée, sinon mardi.

        Et c'est toujours la même raison technique qui interdit d'en ouvrir deux
        à la fois : chacune sauvegarde puis restaure `document.body.style.overflow`,
        donc la seconde capturerait la valeur déjà passée à `"hidden"` et la
        restaurerait en sortant — la page resterait **non défilable**.

        **Au-dessus des trois : la réunion tenue en plein écran.** Elle s'ouvre
        d'un clic depuis `/reunion`, donc depuis une *page* — or cette mise en
        page n'est pas re-rendue lors d'une navigation côté client, et aucune
        propriété ne peut donc prévenir ces trois îles. L'arbitrage passe par un
        verrou hors de React (`components/modalFloor.ts`) : la surface prend la
        parole en s'ouvrant, et les trois pop-ups ci-dessous se taisent tant
        qu'elle l'a. Rien n'est perdu — chacune revient au chargement suivant,
        c'est déjà sa règle. Inviter à ouvrir la réunion par-dessus la réunion en
        cours n'aurait aucun sens, et laisserait en prime la page non défilable.
      */}
      {meetingPopup ? <MeetingPopup view={meetingPopup}/> : null}
      {weeklyAdvice && !weeklyAdvice.seen && !meetingPopup ? <WeeklyAdvicePopup advice={weeklyAdvice}/> : null}
      {latePublications
        ? <LatePublicationsPopup
            view={latePublications}
            yieldAt={meetingPopup
              ? meetingPopup.opensAt
              : weeklyAdvice && !weeklyAdvice.seen ? weeklyAdvice.opensAt : null}/>
        : null}
    </>
  );
}
