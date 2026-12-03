"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  chargerQuestionnaire,
  demanderRedaction,
  envoyerReponses,
  SITUATION_VIDE,
  type Acces,
  type ChampSituation,
  type Entree,
  type Lien,
  type Metier,
  type Questionnaire,
  type Redaction,
  type Reponse,
  type ReponseProblematique,
  type Resultat,
  type Situation,
} from "@/lib/api";
import IllustrationTramway from "@/components/IllustrationTramway";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  comptesActifs,
  garderResultat,
  mettreDeCoteAGarder,
  reprendreRevoir,
  useSession,
  type DemandeGardee,
} from "@/lib/compte";
import OffresEtFormations from "@/components/OffresEtFormations";

// Ordre du parcours : on accroche d'abord (les questions), on demande les moyens ensuite (facultatif).
type Etape = "accueil" | "toi" | "questions" | "situation" | "attente" | "resultat";
const PARCOURS: { etape: Etape; libelle: string }[] = [
  { etape: "toi", libelle: "Toi" },
  { etape: "questions", libelle: "Les questions" },
  { etape: "situation", libelle: "Ta situation" },
  { etape: "resultat", libelle: "Ton résultat" },
];
// Les explications de Claude arrivent après le résultat calculé.
type EtatRedaction = "attente" | "faite" | "indisponible";

// « une forte part du stoïque », « de l'épicurien »…
const PART_DE: Record<string, string> = {
  stoique: "du stoïque",
  epicurien: "de l'épicurien",
  sceptique: "du sceptique",
  batisseur: "du bâtisseur rationnel",
  createur: "du créateur",
  moraliste: "du moraliste",
  contemplatif: "du contemplatif",
};

const EN_LETTRES = ["zéro", "une", "deux", "trois"];
// Autres pistes montrées d'emblée ; les suivantes attendent un clic (« Voir 2 autres pistes »).
const PISTES_VISIBLES = 2;

const NOMS_PROFILS: Record<string, string> = {
  stoique: "Le stoïque",
  epicurien: "L'épicurien",
  sceptique: "Le sceptique",
  batisseur: "Le bâtisseur rationnel",
  createur: "Le créateur",
  moraliste: "Le moraliste",
  contemplatif: "Le contemplatif",
};

