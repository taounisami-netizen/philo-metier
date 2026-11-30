"""Étage 3 : ce que coûte et ce que rapporte une formation en alternance.

- Coût pour l'apprenti : 0 €. La formation est financée par l'opérateur de compétences (OPCO) de
  l'entreprise ; le centre de formation ne peut rien facturer à l'apprenti (Code du travail,
  art. L6211-1 et L6332-14).
- Salaire minimum : un pourcentage du SMIC selon l'âge et l'année de contrat (Code du travail,
  art. D6222-26). Dès 21 ans, l'employeur doit verser le salaire minimum de la convention collective
  s'il est plus élevé : le montant ci-dessous est donc un plancher, jamais un plafond.

À METTRE À JOUR à chaque revalorisation du SMIC (1er janvier, ou en cours d'année si l'inflation
dépasse 2 %) : SMIC_BRUT_MENSUEL et SMIC_DEPUIS. Un test échoue si la date a plus de 13 mois.
"""
from __future__ import annotations

from datetime import date

from pydantic import BaseModel

SMIC_BRUT_MENSUEL = 1867.02          # 35 h, métropole et outre-mer hors Mayotte
SMIC_DEPUIS = date(2026, 6, 1)       # revalorisation automatique de 2,41 % (inflation)
SOURCE_SMIC = "https://www.service-public.gouv.fr/particuliers/vosdroits/F2300"
SOURCE_SALAIRE_APPRENTI = "https://www.service-public.gouv.fr/particuliers/vosdroits/F2918"

# (âge minimum, libellé) -> pourcentage du SMIC pour la 1re, 2e et 3e année
TRANCHES = [
    (0, "moins de 18 ans", (27, 39, 55)),
    (18, "18 à 20 ans", (43, 51, 67)),
    (21, "21 à 25 ans", (53, 61, 78)),
    (26, "26 ans et plus", (100, 100, 100)),
]


def tranche(age: int) -> tuple[str, tuple[int, int, int]]:
    libelle, pourcentages = TRANCHES[0][1], TRANCHES[0][2]
    for minimum, nom, p in TRANCHES:
        if age >= minimum:
            libelle, pourcentages = nom, p
    return libelle, pourcentages


def salaire_minimum(age: int, annee: int) -> float:
    """Salaire brut mensuel minimum, en euros, pour un âge et une année de contrat (1 à 3, plafonnée)."""
    _, pourcentages = tranche(age)
    return round(SMIC_BRUT_MENSUEL * pourcentages[min(max(annee, 1), 3) - 1] / 100, 2)


class Tranche(BaseModel):
    age_min: int
    libelle: str
    pourcentages: list[int]      # 1re, 2e, 3e année
    montants: list[float]        # brut mensuel, en euros


class Remuneration(BaseModel):
    cout_apprenti: int = 0
    cout_explication: str = ("En alternance (apprentissage ou professionnalisation), la formation est gratuite pour "
                             "toi : l'opérateur de compétences de l'entreprise la paie, et le centre ne peut rien te facturer.")
    smic_brut_mensuel: float = SMIC_BRUT_MENSUEL
    smic_depuis: str = SMIC_DEPUIS.isoformat()
    tranches: list[Tranche]
    precision: str = ("Minimum légal brut par mois. Dès 21 ans, si la convention collective de l'entreprise "
                      "prévoit plus, c'est ce montant-là qui s'applique.")
    sources: list[dict[str, str]] = [
        {"nom": "Service-Public.fr : salaire de l'apprenti", "url": SOURCE_SALAIRE_APPRENTI},
        {"nom": "Service-Public.fr : montant du SMIC", "url": SOURCE_SMIC},
    ]


def remuneration() -> Remuneration:
    return Remuneration(tranches=[
        Tranche(age_min=m, libelle=nom, pourcentages=list(p),
                montants=[round(SMIC_BRUT_MENSUEL * x / 100, 2) for x in p])
        for m, nom, p in TRANCHES
    ])
