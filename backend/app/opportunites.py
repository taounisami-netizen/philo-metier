"""Étage 2 : offres et formations en alternance près de chez l'utilisateur.

Sources (toutes publiques et gratuites, citées sur chaque carte et sur le site) :
- La bonne alternance, via l'API Apprentissage (DGEFP, beta.gouv.fr) :
    GET /api/job/v1/search        offres en alternance (La bonne alternance et ses partenaires :
                                  France Travail, Indeed…) et entreprises qui recrutent sans offre ;
    GET /api/formation/v1/search  formations en apprentissage (catalogue national des Carif-Oref).
  Clé personnelle (variable LBA_API_KEY), envoyée en « Authorization: Bearer ». Usage non commercial.
- Géoplateforme de l'IGN : GET /geocodage/search pour transformer « Nanterre » en coordonnées. Sans clé.

Rien n'est stocké : chaque recherche interroge les API, et la réponse est gardée 30 minutes en mémoire
(mêmes métiers, même lieu à ~1 km près, même rayon) pour ne pas solliciter les services à chaque clic.

Classement, le même pour tout le monde et affiché sur le site :
- offres : les plus proches d'abord ; à distance égale (à 5 km près), les plus récentes ;
- formations : les plus proches d'abord ; à distance égale, celle dont la session commence le plus tôt.
"""

from __future__ import annotations

import asyncio
import re
import math
import os
import threading
import time
from datetime import date, datetime
from urllib.parse import urlencode

import httpx
from .insertion import Insertion, insertion as insertion_de
from pydantic import BaseModel, Field

URL_LBA = "https://api.apprentissage.beta.gouv.fr/api"
URL_SITE_LBA = "https://labonnealternance.apprentissage.beta.gouv.fr"
URL_GEOCODAGE = "https://data.geopf.fr/geocodage/search"
DELAI = 10.0              # secondes par appel : au-delà, on affiche ce qu'on a
DUREE_CACHE = 30 * 60     # secondes
NB_OFFRES, NB_FORMATIONS, NB_RECRUTEURS = 10, 6, 6
# Appels simultanés à La bonne alternance, au plus (jusqu'à 6 métiers × 2 recherches × 3 rayons).
APPELS_SIMULTANES = 6
# Rien dans le rayon demandé : le site élargit tout seul (une fois par palier), plutôt que de demander un clic.
PALIERS_ELARGIS = (60, 100)

NIVEAUX = {"3": "CAP", "4": "Bac", "5": "Bac +2", "6": "Bac +3", "7": "Bac +5"}
TYPES_CONTRAT = {"Apprentissage": "apprentissage", "Professionnalisation": "professionnalisation"}
MOIS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."]


# --- Ce que le site reçoit ---------------------------------------------------------------

class Offre(BaseModel):
    titre: str
    entreprise: str
    ville: str
    distance_km: float | None = None
    contrat: str                       # « Apprentissage · 24 mois · dès sept. 2026 »
    diplome: str | None = None         # diplôme préparé pendant le contrat
    publiee_le: str | None = None      # AAAA-MM-JJ
    url: str | None = None             # page de l'offre, où postuler
    source: str                        # « La bonne alternance », « France Travail »…
    # Étage 3 (comparer, trajet) : lieu de travail public publié par l'entreprise
    latitude: float | None = None
    longitude: float | None = None
    adresse: str | None = None
    duree_mois: int | None = None      # durée du contrat


class Formation(BaseModel):
    intitule: str
    organisme: str
    ville: str
    distance_km: float | None = None
    duree: str | None = None           # « 2 ans »
    prochaine_session: str | None = None
    a_distance: bool = False
    telephone: str | None = None
    email: str | None = None
    url: str | None = None             # fiche ONISEP de la formation
    # Étage 3 (comparer, trajet) : adresse publique du lieu de formation
    latitude: float | None = None
    longitude: float | None = None
    adresse: str | None = None
    duree_mois: int | None = None      # durée indicative du cycle
    insertion: Insertion | None = None # devenir des anciens apprentis (InserJeunes), si publié


class Recruteur(BaseModel):
    """Entreprise qui recrute souvent des alternants dans ce métier, sans offre publiée en ce moment :
    la candidature spontanée y a de bonnes chances (algorithme de La bonne alternance)."""
    nom: str
    ville: str
    distance_km: float | None = None
    secteur: str | None = None          # activité (code NAF)
    taille: str | None = None           # « 10-19 » salariés…
    url: str | None = None              # page La bonne alternance pour candidater


