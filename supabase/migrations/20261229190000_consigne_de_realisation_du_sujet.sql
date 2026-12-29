-- La consigne de réalisation, à côté du sujet, aux deux endroits où le sujet
-- vit déjà : la fiche dès qu'elle existe, la réunion tant qu'elle reste à
-- créer. Mêmes deux destinations, même règle de préséance — une troisième
-- notion aurait dédoublé la règle au lieu de la suivre.
--
-- Le sujet dit QUOI publier, celle-ci dit COMMENT le faire : l'angle, les
-- plans, le ton. Sans elle, le graphiste et le vidéaste reçoivent un titre et
-- inventent le reste.
--
-- Nullable, et sans valeur par défaut : les sujets déjà écrits n'en portent
-- pas, et leur en inventer une serait pire que son absence. C'est l'écran de
-- la réunion qui la réclame désormais, pas la base.
alter table public.weekly_sheets add column if not exists topic_how text;
alter table public.weekly_meeting_topics add column if not exists topic_how text;

comment on column public.weekly_sheets.topic_how is
  'Comment réaliser le sujet : angle, plans, ton. Reporté depuis la réunion à la création de la fiche.';
comment on column public.weekly_meeting_topics.topic_how is
  'Comment réaliser le sujet, gardé sur la réunion tant que la fiche n''existe pas.';
