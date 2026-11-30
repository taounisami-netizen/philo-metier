# Le calcul du profil, pas à pas

Notations : $Q$ = ensemble des questions, $O_q$ = options de la question $q$ ($n = |O_q| = 5$),
$w(q,o,p)$ = points donnés au profil $p$ par l'option $o$ (0 si $p$ n'y figure pas),
$C_q$ = ensemble des options cochées à la question $q$, avec $k_q = |C_q| \in \{1, 2\}$.

**1. Points obtenus, partagés entre les choix**

Chaque question « vaut » la même chose, qu'on coche une ou deux options : les points sont
divisés par le nombre d'options cochées.

$$P(p) = \sum_{q \in Q} \; \sum_{o \in C_q} \frac{w(q,o,p)}{k_q}$$

Exemple : à q01, tu coches a (stoïque 2) et c (moraliste 2) → stoïque reçoit $2/2 = 1$ point
et moraliste $1$ point. Si tu n'avais coché que a, stoïque aurait reçu 2 points.
Sans ce partage, cocher plus d'options rapporterait plus de points au total : il
suffirait de tout cocher pour tout gagner.

**2. Points maximum possibles**

Le maximum est atteint en cochant une seule option, la meilleure pour $p$ :

$$M(p) = \sum_{q \in Q} \max_{o \in O_q} w(q,o,p)$$

Avec la grille actuelle : $M = 16$ (stoïque), $18$ (sceptique, moraliste, contemplatif), $20$ (épicurien, bâtisseur, créateur).

**3. Score normalisé**

$$S(p) = \frac{P(p)}{M(p)} \in [0, 1]$$

Diviser par $M(p)$ compare des pourcentages et non des points bruts : un profil présent
dans plus de questions n'est pas avantagé mécaniquement.

**4. Pourquoi aucun profil n'est avantagé**

Prenons quelqu'un qui répond au hasard : à chaque question, il coche $k$ options
($k = 1$ ou $2$) choisies uniformément parmi les $n$. Chaque option a alors la probabilité
$\tfrac{k}{n}$ d'être cochée, et rapporte $\tfrac{w}{k}$ si elle l'est. Par linéarité de
l'espérance :

$$\mathbb{E}\big[P(p)\big] = \sum_{q \in Q} \sum_{o \in O_q} \frac{k}{n} \cdot \frac{w(q,o,p)}{k}
= \frac{1}{n} \sum_{q \in Q} \sum_{o \in O_q} w(q,o,p)$$

Le $k$ disparaît : le résultat est le même qu'on coche une ou deux options.

Règle de construction : $p$ apparaît dans **au plus une option** de chaque question. La
somme intérieure n'a donc qu'un terme non nul : $\sum_{o} w(q,o,p) = \max_{o} w(q,o,p)$. D'où :

$$\mathbb{E}\big[S(p)\big] = \frac{1}{M(p)} \cdot \frac{1}{n} \sum_{q} \max_{o} w(q,o,p)
= \frac{1}{n} \cdot \frac{M(p)}{M(p)} = \frac{1}{n} = \frac{1}{5} = 0{,}20$$

Tous les profils ont donc exactement la même moyenne sous des réponses aléatoires.
Deux tests le vérifient : `test_aucun_profil_favorise_par_le_hasard` (avec la formule) et
`test_moyenne_exacte_par_enumeration` (en énumérant toutes les combinaisons possibles,
en fractions exactes, pour $k = 1$ et $k = 2$).

**5. Profil dominant, secondaire et « mixte »**

On trie les scores. Écart $= S(\text{1er}) - S(\text{2e})$. Si l'écart est inférieur à
`SEUIL_MIXTE = 0,10`, le profil est dit mixte. Avec $M \approx 18$, un point vaut environ
$\tfrac{1}{18} \approx 0{,}06$ : le profil est mixte quand le 1er et le 2e sont séparés
par moins de 2 points environ.

