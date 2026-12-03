"use client";

// Étage 2 : offres et formations en alternance près de chez l'utilisateur.
//
// Un seul geste : choisir sa ville (ou « Autour de moi »). Le site cherche alors, en un appel,
// les offres et les formations des métiers proposés, et les affiche sous chacun d'eux.
// La ville choisie est retenue dans ce navigateur pour la prochaine visite (rien n'est envoyé ailleurs).
// Chaque carte dit d'où vient l'information ; le bas de la section cite les sources et le classement.
// Étage 3 : « Comparer » sur une carte l'ajoute à une comparaison côte à côte (trajet, coût, salaire).

import { useEffect, useId, useRef, useState } from "react";
import {
  chercherCommunes,
  chercherOpportunites,
  type Commune,
  type Formation,
  type Offre,
  type Opportunites,
  type OpportunitesMetier,
  type Recruteur,
} from "@/lib/api";
import Comparaison, { MAX_COMPARES, type Choix } from "./Comparaison";
import Link from "next/link";
import { ajouterFavori, comptesActifs, listerFavoris, retirerFavori, useSession } from "@/lib/compte";

const CLE_LIEU = "philo-metier:lieu";
const RAYONS = [10, 30, 50, 100];
const MOIS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

type Lieu = { nom: string; latitude: number; longitude: number };
type Etat = "attente" | "chargement" | "ok" | "erreur";

function lireLieu(): Lieu | null {
  try {
    const brut = localStorage.getItem(CLE_LIEU);
    const lieu = brut ? JSON.parse(brut) : null;
    return lieu && typeof lieu.latitude === "number" && typeof lieu.longitude === "number" ? lieu : null;
  } catch {
    return null;
  }
}

function retenirLieu(lieu: Lieu) {
  try {
    localStorage.setItem(CLE_LIEU, JSON.stringify(lieu));
  } catch {}
}

function moisAnnee(iso: string): string {
  const [annee, mois] = iso.split("-").map(Number);
  return `${MOIS[mois - 1]} ${annee}`;
}

function anciennete(iso: string): string {
  const jours = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (jours <= 0) return "publiée aujourd'hui";
  if (jours === 1) return "publiée hier";
  if (jours < 30) return `publiée il y a ${jours} jours`;
  return `publiée en ${moisAnnee(iso)}`;
}

function distance(km: number | null): string | null {
  if (km === null) return null;
  return km < 1 ? "à moins de 1 km" : `à ${Math.round(km)} km`;
}

/* --- Choix du lieu --------------------------------------------------------- */

