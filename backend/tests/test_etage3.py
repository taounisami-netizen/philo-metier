"""Étage 3 : coût et salaire d'un apprenti, temps de trajet (IGN simulé), champs pour comparer."""

import asyncio
from datetime import date

import httpx
import pytest
from fastapi.testclient import TestClient

from app.main import app, get_trajet
from app.opportunites import formation_depuis, offre_depuis
from app.remuneration import SMIC_BRUT_MENSUEL, SMIC_DEPUIS, TRANCHES, remuneration, salaire_minimum, tranche
from app.trajet import DemandeTrajets, Point, ServiceTrajet

from test_opportunites import NANTERRE, formation, offre


# --- Salaire de l'apprenti ---------------------------------------------------------------------

def test_grille_legale():
    # Code du travail, art. D6222-26 : % du SMIC selon l'âge et l'année
    assert [p for _, _, p in TRANCHES] == [(27, 39, 55), (43, 51, 67), (53, 61, 78), (100, 100, 100)]
    assert salaire_minimum(19, 1) == round(SMIC_BRUT_MENSUEL * 0.43, 2) == 802.82  # montant publié au 1er juin 2026
    assert salaire_minimum(30, 1) == SMIC_BRUT_MENSUEL


@pytest.mark.parametrize("age, attendu", [(16, "moins de 18 ans"), (17, "moins de 18 ans"), (18, "18 à 20 ans"),
                                          (20, "18 à 20 ans"), (21, "21 à 25 ans"), (25, "21 à 25 ans"),
                                          (26, "26 ans et plus"), (45, "26 ans et plus")])
def test_tranches_d_age(age, attendu):
    assert tranche(age)[0] == attendu


def test_annee_au_dela_de_3_reste_au_taux_de_3e_annee():
    assert salaire_minimum(22, 5) == salaire_minimum(22, 3)
    assert salaire_minimum(22, 0) == salaire_minimum(22, 1)


def test_smic_a_jour():
    """Rappel : le SMIC est revalorisé au moins chaque 1er janvier. Mettre à jour app/remuneration.py."""
    assert (date.today() - SMIC_DEPUIS).days < 400, "SMIC de plus de 13 mois : vérifier service-public.gouv.fr"


def test_remuneration_cite_ses_sources_et_dit_que_c_est_un_minimum():
    r = remuneration()
    assert r.cout_apprenti == 0
    assert all(s["url"].startswith("https://www.service-public.gouv.fr/") for s in r.sources)
    assert "convention collective" in r.precision
    assert len(r.tranches) == 4 and all(len(t.montants) == 3 for t in r.tranches)


# --- Champs pour comparer ----------------------------------------------------------------------

def test_offre_et_formation_ont_lieu_et_duree():
    o = offre_depuis(offre("Vendeur", "Boulangerie", 48.89, 2.21), *NANTERRE)
    assert (o.latitude, o.longitude, o.duree_mois) == (48.89, 2.21, 24) and "rue de la Paix" in o.adresse
    brut = formation("BTS MCO", 48.9, 2.2)
    brut["lieu"]["adresse"] |= {"label": "5 avenue Pablo Picasso", "code_postal": "92000"}
    f = formation_depuis(brut, *NANTERRE, date(2026, 11, 30))
    assert f.duree_mois == 24 and f.adresse == "5 avenue Pablo Picasso, 92000 Nanterre"


# --- Trajets (IGN simulé) ----------------------------------------------------------------------

def ign(appels, km=3.0, panne=False):
    def repondre(requete: httpx.Request):
        appels.append(dict(requete.url.params))
        if panne:
            return httpx.Response(500)
        profil = requete.url.params["profile"]
        return httpx.Response(200, json={"distance": km, "duration": km * (2 if profil == "car" else 15),
                                         "distanceUnit": "kilometer", "timeUnit": "minute"})
    return httpx.MockTransport(repondre)


def demande(*arrivees):
    return DemandeTrajets(depart=Point(latitude=48.89812, longitude=2.20249),
                          arrivees=[Point(latitude=a, longitude=b) for a, b in arrivees])


def test_trajet_voiture_et_pied_depart_arrondi():
    appels = []
    r = asyncio.run(ServiceTrajet(ign(appels, km=3)).calculer(demande((48.9, 2.21))))
    assert (r.trajets[0].voiture_min, r.trajets[0].pied_min, r.trajets[0].voiture_km) == (6, 45, 3.0)
    assert {a["start"] for a in appels} == {"2.2,48.9"}  # ~1 km près : l'IGN ne reçoit pas l'adresse exacte
    assert {a["profile"] for a in appels} == {"car", "pedestrian"}


def test_pas_de_trajet_a_pied_quand_c_est_loin():
    appels = []
    r = asyncio.run(ServiceTrajet(ign(appels, km=25)).calculer(demande((49.2, 2.5))))
    assert r.trajets[0].pied_min is None and [a["profile"] for a in appels] == ["car"]


def test_trajets_gardes_en_cache():
    appels, service = [], None
    service = ServiceTrajet(ign(appels))
    asyncio.run(service.calculer(demande((48.9, 2.21), (48.95, 2.25))))
    n = len(appels)
    asyncio.run(service.calculer(demande((48.9, 2.21))))
    assert len(appels) == n


def test_ign_en_panne_api_503():
    app.dependency_overrides[get_trajet] = lambda: ServiceTrajet(ign([], panne=True))
    try:
        with TestClient(app) as c:
            r = c.post("/api/trajets", json={"depart": {"latitude": 48.9, "longitude": 2.2},
                                             "arrivees": [{"latitude": 48.95, "longitude": 2.25}]})
            assert r.status_code == 503
            trop = c.post("/api/trajets", json={"depart": {"latitude": 48.9, "longitude": 2.2},
                                                "arrivees": [{"latitude": 48.95, "longitude": 2.25}] * 5})
            assert trop.status_code == 422  # 4 lieux au plus par demande
    finally:
        app.dependency_overrides.clear()


def test_api_trajets_et_remuneration():
    app.dependency_overrides[get_trajet] = lambda: ServiceTrajet(ign([]))
    try:
        with TestClient(app) as c:
            r = c.post("/api/trajets", json={"depart": {"latitude": 48.9, "longitude": 2.2},
                                             "arrivees": [{"latitude": 48.95, "longitude": 2.25}]}).json()
            assert r["trajets"][0]["voiture_min"] and r["source"]["url"].startswith("https://cartes.gouv.fr/")
            g = c.get("/api/remuneration").json()
            assert g["cout_apprenti"] == 0 and g["tranches"][1]["montants"][0] == 802.82
    finally:
        app.dependency_overrides.clear()
