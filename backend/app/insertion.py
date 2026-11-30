"""Étage 3 : devenir des anciens apprentis d'une formation (InserJeunes, DEPP-DARES).

Les données (app/grille/inserjeunes.json) sont produites par ingestion/inserjeunes.py à partir du jeu
public « Inserjeunes Apprentissage par CFA et formation fine niveau CAP à BTS ». Elles sont chargées une
fois, en mémoire ; aucun appel extérieur. Couverture : du CAP au BTS, et seulement les promotions assez
nombreuses (sinon le ministère masque le chiffre).
"""
from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path

from pydantic import BaseModel

FICHIER = Path(__file__).resolve().parent / "grille" / "inserjeunes.json"


class Insertion(BaseModel):
    emploi_6_mois: int                    # % des sortants en emploi salarié 6 mois après
    emploi_12_mois: int | None = None
    contrats_interrompus: int | None = None  # % de contrats d'apprentissage rompus avant leur terme
    millesime: str                        # « cumul 2023-2024 »


@lru_cache(maxsize=1)
def _donnees() -> dict:
    try:
        return json.loads(FICHIER.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {"donnees": {}, "millesimes": [], "source": None}


def source() -> dict | None:
    return _donnees().get("source")


def insertion(uais: list[str | None], code_formation: str | None) -> Insertion | None:
    """Cherche le couple (UAI, CFD) : on essaie le lieu de formation, puis le formateur, puis le responsable."""
    if not code_formation:
        return None
    d = _donnees()
    code = code_formation.strip().upper()
    code = code.zfill(8) if code.isdigit() else code
    for uai in uais:
        if uai and (v := d["donnees"].get(f"{uai.strip().upper()}|{code}")):
            e6, e12, interrompus, i = v
            return Insertion(emploi_6_mois=e6, emploi_12_mois=e12, contrats_interrompus=interrompus,
                             millesime=d["millesimes"][i])
    return None
