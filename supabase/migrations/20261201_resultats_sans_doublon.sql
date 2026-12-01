-- Étage 4 : un même résultat n'est gardé qu'une fois par compte.
--
-- « Même résultat » = mêmes réponses au questionnaire et même situation (poste, statut, métier visé…).
-- Le calcul étant déterministe, ces deux éléments suffisent à le reproduire à l'identique.
-- L'empreinte est calculée par la base elle-même (colonne générée) : le site n'a rien à envoyer de plus,
-- et personne ne peut la falsifier. jsonb range toujours ses clés dans le même ordre, donc deux
-- demandes identiques donnent exactement le même texte, donc la même empreinte.
--
-- Rejouable sans erreur (à coller dans Supabase → SQL Editor → Run).

alter table public.resultats
  add column if not exists empreinte text
  generated always as (
    md5(coalesce(demande -> 'entree', '{}'::jsonb)::text || '|' || coalesce(demande -> 'reponses', '[]'::jsonb)::text)
  ) stored;

-- Doublons déjà présents : on garde le plus ancien de chaque série.
delete from public.resultats r
using public.resultats plus_ancien
where r.user_id = plus_ancien.user_id
  and r.empreinte = plus_ancien.empreinte
  and (plus_ancien.cree_le, plus_ancien.id) < (r.cree_le, r.id);

-- La règle : une seule fois par compte (deux comptes différents peuvent garder le même résultat).
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'resultats_une_fois_par_compte') then
    alter table public.resultats
      add constraint resultats_une_fois_par_compte unique (user_id, empreinte);
  end if;
end $$;
