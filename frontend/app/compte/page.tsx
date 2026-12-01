"use client";

// Étage 4 : « Mon espace ». Facultatif : tout le reste du site marche sans compte.
// Connexion par lien magique ; résultats gardés, favoris, suivi des candidatures ; suppression du compte.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { Formation, Offre } from "@/lib/api";
import {
  comptesActifs,
  creerCandidature,
  deconnecter,
  demanderRevoir,
  envoyerLien,
  garderResultat,
  listerCandidatures,
  listerFavoris,
  listerResultats,
  modifierCandidature,
  reprendreAGarder,
  retirerFavori,
  STATUTS,
  supprimerCandidature,
  supprimerCompte,
  supprimerResultat,
  useSession,
  type Candidature,
  type Favori,
  type ResultatGarde,
  type Statut,
} from "@/lib/compte";

function dateCourte(iso: string): string {
  return new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
}

function aujourdhui(): string {
  return new Date().toISOString().slice(0, 10);
}

export default function PageCompte() {
  const session = useSession();

  if (!comptesActifs) {
    return (
      <main className="page">
        <p className="douce">
          <Link href="/">← Revenir au questionnaire</Link>
        </p>
        <h1 className="titre-page">Mon espace</h1>
        <p>Les comptes ne sont pas encore activés sur ce site. Tout le reste marche sans compte.</p>
      </main>
    );
  }

  return (
    <main className="page page-large espace">
      <p className="douce">
        <Link href="/">← Revenir au questionnaire</Link>
      </p>
      <h1 className="titre-page">Mon espace</h1>
      {session === undefined ? (
        <p className="douce">Chargement…</p>
      ) : session ? (
        <Espace email={session.user.email ?? ""} />
      ) : (
        <Connexion />
      )}
    </main>
  );
}

function Connexion() {
  const [email, setEmail] = useState("");
  const [etat, setEtat] = useState<"saisie" | "envoi" | "envoye">("saisie");
  const [erreur, setErreur] = useState<string | null>(null);

  async function envoyer(e: React.FormEvent) {
    e.preventDefault();
    setErreur(null);
    setEtat("envoi");
    try {
      await envoyerLien(email);
      setEtat("envoye");
    } catch (err) {
      setErreur((err as Error).message);
      setEtat("saisie");
    }
  }

  if (etat === "envoye") {
    return (
      <section className="bloc connexion">
        <h2>Regarde ta boîte mail</h2>
        <p>
          Un lien de connexion vient de partir vers <strong>{email}</strong>. Clique dessus depuis ce navigateur : tu
          reviendras ici, connecté. Pense à regarder les indésirables.
        </p>
        <button type="button" className="lien" onClick={() => setEtat("saisie")}>
          changer d'adresse
        </button>
      </section>
    );
  }

  return (
    <section className="bloc connexion">
      <p className="chapeau">
        Un espace pour retrouver tes résultats, garder les offres et formations qui t'intéressent et suivre tes
        candidatures. C'est facultatif : le questionnaire et les offres restent ouverts à tous, sans compte.
      </p>
      <form onSubmit={envoyer}>
        <label htmlFor="email">Ton adresse e-mail</label>
        <div className="ligne-formulaire">
          <input
            id="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <button type="submit" className="bouton" disabled={etat === "envoi"}>
            {etat === "envoi" ? "Envoi…" : "Recevoir mon lien de connexion"}
          </button>
        </div>
        {erreur && <p className="erreur">{erreur}</p>}
      </form>
      <p className="petite douce">
        Pas de mot de passe : tu reçois un lien à usage unique. On garde seulement ton e-mail et ce que tu choisis de
        garder ici. Tu peux tout supprimer à tout moment, en un clic.
      </p>
    </section>
  );
}

