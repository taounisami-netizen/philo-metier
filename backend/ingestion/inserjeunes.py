"""Étage 3 : réduit le fichier InserJeunes (CFA × formation fine) à ce que le site affiche.

Source : DEPP-DARES, « Inserjeunes Apprentissage par centre de formation d'apprentis (CFA) et formation
fine niveau CAP à BTS » (data.education.gouv.fr, jeu fr-en-inserjeunes-cfa-formation_fine ; licence : voir data.gouv.fr).

    python -m ingestion.inserjeunes chemin/vers/fr-en-inserjeunes-cfa-formation_fine.csv

Pour chaque couple (UAI du CFA, code de formation en apprentissage = CFD), on garde le millésime le
plus récent où le taux d'emploi à 6 mois est publié (les petites promotions sont masquées par le secret
statistique, d'où des trous d'une année à l'autre). Sortie : app/grille/inserjeunes.json (~1 Mo).
"""
from __future__ import annotations

import csv
import json
import sys
from pathlib import Path

# Au-delà de 3 millésimes (environ 4 ans), un taux d'emploi dit peu de la formation telle qu'elle est aujourd'hui.
NB_MILLESIMES = 3
SORTIE = Path(__file__).resolve().parent.parent / "app" / "grille" / "inserjeunes.json"
SOURCE = {
    "nom": "InserJeunes (DEPP-DARES), apprentissage par CFA et formation",
    "url": "https://www.data.gouv.fr/datasets/inserjeunes-apprentissage-par-centre-de-formation-dapprentis-cfa-et-formation-fine-niveau-cap-a-bts",
}


def _nombre(valeur: str) -> int | None:
    try:
        return round(float(valeur.replace(",", ".")))
    except ValueError:
        return None


def cfd(code: str) -> str:
    """Code de formation diplôme sur 8 caractères : les anciens millésimes perdent parfois le 0 initial."""
    code = code.strip().upper()
    return code.zfill(8) if code.isdigit() else code


def reduire(lignes) -> dict:
    lignes = list(lignes)
    recents = sorted({l["Année"].strip() for l in lignes})[-NB_MILLESIMES:]
    retenu: dict[str, tuple[str, list]] = {}
    for l in lignes:
        uai, code, annee = l["UAI"].strip().upper(), cfd(l["Code formation apprentissage"]), l["Année"].strip()
        if annee not in recents:
            continue
        emploi6 = _nombre(l.get("Taux emploi 6 mois", ""))
        if not uai or not code or emploi6 is None:
            continue
        cle = f"{uai}|{code}"
        if cle in retenu and retenu[cle][0] >= annee:  # « cumul 2023-2024 » > « cumul 2022-2023 »
            continue
        retenu[cle] = (annee, [emploi6, _nombre(l.get("Taux emploi 12 mois", "")),
                               _nombre(l.get("Part contrats apprentissage interrompus", ""))])
    millesimes = sorted({a for a, _ in retenu.values()})
    return {
        "source": SOURCE,
        "colonnes": ["emploi_6_mois_%", "emploi_12_mois_%", "contrats_interrompus_%", "millesime"],
        "millesimes": millesimes,
        "donnees": {cle: [*v, millesimes.index(a)] for cle, (a, v) in sorted(retenu.items())},
    }


def main(chemin: str) -> None:
    with open(chemin, encoding="utf-8-sig", newline="") as f:
        resultat = reduire(csv.DictReader(f, delimiter=";"))
    SORTIE.write_text(json.dumps(resultat, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{len(resultat['donnees'])} couples CFA × formation → {SORTIE} ({SORTIE.stat().st_size // 1024} Ko)")


if __name__ == "__main__":
    main(sys.argv[1])
