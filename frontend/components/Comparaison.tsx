"use client";

// Étage 3 : comparer côte à côte jusqu'à 4 offres ou formations.
//
// Pour chacune : où, à quelle distance, combien de temps de trajet (IGN), combien de temps,
// à partir de quand, ce que ça coûte (0 € en alternance) et ce que ça rapporte (salaire minimum
// légal selon l'âge), et comment contacter. Chaque chiffre dit d'où il vient.
// L'âge, facultatif, reste dans ce navigateur : il sert seulement à lire la bonne ligne de la grille.

import { useEffect, useState } from "react";
import {
  calculerTrajets,
  chargerRemuneration,
  type Formation,
  type Offre,
  type Remuneration,
  type Trajets,
} from "@/lib/api";

export type Choix =
  | { cle: string; type: "offre"; metier: string; offre: Offre }
  | { cle: string; type: "formation"; metier: string; formation: Formation };

export type Depart = { nom: string; latitude: number; longitude: number };

export const MAX_COMPARES = 4;
const CLE_AGE = "philo-metier:age";
const SOURCE_INSERJEUNES =
  "https://www.data.gouv.fr/datasets/inserjeunes-apprentissage-par-centre-de-formation-dapprentis-cfa-et-formation-fine-niveau-cap-a-bts";
const SOURCE_PRO = "https://www.service-public.gouv.fr/particuliers/vosdroits/F15478";
const MOIS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

function euros(n: number): string {
  return `${Math.round(n).toLocaleString("fr-FR")} €`;
}

function minutes(n: number): string {
  if (n < 60) return `${n} min`;
  const h = Math.floor(n / 60);
  const m = n % 60;
  return m ? `${h} h ${String(m).padStart(2, "0")}` : `${h} h`;
}

function moisAnnee(iso: string): string {
  const [annee, mois] = iso.split("-").map(Number);
  return `${MOIS[mois - 1]} ${annee}`;
}

function lireAge(): number | null {
  try {
    const n = Number(localStorage.getItem(CLE_AGE));
    return n >= 15 && n <= 70 ? n : null;
  } catch {
    return null;
  }
}

function position(c: Choix): { latitude: number; longitude: number } | null {
  const x = c.type === "offre" ? c.offre : c.formation;
  return typeof x.latitude === "number" && typeof x.longitude === "number"
    ? { latitude: x.latitude, longitude: x.longitude }
    : null;
}