class OpportunitesMetier(BaseModel):
    metier_id: str
    titre: str
    offres: list[Offre] = []
    formations: list[Formation] = []
    nb_offres: int = 0                 # avant de garder les NB_OFFRES premières
    nb_formations: int = 0
    nb_recruteurs: int = 0             # entreprises qui recrutent des alternants sans offre publiée
    recruteurs: list[Recruteur] = []   # les NB_RECRUTEURS plus proches
    rayon_km: int | None = None        # rayon réellement utilisé (plus grand si le site a dû élargir)
    voir_plus: str | None = None       # même recherche sur La bonne alternance
    message: str | None = None         # pourquoi il n'y a rien à montrer, le cas échéant


class Source(BaseModel):
    nom: str
    url: str
    role: str


class Opportunites(BaseModel):
    disponible: bool
    rayon_km: int
    metiers: list[OpportunitesMetier]
    sources: list[Source]
    classement: str


class DemandeOpportunites(BaseModel):
    metiers: list[str] = Field(min_length=1, max_length=6)
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    rayon_km: int = Field(default=30, ge=5, le=100)


class Commune(BaseModel):
    nom: str
    code_postal: str | None = None
    contexte: str | None = None        # « 92, Hauts-de-Seine, Île-de-France »
    latitude: float
    longitude: float


SOURCES = [
    Source(nom="La bonne alternance", url=URL_SITE_LBA,
           role="offres en alternance (La bonne alternance et ses partenaires) et formations en apprentissage "
                "(catalogue des Carif-Oref), via l'API Apprentissage du ministère du Travail"),
    Source(nom="Géoplateforme (IGN)", url="https://geoservices.ign.fr/services-geoplateforme-geocodage",
           role="position des communes, pour calculer les distances"),
    Source(nom="InserJeunes (DEPP-DARES)",
           url="https://www.data.gouv.fr/datasets/inserjeunes-apprentissage-par-centre-de-formation-dapprentis-cfa-et-formation-fine-niveau-cap-a-bts",
           role="devenir des anciens apprentis de chaque CFA et formation (CAP à BTS) : part en emploi 6 et 12 mois "
                "après, part de contrats interrompus"),
]
CLASSEMENT = ("Offres : les plus proches d'abord, puis les plus récentes à distance égale (à 5 km près). "
              "Formations : les plus proches d'abord, puis la session qui commence le plus tôt.")


# --- Petits outils ---------------------------------------------------------------------------

def distance_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Distance à vol d'oiseau (formule de haversine), en km."""
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def _coord(point) -> tuple[float, float] | None:
    """GeoJSON : coordinates = [longitude, latitude]."""
    try:
        lon, lat = point["coordinates"]
        return float(lat), float(lon)
    except (TypeError, KeyError, ValueError):
        return None


def _get(d, *cles, defaut=None):
    for c in cles:
        if not isinstance(d, dict):
            return defaut
        d = d.get(c)
    return defaut if d is None else d


def _texte(valeur, longueur: int = 160) -> str | None:
    """Données venues d'un tiers : texte simple, sans retours à la ligne, de longueur bornée."""
    if not isinstance(valeur, str):
        return None
    t = " ".join(valeur.split())
    return (t[: longueur - 1] + "…") if len(t) > longueur else (t or None)


def _url_sure(valeur) -> str | None:
    """Seulement des liens https (jamais javascript:, data:…)."""
    return valeur if isinstance(valeur, str) and valeur.startswith("https://") and len(valeur) < 2000 else None


def _date(valeur) -> date | None:
    if not isinstance(valeur, str):
        return None
    try:
        return datetime.fromisoformat(valeur.replace("Z", "+00:00")).date()
    except ValueError:
        return None


def _mois_annee(d: date) -> str:
    return f"{MOIS[d.month - 1]} {d.year}"


def lien_voir_plus(romes: list[str], lat: float, lon: float, rayon: int) -> str:
    return f"{URL_SITE_LBA}/recherche?" + urlencode(
        {"romes": ",".join(romes), "lat": round(lat, 4), "lon": round(lon, 4), "radius": rayon})


# --- Transformation des réponses de l'API ----------------------------------------------------

