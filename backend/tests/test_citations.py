import pytest
"""Les citations affichées ne contiennent ni titres de section ni numérotation."""

from app.generation import est_titre, extrait, nettoyer_passage


def test_titres_reconnus():
    for titre in ["III", "XLVIII.", "12.", "65 bis.", "⁂", "PREMIÈRE PARTIE.", "LIVRE III", "DÉMONSTRATION",
                  "SECTION II ( suite)", "Chap. II", "De l’Oisiveté. Chap. VIII.", "Quatrième et dernière partie.",
                  "XVII la vie humaine comparée à un théâtre.", "361] ﻿ 82"]:
        assert est_titre(titre), titre


def test_phrases_gardees():
    for phrase in ["Oui.", "Ainsi parlait Zarathoustra.", "Le bon sens est la chose du monde la mieux partagée.",
                   "M. Descartes le dit.", "Il y a deux espèces de génies."]:
        assert not est_titre(phrase), phrase


def test_marc_aurele_sans_numero_au_milieu():
    texte = "LIVRE III\n\nI\n\nCe n’est pas le tout de se dire que la vie se perd.\n\nII\n\nIl est d’autres considérations."
    assert extrait(texte) == "Ce n’est pas le tout de se dire que la vie se perd. Il est d’autres considérations."


def test_descartes_sans_titre_de_partie():
    assert extrait("PREMIÈRE PARTIE.\n\nLe bon sens est la chose du monde la mieux partagée.").startswith("Le bon sens")


def test_numeros_dans_le_texte():
    assert nettoyer_passage("XLVIII Si tu veux progresser, accepte.") == "Si tu veux progresser, accepte."
    assert nettoyer_passage("Qu’ont-ils pensé? 395. Ont-ils été plus heureux?") == "Qu’ont-ils pensé? Ont-ils été plus heureux?"
    vers = "Des fleuves, des montagnes, 20 Sous les bois pleins d’oiseaux."
    assert nettoyer_passage(vers, "lucrece-nature") == "Des fleuves, des montagnes, Sous les bois pleins d’oiseaux."


def test_montaigne_nom_de_chapitre_et_lettrine():
    texte = "De l’yvrongnerie\n\nChap. II\n\nLE monde n’est que varieté et dissemblance."
    assert extrait(texte) == "Le monde n’est que varieté et dissemblance."
    lettrine = "Que l’intention juge nos actions. Chap. VII.\n\nL A mort, dict-on, nous acquitte. J’en sçay qui l’ont prins."
    assert extrait(lettrine) == "J’en sçay qui l’ont prins."


def test_titre_seul_complete_par_la_suite():
    long = " ".join(["mot"] * 80) + "."
    resultat = extrait(f"Le mal. — {long}")
    assert resultat.startswith("Le mal. — mot") and resultat.endswith("…")


def test_seneque_sans_numeros_de_paragraphe():
    texte = "Chapitre I. (1) La plupart des mortels se plaignent. (2) Plusieurs convoitent la fortune d’autrui."
    assert extrait(texte) == "La plupart des mortels se plaignent. Plusieurs convoitent la fortune d’autrui."


def test_platon_sans_pagination():
    assert nettoyer_passage("[372a] Je ne le vois pas, Socrate.") == "Je ne le vois pas, Socrate."


def test_textes_de_secours_philosophiques_et_bien_accordes():
    from app.generation import esprit
    from app.scoring import charger_grille
    profils = {p.id: p for p in charger_grille().profils}
    assert esprit(profils["stoique"]).startswith("Le stoïque distingue") and "d'Épictète et de Marc Aurèle" in esprit(profils["stoique"])
    assert esprit(profils["epicurien"], part=True).startswith("Ta part de l'épicurien :")
    assert "de Montaigne" in esprit(profils["sceptique"]) and "d'Hume" not in esprit(profils["sceptique"])


def test_texte_colle_par_la_numerisation_refuse():
    from app.generation import citation_presentable
    p = {"texte": "Nous avons, en dernière analyse, ramené à l'idée.do la liberté le concept déterminé de la moralité.",
         "auteur": "Kant", "livre_id": "kant"}
    assert not citation_presentable(p)


def test_la_citation_vient_des_idees_du_profil():
    """La citation est cherchée sur les mots-clés du profil, pas sur les réponses de l'utilisateur."""
    import random
    from app.generation import passages_pour, requete_citation
    from app.scoring import charger_grille, calculer_profil
    from app.schemas import Reponse
    g = charger_grille()
    texte = "Le premier était de ne recevoir jamais aucune chose pour vraie que je ne la connusse évidemment être telle."

    class Recherche:
        def chercher(self, question, profils, k=4):
            theme = question == requete_citation(g.profil(profils[0]))
            return [{"id": f"{'theme' if theme else 'autre'}-{i}", "texte": texte, "auteur": "René Descartes",
                     "livre": "Discours", "livre_id": "discours", "profils": profils} for i in range(k)]

    reps = [Reponse(question_id=q.id, option_ids=[q.options[0].id]) for q in g.questions]
    analyse = calculer_profil(g, reps)
    passages = passages_pour(Recherche(), g, analyse, reps, random.Random(1))
    assert passages[0]["id"].startswith("theme-") and int(passages[0]["id"].split("-")[1]) < 3


def test_pas_de_generalite_sur_les_femmes_en_citation():
    from app.generation import citation_presentable
    p = {"texte": "La raison qui mène l'homme à la connaissance de ses devoirs n'est pas fort composée ; "
                  "la raison qui mène la femme à la connaissance des siens est plus simple encore.",
         "auteur": "Rousseau", "livre_id": "rousseau-emile"}
    assert not citation_presentable(p)


@pytest.mark.parametrize("texte", [
    "Secondement, pour ce qui est du devoir nécessaire ou strict envers autrui, celui qui promet doit tenir parole.",
    "Ulicd elOberhaupt. Ainsi, en ce monde, nous ne pouvons nous considérer que comme membres du règne des fins.",
    "Celui qui songe à faire aux autres une promesse trompeuse s'apercevra tout do suite qu'il se sert d'un autre homme.",
])
def test_debuts_d_enumeration_et_numerisation_abimee_refuses(texte):
    from app.generation import citation_presentable
    assert not citation_presentable({"texte": texte, "auteur": "Kant", "livre_id": "kant"})