**Égalité parfaite.** Si le 1er et le 2e ont exactement le même score, la page le dit
(« une part … tout aussi forte »). Pour choisir lequel des deux sert de profil dominant,
on calcule une empreinte SHA-256 des options cochées, combinée avec le nom de chaque
profil : le plus petit résultat gagne (`departage` dans `scoring.py`). C'est déterministe
(mêmes réponses → même résultat, quel que soit l'ordre d'envoi) et neutre (chaque profil
gagne une égalité aussi souvent qu'un autre).

Avant, l'ordre de `profils.json` départageait. Ça avantageait les premiers profils du
fichier. Sur 20 000 répondants simulés au hasard (1 choix par question), le sceptique
sortait en tête 17,4 % du temps et le créateur 11,2 %, pour 14,3 % attendus (1 sur 7).
Avec le départage neutre, tous les profils sont entre 13 % et 15,5 %.

**Écart restant.** Il vient du nombre de questions qui mesurent chaque profil (8 pour le
stoïque, 9 pour le sceptique, le moraliste et le contemplatif, 10 pour les autres). Un
profil mesuré par moins de questions a un score plus « variable » : il atteint plus
souvent les extrêmes, en haut comme en bas, même si sa moyenne reste 0,20. Avec
13 questions de 5 options (65 cases pour 7 profils), une répartition parfaitement égale
est impossible. Le test `test_aucun_profil_ne_sort_en_tete_trop_souvent` vérifie que
chaque profil reste entre 12 % et 17 %.

## Orientation : du profil au métier

Le métier n'est pas choisi par l'IA : il sort d'un calcul, dans `backend/app/orientation.py`,
à partir du tableau `backend/app/grille/metiers.json` (127 métiers, au moins 8 par profil,
dont 14 métiers accessibles sans études, 22 métiers rares ou artisanaux, 8 métiers qui s'exercent à l'étranger et 24 métiers parmi
les plus recherchés : infirmier, coiffeur, plombier, policier, commercial, kiné, pharmacien…).

**1. Le tableau.** Chaque métier est relié à 1 à 3 profils avec un poids $w_p$ (1 pour son
profil principal, 0,3 à 0,6 pour les autres), et a une ou plusieurs **voies d'accès** :
diplôme requis, durée en mois, coût (financé, moins de 1 000 €, 1 000 à 5 000 €, plus de
5 000 €) et rythme (alternance, temps plein, temps partiel). Chaque profil a au moins un
métier accessible sans diplôme et sans frais (vérifié par un test).

**2. L'affinité.** C'est la moyenne pondérée des scores de l'utilisateur sur les profils du métier :

$$A(m) = \frac{\sum_p w_p \cdot S(p)}{\sum_p w_p}$$

Un métier « pur » du profil dominant vaut $S(\text{dominant})$. Un métier qui mêle le
dominant et le secondaire peut passer devant quand les deux scores sont proches (profil mixte).

**3. Le texte libre.** Le poste actuel et le métier voulu sont comparés à la description
de chaque métier avec le modèle d'embeddings (cosinus). On centre-réduit ces similarités
($z$-score, borné à $\pm 2$), pour ne garder que l'écart à la moyenne :

$$\text{note}(m) = A(m) + 0{,}03 \cdot z_{\text{voulu}}(m) + 0{,}015 \cdot z_{\text{poste}}(m)$$

Le bonus vaut au plus $\pm 0{,}09$ : il départage les métiers proches pour le profil, mais
ne fait pas passer devant un métier d'un profil nettement plus faible (testé). Le poste
actuel lui-même n'est jamais proposé.

**4. Le réalisme.** Si l'utilisateur indique ses moyens, une voie n'est possible que si
son diplôme requis, son coût et sa durée tiennent dans ses moyens, et si son rythme est
compatible avec son temps disponible (alternance et temps plein : temps plein ; temps
partiel : au moins 5 à 10 h par semaine). Un métier est retenu s'il a au moins une voie
possible ; on affiche la plus accessible (coût, puis durée ; sans diplôme connu, les voies
qui exigent un niveau plus élevé passent après).

Un rythme à part, **« en poste »**, désigne les voies où l'on est embauché d'abord et formé
pendant son temps de travail, payé (conducteur de bus, cariste, agent de service hospitalier,
aiguilleur du rail…). Ce n'est pas du temps à prendre en plus : ces voies conviennent même
avec moins de 5 h par semaine, et leur durée ne retarde pas le changement de métier (le délai
ne s'y applique pas). C'est souvent la seule voie réaliste pour quelqu'un qui travaille,
sans diplôme ni budget.

Si moins de 3 métiers passent, ou si aucun n'appartient au profil dominant ou secondaire,
on **assouplit** les moyens dans cet ordre : délai, temps disponible, budget, diplôme. On ne
fait pas comme si la contrainte n'existait plus : chaque voie reçoit un **écart** aux moyens
de départ (un an de trop, un cran de temps, de budget ou de diplôme en trop valent chacun 1).
On retient pour chaque métier la voie au plus petit écart, et la note du métier perd
$0{,}05$ par unité d'écart : une formation de 13 mois passe devant un cursus de 3 ans quand
l'utilisateur visait 12 mois. Le site affiche ce qui dépasse (« cette voie dure environ
3 ans, plus que ton délai »), et Claude doit le dire franchement.

**5. Le choix.** Métier principal = meilleure note. Puis le meilleur autre métier du profil
dominant, et le meilleur du profil secondaire. À note égale, l'ordre du tableau départage :
mêmes réponses → même résultat.

**6. L'étranger.** Huit métiers ne s'exercent qu'à l'étranger (`"lieu": "etranger"` : VIE,
volontariat de solidarité, professeur de français langue étrangère, moniteur de plongée…), un
par profil au moins. Ils ne sont proposés qu'à qui a répondu « Prêt à partir à l'étranger » à
la question Mobilité. Pour cette personne, si aucun des trois métiers choisis n'est à
l'étranger, le site ajoute une **piste à l'étranger** : le métier « etranger » le mieux noté
parmi ceux qu'une voie rend accessibles avec ses moyens (à défaut, le mieux noté).

**7. Le métier visé.** Si l'utilisateur écrit le métier qu'il veut faire, le site cherche à le
reconnaître dans le tableau, puis l'affiche **en premier**, avant les métiers tirés du profil
(`trouver_vise` dans `orientation.py`). Les essais ont été faits sur plus de 70 formulations réelles.

- *Par son nom.* On compare le texte (sans accents ni majuscules) au titre du métier et à ses
  `alias`, écrits à la main dans `metiers.json` (« agent immo » → négociateur immobilier,
  « youtubeuse » → créateur de contenu, féminins compris). Un nom de plusieurs mots doit
  apparaître tel quel ; un nom d'un seul mot ne compte que si le texte a au plus 3 mots utiles
  (« je voudrais devenir boulangère » oui ; sinon « prof d'anglais » deviendrait « professeur
  des écoles »). Le nom le plus long gagne. Un test vérifie qu'aucun alias ne désigne deux
  métiers. Les alias ne contiennent que des synonymes stricts : « infirmière » n'est **pas** un
  alias d'aide-soignant, car c'est un autre métier, avec un autre diplôme.
- *Jamais par le sens seul.* Le modèle d'embeddings confond deux métiers du même domaine qui
  n'ont pas le même niveau d'études : sur le vrai modèle, « pharmacien » ressort préparateur en
  pharmacie (similarité 0,897), « dentiste » ressort prothésiste dentaire (0,881). Afficher ça
  comme « le métier que tu vises » serait faux. Le sens sert donc seulement à citer des
  métiers proches, présentés comme tels.
- *Non reconnu.* La page le dit : « … n'est pas encore dans notre liste de métiers », et cite
  au plus 2 métiers proches (similarité ≥ 0,855 et 3 écarts-types : en dessous, on lisait
  « plombier » → moniteur de plongée), sinon renvoie vers
  onisep.fr. On ne remplace jamais le métier visé en silence.

Le métier visé est montré **même s'il dépasse les moyens** : on prend la voie qui les dépasse le
moins et les écarts sont écrits en rouge (« demande un bac+5… »). C'est la personne qui décide.
Il n'est pas répété dans les autres pistes, et ses offres et formations passent en premier
dans « Près de chez toi ». Claude explique ensuite ce qui l'en rapproche, sans rien changer.

**8. S'informer.** Chaque métier porte des liens vers sa fiche ONISEP (études, accès,
salaire de début), retrouvée par son identifiant dans le jeu de données officiel « Idéo-Fiches
métiers » de l'ONISEP (data.gouv.fr) ; à défaut, vers un site officiel (Business France pour
le VIE, France Volontaires, CNED…). L'API refuse tout lien vers un autre site (test). Pas de
lien France Travail : depuis le ROME 4.0, la page d'un code ne montre qu'un des métiers de ce
code (le code du luthier affiche « facteur d'instruments à clavier »).

**Modifier le tableau.** Ajouter un métier dans `metiers.json` (identifiant unique,
profils, description d'une phrase, voies d'accès), puis relancer `python -m pytest` : les
tests vérifient le format, l'unicité et la couverture de chaque profil. Les durées et coûts
sont des ordres de grandeur, à vérifier sur onisep.fr et moncompteformation.gouv.fr.

## Modifier la grille

- Ajouter une question : 5 options, 1 ou 2 profils par option, poids de 1 ou 2, une idée
  de philosophe (`echo`), et **jamais le même profil dans deux options** de la question.
- Chaque profil doit rester mesuré par au moins 5 questions (aujourd'hui : 8 à 10), et garder les $M(p)$ proches les uns des autres (aujourd'hui 16 à 20).
- Relancer `python -m pytest` : si une règle est cassée, le chargement échoue avec
  un message qui dit laquelle.

Les `echo` sont des paraphrases d'idées de philosophes, affichées sur la page de résultat. Les citations, elles, viennent toujours du corpus.