def offre_depuis(brut: dict, lat: float, lon: float) -> Offre | None:
    titre = _texte(_get(brut, "offer", "title"), 120)
    if not titre:
        return None
    lieu = _get(brut, "workplace", "location") or {}
    position = _coord(lieu.get("geopoint"))
    entreprise = (_texte(_get(brut, "workplace", "brand")) or _texte(_get(brut, "workplace", "name"))
                  or _texte(_get(brut, "workplace", "legal_name")) or "Entreprise non précisée")
    types = [TYPES_CONTRAT.get(t, t.lower()) for t in _get(brut, "contract", "type", defaut=[]) if isinstance(t, str)]
    morceaux = [" ou ".join(types).capitalize() or "Alternance"]
    duree = _get(brut, "contract", "duration")
    if isinstance(duree, int) and duree > 0:
        morceaux.append(f"{duree} mois")
    debut = _date(_get(brut, "contract", "start"))
    if debut:
        morceaux.append(f"dès {_mois_annee(debut)}")
    niveau = _get(brut, "offer", "target_diploma", "european")
    diplome = _texte(_get(brut, "offer", "target_diploma", "label"), 80) or NIVEAUX.get(str(niveau))
    publiee = _date(_get(brut, "offer", "publication", "creation"))
    partenaire = _texte(_get(brut, "identifier", "partner_label"), 60)
    return Offre(
        titre=casse(titre), entreprise=casse(entreprise),
        ville=casse(_ville(_get(lieu, "address"))),
        distance_km=round(distance_km(lat, lon, *position), 1) if position else None,
        contrat=" · ".join(morceaux), diplome=diplome,
        publiee_le=publiee.isoformat() if publiee else None,
        url=_url_sure(_get(brut, "apply", "url")),
        latitude=round(position[0], 5) if position else None,
        longitude=round(position[1], 5) if position else None,
        adresse=_texte(_get(lieu, "address"), 200),
        duree_mois=duree if isinstance(duree, int) and 0 < duree <= 60 else None,
        source="La bonne alternance" if not partenaire or partenaire.lower().startswith(("offres_emploi_lba", "la bonne"))
        else partenaire,
    )


PETITS_MOTS = {"de", "des", "du", "la", "le", "les", "et", "en", "à", "a", "au", "aux", "sur", "pour", "d", "l"}


def casse(t: str | None) -> str | None:
    """« LYCEE DES METIERS DE L'INDUSTRIE » → « Lycee des Metiers de l'Industrie » : les bases publiques
    écrivent souvent tout en majuscules, ce qui crie et se lit mal. Les sigles courts (CFA, BTS, IP) restent."""
    if not t:
        return t
    lettres = [c for c in t if c.isalpha()]
    if len(lettres) < 4 or sum(c.isupper() for c in lettres) / len(lettres) < 0.8:
        return t

    def mot(m: str, premier: bool) -> str:
        bas, coeur = m.lower(), m.strip("()[],.;:")
        if bas in PETITS_MOTS:
            return bas.capitalize() if premier else bas
        if len(coeur) <= 3 and coeur.isalpha():
            return m  # sigle : CFA, BTS, IP, (TP)
        if bas[:2] in ("d'", "l'"):
            debut = bas[:2].capitalize() if premier else bas[:2]
            return debut + bas[2:3].upper() + bas[3:]
        return bas[:1].upper() + bas[1:]

    sortie, premier = [], True
    for m in re.split(r"(\s+|-)", t):
        if m.strip() and m != "-":
            sortie.append(mot(m, premier))
            premier = False
        else:
            sortie.append(m)
    return "".join(sortie)


def recruteur_depuis(brut: dict, lat: float, lon: float) -> Recruteur | None:
    lieu = _get(brut, "workplace", "location") or {}
    nom = (_texte(_get(brut, "workplace", "brand")) or _texte(_get(brut, "workplace", "name"))
           or _texte(_get(brut, "workplace", "legal_name")))
    if not nom:
        return None
    position = _coord(lieu.get("geopoint"))
    taille = _texte(_get(brut, "workplace", "size"), 20)
    if taille and re.fullmatch(r"0+\s*-\s*0+", taille):
        taille = None  # « 0-0 » : effectif inconnu
    return Recruteur(
        nom=casse(nom), ville=casse(_ville(_get(lieu, "address"))),
        distance_km=round(distance_km(lat, lon, *position), 1) if position else None,
        secteur=_texte(_get(brut, "workplace", "domain", "naf", "label"), 80),
        taille=f"{taille} salariés" if taille and any(c.isdigit() for c in taille) else None,
        url=_url_sure(_get(brut, "apply", "url")),
    )


