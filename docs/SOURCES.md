# Sources, étages 2 et 3 : offres, formations, coût, trajet

Le site est construit comme un immeuble :

| Étage | Contenu | État |
|---|---|---|
| 1 | Profil, métier, voie d'accès réaliste avec les moyens | en ligne |
| 2 | Offres d'alternance et formations en apprentissage près de chez soi, sources citées | **en ligne** |
| 3 | Comparer jusqu'à 4 offres ou formations : coût, salaire minimum selon l'âge, trajet, durée, début, contact, devenir des anciens apprentis | **en ligne** |
| 4 | Compte **facultatif** : retrouver ses résultats et ses offres sur un autre appareil, suivi des candidatures | à décider |

Principe : tout ce qui sert à s'orienter et à trouver (étages 1 à 3) marche **sans compte**. L'adaptation
automatique du CV et de la lettre par l'IA est abandonnée pour l'instant (coût d'infrastructure trop élevé).

## Les sources de l'étage 2

| Source | Ce qu'elle donne | Accès |
|---|---|---|
| [La bonne alternance](https://labonnealternance.apprentissage.beta.gouv.fr) (ministère du Travail, beta.gouv.fr), via l'[API Apprentissage](https://api.apprentissage.beta.gouv.fr) | offres en alternance publiées sur La bonne alternance et chez ses partenaires (France Travail, Indeed…), entreprises qui recrutent sans offre, formations en apprentissage du catalogue national des Carif-Oref (organisme, lieu, sessions, téléphone, email, fiche ONISEP) | clé gratuite (`LBA_API_KEY`), usage non commercial |
| [Géoplateforme de l'IGN](https://geoservices.ign.fr/services-geoplateforme-geocodage) | position des communes (champ « Où cherches-tu ? ») | libre, sans clé |
| [ONISEP](https://www.onisep.fr), jeu « Idéo-Fiches métiers » (data.gouv.fr) | lien vers la fiche de chaque métier, et ses codes ROME, qui servent à chercher offres et formations | fichier ouvert, utilisé une fois pour construire `metiers.json` |

Chaque carte du site dit d'où vient l'information (« via France Travail ») et depuis quand l'offre est publiée.

## Le chemin d'une recherche

```mermaid
flowchart LR
    U[Navigateur] -->|ville| N[Site Next.js]
    N -->|/api/communes| F[API FastAPI]
    F --> G[Géoplateforme IGN]
    N -->|/api/opportunites<br/>3 métiers + position| F
    F -->|codes ROME, position arrondie, rayon| L[API Apprentissage<br/>La bonne alternance]
    L --> F
    F -->|offres et formations<br/>classées, sources citées| N
```

1. L'utilisateur tape sa ville (suggestions de la Géoplateforme) ou clique « Autour de moi ».
2. Le site envoie en **un seul appel** les métiers proposés et la position.
3. Pour chaque métier, l'API interroge La bonne alternance avec ses codes ROME, en parallèle pour les offres et les formations.
4. L'API nettoie les réponses (texte simple, liens `https://` seulement), enlève les doublons publiés chez plusieurs partenaires, calcule la distance et classe.
5. La réponse est gardée 30 minutes en mémoire : changer de rayon ou revenir ne relance pas tout.

## Le classement, le même pour tout le monde

- **Offres** : les plus proches d'abord ; à distance égale (à 5 km près), les plus récentes.
- **Formations** : les plus proches d'abord ; à distance égale, celle dont la session commence le plus tôt.

Le site en garde 5 offres et 3 formations par métier, et donne le lien vers la même recherche complète sur La bonne alternance.

## Quand il n'y a pas d'offre

- **Entreprises qui recrutent des alternants.** La bonne alternance repère les entreprises qui embauchent souvent des
  alternants dans un métier, même sans offre publiée. Le site montre les 3 plus proches (nom, ville, secteur, taille)
  avec un lien pour candidater spontanément, et leur nombre total.
- **Élargissement automatique.** S'il n'y a rien (ni offre, ni formation, ni entreprise) dans le rayon choisi, le site
  recommence tout seul à 60 km, puis à 100 km, et le dit (« Rien dans un rayon de 30 km : le site a élargi à 60 km »).

## Étage 3 : comparer

Sur chaque offre ou formation, « + comparer » l'ajoute à une comparaison (4 au plus). Une barre reste en bas de l'écran
pendant qu'on fait défiler ; « Comparer » ouvre un tableau côte à côte. Un clic par élément, un pour comparer.

| Ligne du tableau | D'où vient le chiffre |
|---|---|
| Où, durée, début, diplôme, contact | La bonne alternance (voir ci-dessus) |
| En voiture, à pied | [calcul d'itinéraire de l'IGN](https://cartes.gouv.fr/aide/fr/guides-utilisateur/utiliser-les-services-de-la-geoplateforme/calcul-itineraire/) (Géoplateforme, libre, sans clé, 5 requêtes/s par adresse IP). Voiture sans bouchons ; à pied à 4 km/h, seulement sous ~6 km |
| En transports | lien vers Google Maps : aucun service national ouvert ne calcule les transports en commun. Google ne reçoit rien tant qu'on ne clique pas |
| Anciens en emploi | [InserJeunes (DEPP-DARES)](https://www.data.gouv.fr/datasets/inserjeunes-apprentissage-par-centre-de-formation-dapprentis-cfa-et-formation-fine-niveau-cap-a-bts) : part des apprentis sortis de ce CFA et de ce diplôme en emploi salarié 6 et 12 mois après, part de contrats interrompus. Rapproché par le code du CFA (UAI) et du diplôme (CFD) que donne La bonne alternance. Du CAP au BTS seulement ; « non publié » quand la promotion est trop petite (secret statistique) |
| Ce que ça te coûte : 0 € | en alternance, l'opérateur de compétences de l'entreprise paie la formation et le centre ne peut rien facturer (Code du travail, art. L6211-1 et L6332-14) |
| Salaire minimum | % du SMIC selon l'âge et l'année de contrat (art. D6222-26), [Service-Public.fr](https://www.service-public.gouv.fr/particuliers/vosdroits/F2918) ; SMIC de 1 867,02 € brut depuis le 1er juin 2026. Pour un contrat de professionnalisation (autre grille), le site renvoie vers Service-Public |

L'âge est facultatif et reste dans le navigateur : sans lui, le tableau donne la fourchette (de 504 € à 1 867 € brut
par mois en 1re année). Le SMIC est écrit dans `backend/app/remuneration.py`, avec sa date : un test échoue s'il a
plus de 13 mois, pour penser à le mettre à jour à chaque revalorisation.

Les trajets ne sont calculés qu'à l'ouverture de la comparaison (au plus 8 appels à l'IGN), gardés 24 h, et limités
à 10 demandes par minute et par visiteur.

## Cloisonnement entre visiteurs

Le site n'a pas de compte et ne garde rien d'un visiteur côté serveur : chaque résultat est recalculé à partir de
la demande, puis oublié. Personne ne peut donc voir les réponses d'un autre. Ce que vérifient les tests
(`backend/tests/test_securite.py`) :

- aucune route `/api/…/{id}` : rien n'est rangé ni consultable par identifiant ;
- un parcours complet (résultat + rédaction) n'écrit aucun fichier ;
- l'API refuse toute requête qui ne vient pas du site (secret `CLE_INTERNE`, comparé à temps constant) ;
- en production (`PRODUCTION=1`), la documentation de l'API (`/docs`) est masquée.

Ce qui reste en mémoire, temporairement et sans lien avec une personne : les compteurs de la limite par adresse IP
(une journée au plus), et les réponses publiques mises en cache (offres d'une zone, trajets entre deux points
arrondis à 1 km). Les journaux de Render ne gardent plus les adresses appelées (`--no-access-log`).

Dans le navigateur : la ville choisie et l'âge (facultatif) sont gardés dans le `localStorage`, pour ne pas les
redemander. Sur un ordinateur partagé, la personne suivante les verrait pré-remplis.

**Le jour où un compte facultatif arrivera (étage 4)**, il faudra avant de le mettre en ligne : vérifier sur chaque
route que la donnée demandée appartient bien à l'utilisateur connecté, utiliser des identifiants impossibles à
deviner, et écrire des tests « A ne voit pas les données de B ». Le test « aucune route avec {id} » cassera
volontairement à ce moment-là, pour le rappeler.

## Vie privée

- La ville choisie reste dans le navigateur (`localStorage`), pour la prochaine visite. L'API ne l'enregistre pas.
- La position envoyée à La bonne alternance et à l'IGN est arrondie à 0,01° (environ 1 km).
- L'âge indiqué dans la comparaison reste dans le navigateur : il n'est jamais envoyé.
- Le bouton « Autour de moi » demande toujours la permission au navigateur, et seul le site lui-même peut l'utiliser (`Permissions-Policy: geolocation=(self)`).

## Limites connues

- Les codes ROME viennent des fiches ONISEP. Pour 15 métiers, il n'y en a pas, ou ils ne mènent pas à l'alternance (métiers à l'étranger, accès par concours) : le site l'explique au lieu d'afficher une liste vide.
- L'API Apprentissage réserve l'**envoi de candidatures** aux plateformes partenaires : le bouton mène à la page de l'offre, où l'on postule.
- Les offres hors alternance (France Travail) et les prix des formations hors apprentissage (Mon Compte Formation) ne sont pas encore couverts.
- Le devenir des anciens apprentis (InserJeunes) ne couvre que le CAP au BTS, et seulement les promotions assez nombreuses.
  Mise à jour : télécharger le nouveau CSV sur data.gouv.fr, puis `python -m ingestion.inserjeunes chemin/du/fichier.csv`
  (3 derniers millésimes gardés, le plus récent publié pour chaque couple CFA × diplôme).
- Pas de temps de trajet en transports en commun calculé par le site (lien vers Google Maps à la place).
- Le salaire affiché est le minimum à l'âge actuel : il augmente aussi quand on passe 18, 21 ou 26 ans en cours de contrat.

## Tests

`backend/tests/test_etage3.py` vérifie la grille de salaire, la fraîcheur du SMIC, l'arrondi du départ envoyé à
l'IGN, le cache des trajets et la panne du service. `backend/tests/test_opportunites.py` simule les réponses des deux API (aucun appel réel) : transformation des offres, liens dangereux écartés, classement, doublons, cache, panne de l'API, absence de clé, communes.