function Espace({ email }: { email: string }) {
  const router = useRouter();
  const [resultats, setResultats] = useState<ResultatGarde[] | null>(null);
  const [favoris, setFavoris] = useState<Favori[] | null>(null);
  const [candidatures, setCandidatures] = useState<Candidature[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  const recharger = useCallback(async () => {
    try {
      const [r, f, c] = await Promise.all([listerResultats(), listerFavoris(), listerCandidatures()]);
      setResultats(r);
      setFavoris(f);
      setCandidatures(c);
    } catch (e) {
      setErreur((e as Error).message);
    }
  }, []);

  useEffect(() => {
    // Un résultat mis de côté avant la connexion : on le garde maintenant.
    const aGarder = reprendreAGarder();
    (aGarder ? garderResultat(aGarder.profil, aGarder.metiers, aGarder.demande) : Promise.resolve())
      .then(() => aGarder && setMessage("Ton résultat est gardé."))
      .catch((e) => setErreur((e as Error).message))
      .finally(recharger);
  }, [recharger]);

  async function agir(action: () => Promise<void>, succes?: string) {
    setErreur(null);
    try {
      await action();
      if (succes) setMessage(succes);
      await recharger();
    } catch (e) {
      setErreur((e as Error).message);
    }
  }

  const suivies = new Set((candidatures ?? []).map((c) => c.cle).filter(Boolean));

  return (
    <>
      {message && (
        <p className="message-ok" role="status">
          {message}
        </p>
      )}
      {erreur && (
        <p className="erreur" role="alert">
          {erreur}
        </p>
      )}

      <div className="espace-grille">
        <section className="bloc">
          <h2>Mes candidatures</h2>
          <SuiviCandidatures candidatures={candidatures} agir={agir} />
        </section>

        <div>
          <section className="bloc">
            <h2>Offres et formations gardées</h2>
            {favoris === null ? (
              <p className="douce">Chargement…</p>
            ) : favoris.length === 0 ? (
              <p className="douce">
                Rien pour l'instant. Sous chaque offre ou formation de « Près de chez toi », le bouton « ☆ garder » la met
                ici.
              </p>
            ) : (
              <ul className="liste-espace">
                {favoris.map((f) => (
                  <CarteFavori
                    key={f.id}
                    f={f}
                    suivie={suivies.has(f.cle)}
                    suivre={() =>
                      agir(
                        () => creerCandidature(depuisFavori(f)),
                        "Ajouté à tes candidatures : change son statut quand tu l'envoies.",
                      )
                    }
                    retirer={() => agir(() => retirerFavori(f.cle))}
                  />
                ))}
              </ul>
            )}
          </section>

          <section className="bloc">
            <h2>Mes résultats</h2>
            {resultats === null ? (
              <p className="douce">Chargement…</p>
            ) : resultats.length === 0 ? (
              <p className="douce">
                Aucun résultat gardé. À la fin du questionnaire, « Garder ce résultat » le range ici.{" "}
                <Link href="/">Faire le questionnaire</Link>
              </p>
            ) : (
              <ul className="liste-espace">
                {resultats.map((r) => (
                  <li key={r.id}>
                    <p className="intitule">{r.profil}</p>
                    <p className="details">
                      {dateCourte(r.cree_le)}
                      {r.metiers.length > 0 && ` · ${r.metiers.join(", ")}`}
                    </p>
                    <p className="actions">
                      <button
                        type="button"
                        className="lien"
                        onClick={() => {
                          demanderRevoir(r.demande);
                          router.push("/");
                        }}
                      >
                        revoir
                      </button>
                      <button type="button" className="lien" onClick={() => agir(() => supprimerResultat(r.id))}>
                        supprimer
                      </button>
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <MonCompte email={email} />
        </div>
      </div>
    </>
  );
}

function depuisFavori(f: Favori): Pick<Candidature, "titre"> & Partial<Candidature> {
  if (f.type === "offre") {
    const o = f.donnees as Offre;
    return { titre: o.titre, organisme: [o.entreprise, o.ville].filter(Boolean).join(", "), url: o.url, cle: f.cle };
  }
  const x = f.donnees as Formation;
  return { titre: x.intitule, organisme: [x.organisme, x.ville].filter(Boolean).join(", "), url: x.url, cle: f.cle };
}

function CarteFavori({ f, suivie, suivre, retirer }: { f: Favori; suivie: boolean; suivre: () => void; retirer: () => void }) {
  const o = f.type === "offre" ? (f.donnees as Offre) : null;
  const x = f.type === "formation" ? (f.donnees as Formation) : null;
  const titre = o?.titre ?? x?.intitule ?? "";
  const url = o?.url ?? x?.url ?? null;
  return (
    <li>
      <p className="etiquette">
        {f.type === "offre" ? "Offre" : "Formation"}
        {f.metier ? ` · ${f.metier}` : ""}
      </p>
      <p className="intitule">
        {url ? (
          <a href={url} target="_blank" rel="noopener noreferrer">
            {titre}
          </a>
        ) : (
          titre
        )}
      </p>
      <p className="details">{[o?.entreprise ?? x?.organisme, o?.ville ?? x?.ville].filter(Boolean).join(" · ")}</p>
      {x && (x.telephone || x.email) && (
        <p className="details">
          {x.telephone && <a href={`tel:${x.telephone.replace(/[^\d+]/g, "")}`}>{x.telephone}</a>}
          {x.telephone && x.email && " · "}
          {x.email && <a href={`mailto:${x.email}`}>{x.email}</a>}
        </p>
      )}
      <p className="actions">
        {suivie ? (
          <span className="douce">candidature suivie</span>
        ) : (
          <button type="button" className="lien" onClick={suivre}>
            {f.type === "offre" ? "je postule : suivre" : "je candidate : suivre"}
          </button>
        )}
        <button type="button" className="lien" onClick={retirer}>
          retirer
        </button>
      </p>
    </li>
  );
}

function SuiviCandidatures({
  candidatures,
  agir,
}: {
  candidatures: Candidature[] | null;
  agir: (action: () => Promise<void>, succes?: string) => Promise<void>;
}) {
  const [titre, setTitre] = useState("");
  const [organisme, setOrganisme] = useState("");
  const [url, setUrl] = useState("");

  if (candidatures === null) return <p className="douce">Chargement…</p>;
  const aRelancer = candidatures.filter(
    (c) => c.relance_le && c.relance_le <= aujourdhui() && (c.statut === "envoyee" || c.statut === "relancee"),
  );

  return (
    <>
      {aRelancer.length > 0 && (
        <p className="a-relancer">
          {aRelancer.length === 1 ? "1 candidature à relancer" : `${aRelancer.length} candidatures à relancer`}{" "}
          aujourd'hui.
        </p>
      )}
      {candidatures.length === 0 && (
        <p className="douce">
          Aucune candidature suivie. Ajoute-en une depuis tes offres gardées (« je postule : suivre »), ou à la main
          ci-dessous.
        </p>
      )}
      <ul className="candidatures">
        {candidatures.map((c) => (
          <LigneCandidature key={c.id} c={c} agir={agir} />
        ))}
      </ul>
      <details className="plus">
        <summary>Ajouter une candidature à la main</summary>
        <form
          className="ajout-candidature"
          onSubmit={(e) => {
            e.preventDefault();
            agir(() => creerCandidature({ titre, organisme: organisme || null, url: url || null })).then(() => {
              setTitre("");
              setOrganisme("");
              setUrl("");
            });
          }}
        >
          <label>
            Poste ou formation
            <input required maxLength={200} value={titre} onChange={(e) => setTitre(e.target.value)} />
          </label>
          <label>
            Entreprise ou école
            <input maxLength={200} value={organisme} onChange={(e) => setOrganisme(e.target.value)} />
          </label>
          <label>
            Lien (facultatif)
            <input type="url" pattern="https://.*" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} />
          </label>
          <button type="submit" className="bouton">
            Ajouter
          </button>
        </form>
      </details>
    </>
  );
}

function LigneCandidature({
  c,
  agir,
}: {
  c: Candidature;
  agir: (action: () => Promise<void>, succes?: string) => Promise<void>;
}) {
  const [note, setNote] = useState(c.note ?? "");
  const relance = c.relance_le && c.relance_le <= aujourdhui() && (c.statut === "envoyee" || c.statut === "relancee");

  function changerStatut(statut: Statut) {
    const champs: Parameters<typeof modifierCandidature>[1] = { statut };
    // Envoyée aujourd'hui : on note la date et on propose une relance dans 10 jours, modifiable.
    if (statut === "envoyee" && !c.envoyee_le) {
      const relanceLe = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
      Object.assign(champs, { envoyee_le: aujourdhui(), relance_le: c.relance_le ?? relanceLe });
    }
    agir(() => modifierCandidature(c.id, champs));
  }

  return (
    <li className={`candidature statut-${c.statut}${relance ? " relance" : ""}`}>
      <div className="candidature-tete">
        <div>
          <p className="intitule">
            {c.url ? (
              <a href={c.url} target="_blank" rel="noopener noreferrer">
                {c.titre}
              </a>
            ) : (
              c.titre
            )}
          </p>
          {c.organisme && <p className="details">{c.organisme}</p>}
        </div>
        <select
          aria-label={`Statut de la candidature ${c.titre}`}
          value={c.statut}
          onChange={(e) => changerStatut(e.target.value as Statut)}
        >
          {Object.entries(STATUTS).map(([v, libelle]) => (
            <option key={v} value={v}>
              {libelle}
            </option>
          ))}
        </select>
      </div>
      <div className="candidature-dates">
        <label>
          Envoyée le
          <input
            type="date"
            value={c.envoyee_le ?? ""}
            onChange={(e) => agir(() => modifierCandidature(c.id, { envoyee_le: e.target.value || null }))}
          />
        </label>
        <label>
          Relancer le
          <input
            type="date"
            value={c.relance_le ?? ""}
            onChange={(e) => agir(() => modifierCandidature(c.id, { relance_le: e.target.value || null }))}
          />
        </label>
      </div>
      <details className="plus">
        <summary>{c.note ? "Note" : "Ajouter une note"}</summary>
        <textarea
          maxLength={2000}
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onBlur={() => note !== (c.note ?? "") && agir(() => modifierCandidature(c.id, { note: note || null }))}
          placeholder="Nom du contact, ce qui s'est dit en entretien…"
        />
      </details>
      <p className="actions">
        <span className="douce petite">mis à jour le {dateCourte(c.mis_a_jour_le)}</span>
        <button type="button" className="lien" onClick={() => agir(() => supprimerCandidature(c.id))}>
          supprimer
        </button>
      </p>
    </li>
  );
}

function MonCompte({ email }: { email: string }) {
  const router = useRouter();
  const [confirmer, setConfirmer] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  return (
    <section className="bloc mon-compte">
      <h2>Mon compte</h2>
      <p className="details">Connecté avec {email}</p>
      <p className="actions">
        <button type="button" className="lien" onClick={() => deconnecter().then(() => router.push("/"))}>
          se déconnecter
        </button>
      </p>
      {!confirmer ? (
        <button type="button" className="lien danger" onClick={() => setConfirmer(true)}>
          supprimer mon compte et toutes mes données
        </button>
      ) : (
        <div className="confirmation" role="alertdialog" aria-label="Confirmer la suppression">
          <p>
            Ton compte, tes résultats, tes favoris et tes candidatures seront effacés tout de suite, sans retour possible.
          </p>
          <button
            type="button"
            className="bouton danger"
            onClick={() =>
              supprimerCompte()
                .then(() => router.push("/"))
                .catch((e) => setErreur((e as Error).message))
            }
          >
            Oui, tout supprimer
          </button>{" "}
          <button type="button" className="lien" onClick={() => setConfirmer(false)}>
            annuler
          </button>
          {erreur && <p className="erreur">{erreur}</p>}
        </div>
      )}
    </section>
  );
}