def _ville(adresse) -> str:
    """« 12 rue X 92000 Nanterre » → « Nanterre » (le plus souvent : ce qui suit le code postal)."""
    t = _texte(adresse, 200) or ""
    morceaux = t.replace(",", " ").split()
    for i, m in enumerate(morceaux):
        if len(m) == 5 and m.isdigit() and i + 1 < len(morceaux):
            return " ".join(morceaux[i + 1:])[:60]
    return t[:60] or "Lieu non précisé"


def formation_depuis(brut: dict, lat: float, lon: float, aujourd_hui: date) -> Formation | None:
    intitule = (_texte(_get(brut, "onisep", "intitule"), 140)
                or _texte(_get(brut, "certification", "valeur", "intitule", "cfd", "long"), 140)
                or _texte(_get(brut, "certification", "valeur", "intitule", "rncp"), 140))
    if not intitule:
        return None
    organisme = None
    for role in ("formateur", "responsable"):
        org = _get(brut, role, "organisme")
        organisme = organisme or _texte(_get(org, "etablissement", "enseigne")) or _texte(_get(org, "unite_legale", "raison_sociale"))
    position = _coord(_get(brut, "lieu", "geolocalisation"))
    sessions = sorted(d for s in _get(brut, "sessions", defaut=[]) if (d := _date(_get(s, "debut"))) and d >= aujourd_hui)
    duree = _get(brut, "modalite", "duree_indicative")
    return Formation(
        intitule=casse(intitule), organisme=casse(organisme) or "Organisme non précisé",
        ville=casse(_texte(_get(brut, "lieu", "adresse", "commune", "nom"), 60)) or "Lieu non précisé",
        distance_km=round(distance_km(lat, lon, *position), 1) if position else None,
        duree=(f"{duree} an" + ("s" if duree > 1 else "")) if isinstance(duree, (int, float)) and 0 < duree <= 6 else None,
        prochaine_session=sessions[0].isoformat() if sessions else None,
        a_distance=bool(_get(brut, "modalite", "entierement_a_distance", defaut=False)),
        telephone=_texte(_get(brut, "contact", "telephone"), 30),
        email=_texte(_get(brut, "contact", "email"), 120),
        url=_url_sure(_get(brut, "onisep", "url")) or _url_sure(_get(brut, "onisep", "lien_site_onisepfr")),
        latitude=round(position[0], 5) if position else None,
        longitude=round(position[1], 5) if position else None,
        adresse=_adresse_formation(_get(brut, "lieu", "adresse")),
        duree_mois=round(duree * 12) if isinstance(duree, (int, float)) and 0 < duree <= 6 else None,
        insertion=insertion_de(
            [_get(brut, "lieu", "uai"), _get(brut, "formateur", "organisme", "identifiant", "uai"),
             _get(brut, "responsable", "organisme", "identifiant", "uai")],
            _get(brut, "certification", "valeur", "identifiant", "cfd"),
        ),
    )


def _adresse_formation(adresse) -> str | None:
    """{label, commune: {nom}, code_postal…} → « 12 rue X, 75011 Paris » (ce que l'API fournit)."""
    if not isinstance(adresse, dict):
        return None
    rue = _texte(adresse.get("label"), 120)
    cp, commune = _texte(adresse.get("code_postal"), 10), _texte(_get(adresse, "commune", "nom"), 60)
    if rue and cp and cp in rue:  # le libellé contient déjà code postal et commune
        return rue
    return ", ".join(m for m in [rue, " ".join(filter(None, [cp, commune]))] if m) or None


def classer_offres(offres: list[Offre]) -> list[Offre]:
    vues, uniques = set(), []
    for o in offres:  # la même offre publiée chez plusieurs partenaires
        cle = (o.titre.lower(), o.entreprise.lower(), o.ville.lower())
        if cle not in vues:
            vues.add(cle)
            uniques.append(o)

    def cle_tri(o: Offre):
        tranche = math.floor(o.distance_km / 5) if o.distance_km is not None else 10_000
        return (tranche, -(date.fromisoformat(o.publiee_le).toordinal() if o.publiee_le else 0), o.titre)
    return sorted(uniques, key=cle_tri)


