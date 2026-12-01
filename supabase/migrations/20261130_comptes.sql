-- Étage 4 : compte facultatif (Supabase). Retrouver ses résultats, garder ses offres et formations
-- favorites, suivre ses candidatures.
--
-- CLOISONNEMENT : la base elle-même le garantit, par la sécurité au niveau des lignes (RLS).
-- Chaque ligne porte un user_id ; une personne connectée ne peut lire, créer, modifier ou supprimer
-- QUE les lignes dont user_id = auth.uid() (son identifiant, tiré du jeton signé par Supabase).
-- Même une requête fabriquée à la main avec la clé publique du site ne voit rien d'autre.
-- Un visiteur non connecté (rôle anon) n'a accès à rien.
--
-- À exécuter une fois dans Supabase : SQL Editor → coller ce fichier → Run.
-- Tests : backend/tests/test_comptes_rls.py (sur un PostgreSQL local qui imite Supabase).

-- ---------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------

-- Un résultat gardé : de quoi le recalculer à l'identique (réponses + situation), et un résumé
-- pour la liste (profil, métiers). Le calcul est déterministe : mêmes réponses, même résultat.
create table if not exists public.resultats (
  id        uuid primary key default gen_random_uuid(),
  user_id   uuid not null default auth.uid() references auth.users (id) on delete cascade,
  cree_le   timestamptz not null default now(),
  profil    text not null check (char_length(profil) between 1 and 80),
  metiers   text[] not null default '{}' check (cardinality(metiers) <= 6),
  demande   jsonb not null check (pg_column_size(demande) <= 20000)
);

-- Une offre ou une formation mise de côté (copie de ce qui était affiché : les offres disparaissent vite).
create table if not exists public.favoris (
  id        uuid primary key default gen_random_uuid(),
  user_id   uuid not null default auth.uid() references auth.users (id) on delete cascade,
  cree_le   timestamptz not null default now(),
  type      text not null check (type in ('offre', 'formation')),
  cle       text not null check (char_length(cle) between 1 and 400),
  metier    text check (char_length(metier) <= 120),
  donnees   jsonb not null check (pg_column_size(donnees) <= 6000),
  unique (user_id, cle)
);

-- Une candidature suivie. Pas de lien vers une ligne d'une autre table : tout ce qu'il faut est copié ici.
create table if not exists public.candidatures (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  cree_le        timestamptz not null default now(),
  mis_a_jour_le  timestamptz not null default now(),
  titre          text not null check (char_length(titre) between 1 and 200),
  organisme      text check (char_length(organisme) <= 200),
  url            text check (url is null or (url ~ '^https://' and char_length(url) <= 600)),
  cle            text check (char_length(cle) <= 400),
  statut         text not null default 'a_envoyer'
                 check (statut in ('a_envoyer', 'envoyee', 'relancee', 'entretien', 'acceptee', 'refusee')),
  envoyee_le     date,
  relance_le     date,
  note           text check (char_length(note) <= 2000)
);

create index if not exists resultats_user on public.resultats (user_id, cree_le desc);
create index if not exists favoris_user on public.favoris (user_id, cree_le desc);
create index if not exists candidatures_user on public.candidatures (user_id, mis_a_jour_le desc);

-- ---------------------------------------------------------------------------------------------
-- Sécurité au niveau des lignes : chacun ne voit et ne touche que ses lignes
-- ---------------------------------------------------------------------------------------------

alter table public.resultats    enable row level security;
alter table public.favoris      enable row level security;
alter table public.candidatures enable row level security;

-- Le rôle anon (visiteur non connecté) n'a aucun droit sur ces tables, même pas en lecture.
revoke all on public.resultats, public.favoris, public.candidatures from anon;
grant select, insert, update, delete on public.resultats, public.favoris, public.candidatures to authenticated;

do $$
declare t text;
begin
  foreach t in array array['resultats', 'favoris', 'candidatures'] loop
    execute format('drop policy if exists "lire ses lignes" on public.%I', t);
    execute format('drop policy if exists "creer ses lignes" on public.%I', t);
    execute format('drop policy if exists "modifier ses lignes" on public.%I', t);
    execute format('drop policy if exists "supprimer ses lignes" on public.%I', t);
    execute format('create policy "lire ses lignes" on public.%I for select to authenticated
                    using ((select auth.uid()) = user_id)', t);
    execute format('create policy "creer ses lignes" on public.%I for insert to authenticated
                    with check ((select auth.uid()) = user_id)', t);
    -- using : on ne peut viser que ses lignes ; with check : on ne peut pas les donner à quelqu'un d'autre.
    execute format('create policy "modifier ses lignes" on public.%I for update to authenticated
                    using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t);
    execute format('create policy "supprimer ses lignes" on public.%I for delete to authenticated
                    using ((select auth.uid()) = user_id)', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Limites par compte (évite qu'un compte remplisse la base gratuite) et date de mise à jour
-- ---------------------------------------------------------------------------------------------

create or replace function public.limiter_lignes() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  maximum int := tg_argv[0]::int;
  nombre int;
begin
  execute format('select count(*) from public.%I where user_id = $1', tg_table_name) into nombre using new.user_id;
  if nombre >= maximum then
    raise exception 'Limite atteinte : % éléments au plus.', maximum using errcode = 'P0001';
  end if;
  return new;
end $$;

drop trigger if exists limite on public.resultats;
create trigger limite before insert on public.resultats for each row execute function public.limiter_lignes(20);
drop trigger if exists limite on public.favoris;
create trigger limite before insert on public.favoris for each row execute function public.limiter_lignes(200);
drop trigger if exists limite on public.candidatures;
create trigger limite before insert on public.candidatures for each row execute function public.limiter_lignes(200);

create or replace function public.dater_mise_a_jour() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.mis_a_jour_le := now();
  return new;
end $$;

drop trigger if exists mise_a_jour on public.candidatures;
create trigger mise_a_jour before update on public.candidatures for each row execute function public.dater_mise_a_jour();

-- ---------------------------------------------------------------------------------------------
-- Supprimer son compte et toutes ses données (droit à l'effacement)
-- ---------------------------------------------------------------------------------------------
-- La personne connectée supprime SON compte (auth.uid(), jamais un identifiant passé en paramètre).
-- Les lignes des trois tables partent avec (on delete cascade).

create or replace function public.supprimer_mon_compte() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'Non connecté.' using errcode = '42501';
  end if;
  delete from auth.users where id = auth.uid();
end $$;

revoke all on function public.supprimer_mon_compte() from public, anon;
grant execute on function public.supprimer_mon_compte() to authenticated;
revoke all on function public.limiter_lignes() from public, anon, authenticated;
