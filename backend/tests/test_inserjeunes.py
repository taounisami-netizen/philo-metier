"""InserJeunes : réduction du fichier source et rapprochement avec les formations."""

from ingestion.inserjeunes import cfd, reduire


def ligne(annee, uai, code, e6, e12="", interrompus=""):
    return {"Année": annee, "UAI": uai, "Code formation apprentissage": code, "Taux emploi 6 mois": e6,
            "Taux emploi 12 mois": e12, "Part contrats apprentissage interrompus": interrompus}


def test_garde_le_dernier_millesime_publie_et_normalise_le_code():
    d = reduire([
        ligne("cumul 2021-2022", "0310000A", "1022110", "50.0"),
        ligne("cumul 2022-2023", "0310000A", "01022110", "61.0", "70.0", "12"),
        ligne("cumul 2023-2024", "0310000A", "01022110", ""),          # secret statistique : ignoré
        ligne("cumul 2018-2019", "0310000B", "40025214", "90.0"),       # trop ancien
        ligne("cumul 2020-2021", "0310000B", "40025214", "88.0"),       # hors des 3 derniers millésimes
    ])
    assert d["donnees"] == {"0310000A|01022110": [61, 70, 12, d["millesimes"].index("cumul 2022-2023")]}


def test_code_formation_sur_8_caracteres():
    assert cfd("1022110") == "01022110" and cfd(" 40025214 ") == "40025214" and cfd("abc") == "ABC"


def test_formation_rapprochee_par_le_formateur_et_le_code_diplome():
    import json
    from datetime import date
    from app.insertion import FICHIER
    from app.opportunites import formation_depuis
    from test_opportunites import NANTERRE, formation

    cle, (e6, e12, interrompus, i) = next(iter(json.loads(FICHIER.read_text())["donnees"].items()))
    uai, cfd_code = cle.split("|")
    brut = formation("CAP Exemple", 48.9, 2.2)
    brut["lieu"]["uai"] = None
    brut["formateur"] = {"organisme": {"identifiant": {"uai": uai.lower()}}, "connu": True}
    brut["certification"] = {"valeur": {"identifiant": {"cfd": cfd_code.lstrip("0")}}, "connue": True}
    f = formation_depuis(brut, *NANTERRE, date(2026, 11, 30))
    assert f.insertion and f.insertion.emploi_6_mois == e6 and f.insertion.millesime.startswith("cumul ")


def test_sans_code_pas_d_insertion_inventee():
    from app.insertion import insertion
    assert insertion(["0000000X"], "99999999") is None and insertion(["0310000A"], None) is None