function ChoixLieu({ lieu, choisir }: { lieu: Lieu | null; choisir: (l: Lieu) => void }) {
  const [saisie, setSaisie] = useState("");
  const [suggestions, setSuggestions] = useState<Commune[]>([]);
  const [active, setActive] = useState(-1);
  const [message, setMessage] = useState<string | null>(null);
  const idListe = useId();

  useEffect(() => {
    if (saisie.trim().length < 2) {
      setSuggestions([]);
      return;
    }
    const annulation = new AbortController();
    const minuteur = setTimeout(() => {
      chercherCommunes(saisie, annulation.signal)
        .then((c) => {
          setSuggestions(c);
          setActive(c.length ? 0 : -1);
        })
        .catch(() => {});
    }, 250);
    return () => {
      clearTimeout(minuteur);
      annulation.abort();
    };
  }, [saisie]);

  function prendre(c: Commune) {
    choisir({ nom: c.code_postal ? `${c.nom} (${c.code_postal})` : c.nom, latitude: c.latitude, longitude: c.longitude });
    setSaisie("");
    setSuggestions([]);
  }

  function autourDeMoi() {
    if (!navigator.geolocation) {
      setMessage("Ton navigateur ne donne pas ta position : tape ta ville.");
      return;
    }
    setMessage("Recherche de ta position…");
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setMessage(null);
        choisir({ nom: "autour de toi", latitude: p.coords.latitude, longitude: p.coords.longitude });
      },
      () => setMessage("Position non disponible : tape ta ville."),
      { maximumAge: 600_000, timeout: 10_000 },
    );
  }

  return (
    <div className="choix-lieu">
      <label htmlFor={`${idListe}-saisie`}>{lieu ? "Chercher ailleurs" : "Où cherches-tu ?"}</label>
      <div className="ligne-lieu">
        <input
          id={`${idListe}-saisie`}
          type="text"
          role="combobox"
          aria-expanded={suggestions.length > 0}
          aria-controls={`${idListe}-liste`}
          aria-activedescendant={active >= 0 ? `${idListe}-${active}` : undefined}
          autoComplete="off"
          placeholder="Ta ville ou ton code postal"
          value={saisie}
          onChange={(e) => setSaisie(e.target.value)}
          onKeyDown={(e) => {
            if (!suggestions.length) return;
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((a) => (a + 1) % suggestions.length);
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => (a - 1 + suggestions.length) % suggestions.length);
            } else if (e.key === "Enter" && active >= 0) {
              e.preventDefault();
              prendre(suggestions[active]);
            } else if (e.key === "Escape") {
              setSuggestions([]);
            }
          }}
        />
        <button type="button" className="lien" onClick={autourDeMoi}>
          Autour de moi
        </button>
      </div>
      {suggestions.length > 0 && (
        <ul className="suggestions" id={`${idListe}-liste`} role="listbox">
          {suggestions.map((c, i) => (
            <li
              key={`${c.nom}-${c.code_postal}`}
              id={`${idListe}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                prendre(c);
              }}
            >
              {c.nom} <span className="douce">{[c.code_postal, c.contexte?.split(",").slice(1).join(",").trim()].filter(Boolean).join(" · ")}</span>
            </li>
          ))}
        </ul>
      )}
      {message && <p className="douce petite">{message}</p>}
    </div>
  );
}

/* --- Cartes ------------------------------------------------------------------ */

type Basculer = { choisi: boolean; complet: boolean; basculer: () => void };
// « Garder » (étage 4) : seulement pour une personne connectée.
type Garder = { garde: boolean; basculer: () => void } | null;

function BoutonGarder({ garder }: { garder: Garder }) {
  if (!garder) return null;
  return (
    <button type="button" className="comparer garder-carte" aria-pressed={garder.garde} onClick={garder.basculer}>
      {garder.garde ? "★ gardé" : "☆ garder"}
    </button>
  );
}

function BoutonComparer({ choisi, complet, basculer }: Basculer) {
  return (
    <button type="button" className="comparer" aria-pressed={choisi} disabled={!choisi && complet}
      title={!choisi && complet ? `${MAX_COMPARES} au plus : retires-en un pour en ajouter` : undefined}
      onClick={basculer}>
      {choisi ? "✓ dans la comparaison" : "+ comparer"}
    </button>
  );
}

function CarteOffre({ o, comparer, garder }: { o: Offre; comparer: Basculer; garder: Garder }) {
  const titre = o.url ? (
    <a href={o.url} target="_blank" rel="noopener noreferrer">
      {o.titre}
    </a>
  ) : (
    o.titre
  );
  return (
    <li className="carte-opportunite">
      <p className="intitule">{titre}</p>
      <p className="details">
        {[o.entreprise, o.ville, distance(o.distance_km)].filter(Boolean).join(" · ")}
        <br />
        {o.contrat}
        {o.diplome ? ` · prépare : ${o.diplome}` : ""}
      </p>
      <p className="provenance">
        {o.publiee_le ? `${anciennete(o.publiee_le)} · ` : ""}via {o.source}
      </p>
      <p className="boutons-carte">
        <BoutonComparer {...comparer} />
        <BoutonGarder garder={garder} />
      </p>
    </li>
  );
}

function CarteFormation({ f, comparer, garder }: { f: Formation; comparer: Basculer; garder: Garder }) {
  const titre = f.url ? (
    <a href={f.url} target="_blank" rel="noopener noreferrer">
      {f.intitule}
    </a>
  ) : (
    f.intitule
  );
  const infos = [f.duree, f.prochaine_session ? `prochaine rentrée : ${moisAnnee(f.prochaine_session)}` : null,
    f.a_distance ? "entièrement à distance" : null].filter(Boolean);
  return (
    <li className="carte-opportunite">
      <p className="intitule">{titre}</p>
      <p className="details">
        {[f.organisme, f.ville, distance(f.distance_km)].filter(Boolean).join(" · ")}
        {infos.length > 0 && (
          <>
            <br />
            {infos.join(" · ")}
          </>
        )}
      </p>
      {f.insertion && (
        <p className="insertion" title={`InserJeunes, ${f.insertion.millesime}`}>
          <strong>{f.insertion.emploi_6_mois} %</strong> des anciens apprentis en emploi 6 mois après
          {f.insertion.emploi_12_mois != null && <> ({f.insertion.emploi_12_mois} % à 12 mois)</>}
        </p>
      )}
      {(f.telephone || f.email) && (
        <p className="provenance">
          Contacter l'école :{" "}
          {f.telephone && <a href={`tel:${f.telephone.replace(/[^\d+]/g, "")}`}>{f.telephone}</a>}
          {f.telephone && f.email && " · "}
          {f.email && <a href={`mailto:${f.email}`}>{f.email}</a>}
        </p>
      )}
      <p className="boutons-carte">
        <BoutonComparer {...comparer} />
        <BoutonGarder garder={garder} />
      </p>
    </li>
  );
}

function CarteRecruteur({ r }: { r: Recruteur }) {
  return (
    <li className="carte-opportunite">
      <p className="intitule">{r.nom}</p>
      <p className="details">
        {[r.ville, distance(r.distance_km)].filter(Boolean).join(" · ")}
        {(r.secteur || r.taille) && (
          <>
            <br />
            {[r.secteur, r.taille].filter(Boolean).join(" · ")}
          </>
        )}
      </p>
      {r.url && (
        <p className="provenance">
          <a href={r.url} target="_blank" rel="noopener noreferrer">
            Candidater spontanément
          </a>
        </p>
      )}
    </li>
  );
}

export const cleOffre = (metier: string, o: Offre) => `o|${metier}|${o.titre}|${o.entreprise}|${o.ville}`;
export const cleFormation = (metier: string, f: Formation) => `f|${metier}|${f.intitule}|${f.organisme}|${f.ville}`;

// Combien d'éléments montrés avant « Voir les autres » (l'API en renvoie jusqu'à 10 offres, 6 formations, 6 entreprises).
const VISIBLES = { offres: 4, formations: 3, recruteurs: 3 };

function VoirPlus({ reste, mot, deplier }: { reste: number; mot: string; deplier: () => void }) {
  if (reste <= 0) return null;
  return (
    <button type="button" className="lien voir-plus" onClick={deplier}>
      Voir {reste === 1 ? `l'autre ${mot}` : `les ${reste} autres ${mot}s`}
    </button>
  );
}

function BlocMetier({ m, ouvert, selection, basculer, garder }: {
  m: OpportunitesMetier;
  ouvert: boolean;
  selection: Choix[];
  basculer: (c: Choix) => void;
  garder: (type: "offre" | "formation", cle: string, metier: string, donnees: Offre | Formation) => Garder;
}) {
  const complet = selection.length >= MAX_COMPARES;
  const choisi = (cle: string) => selection.some((c) => c.cle === cle);
  const recruteurs = m.recruteurs ?? [];
  // Les premières d'abord ; le reste attend un clic, pour que la page reste lisible.
  const [tout, setTout] = useState({ offres: false, formations: false, recruteurs: false });
  const offres = tout.offres ? m.offres : m.offres.slice(0, VISIBLES.offres);
  const formations = tout.formations ? m.formations : m.formations.slice(0, VISIBLES.formations);
  const recruteursVus = tout.recruteurs ? recruteurs : recruteurs.slice(0, VISIBLES.recruteurs);
  const vide = !m.offres.length && !m.formations.length && !recruteurs.length;
  const pluriel = (n: number, mot: string) => `${n} ${mot}${n > 1 ? "s" : ""}`;
  const resume = vide
    ? ""
    : ` : ${[
        pluriel(m.nb_offres, "offre"),
        pluriel(m.nb_formations, "formation"),
        m.nb_recruteurs ? pluriel(m.nb_recruteurs, "entreprise") + " qui recrute" + (m.nb_recruteurs > 1 ? "nt" : "") : null,
      ]
        .filter(Boolean)
        .join(", ")}`;
  return (
    <details className="opportunites-metier" open={ouvert}>
      <summary>
        <span className="titre-metier">{m.titre}</span>
        <span className="douce">{resume}</span>
      </summary>
      {m.message && <p className="douce petite">{m.message}</p>}
      {m.offres.length > 0 && (
        <>
          <h3>Offres en alternance</h3>
          <ul className="cartes">
            {offres.map((o) => (
              <CarteOffre key={cleOffre(m.metier_id, o)} o={o} comparer={{
                choisi: choisi(cleOffre(m.metier_id, o)), complet,
                basculer: () => basculer({ cle: cleOffre(m.metier_id, o), type: "offre", metier: m.titre, offre: o }),
              }} garder={garder("offre", cleOffre(m.metier_id, o), m.titre, o)} />
            ))}
          </ul>
          <VoirPlus reste={m.offres.length - offres.length} mot="offre" deplier={() => setTout({ ...tout, offres: true })} />
        </>
      )}
      {m.formations.length > 0 && (
        <>
          <h3>Formations en apprentissage</h3>
          <p className="douce petite">En apprentissage, la formation ne coûte rien à l'apprenti : l'employeur et son opérateur de compétences la financent.</p>
          <ul className="cartes">
            {formations.map((f) => (
              <CarteFormation key={cleFormation(m.metier_id, f)} f={f} comparer={{
                choisi: choisi(cleFormation(m.metier_id, f)), complet,
                basculer: () => basculer({ cle: cleFormation(m.metier_id, f), type: "formation", metier: m.titre, formation: f }),
              }} garder={garder("formation", cleFormation(m.metier_id, f), m.titre, f)} />
            ))}
          </ul>
          <VoirPlus reste={m.formations.length - formations.length} mot="formation" deplier={() => setTout({ ...tout, formations: true })} />
        </>
      )}
      {recruteurs.length > 0 && (
        <>
          <h3>Entreprises qui recrutent des alternants</h3>
          <p className="douce petite">
            Pas d'offre publiée en ce moment, mais elles en embauchent souvent dans ce métier : une candidature
            spontanée a ses chances.
          </p>
          <ul className="cartes">
            {recruteursVus.map((r) => (
              <CarteRecruteur key={`${r.nom}-${r.ville}`} r={r} />
            ))}
          </ul>
          <VoirPlus reste={recruteurs.length - recruteursVus.length} mot="entreprise" deplier={() => setTout({ ...tout, recruteurs: true })} />
        </>
      )}
      {m.voir_plus &&
        (m.nb_offres > m.offres.length || m.nb_formations > m.formations.length || m.nb_recruteurs > recruteurs.length) && (
          <p className="petite">
            <a href={m.voir_plus} target="_blank" rel="noopener noreferrer">
              Tout voir sur La bonne alternance
            </a>
          </p>
        )}
    </details>
  );
}

/* --- Section --------------------------------------------------------------- */

export default function OffresEtFormations({ metiers }: { metiers: string[] }) {
  const [lieu, setLieu] = useState<Lieu | null>(null);
  const [rayon, setRayon] = useState(30);
  const [etat, setEtat] = useState<Etat>("attente");
  const [donnees, setDonnees] = useState<Opportunites | null>(null);
  const [changer, setChanger] = useState(false);
  const [selection, setSelection] = useState<Choix[]>([]);
  const session = useSession();
  const [favoris, setFavoris] = useState<Set<string>>(new Set());
  const [comparerOuvert, setComparerOuvert] = useState(false);
  const panneau = useRef<HTMLDivElement>(null);
  const derniere = useRef(0);
  const cleMetiers = metiers.join(",");

  useEffect(() => setLieu(lireLieu()), []);

  useEffect(() => {
    if (!lieu || !cleMetiers) return;
    const numero = ++derniere.current; // une réponse en retard ne remplace pas la plus récente
    setEtat("chargement");
    chercherOpportunites(cleMetiers.split(","), lieu.latitude, lieu.longitude, rayon)
      .then((d) => {
        if (numero !== derniere.current) return;
        setDonnees(d);
        setEtat(d.disponible ? "ok" : "erreur");
      })
      .catch(() => numero === derniere.current && setEtat("erreur"));
  }, [lieu, rayon, cleMetiers]);

  // Nouveau lieu ou nouveau rayon : les offres changent, la comparaison repart de zéro.
  useEffect(() => {
    setSelection([]);
    setComparerOuvert(false);
  }, [lieu, rayon]);

  function basculer(c: Choix) {
    setSelection((s) =>
      s.some((x) => x.cle === c.cle) ? s.filter((x) => x.cle !== c.cle) : s.length < MAX_COMPARES ? [...s, c] : s,
    );
  }

  // Favoris (étage 4) : chargés une fois à la connexion ; l'étoile change tout de suite, et revient
  // en arrière si la base refuse (limite atteinte, réseau).
  useEffect(() => {
    if (!session) return setFavoris(new Set());
    listerFavoris()
      .then((f) => setFavoris(new Set(f.map((x) => x.cle))))
      .catch(() => {});
  }, [session]);

  function garder(type: "offre" | "formation", cle: string, metier: string, donnees: Offre | Formation): Garder {
    if (!session) return null;
    const garde = favoris.has(cle);
    return {
      garde,
      basculer: () => {
        const suivant = new Set(favoris);
        if (garde) suivant.delete(cle);
        else suivant.add(cle);
        setFavoris(suivant);
        (garde ? retirerFavori(cle) : ajouterFavori(type, cle, metier, donnees)).catch(() => setFavoris(favoris));
      },
    };
  }

  function ouvrirComparaison() {
    setComparerOuvert(true);
    requestAnimationFrame(() => panneau.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  function choisir(l: Lieu) {
    setLieu(l);
    retenirLieu(l);
    setChanger(false);
  }

  return (
    <section className="bloc opportunites" aria-busy={etat === "chargement"}>
      <h2>Près de chez toi : offres et formations en alternance</h2>
      {lieu && (
        <p className="lieu-choisi">
          {lieu.nom === "autour de toi" ? "Autour de toi" : `Autour de ${lieu.nom}`}, dans un rayon de{" "}
          <select aria-label="Rayon de recherche" value={rayon} onChange={(e) => setRayon(Number(e.target.value))}>
            {RAYONS.map((r) => (
              <option key={r} value={r}>
                {r} km
              </option>
            ))}
          </select>
          {!changer && (
            <>
              {" · "}
              <button type="button" className="lien" onClick={() => setChanger(true)}>
                changer de ville
              </button>
            </>
          )}
        </p>
      )}
      {(!lieu || changer) && <ChoixLieu lieu={lieu} choisir={choisir} />}

      {etat === "chargement" && <p className="en-cours douce">Recherche des offres et des formations…</p>}
      {etat === "erreur" && (
        <p className="douce">
          {donnees?.metiers.find((m) => m.message)?.message ?? "La recherche ne répond pas pour le moment. Réessaie dans un instant."}
        </p>
      )}
      {etat === "ok" && donnees && (
        <>
          {donnees.metiers.map((m, i) => (
            <BlocMetier key={m.metier_id} m={m} ouvert={i === 0} selection={selection} basculer={basculer} garder={garder} />
          ))}
          <div ref={panneau}>
            {comparerOuvert && lieu && selection.length > 0 && (
              <Comparaison
                choix={selection}
                depart={lieu}
                retirer={(cle) => setSelection((s) => s.filter((c) => c.cle !== cle))}
                fermer={() => setComparerOuvert(false)}
              />
            )}
          </div>
          {selection.length > 0 && !comparerOuvert && (
            <div className="barre-comparer" role="region" aria-label="Comparaison en cours">
              <span>
                {selection.length} choix sur {MAX_COMPARES}
                {selection.length === 1 ? " : ajoutes-en un autre pour comparer" : ""}
              </span>
              <button type="button" className="bouton" disabled={selection.length < 2} onClick={ouvrirComparaison}>
                Comparer
              </button>
              <button type="button" className="lien" onClick={() => setSelection([])}>
                vider
              </button>
            </div>
          )}
          {comptesActifs && session === null && (
            <p className="petite douce">
              Avec un espace (facultatif), tu peux garder ces offres et suivre tes candidatures :{" "}
              <Link href="/compte">se connecter</Link>.
            </p>
          )}
          <p className="sources petite douce">
            Sources :{" "}
            {donnees.sources.map((s, i) => (
              <span key={s.nom}>
                {i > 0 && " · "}
                <a href={s.url} target="_blank" rel="noopener noreferrer" title={s.role}>
                  {s.nom}
                </a>
              </span>
            ))}
            . {donnees.classement} Ta ville reste dans ton navigateur, pour la prochaine fois : le site ne la garde pas, et
            ne transmet à La bonne alternance qu'une position arrondie à environ 1 km.
          </p>
        </>
      )}
    </section>
  );
}
