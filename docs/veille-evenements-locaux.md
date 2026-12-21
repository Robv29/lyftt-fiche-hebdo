# Veille des événements locaux

Procédure suivie chaque semaine pour alimenter la table `editorial_local_events`.
Elle sert d'unique référence : la tâche planifiée hebdomadaire
(`~/.claude/scheduled-tasks/veille-evenements-locaux/`) pointe sur ce fichier.

## Ce que fait cette veille, et ce qu'elle ne fait pas

La table `editorial_local_events` ne contient **que ce qui ne se calcule pas** :
un match, un concert, une brocante, une date du Tournoi des Six Nations.
Tout ce qui se calcule — Pâques, la fête des mères, Halloween — vit dans
`src/lib/domain/editorial-events.ts` et ne doit **jamais** être saisi ici.

## 1. Relever les villes du portefeuille

La ville n'est pas une colonne : elle vit dans le JSON de `clients.notes`, sous
`brandProfile.city`, et la typologie sous `brandProfile.clientType`. La seule
source de vérité côté code est `readPortfolioCities()`
(`src/lib/internal/portfolio-cities.ts`). En SQL, l'équivalent utile :

```sql
select notes::jsonb -> 'brandProfile' ->> 'city'       as ville,
       notes::jsonb -> 'brandProfile' ->> 'clientType' as typologie,
       count(*) as clients
from clients
where is_active is true
  and client_kind = 'gestion'
  and (contract_end_date is null or contract_end_date >= current_date)
group by 1, 2
order by 1, 2;
```

**Le filtre sur `contract_end_date` n'est pas un détail** : un dossier dont la
date de fin est passée compte comme « gestion terminée » (`clientLifecycle()`
dans `src/lib/domain/client-lifecycle.ts`) et sort du portefeuille. Chercher un
match pour une ville qui n'a plus que des dossiers terminés est du travail
perdu. Si le résultat paraît trop maigre, le dire à Robin plutôt que de forcer :
c'est souvent une date de fin qu'on a oublié de repousser.

Une ville avec plusieurs bars ou restaurants mérite plus d'efforts qu'une ville
avec un seul client « commerce ».

## 2. Chercher, par source

Horizon : **les 90 prochains jours**. Au-delà, l'information bouge encore.

### Rugby

- Pro D2 (US Montauban) : `https://prod2.lnr.fr/calendrier-et-resultats/<saison>/j<N>`
  — par exemple `/2026-2027/j17`. Le sélecteur de journée change l'URL, donc on
  peut passer de journée en journée directement.
- Top 14 (Stade Toulousain, Castres Olympique) : même schéma sur
  `https://top14.lnr.fr/calendrier-et-resultats/<saison>/j<N>`.
- L'**équipe citée en premier reçoit**. Ne retenir que les matchs à domicile
  dans une ville du portefeuille.
- La LNR annonce d'abord une journée (« jeudi 28 – vendredi 29 janvier ») puis
  fixe le jour et l'heure quelques semaines avant. Tant que la plage couvre deux
  jours : `approximate = true`.

### Football

- Toulouse FC : la programmation LFP n'est publiée qu'à quelques semaines. Les
  agrégateurs donnent le samedi mais se contredisent sur l'heure, donc
  `approximate = true` jusqu'à confirmation sur le site du club ou de la LFP.

### Tournoi des Six Nations et autres matchs de l'équipe de France

Ils ne concernent pas une ville : `city = null`, donc tout le portefeuille.
Dates vérifiées sur Wikipédia ou ffr.fr.

### Culture et vie locale

- Montauban : l'agenda officiel `montauban.com`. Attention, il pagine avec
  `?tx_paginate[currentPage]=N&cHash=…` ; un simple `?page=2` est ignoré.
- Toulouse : `toulouse.fr` et l'agenda de Toulouse Métropole.
- Les autres villes : agenda de la mairie, à une ou deux pages.

`WebSearch` est orienté États-Unis et ne couvre pas les agendas français :
lire les pages directement avec le navigateur.

## 3. Écrire en base, sans doublon

L'index unique porte sur `(coalesce(city_key, ''), event_date, label)`. Avant
d'insérer, relever ce qui existe déjà sur la période :

```sql
select label, city, event_date from editorial_local_events
where event_date between current_date and current_date + 90
order by event_date;
```

Puis insérer :

```sql
insert into editorial_local_events
  (label, city, city_key, event_date, angle, types, approximate)
values
  ('US Montauban – Biarritz à Sapiac', 'Montauban', 'montauban', '2027-01-15',
   'proposer l''avant-match aux supporters et les accueillir à la sortie de Sapiac',
   array['bar','restaurant'], false);
```

- `city_key` se calcule comme `cityKey()` dans `src/lib/domain/local-events.ts` :
  minuscules, sans accent, sans code postal.
- `label` : 90 caractères au plus, le lieu compris quand il aide.
- `angle` : la suite de « c'est l'occasion de… », 160 caractères au plus.
- `types` : les typologies clients concernées. Un match sert surtout les bars et
  les restaurants ; n'y ajouter `commerce` que si le commerce en question peut
  réellement en faire quelque chose.
- `approximate = true` dès que le jour n'est pas figé. Le message client dit
  alors « autour du … » au lieu d'inventer une date ferme.

## 4. Rendre compte

Dire à Robin ce qui a été ajouté, pour quels clients, et ce qui reste à
confirmer. Les villes sans rien de prévu remontent déjà toutes seules dans
l'alerte du 1er du mois (`src/app/api/maintenance/veille-evenements/route.ts`).

## Règle qui ne se négocie pas

Aucune date inventée. Si une source est muette ou incohérente, on n'insère pas
et on le dit. Un faux rendez-vous dans un message client coûte plus cher qu'un
mois sans proposition.