function lienTransports(c: Choix, depart: Depart): string | null {
  const x = c.type === "offre" ? c.offre : c.formation;
  const destination = x.adresse ?? (x.latitude != null ? `${x.latitude},${x.longitude}` : null);
  if (!destination) return null;
  const params = new URLSearchParams({ api: "1", destination, travelmode: "transit" });
  // Ville choisie : on la donne comme départ. « Autour de moi » : Google Maps prend ta position lui-même.
  if (depart.nom !== "autour de toi") params.set("origin", depart.nom);
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

/** Le salaire minimum pour cet âge, en 1re année et, si le contrat dure plus d'un an, en dernière année. */
function salaire(c: Choix, grille: Remuneration | null, age: number | null): React.ReactNode {
  if (c.type === "offre" && !c.offre.contrat.toLowerCase().includes("apprentissage")) {
    return (
      <>
        Grille du contrat de professionnalisation :{" "}
        <a href={SOURCE_PRO} target="_blank" rel="noopener noreferrer">voir Service-Public</a>
      </>
    );
  }
  if (!grille) return "…";
  const duree = (c.type === "offre" ? c.offre.duree_mois : c.formation.duree_mois) ?? 12;
  const annees = Math.min(3, Math.max(1, Math.ceil(duree / 12)));
  if (age === null) {
    const min = grille.tranches[0].montants[0];
    const max = grille.tranches[grille.tranches.length - 1].montants[0];
    return `de ${euros(min)} à ${euros(max)} brut/mois selon l'âge (indique le tien)`;
  }
  const t = [...grille.tranches].reverse().find((x) => age >= x.age_min) ?? grille.tranches[0];
  const debut = t.montants[0];
  const fin = t.montants[annees - 1];
  return annees > 1 && fin !== debut
    ? `${euros(debut)} brut/mois en 1re année, ${euros(fin)} en ${annees}e année`
    : `${euros(debut)} brut/mois`;
}

export default function Comparaison({
  choix,
  depart,
  retirer,
  fermer,
}: {
  choix: Choix[];
  depart: Depart;
  retirer: (cle: string) => void;
  fermer: () => void;
}) {
  const [grille, setGrille] = useState<Remuneration | null>(null);
  const [age, setAge] = useState<number | null>(null);
  const [trajets, setTrajets] = useState<Trajets | null>(null);
  const [trajetsEtat, setTrajetsEtat] = useState<"chargement" | "ok" | "erreur">("chargement");

  useEffect(() => {
    setAge(lireAge());
    chargerRemuneration().then(setGrille).catch(() => setGrille(null));
  }, []);

  const avecPosition = choix.filter((c) => position(c));
  const cleTrajets = `${depart.latitude},${depart.longitude}|${avecPosition.map((c) => c.cle).join("|")}`;
  useEffect(() => {
    if (!avecPosition.length) {
      setTrajetsEtat("erreur");
      return;
    }
    let annule = false;
    setTrajetsEtat("chargement");
    calculerTrajets(
      { latitude: depart.latitude, longitude: depart.longitude },
      avecPosition.map((c) => position(c)!),
    )
      .then((t) => {
        if (annule) return;
        setTrajets(t);
        setTrajetsEtat("ok");
      })
      .catch(() => !annule && setTrajetsEtat("erreur"));
    return () => {
      annule = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cleTrajets]);

  function changerAge(valeur: string) {
    const n = valeur ? Number(valeur) : null;
    setAge(n);
    try {
      if (n) localStorage.setItem(CLE_AGE, String(n));
      else localStorage.removeItem(CLE_AGE);
    } catch {}
  }

  function trajet(c: Choix) {
    const i = avecPosition.findIndex((x) => x.cle === c.cle);
    if (i < 0) return null;
    if (trajetsEtat === "chargement") return "chargement";
    return trajets?.trajets[i] ?? null;
  }

  const lignes: { titre: string; valeur: (c: Choix) => React.ReactNode }[] = [
    {
      titre: "Où",
      valeur: (c) =>
        c.type === "offre"
          ? [c.offre.entreprise, c.offre.ville].join(", ")
          : [c.formation.organisme, c.formation.ville].join(", "),
    },
    {
      titre: "En voiture",
      valeur: (c) => {
        const t = trajet(c);
        if (t === "chargement") return "…";
        if (!t || t.voiture_min === null) return "non calculé";
        return `${minutes(t.voiture_min)} (${Math.round(t.voiture_km ?? 0)} km)`;
      },
    },
    {
      titre: "À pied",
      valeur: (c) => {
        const t = trajet(c);
        if (t === "chargement") return "…";
        if (!t || t.voiture_min === null) return "non calculé";
        return t.pied_min !== null ? minutes(t.pied_min) : "trop loin";
      },
    },
    {
      titre: "En transports",
      valeur: (c) => {
        const lien = lienTransports(c, depart);
        return lien ? (
          <a href={lien} target="_blank" rel="noopener noreferrer">calculer sur Google Maps</a>
        ) : (
          "adresse inconnue"
        );
      },
    },
    {
      titre: "Durée",
      valeur: (c) => {
        const d = c.type === "offre" ? c.offre.duree_mois : c.formation.duree_mois;
        return d ? `${d} mois` : "non précisée";
      },
    },
    {
      titre: "Début",
      valeur: (c) =>
        c.type === "formation"
          ? c.formation.prochaine_session
            ? moisAnnee(c.formation.prochaine_session)
            : "non précisé"
          : c.offre.contrat.split(" · ").find((m) => m.startsWith("dès"))?.replace("dès ", "") ?? "non précisé",
    },
    {
      titre: "Diplôme",
      valeur: (c) => (c.type === "offre" ? c.offre.diplome ?? "non précisé" : c.formation.intitule),
    },
    {
      titre: "Anciens en emploi",
      valeur: (c) => {
        if (c.type === "offre") return "—";
        const i = c.formation.insertion;
        if (!i) return "non publié";
        return (
          <>
            {i.emploi_6_mois} % à 6 mois
            {i.emploi_12_mois != null && `, ${i.emploi_12_mois} % à 12 mois`}
            {i.contrats_interrompus != null && (
              <span className="douce">
                <br />
                {i.contrats_interrompus} % de contrats interrompus
              </span>
            )}
          </>
        );
      },
    },
    { titre: "Ce que ça te coûte", valeur: () => <strong>0 €</strong> },
    { titre: "Salaire minimum", valeur: (c) => salaire(c, grille, age) },
    {
      titre: "Contact",
      valeur: (c) =>
        c.type === "offre" ? (
          c.offre.url ? (
            <a href={c.offre.url} target="_blank" rel="noopener noreferrer">postuler</a>
          ) : (
            "voir l'offre"
          )
        ) : (
          <>
            {c.formation.telephone && (
              <a href={`tel:${c.formation.telephone.replace(/[^\d+]/g, "")}`}>{c.formation.telephone}</a>
            )}
            {c.formation.telephone && c.formation.email && <br />}
            {c.formation.email && <a href={`mailto:${c.formation.email}`}>écrire à l'école</a>}
            {!c.formation.telephone && !c.formation.email && "non précisé"}
          </>
        ),
    },
  ];

  return (
    <section className="comparaison" aria-label="Comparaison">
      <div className="comparaison-tete">
        <h3>Comparer</h3>
        <label className="age">
          Ton âge{" "}
          <select value={age ?? ""} onChange={(e) => changerAge(e.target.value)}>
            <option value="">non indiqué</option>
            {Array.from({ length: 56 }, (_, i) => i + 15).map((n) => (
              <option key={n} value={n}>
                {n} ans
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="lien" onClick={fermer}>
          fermer
        </button>
      </div>

      <div className="tableau-defilant" tabIndex={0} aria-label="Tableau de comparaison, défilable">
        <table>
          <thead>
            <tr>
              <th scope="col">
                <span className="sr-only">Critère</span>
              </th>
              {choix.map((c) => (
                <th scope="col" key={c.cle}>
                  <span className="type">{c.type === "offre" ? "Offre" : "Formation"} · {c.metier}</span>
                  <span className="nom">{c.type === "offre" ? c.offre.titre : c.formation.intitule}</span>
                  <button type="button" className="lien petite" onClick={() => retirer(c.cle)}>
                    retirer
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lignes.map((l) => (
              <tr key={l.titre}>
                <th scope="row">{l.titre}</th>
                {choix.map((c) => (
                  <td key={c.cle}>{l.valeur(c)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="sources petite douce">
        <p>
          <strong>Coût :</strong> {grille?.cout_explication ?? "en alternance, la formation est gratuite pour l'apprenti."}
        </p>
        <p>
          <strong>Salaire :</strong> {grille?.precision} Calculé sur le SMIC de{" "}
          {grille ? `${grille.smic_brut_mensuel.toLocaleString("fr-FR")} € brut (depuis le ${grille.smic_depuis.split("-").reverse().join("/")})` : "l'année"}.
          {grille?.sources.map((s) => (
            <span key={s.url}>
              {" "}
              <a href={s.url} target="_blank" rel="noopener noreferrer">{s.nom}</a>.
            </span>
          ))}
        </p>
        <p>
          <strong>Anciens en emploi :</strong> part des apprentis sortis de ce CFA et de ce diplôme qui ont un
          emploi salarié 6 et 12 mois après, et part de contrats rompus avant la fin (CAP à BTS ; « non publié »
          pour les petites promotions).{" "}
          <a href={SOURCE_INSERJEUNES} target="_blank" rel="noopener noreferrer">InserJeunes (DEPP-DARES)</a>.
        </p>
        <p>
          <strong>Trajets :</strong> {trajets?.precisions.join(" ") ?? "calculés par l'IGN, en voiture et à pied."}{" "}
          {trajets && (
            <>
              <a href={trajets.source.url} target="_blank" rel="noopener noreferrer">{trajets.source.nom}</a>.
            </>
          )}
          {trajetsEtat === "erreur" && " Le calcul de trajet ne répond pas pour le moment."} Les transports en commun
          passent par Google Maps, qui ne reçoit ta ville que si tu cliques.
        </p>
      </div>
    </section>
  );
}
