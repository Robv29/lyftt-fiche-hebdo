-- Une fiche dont le statut prouve que le client l'a vue doit porter sa date d'envoi.
--
-- Dix-neuf fiches violaient déjà cette règle : dix-sept validées par le client,
-- une partiellement validée, une marquée « envoyée » — toutes sans
-- `sent_to_client_at`. D'où un écart durable entre le travail produit et le
-- travail compté comme livré, que personne ne pouvait trancher : « jamais
-- parti » et « parti sans être noté » se ressemblent dans la base.
--
-- Le chemin fautif est identifié et corrigé dans le même lot :
-- `ensureSheetIsWithClient` promouvait le statut d'une fiche sur laquelle le
-- client venait d'agir, sans jamais poser la date.
--
-- `not valid` est délibéré. Les dix-neuf lignes existantes restent en l'état :
-- leur date d'envoi réelle est inconnue, et l'inventer pour satisfaire une
-- contrainte reviendrait à fabriquer la donnée qu'on cherchait à fiabiliser.
-- La contrainte s'applique à toute écriture nouvelle : l'écart ne peut plus se
-- creuser, et ce qui est passé reste lisible tel quel.
--
-- Six statuts seulement sont exigeants, et c'est volontaire :
-- `new_version_to_send` et `corrections_in_progress` décrivent du travail
-- interne, qui peut précéder n'importe quel envoi — les inclure aurait fait
-- échouer la génération d'une nouvelle version sur une fiche jamais partie.
-- `rejected` et `expired` non plus : une fiche peut périmer avant d'être envoyée.
alter table public.weekly_sheets
  add constraint weekly_sheets_envoi_date_coherente
  check (
    status not in ('sent_to_client', 'partially_approved', 'changes_requested',
                   'awaiting_revalidation', 'approved_by_client', 'tacitly_approved')
    or sent_to_client_at is not null
  )
  not valid;

comment on constraint weekly_sheets_envoi_date_coherente on public.weekly_sheets is
  'Les six statuts qui prouvent que le client a vu la fiche exigent sent_to_client_at : le compte des fiches livrées ne peut plus diverger du statut affiché.';