export default function Page() {
  const [etape, setEtape] = useState<Etape>("accueil");
  const [questionnaire, setQuestionnaire] = useState<Questionnaire | null>(null);
  const [erreurServeur, setErreurServeur] = useState<string | null>(null);
  const [entree, setEntree] = useState<Entree>({ poste_actuel: "", statut: "", job_voulu: null, situation: null });
  const [reponses, setReponses] = useState<Record<string, Reponse>>({});
  const [index, setIndex] = useState(0);
  const [resultat, setResultat] = useState<Resultat | null>(null);
  const [redaction, setRedaction] = useState<Redaction | null>(null);
  const [etatRedaction, setEtatRedaction] = useState<EtatRedaction>("indisponible");
  const [demande, setDemande] = useState<{ entree: Entree; reponses: Reponse[]; dejaGarde: boolean } | null>(null);
  // Numéro de la dernière demande : une rédaction qui arrive après « Recommencer » est ignorée.
  const demandeEnCours = useRef(0);

  const [reveil, setReveil] = useState(false);

  useEffect(() => {
    // Si le questionnaire tarde, c'est que l'API se réveille : on prévient le visiteur.
    const minuteur = setTimeout(() => setReveil(true), 3000);
    chargerQuestionnaire()
      .then(setQuestionnaire)
      .catch(() =>
        setErreurServeur(
          process.env.NODE_ENV === "development"
            ? "Le serveur ne répond pas. Vérifie que l'API tourne dans un autre terminal : uvicorn app.main:app --reload --port 8000"
            : "Le serveur ne répond pas. Recharge la page dans une minute.",
        ),
      )
      .finally(() => {
        clearTimeout(minuteur);
        setReveil(false);
      });
  }, []);

  async function terminer(finale: Entree = entree) {
    if (!questionnaire) return;
    setEntree(finale);
    await calculer(finale, questionnaire.questions.map((q) => reponses[q.id]));
  }

  // Changer d'étape : on remonte en haut, et le nouvel écran glisse doucement à sa place.
  function aller(e: Etape) {
    setEtape(e);
    window.scrollTo(0, 0);
  }

  // Un résultat gardé dans « Mon espace » à rouvrir : même calcul, mêmes réponses, même résultat.
  useEffect(() => {
    const revoir = reprendreRevoir();
    if (revoir) {
      setEntree(revoir.entree);
      calculer(revoir.entree, revoir.reponses, revoir.redaction ?? null, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function calculer(entree: Entree, liste: Reponse[], redactionGardee: Redaction | null = null, dejaGarde = false) {
    setEtape("attente");
    try {
      const calcule = await envoyerReponses(entree, liste);
      setResultat(calcule);
      setDemande({ entree, reponses: liste, dejaGarde });
      setRedaction(redactionGardee);
      setEtape("resultat");
      window.scrollTo(0, 0);
      // Le résultat calculé est affiché ; Claude rédige les explications pendant ce temps
      // (sauf pour un résultat gardé avec ses explications : rien à redemander).
      const numero = ++demandeEnCours.current;
      if (redactionGardee) {
        setEtatRedaction("faite");
        return;
      }
      if (!calcule.redaction_possible) {
        setEtatRedaction("indisponible");
        return;
      }
      setEtatRedaction("attente");
      demanderRedaction(entree, liste)
        .then((r) => {
          if (numero !== demandeEnCours.current) return;
          setRedaction(r);
          setEtatRedaction("faite");
        })
        .catch(() => {
          if (numero === demandeEnCours.current) setEtatRedaction("indisponible");
        });
    } catch (e) {
      setErreurServeur(`Le résultat n'a pas pu être calculé : ${(e as Error).message}`);
      setEtape("situation");
    }
  }

  function recommencer() {
    demandeEnCours.current++;
    setReponses({});
    setIndex(0);
    setResultat(null);
    setRedaction(null);
    setErreurServeur(null);
    setEtape("accueil");
  }

  return (
    <main className={etape === "resultat" && resultat ? "page page-large" : "page"}>
      {(etape === "toi" || etape === "questions" || etape === "situation") && <Parcours etape={etape} />}
      {etape === "accueil" && (
        <Accueil erreurServeur={erreurServeur} reveil={reveil} commencer={() => aller("toi")} />
      )}
      {etape === "toi" && (
        <EcranToi
          entree={entree}
          setEntree={setEntree}
          statuts={questionnaire?.statuts ?? []}
          pret={questionnaire !== null}
          reveil={reveil}
          erreurServeur={erreurServeur}
          retour={() => aller("accueil")}
          continuer={() => aller("questions")}
        />
      )}
      {etape === "questions" && questionnaire && (
        <Questions
          questionnaire={questionnaire}
          index={index}
          setIndex={setIndex}
          reponses={reponses}
          setReponses={setReponses}
          retour={() => aller("toi")}
          terminer={() => aller("situation")}
        />
      )}
      {etape === "situation" && questionnaire && (
        <EcranSituation
          champs={questionnaire.situation}
          entree={entree}
          setEntree={setEntree}
          erreurServeur={erreurServeur}
          retour={() => aller("questions")}
          voir={(finale) => terminer(finale)}
        />
      )}
      {etape === "attente" && (
        <section className="attente glisse" aria-live="polite">
          <p>Lecture de tes philosophes en cours…</p>
          <p className="douce petite">Calcul de ton profil, puis recherche des métiers et des passages qui te ressemblent.</p>
        </section>
      )}
      {etape === "resultat" && resultat && (
        <PageResultat
          resultat={resultat}
          redaction={redaction}
          etatRedaction={etatRedaction}
          recommencer={recommencer}
          demande={demande}
        />
      )}
    </main>
  );
}

/* ------------------------------------------------------------------------- */

// Le fil du parcours, en haut des étapes : où l'on est, ce qui est fait, ce qui reste.
function Parcours({ etape }: { etape: Etape }) {
  const rang = PARCOURS.findIndex((p) => p.etape === etape);
  return (
    <nav className="parcours" aria-label="Étapes">
      <ol>
        {PARCOURS.map((p, i) => (
          <li key={p.etape} className={i < rang ? "fait" : i === rang ? "actuelle" : ""}
              aria-current={i === rang ? "step" : undefined}>
            {p.libelle}
          </li>
        ))}
      </ol>
    </nav>
  );
}

// Préférence du système : si la personne a demandé moins d'animations, on n'anime rien.
function mouvementReduit(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/* ------------------------------------------------------------------------- */

function Accueil(props: { erreurServeur: string | null; reveil: boolean; commencer: () => void }) {
  return (
    <section className="accueil glisse">
      <h1>Le métier que TA philosophie t&apos;aurait choisi</h1>
      <p className="chapeau">
        Treize questions tirées des grands débats de la philosophie. À la fin : ton trait dominant, le philosophe qui te
        ressemble, une phrase tirée de ses livres, et les métiers que tu pourrais faire, avec des offres près de chez toi.
      </p>
      <ol className="deroule">
        <li><strong>Toi</strong> : ton poste et ton statut, en deux clics.</li>
        <li><strong>Les questions</strong> : treize dilemmes, environ cinq minutes.</li>
        <li><strong>Ta situation</strong> : tes moyens, si tu veux des pistes réalistes. Facultatif.</li>
      </ol>
      {props.reveil && (
        <p className="indication" role="status">
          Le serveur se réveille, cela peut prendre jusqu&apos;à une minute. Tu peux commencer en attendant.
        </p>
      )}
      {props.erreurServeur && <p className="erreur">{props.erreurServeur}</p>}
      <button className="bouton bouton-grand" type="button" onClick={props.commencer}>
        Commencer
      </button>
    </section>
  );
}

/* ------------------------------------------------------------------------- */

// Un choix parmi quelques-uns, en boutons (un clic, tout est visible). Re-cliquer retire le choix
// quand le champ est facultatif.
function Choix(props: {
  id: string;
  libelle: string;
  indication?: string;
  options: { valeur: string; libelle: string }[];
  valeur: string | null;
  choisir: (v: string | null) => void;
  facultatif?: boolean;
  invalide?: boolean;
}) {
  return (
    <div className="champ" role="radiogroup" aria-labelledby={`${props.id}-titre`} aria-invalid={props.invalide}>
      <p className="libelle" id={`${props.id}-titre`}>{props.libelle}</p>
      {props.indication && <p className="indication">{props.indication}</p>}
      <div className="puces">
        {props.options.map((o) => {
          const choisi = props.valeur === o.valeur;
          return (
            <button
              key={o.valeur}
              type="button"
              role="radio"
              aria-checked={choisi}
              className="puce"
              onClick={() => props.choisir(choisi && props.facultatif ? null : o.valeur)}
            >
              {o.libelle}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function EcranToi(props: {
  entree: Entree;
  setEntree: (e: Entree) => void;
  statuts: { valeur: string; libelle: string }[];
  pret: boolean;
  reveil: boolean;
  erreurServeur: string | null;
  retour: () => void;
  continuer: () => void;
}) {
  const { entree, setEntree } = props;
  const [tente, setTente] = useState(false);
  const posteValide = entree.poste_actuel.trim().length >= 2;
  const statutValide = entree.statut !== "";

  function valider(e: React.FormEvent) {
    e.preventDefault();
    setTente(true);
    if (posteValide && statutValide && props.pret) props.continuer();
  }

  return (
    <section className="glisse">
      <button type="button" className="retour" onClick={props.retour}>
        ← Accueil
      </button>
      <h1>D&apos;abord, toi</h1>
      <p className="chapeau">Deux réponses pour situer tes pistes. Rien n&apos;est gardé sans ton accord.</p>

      <form onSubmit={valider} noValidate>
        <div className="champ">
          <label htmlFor="poste">Ton poste actuel, ou tes études</label>
          <input
            id="poste"
            type="text"
            autoFocus
            placeholder="ex. développeur, infirmière, étudiant en droit"
            value={entree.poste_actuel}
            maxLength={120}
            onChange={(e) => setEntree({ ...entree, poste_actuel: e.target.value })}
            aria-invalid={tente && !posteValide}
          />
          {tente && !posteValide && <p className="erreur">Indique ton poste ou tes études en quelques mots.</p>}
        </div>

        {props.statuts.length > 0 ? (
          <Choix
            id="statut"
            libelle="Ton statut"
            options={props.statuts}
            valeur={entree.statut || null}
            choisir={(v) => setEntree({ ...entree, statut: v ?? "" })}
            invalide={tente && !statutValide}
          />
        ) : (
          <p className="indication" role="status">Chargement des choix…</p>
        )}
        {tente && !statutValide && props.statuts.length > 0 && <p className="erreur">Choisis ton statut.</p>}

        {props.reveil && (
          <p className="indication" role="status">
            Le serveur se réveille, cela peut prendre jusqu&apos;à une minute.
          </p>
        )}
        {props.erreurServeur && <p className="erreur">{props.erreurServeur}</p>}
        <button className="bouton" type="submit" disabled={!props.pret}>
          Passer aux questions
        </button>
      </form>
    </section>
  );
}

/* ------------------------------------------------------------------------- */

function Questions(props: {
  questionnaire: Questionnaire;
  index: number;
  setIndex: (i: number) => void;
  reponses: Record<string, Reponse>;
  setReponses: (r: Record<string, Reponse>) => void;
  retour: () => void;
  terminer: () => void;
}) {
  const { questionnaire, index, reponses } = props;
  const total = questionnaire.questions.length;
  const question = questionnaire.questions[index];
  const reponse = reponses[question.id] ?? { question_id: question.id, option_ids: [], texte_libre: null };
  const choisis = reponse.option_ids;
  const max = questionnaire.max_choix;
  const derniere = index === total - 1;

  // Sens du glissement : la question suivante arrive de la droite, la précédente de la gauche.
  const precedent = useRef(index);
  const sens = index >= precedent.current ? "avance" : "recule";
  useLayoutEffect(() => {
    precedent.current = index;
  }, [index]);

  const navigation = useRef<HTMLDivElement>(null);

  function basculer(id: string) {
    const option_ids = choisis.includes(id) ? choisis.filter((x) => x !== id) : [...choisis, id];
    if (option_ids.length > max) return;
    props.setReponses({ ...reponses, [question.id]: { ...reponse, option_ids } });
    // Premier choix : on amène le bouton « suivant » sous les yeux (utile sur téléphone).
    if (choisis.length === 0 && option_ids.length === 1) {
      requestAnimationFrame(() =>
        navigation.current?.scrollIntoView({ behavior: mouvementReduit() ? "auto" : "smooth", block: "nearest" }),
      );
    }
  }

  function suivant() {
    if (choisis.length === 0) return;
    if (derniere) props.terminer();
    else {
      props.setIndex(index + 1);
      window.scrollTo(0, 0);
    }
  }

  function precedente() {
    if (index === 0) props.retour();
    else {
      props.setIndex(index - 1);
      window.scrollTo(0, 0);
    }
  }

  // Clavier : 1, 2, 3… pour choisir, Entrée pour continuer (sauf pendant qu'on écrit).
  const clavier = useRef({ basculer, suivant });
  clavier.current = { basculer, suivant };
  useEffect(() => {
    function touche(e: KeyboardEvent) {
      const cible = e.target as HTMLElement;
      if (cible.closest("input, textarea, select") || e.metaKey || e.ctrlKey || e.altKey) return;
      const n = Number(e.key);
      if (Number.isInteger(n) && n >= 1 && n <= question.options.length) {
        e.preventDefault();
        clavier.current.basculer(question.options[n - 1].id);
      } else if (e.key === "Enter" && (!cible.closest("button, a") || cible.closest(".option"))) {
        // Sur une réponse qu'on vient de cliquer, Entrée continue (au lieu de la décocher).
        e.preventDefault();
        clavier.current.suivant();
      }
    }
    window.addEventListener("keydown", touche);
    return () => window.removeEventListener("keydown", touche);
  }, [question]);

  return (
    <section>
      <div className="avancement">
        <span>
          Question {index + 1} sur {total}
        </span>
        <span className="douce petite raccourcis">Touches 1 à {question.options.length}, puis Entrée</span>
      </div>
      <div className="barre" aria-hidden="true">
        <div style={{ width: `${((index + (choisis.length > 0 ? 1 : 0)) / total) * 100}%` }} />
      </div>

      <div key={index} className={`glisse ${sens}`}>
        {question.illustration === "tramway" && <IllustrationTramway />}
        <p className="theme">{question.theme}</p>
        <h1 className="question-texte">{question.texte}</h1>
        <p className="consigne">
          Choisis la réponse qui te ressemble le plus. Si tu hésites vraiment, tu peux en cocher{" "}
          {EN_LETTRES[max] ?? max}.
        </p>

        <ul className="options">
          {question.options.map((o) => {
            const choisi = choisis.includes(o.id);
            return (
              <li key={o.id}>
                <button
                  type="button"
                  className="option"
                  aria-pressed={choisi}
                  disabled={!choisi && choisis.length >= max}
                  onClick={() => basculer(o.id)}
                >
                  {o.texte}
                </button>
              </li>
            );
          })}
        </ul>

        {question.relance && (
          <div className="relance">
            <label htmlFor="relance">{question.relance}</label>
            <p className="indication">Facultatif. Ta réponse aidera à affiner ton portrait.</p>
            <textarea
              id="relance"
              maxLength={500}
              value={reponse.texte_libre ?? ""}
              onChange={(e) =>
                props.setReponses({ ...reponses, [question.id]: { ...reponse, texte_libre: e.target.value || null } })
              }
            />
          </div>
        )}
      </div>

      <div className="navigation" ref={navigation}>
        <button type="button" className="lien-bouton" onClick={precedente}>
          {index === 0 ? "Retour" : "Question précédente"}
        </button>
        <button type="button" className="bouton" disabled={choisis.length === 0} onClick={suivant}>
          {derniere ? "Dernière étape" : "Question suivante"}
        </button>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------------- */

function EcranSituation(props: {
  champs: ChampSituation[];
  entree: Entree;
  setEntree: (e: Entree) => void;
  erreurServeur: string | null;
  retour: () => void;
  voir: (finale: Entree) => void;
}) {
  const { entree, setEntree } = props;
  const situation = entree.situation ?? SITUATION_VIDE;
  const modifier = (champ: keyof Situation, valeur: string | null) =>
    setEntree({ ...entree, situation: { ...situation, [champ]: valeur && valeur.trim() !== "" ? valeur : null } });

  return (
    <section className="situation glisse">
      <button type="button" className="retour" onClick={props.retour}>
        ← Revenir aux questions
      </button>
      <h1>Dernière étape : ta situation</h1>
      <p className="chapeau">
        Tout est facultatif. Plus tu en dis, plus les pistes tiendront dans tes moyens.
      </p>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          props.voir(entree);
        }}
      >
        <div className="champ">
          <label htmlFor="job">Un métier qui te fait envie ?</label>
          <p className="indication">On le comparera à ton profil et on le montrera en premier.</p>
          <input
            id="job"
            type="text"
            placeholder="ex. agent immobilier, dev, infirmière"
            value={entree.job_voulu ?? ""}
            maxLength={120}
            onChange={(e) => setEntree({ ...entree, job_voulu: e.target.value || null })}
          />
        </div>

        {props.champs.map((champ) => (
          <Choix
            key={champ.nom}
            id={champ.nom}
            libelle={champ.libelle}
            options={champ.choix}
            valeur={(situation[champ.nom as keyof Situation] as string | null) ?? null}
            choisir={(v) => modifier(champ.nom as keyof Situation, v)}
            facultatif
          />
        ))}

        <details className="plus-situation" open={Boolean(situation.problematique || situation.contrainte)}>
          <summary>Préciser avec tes mots</summary>
          <div className="champ">
            <label htmlFor="problematique">Ce que tu veux changer, et ce qui te bloque</label>
            <textarea
              id="problematique"
              rows={3}
              maxLength={300}
              placeholder="ex. Je veux quitter l'hôpital sans reprendre de longues études."
              value={situation.problematique ?? ""}
              onChange={(e) => modifier("problematique", e.target.value)}
            />
          </div>
          <div className="champ">
            <label htmlFor="contrainte">Une contrainte à respecter absolument</label>
            <input
              id="contrainte"
              type="text"
              maxLength={200}
              placeholder="ex. je ne peux pas déménager, je dois garder un salaire"
              value={situation.contrainte ?? ""}
              onChange={(e) => modifier("contrainte", e.target.value)}
            />
          </div>
        </details>

        {props.erreurServeur && <p className="erreur">{props.erreurServeur}</p>}
        <div className="actions">
          <button className="bouton bouton-grand" type="submit">
            Voir mon résultat
          </button>
          <button type="button" className="lien" onClick={() => props.voir({ ...entree, situation: null })}>
            Passer cette étape
          </button>
        </div>
      </form>
    </section>
  );
}

/* ------------------------------------------------------------------------- */

// Résultat dévoilé dans l'ordre de lecture : chaque bloc marqué data-devoile apparaît une fois,
// quand il arrive à l'écran (ceux déjà visibles, l'un après l'autre). Sans JavaScript ou avec
// « moins d'animations », tout est simplement affiché.
function useDevoilement(racine: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = racine.current;
    if (!el || mouvementReduit() || !("IntersectionObserver" in window)) return;
    el.classList.add("js-devoile");
    const observateur = new IntersectionObserver(
      (entrees) => {
        entrees
          .filter((e) => e.isIntersecting)
          .forEach((e, rang) => {
            const bloc = e.target as HTMLElement;
            bloc.style.transitionDelay = `${Math.min(rang, 6) * 110}ms`;
            bloc.classList.add("vu");
            observateur.unobserve(bloc);
          });
      },
      { threshold: 0.12, rootMargin: "0px 0px -5% 0px" },
    );
    el.querySelectorAll("[data-devoile]").forEach((b) => observateur.observe(b));
    return () => observateur.disconnect();
  }, [racine]);
}

/* ------------------------------------------------------------------------- */

function Problematique({
  question,
  reponse,
  etat,
}: {
  question: string;
  reponse: ReponseProblematique | null;
  etat: EtatRedaction;
}) {
  return (
    <section className="bloc problematique">
      <h2>Ta question</h2>
      <p className="question-posee">« {question} »</p>
      {!reponse && etat === "attente" && (
        <p className="douce en-cours">Le site analyse ta problématique avec tes moyens…</p>
      )}
      {!reponse && etat !== "attente" && (
        <p className="douce">
          L'analyse de ta problématique a besoin de l'IA, qui n'est pas disponible pour le moment. Réessaie un peu plus
          tard.
        </p>
      )}
      {reponse && (
        <div className="apparition">
          <div className="recommandation">
            <h3>Ce que je te conseille</h3>
            <p>{reponse.recommandation}</p>
          </div>
          <details className="plus">
            <summary>Voir le détail : {reponse.options.length} pistes, coûts, premières étapes</summary>
            <p>{reponse.diagnostic}</p>
            <ol className="pistes">
              {reponse.options.map((o) => (
                <li key={o.titre}>
                  <h3>{o.titre}</h3>
                  <dl>
                    <dt>Durée</dt>
                    <dd>{o.duree}</dd>
                    <dt>Coût</dt>
                    <dd>{o.cout}</dd>
                    <dt>Financements</dt>
                    <dd>{o.financements}</dd>
                  </dl>
                  <p>{o.pourquoi_toi}</p>
                  <p className="sous-titre">Pour commencer cette semaine</p>
                  <ul>
                    {o.premieres_etapes.map((etape) => (
                      <li key={etape}>{etape}</li>
                    ))}
                  </ul>
                </li>
              ))}
            </ol>
            <div className="risques">
              <p className="sous-titre">À vérifier avant de te lancer</p>
              <ul>
                {reponse.risques.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </div>
          </details>
        </div>
      )}
    </section>
  );
}

// Ce qu'il faut savoir d'une voie d'accès, en étiquettes courtes : durée, coût, rythme.
function Faits({ acces }: { acces: Acces | null }) {
  if (!acces) return null;
  const court = (t: string) => t.split(/[(:]/)[0].trim();
  const faits = [acces.duree, court(acces.cout), acces.rythme ? court(acces.rythme) : null].filter(Boolean) as string[];
  return (
    <ul className="faits">
      {faits.map((f) => (
        <li key={f}>{f}</li>
      ))}
      {acces.ecarts.map((e) => (
        <li key={e} className="ecart">
          {e}
        </li>
      ))}
    </ul>
  );
}

function VoieAcces({ acces }: { acces: Acces | null }) {
  if (!acces) return null;
  return (
    <p className="acces">
      Comment : {acces.voie}, {acces.duree}
      {acces.rythme ? `, ${acces.rythme}` : ""}, {acces.cout}.
    </p>
  );
}

function CarteMetier({
  etiquette,
  metier,
  texte,
  principale = false,
}: {
  etiquette: string;
  metier: Metier;
  texte: string;
  principale?: boolean;
}) {
  return (
    <article className={principale ? "carte-metier principale" : "carte-metier"} data-devoile>
      <p className="etiquette">{etiquette}</p>
      <h3>{metier.titre}</h3>
      <p className="resume">{texte}</p>
      <Faits acces={metier.acces} />
      <details className="plus">
        <summary>Comment y accéder</summary>
        <VoieAcces acces={metier.acces} />
        <Liens liens={metier.liens} />
      </details>
    </article>
  );
}

// Les fiches officielles pour s'informer (l'API n'envoie que des liens vers des sites connus).
function Liens({ liens }: { liens: Lien[] | undefined }) {
  const surs = (liens ?? []).filter((l) => l.url.startsWith("https://"));
  if (surs.length === 0) return null;
  return (
    <p className="liens">
      S'informer :{" "}
      {surs.map((l, i) => (
        <span key={l.url}>
          {i > 0 && " · "}
          <a href={l.url} target="_blank" rel="noopener noreferrer">
            {l.titre}
          </a>
        </span>
      ))}
    </p>
  );
}

// Un texte du résultat : la phrase type du calcul, puis celle de Claude quand elle arrive (en fondu).
function Texte({ calcule, redige }: { calcule: string; redige: string | null | undefined }) {
  return <span key={redige ? "redige" : "calcule"} className={redige ? "apparition" : undefined}>{redige ?? calcule}</span>;
}

/* ------------------------------------------------------------------------- */

function PageResultat({
  resultat,
  redaction,
  etatRedaction,
  recommencer,
  demande,
}: {
  resultat: Resultat;
  redaction: Redaction | null;
  etatRedaction: EtatRedaction;
  recommencer: () => void;
  demande: { entree: Entree; reponses: Reponse[]; dejaGarde: boolean } | null;
}) {
  const { sortie, profil } = resultat;
  const secondaire = PART_DE[profil.secondaire];
  const ecart = redaction?.ecart_job_voulu ?? sortie.ecart_job_voulu;

  const vise = sortie.metier_vise;
  const racine = useRef<HTMLElement>(null);
  useDevoilement(racine);
  return (
    <article className="resultat" ref={racine}>
      <header className="colonne-profil">
        <div data-devoile>
        <p className="douce">Ton profil</p>
        <h1 className="profil">{resultat.nom_profil}</h1>
        <p className="trait">
          {resultat.trait_dominant}
          {profil.mixte && secondaire
            ? profil.ecart === 0
              ? `, et une part ${secondaire} tout aussi forte`
              : `, avec une forte part ${secondaire}`
            : ""}
        </p>
        </div>
        {resultat.description_profil && (
          <p className="philosophie" data-devoile>
            {resultat.description_profil}
            {resultat.philosophes.length > 0 && (
              <span className="douce"> Comme {resultat.philosophes.join(", ").replace(/, ([^,]*)$/, " et $1")}.</span>
            )}
          </p>
        )}
        {etatRedaction === "attente" && (
          <p className="en-cours douce petite" role="status">
            Le site rédige tes explications : elles arrivent d'ici une trentaine de secondes.
          </p>
        )}

        <figure className="citation" data-devoile>
          <blockquote>« {sortie.citation.texte} »</blockquote>
          <figcaption>
            {sortie.citation.auteur}, <cite>{sortie.citation.livre}</cite>
            {sortie.citation.url && (
              <>
                {" "}
                (
                <a href={sortie.citation.url} target="_blank" rel="noopener noreferrer">
                  lire le passage
                </a>
                )
              </>
            )}
          </figcaption>
        </figure>
      </header>


      <div className="colonne-metiers">
        <div className="tete-colonne" data-devoile>
          <h2 className="titre-colonne">Tes métiers</h2>
          {demande && (
            <GarderResultat
              dejaGarde={demande.dejaGarde}
              profil={resultat.nom_profil}
              metiers={[...(vise ? [vise] : []), sortie.metier_principal, ...sortie.metiers_alternatifs].map((m) => m.titre)}
              demande={{ entree: demande.entree, reponses: demande.reponses, redaction: etatRedaction === "faite" ? redaction : null }}
            />
          )}
        </div>

        {resultat.entree.job_voulu && !vise && ecart && (
          <p className="note-vise">
            <Texte calcule={sortie.ecart_job_voulu ?? ""} redige={redaction?.ecart_job_voulu} />
          </p>
        )}

        <div className="grille-metiers">
          {vise && (
            <CarteMetier
              principale
              etiquette="Le métier que tu vises"
              metier={vise}
              texte={redaction?.ecart_job_voulu ?? vise.pourquoi}
            />
          )}
          <CarteMetier
            principale={!vise}
            etiquette={vise ? "Ce que tes réponses suggèrent" : "Le métier qui te ressemble le plus"}
            metier={sortie.metier_principal}
            texte={redaction?.pourquoi_metier_principal ?? sortie.metier_principal.pourquoi}
          />
          {sortie.metiers_alternatifs.slice(0, PISTES_VISIBLES).map((m, i) => (
            <CarteMetier
              key={m.titre}
              etiquette="Autre piste"
              metier={m}
              texte={redaction?.pourquoi_metiers_alternatifs[i] ?? m.pourquoi}
            />
          ))}
          {sortie.metiers_alternatifs.length > PISTES_VISIBLES && (
            <details className="autres-pistes">
              <summary>
                Voir {sortie.metiers_alternatifs.length - PISTES_VISIBLES} autres pistes
              </summary>
              <div className="grille-metiers">
                {sortie.metiers_alternatifs.slice(PISTES_VISIBLES).map((m, i) => (
                  <CarteMetier
                    key={m.titre}
                    etiquette="Autre piste"
                    metier={m}
                    texte={redaction?.pourquoi_metiers_alternatifs[i + PISTES_VISIBLES] ?? m.pourquoi}
                  />
                ))}
              </div>
            </details>
          )}
          {sortie.metier_etranger && (
            <CarteMetier
              etiquette="Si tu pars à l'étranger"
              metier={sortie.metier_etranger}
              texte={sortie.metier_etranger.pourquoi}
            />
          )}
        </div>
        {resultat.assouplissements.length > 0 && (
          <p className="douce petite">
            Aucun métier ne tenait dans tous tes moyens : on a assoupli {resultat.assouplissements.join(", puis ")}.
          </p>
        )}

        {resultat.opportunites_possibles && (
          <div data-devoile>
          <OffresEtFormations
            metiers={[...(vise ? [vise] : []), sortie.metier_principal, ...sortie.metiers_alternatifs]
              .map((m) => m.id)
              .filter((id): id is string => !!id)}
          />
          </div>
        )}

        {resultat.entree.situation?.problematique && (
          <Problematique
            question={resultat.entree.situation.problematique}
            reponse={redaction?.reponse_problematique ?? null}
            etat={etatRedaction}
          />
        )}

        <p className="note-demo">
          Métiers, voies d'accès, citation et livre sont calculés à partir de tes réponses : mêmes réponses, même
          résultat.{" "}
          {etatRedaction === "indisponible"
            ? "Les explications sont des phrases types (l'IA n'est pas disponible pour le moment). "
            : "Les explications sont rédigées par une IA (Claude), qui ne change aucun de ces choix. "}
          Durées et coûts : des ordres de grandeur, à vérifier sur onisep.fr.
        </p>
      </div>

      <aside className="colonne-suite">
        <section className="bloc" data-devoile>
          <h2>Tes scores</h2>
          <ul className="scores">
            {profil.scores.map((s) => (
              <li key={s.profil_id} className={s.profil_id === profil.dominant ? "dominant" : ""}>
                <span>{NOMS_PROFILS[s.profil_id] ?? s.profil_id}</span>
                <span className="jauge" aria-hidden="true">
                  <div style={{ width: `${Math.round(s.score * 100)}%` }} />
                </span>
                <span className="valeur">{s.score.toFixed(2)}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="bloc" data-devoile>
          <h2>Le livre à lire en premier</h2>
          <p>
            <cite>{sortie.livre_a_lire.titre}</cite>, {sortie.livre_a_lire.auteur}.{" "}
            <span className="douce">
              <Texte calcule={sortie.livre_a_lire.pourquoi} redige={redaction?.pourquoi_livre} />
            </span>
          </p>
        </section>

        {resultat.echos.length > 0 && (
          <section className="bloc" data-devoile>
            <h2>Ce que tes réponses disent de toi</h2>
            <ul className="echos">
              {resultat.echos.map((e) => (
                <li key={e.idee}>
                  {e.philosophe} : <em>{e.idee}</em>
                </li>
              ))}
            </ul>
          </section>
        )}

        <button type="button" className="bouton" onClick={recommencer}>
          Recommencer le questionnaire
        </button>
      </aside>
    </article>
  );
}

// « Garder ce résultat » : directement si on est connecté ; sinon on le met de côté le temps de se
// connecter, et « Mon espace » le range dès l'arrivée. Rien n'est gardé sans ce clic.
// Un résultat rouvert depuis « Mon espace » (dejaGarde) est déjà rangé : pas de bouton. Et garder deux
// fois les mêmes réponses ne crée rien de plus (la base n'accepte qu'un exemplaire par compte).
function GarderResultat({ profil, metiers, demande, dejaGarde }: {
  profil: string;
  metiers: string[];
  demande: DemandeGardee;
  dejaGarde: boolean;
}) {
  const session = useSession();
  const router = useRouter();
  const [etat, setEtat] = useState<"pret" | "envoi" | "garde" | "erreur">(dejaGarde ? "garde" : "pret");
  if (!comptesActifs) return null;
  if (etat === "garde") {
    return (
      <p className="garder petite">
        Gardé dans <Link href="/compte">ton espace</Link>
      </p>
    );
  }
  return (
    <button
      type="button"
      className="garder lien"
      disabled={etat === "envoi"}
      onClick={() => {
        if (!session) {
          mettreDeCoteAGarder({ profil, metiers, demande });
          router.push("/compte");
          return;
        }
        setEtat("envoi");
        garderResultat(profil, metiers, demande)
          .then(() => setEtat("garde"))
          .catch(() => setEtat("erreur"));
      }}
    >
      {etat === "erreur" ? "Réessayer de garder ce résultat" : "☆ Garder ce résultat"}
    </button>
  );
}
