"""Étage 3 : temps de trajet, avec le calcul d'itinéraire de l'IGN (Géoplateforme).

- Service public, gratuit, sans clé : https://data.geopf.fr/navigation/itineraire (moteur OSRM sur la
  BD TOPO). Limite : 5 requêtes par seconde et par adresse IP. On ne l'appelle que quand la personne
  ouvre la comparaison (au plus MAX_ARRIVEES lieux), et on garde les réponses 24 h.
- Voiture : vitesses selon le type de route, sans bouchons ni stationnement (durée optimiste).
  À pied : 4 km/h. Pas de transports en commun : aucun service national ouvert ne les calcule ;
  le site renvoie vers un calculateur d'itinéraire.
- Le point de départ est arrondi à ~1 km (2 décimales) : l'IGN ne reçoit pas l'adresse exacte.
"""
from __future__ import annotations

import asyncio

import httpx
from pydantic import BaseModel, Field

from .opportunites import Cache, ServiceIndisponible

URL_ITINERAIRE = "https://data.geopf.fr/navigation/itineraire"
SOURCE = {"nom": "IGN, Géoplateforme : calcul d'itinéraire",
          "url": "https://cartes.gouv.fr/aide/fr/guides-utilisateur/utiliser-les-services-de-la-geoplateforme/calcul-itineraire/"}
MAX_ARRIVEES = 4
PIED_MAX_KM = 6          # au-delà (~1 h 30), le trajet à pied n'est pas demandé
DELAI = 8.0
DUREE_CACHE = 24 * 3600


class Point(BaseModel):
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)


class DemandeTrajets(BaseModel):
    depart: Point
    arrivees: list[Point] = Field(min_length=1, max_length=MAX_ARRIVEES)


class Trajet(BaseModel):
    voiture_min: int | None = None
    voiture_km: float | None = None
    pied_min: int | None = None     # seulement si c'est raisonnable à pied


class Trajets(BaseModel):
    trajets: list[Trajet]
    depart_arrondi: Point
    precisions: list[str] = [
        "Voiture : sans bouchons ni stationnement, la durée réelle est souvent plus longue.",
        "À pied : à 4 km/h, seulement si c'est à moins d'environ 6 km.",
        "Point de départ arrondi à 1 km près : le service de l'IGN ne reçoit pas ton adresse exacte.",
    ]
    source: dict[str, str] = SOURCE


def _cle(depart: Point, arrivee: Point, profil: str):
    return (profil, depart.latitude, depart.longitude, round(arrivee.latitude, 4), round(arrivee.longitude, 4))


class ServiceTrajet:
    def __init__(self, transport: httpx.AsyncBaseTransport | None = None):
        self.transport = transport
        self.cache = Cache(duree=DUREE_CACHE, taille=2000)
        self._file = asyncio.Semaphore(4)  # sous la limite de 5 requêtes par seconde de l'IGN

    async def _itineraire(self, client: httpx.AsyncClient, depart: Point, arrivee: Point, profil: str) -> tuple[float, float]:
        cle = _cle(depart, arrivee, profil)
        if (en_cache := self.cache.lire(cle)) is not None:
            return en_cache
        params = {"resource": "bdtopo-osrm", "profile": profil, "optimization": "fastest",
                  "start": f"{depart.longitude},{depart.latitude}", "end": f"{arrivee.longitude},{arrivee.latitude}",
                  "getSteps": "false", "distanceUnit": "kilometer", "timeUnit": "minute", "geometryFormat": "polyline"}
        async with self._file:
            try:
                r = await client.get(URL_ITINERAIRE, params=params)
            except httpx.HTTPError as e:
                raise ServiceIndisponible(f"itinéraire : {type(e).__name__}") from e
        if r.status_code != 200:
            raise ServiceIndisponible(f"itinéraire : HTTP {r.status_code}")
        try:
            donnees = r.json()
            resultat = (float(donnees["duration"]), float(donnees["distance"]))
        except (ValueError, KeyError, TypeError) as e:
            raise ServiceIndisponible("itinéraire : réponse illisible") from e
        self.cache.ecrire(cle, resultat)
        return resultat

    async def _un(self, client, depart: Point, arrivee: Point) -> Trajet:
        try:
            minutes, km = await self._itineraire(client, depart, arrivee, "car")
        except ServiceIndisponible:
            return Trajet()
        trajet = Trajet(voiture_min=max(1, round(minutes)), voiture_km=round(km, 1))
        if km <= PIED_MAX_KM:
            try:
                trajet.pied_min = max(1, round((await self._itineraire(client, depart, arrivee, "pedestrian"))[0]))
            except ServiceIndisponible:
                pass
        return trajet

    async def calculer(self, demande: DemandeTrajets) -> Trajets:
        depart = Point(latitude=round(demande.depart.latitude, 2), longitude=round(demande.depart.longitude, 2))
        async with httpx.AsyncClient(transport=self.transport, timeout=DELAI,
                                     headers={"User-Agent": "philo-metier (projet etudiant, non commercial)"}) as client:
            trajets = await asyncio.gather(*(self._un(client, depart, a) for a in demande.arrivees))
        if all(t.voiture_min is None for t in trajets):
            raise ServiceIndisponible("itinéraire : aucun trajet calculé")
        return Trajets(trajets=list(trajets), depart_arrondi=depart)