def classer_formations(formations: list[Formation]) -> list[Formation]:
    vues, uniques = set(), []
    for f in formations:
        cle = (f.intitule.lower(), f.organisme.lower(), f.ville.lower())
        if cle not in vues:
            vues.add(cle)
            uniques.append(f)
    return sorted(uniques, key=lambda f: (f.distance_km if f.distance_km is not None else 1e6,
                                          f.prochaine_session or "9999", f.intitule))


# --- Appels aux API --------------------------------------------------------------------------

class Cache:
    def __init__(self, duree: float = DUREE_CACHE, taille: int = 500, horloge=time.time):
        self.duree, self.taille, self.horloge = duree, taille, horloge
        self._donnees: dict = {}
        self._verrou = threading.Lock()

    def lire(self, cle):
        with self._verrou:
            v = self._donnees.get(cle)
            if v and v[0] > self.horloge():
                return v[1]
            self._donnees.pop(cle, None)
            return None

    def ecrire(self, cle, valeur):
        with self._verrou:
            if len(self._donnees) >= self.taille:
                self._donnees.pop(next(iter(self._donnees)))
            self._donnees[cle] = (self.horloge() + self.duree, valeur)


class ServiceIndisponible(Exception):
    pass


class ServiceOpportunites:
    """Interroge La bonne alternance et la Géoplateforme. transport : pour les tests (httpx.MockTransport)."""

    def __init__(self, cle: str | None = None, transport: httpx.AsyncBaseTransport | None = None):
        self.cle = cle if cle is not None else os.environ.get("LBA_API_KEY", "").strip()
        self.transport = transport
        self.cache = Cache()
        self._appels = asyncio.Semaphore(APPELS_SIMULTANES)

    @property
    def disponible(self) -> bool:
        return bool(self.cle)

    def _client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(transport=self.transport, timeout=DELAI,
                                 headers={"User-Agent": "philo-metier (projet etudiant, non commercial)"})

    async def _lba(self, client: httpx.AsyncClient, chemin: str, params: dict) -> dict:
        cle_cache = (chemin, tuple(sorted(params.items())))
        if (en_cache := self.cache.lire(cle_cache)) is not None:
            return en_cache
        try:
            async with self._appels:
                r = await client.get(f"{URL_LBA}{chemin}", params=params, headers={"Authorization": f"Bearer {self.cle}"})
        except httpx.HTTPError as e:
            raise ServiceIndisponible(f"{chemin} : {type(e).__name__}") from e
        if r.status_code != 200:
            raise ServiceIndisponible(f"{chemin} : HTTP {r.status_code}")
        donnees = r.json()
        self.cache.ecrire(cle_cache, donnees)
        return donnees

    async def pour_metier(self, client, metier_id: str, titre: str, romes: list[str],
                          lat: float, lon: float, rayon: int) -> OpportunitesMetier:
        resultat = OpportunitesMetier(metier_id=metier_id, titre=titre)
        if not romes:
            resultat.message = ("Ce métier ne se prépare pas par l'alternance, ou s'exerce à l'étranger : "
                                "suis plutôt les liens « S'informer » de sa fiche.")
            return resultat
        # positions arrondies (~1 km) : le cache sert aussi aux voisins, et l'API ne reçoit pas l'adresse exacte
        params = {"romes": ",".join(romes), "latitude": round(lat, 2), "longitude": round(lon, 2), "radius": rayon}
        offres_brutes, formations_brutes = await asyncio.gather(
            self._lba(client, "/job/v1/search", params),
            self._lba(client, "/formation/v1/search", {**params, "page_size": 50}),
            return_exceptions=True,
        )
        if isinstance(offres_brutes, Exception) and isinstance(formations_brutes, Exception):
            raise ServiceIndisponible(str(offres_brutes))
        if not isinstance(offres_brutes, Exception):
            offres = [o for b in offres_brutes.get("jobs", []) if isinstance(b, dict) and (o := offre_depuis(b, lat, lon))]
            offres = classer_offres(offres)
            resultat.offres, resultat.nb_offres = offres[:NB_OFFRES], len(offres)
            recruteurs = [r for b in offres_brutes.get("recruiters", []) or []
                          if isinstance(b, dict) and (r := recruteur_depuis(b, lat, lon))]
            recruteurs.sort(key=lambda r: (r.distance_km if r.distance_km is not None else 1e6, r.nom))
            resultat.nb_recruteurs, resultat.recruteurs = len(recruteurs), recruteurs[:NB_RECRUTEURS]
        if not isinstance(formations_brutes, Exception):
            aujourd_hui = date.today()
            formations = [f for b in formations_brutes.get("data", []) if isinstance(b, dict)
                          and (f := formation_depuis(b, lat, lon, aujourd_hui))]
            formations = classer_formations(formations)
            resultat.formations, resultat.nb_formations = formations[:NB_FORMATIONS], len(formations)
        resultat.voir_plus = lien_voir_plus(romes, lat, lon, rayon)
        resultat.rayon_km = rayon
        if not resultat.offres and not resultat.formations and not resultat.recruteurs:
            resultat.message = f"Rien dans un rayon de {rayon} km pour l'instant."
        return resultat

    async def pour_metier_elargi(self, client, fiche, lat: float, lon: float, rayon: int) -> OpportunitesMetier:
        """Cherche dans le rayon demandé ; s'il n'y a ni offre ni formation (des entreprises qui recrutent
        ne suffisent pas), élargit tout seul (60, puis 100 km) et le dit."""
        resultat = await self.pour_metier(client, fiche.id, fiche.titre, fiche.romes, lat, lon, rayon)
        for palier in PALIERS_ELARGIS:
            if resultat.offres or resultat.formations or not fiche.romes or palier <= rayon:
                continue
            plus_large = await self.pour_metier(client, fiche.id, fiche.titre, fiche.romes, lat, lon, palier)
            if plus_large.offres or plus_large.formations:
                plus_large.message = f"Aucune offre ni formation dans un rayon de {rayon} km : le site a élargi à {palier} km."
                return plus_large
            if not resultat.recruteurs:
                resultat = plus_large
                resultat.message = f"Rien jusqu'à {palier} km pour l'instant."
        return resultat

    async def rechercher(self, demande: DemandeOpportunites, metiers: dict) -> Opportunites:
        """metiers : identifiant → FicheMetier (titre, romes). Les identifiants inconnus sont ignorés."""
        fiches = [metiers[i] for i in dict.fromkeys(demande.metiers) if i in metiers]
        if not self.disponible:
            return Opportunites(disponible=False, rayon_km=demande.rayon_km, sources=SOURCES, classement=CLASSEMENT,
                                metiers=[OpportunitesMetier(metier_id=f.id, titre=f.titre) for f in fiches])
        async with self._client() as client:
            resultats = await asyncio.gather(*(
                self.pour_metier_elargi(client, f, demande.latitude, demande.longitude, demande.rayon_km)
                for f in fiches), return_exceptions=True)
        sortie, panne = [], False
        for f, r in zip(fiches, resultats):
            if isinstance(r, Exception):
                panne = True
                r = OpportunitesMetier(metier_id=f.id, titre=f.titre,
                                       message="La bonne alternance ne répond pas pour le moment. Réessaie dans un instant.")
            sortie.append(r)
        return Opportunites(disponible=not (panne and all(not r.offres and not r.formations for r in sortie)),
                            rayon_km=demande.rayon_km, metiers=sortie, sources=SOURCES, classement=CLASSEMENT)

    async def communes(self, texte: str) -> list[Commune]:
        texte = " ".join(texte.split())[:60]
        if len(texte) < 2:
            return []
        cle_cache = ("communes", texte.lower())
        if (en_cache := self.cache.lire(cle_cache)) is not None:
            return en_cache
        async with self._client() as client:
            try:
                r = await client.get(URL_GEOCODAGE, params={"q": texte, "type": "municipality",
                                                            "autocomplete": 1, "limit": 5})
            except httpx.HTTPError as e:
                raise ServiceIndisponible("géocodage") from e
        if r.status_code != 200:
            raise ServiceIndisponible(f"géocodage : HTTP {r.status_code}")
        communes = []
        for f in r.json().get("features", []):
            pos = _coord(_get(f, "geometry"))
            nom = _texte(_get(f, "properties", "city")) or _texte(_get(f, "properties", "label"))
            if pos and nom:
                communes.append(Commune(nom=nom, code_postal=_texte(_get(f, "properties", "postcode"), 10),
                                        contexte=_texte(_get(f, "properties", "context"), 80),
                                        latitude=pos[0], longitude=pos[1]))
        self.cache.ecrire(cle_cache, communes)
        return communes
