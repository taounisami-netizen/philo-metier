# Étage 4 : le compte facultatif

Avec un compte, on retrouve ses résultats, on garde des offres et des formations, et on suit ses candidatures.
Sans compte, tout le reste du site marche exactement pareil : le compte n'est jamais demandé pour avancer.

## Comment c'est construit

| Brique | Choix | Pourquoi |
|---|---|---|
| Connexion | lien magique par e-mail (Supabase Auth, flux PKCE) | pas de mot de passe à stocker ni à faire fuiter |
| Données | PostgreSQL de Supabase : `resultats`, `favoris`, `candidatures` | offre gratuite durable, connexion incluse |
| Cloisonnement | sécurité au niveau des lignes (RLS) dans la base | même un bug du site ou une requête fabriquée ne voit pas les lignes d'un autre |
| Accès | le navigateur parle à Supabase avec la clé **publique** du projet | elle est faite pour être visible ; c'est la RLS qui protège |

Fichiers : `supabase/migrations/20261130_comptes.sql` (tables, règles, limites, suppression du compte),
`supabase/migrations/20261201_resultats_sans_doublon.sql` (un même résultat n'est gardé qu'une fois par compte),
`frontend/lib/compte.ts` (appels), `frontend/app/compte/page.tsx` (« Mon espace »).

### Ce que garantit la base (et ce que les tests vérifient)

`backend/tests/test_comptes_rls.py` démarre un vrai PostgreSQL qui imite Supabase, applique la migration, puis se
fait passer pour A, pour B et pour un visiteur anonyme :

- A ne **lit** que ses lignes, sur les trois tables ;
- A ne **modifie** ni ne **supprime** une ligne de B, même en visant son identifiant (0 ligne touchée) ;
- A ne peut ni **créer** une ligne au nom de B, ni **donner** sa ligne à B (refus de la base) ;
- un visiteur **non connecté** n'a accès à rien (refus de permission) ;
- **supprimer son compte** efface ses données, et seulement les siennes ;
- liens en `https://` seulement, statuts de candidature contrôlés, 20 résultats / 200 favoris / 200 candidatures au plus.

On a vérifié que ces tests attrapent bien une faille : en remplaçant la règle de lecture par « tout le monde voit
tout », les trois tests « chacun ne voit que ses lignes » échouent.

### Ce qui est gardé

- l'adresse e-mail (pour la connexion) ;
- un résultat gardé : les réponses au questionnaire et la situation (pour le recalculer à l'identique), le profil,
  les métiers, et les explications de Claude (pour ne pas les redemander) ;
- les offres et formations gardées (une copie de ce qui était affiché) ;
- les candidatures (titre, entreprise, lien, statut, dates, note).

Rien n'est gardé sans un clic de la personne (« Garder ce résultat », « ☆ garder », « je postule : suivre »).
« Supprimer mon compte et toutes mes données » efface tout, tout de suite (fonction `supprimer_mon_compte`, qui ne
peut viser que la personne connectée).

## Mise en place (une fois)

1. **Créer le projet** sur [supabase.com](https://supabase.com) : *New project*, région **Europe** (Paris ou
   Francfort). Le mot de passe de la base : dans un gestionnaire de mots de passe, jamais dans le code ni le chat.
2. **Créer les tables** : *SQL Editor* → *New query* → coller tout `supabase/migrations/20261130_comptes.sql` → *Run* ; puis, de la même façon, `20261201_resultats_sans_doublon.sql`.
   Puis *Advisors* → *Security Advisor* : il ne doit signaler aucune table sans RLS.
3. **Adresses de retour** : *Authentication* → *URL Configuration*
   - *Site URL* : `https://philo-metier.vercel.app`
   - *Redirect URLs* : `https://philo-metier.vercel.app/compte` et `http://localhost:3000/compte`
4. **Les deux variables du site** : *Project Settings* → *API* (ou *Data API*), copier
   - *Project URL* → `NEXT_PUBLIC_SUPABASE_URL`
   - la clé **publique** (*anon* / *publishable*) → `NEXT_PUBLIC_SUPABASE_ANON_KEY`

   Les mettre dans Vercel (*Settings* → *Environment Variables*, Production et Preview), puis redéployer ; en local,
   dans `frontend/.env.local`. **Jamais** la clé *service_role* / *secret* : elle contourne la RLS et le site n'en a
   pas besoin.

## Limites à connaître

- L'envoi d'e-mails intégré à Supabase est limité à quelques messages par heure : suffisant pour tester. Pour de
  vrais utilisateurs, brancher un service d'envoi (*Authentication* → *SMTP Settings*, par exemple Brevo).
- Un projet gratuit est mis en pause après une semaine sans activité ; on le relance d'un clic dans Supabase.
- Le lien de connexion doit être ouvert dans le même navigateur que celui où on l'a demandé (flux PKCE).
