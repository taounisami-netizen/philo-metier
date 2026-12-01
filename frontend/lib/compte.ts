"use client";

// Étage 4 : compte facultatif, avec Supabase.
//
// - Connexion par lien magique : on donne son e-mail, on clique le lien reçu. Pas de mot de passe.
// - Le navigateur parle directement à Supabase avec la clé PUBLIQUE du projet (faite pour être visible).
//   Ce qui protège les données, c'est la base elle-même : chaque table n'autorise que les lignes de la
//   personne connectée (sécurité au niveau des lignes, voir supabase/migrations/20261130_comptes.sql,
//   testée dans backend/tests/test_comptes_rls.py).
// - Sans NEXT_PUBLIC_SUPABASE_URL et NEXT_PUBLIC_SUPABASE_ANON_KEY, les comptes sont désactivés et le
//   site marche exactement comme avant.

import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import type { Entree, Formation, Offre, Redaction, Reponse } from "./api";

const URL_SUPABASE = process.env.NEXT_PUBLIC_SUPABASE_URL;
const CLE_PUBLIQUE = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

let client: SupabaseClient | null = null;
function supabase(): SupabaseClient | null {
  if (!URL_SUPABASE || !CLE_PUBLIQUE || typeof window === "undefined") return null;
  client ??= createClient(URL_SUPABASE, CLE_PUBLIQUE, {
    auth: { flowType: "pkce", persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });
  return client;
}

export const comptesActifs = Boolean(URL_SUPABASE && CLE_PUBLIQUE);

// --- Session ---------------------------------------------------------------------------------

/** La session courante (null : pas connecté ; undefined : on ne sait pas encore). */
export function useSession(): Session | null | undefined {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  useEffect(() => {
    const sb = supabase();
    if (!sb) {
      setSession(null);
      return;
    }
    sb.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = sb.auth.onAuthStateChange((_evenement, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);
  return session;
}

function exiger(): SupabaseClient {
  const sb = supabase();
  if (!sb) throw new Error("Les comptes ne sont pas activés sur ce site.");
  return sb;
}

function verifier<T>({ data, error }: { data: T; error: { message: string } | null }): T {
  if (error) throw new Error(traduire(error.message));
  return data;
}

function traduire(message: string): string {
  if (/Limite atteinte/.test(message)) return message.replace(/^.*?(Limite atteinte)/, "$1");
  if (/rate limit|too many/i.test(message)) return "Trop de demandes : réessaie dans une minute.";
  if (/invalid.*email|email.*invalid/i.test(message)) return "Cette adresse e-mail ne semble pas valide.";
  if (/duplicate key/i.test(message)) return "C'est déjà gardé.";
  return "L'opération n'a pas abouti. Réessaie dans un instant.";
}

export async function envoyerLien(email: string): Promise<void> {
  const sb = exiger();
  verifier(
    await sb.auth.signInWithOtp({
      email: email.trim(),
      options: { emailRedirectTo: `${window.location.origin}/compte`, shouldCreateUser: true },
    }),
  );
}

export async function deconnecter(): Promise<void> {
  await exiger().auth.signOut();
}

/** Supprime le compte de la personne connectée et toutes ses données (fonction côté base). */
export async function supprimerCompte(): Promise<void> {
  const sb = exiger();
  verifier(await sb.rpc("supprimer_mon_compte"));
  await sb.auth.signOut();
}

// --- Résultats gardés --------------------------------------------------------------------------

export type DemandeGardee = { entree: Entree; reponses: Reponse[]; redaction?: Redaction | null };
export type ResultatGarde = { id: string; cree_le: string; profil: string; metiers: string[]; demande: DemandeGardee };

/** Garde un résultat. S'il est déjà gardé (mêmes réponses, même situation), rien ne change : la base
 *  calcule une empreinte de la demande et n'accepte qu'un exemplaire par compte (migration 20261201). */
export async function garderResultat(profil: string, metiers: string[], demande: DemandeGardee): Promise<void> {
  verifier(
    await exiger()
      .from("resultats")
      .upsert({ profil, metiers: metiers.slice(0, 6), demande }, { onConflict: "user_id,empreinte", ignoreDuplicates: true }),
  );
}

export async function listerResultats(): Promise<ResultatGarde[]> {
  return verifier(
    await exiger().from("resultats").select("id, cree_le, profil, metiers, demande").order("cree_le", { ascending: false }),
  ) as ResultatGarde[];
}

export async function supprimerResultat(id: string): Promise<void> {
  verifier(await exiger().from("resultats").delete().eq("id", id));
}

// --- Favoris -------------------------------------------------------------------------------------

export type Favori = {
  id: string;
  cree_le: string;
  type: "offre" | "formation";
  cle: string;
  metier: string | null;
  donnees: Offre | Formation;
};

export async function listerFavoris(): Promise<Favori[]> {
  return verifier(
    await exiger().from("favoris").select("id, cree_le, type, cle, metier, donnees").order("cree_le", { ascending: false }),
  ) as Favori[];
}

export async function ajouterFavori(type: "offre" | "formation", cle: string, metier: string, donnees: Offre | Formation) {
  verifier(await exiger().from("favoris").insert({ type, cle, metier, donnees }));
}

export async function retirerFavori(cle: string): Promise<void> {
  verifier(await exiger().from("favoris").delete().eq("cle", cle));
}

// --- Candidatures ------------------------------------------------------------------------------

export const STATUTS = {
  a_envoyer: "À envoyer",
  envoyee: "Envoyée",
  relancee: "Relancée",
  entretien: "Entretien",
  acceptee: "Acceptée",
  refusee: "Refusée",
} as const;
export type Statut = keyof typeof STATUTS;

export type Candidature = {
  id: string;
  cree_le: string;
  mis_a_jour_le: string;
  titre: string;
  organisme: string | null;
  url: string | null;
  cle: string | null;
  statut: Statut;
  envoyee_le: string | null;
  relance_le: string | null;
  note: string | null;
};

export async function listerCandidatures(): Promise<Candidature[]> {
  return verifier(
    await exiger()
      .from("candidatures")
      .select("id, cree_le, mis_a_jour_le, titre, organisme, url, cle, statut, envoyee_le, relance_le, note")
      .order("mis_a_jour_le", { ascending: false }),
  ) as Candidature[];
}

export async function creerCandidature(c: Pick<Candidature, "titre"> & Partial<Candidature>): Promise<void> {
  const { titre, organisme = null, url = null, cle = null } = c;
  verifier(await exiger().from("candidatures").insert({ titre, organisme, url: url?.startsWith("https://") ? url : null, cle }));
}

export async function modifierCandidature(
  id: string,
  champs: Partial<Pick<Candidature, "statut" | "envoyee_le" | "relance_le" | "note">>,
): Promise<void> {
  verifier(await exiger().from("candidatures").update(champs).eq("id", id));
}

export async function supprimerCandidature(id: string): Promise<void> {
  verifier(await exiger().from("candidatures").delete().eq("id", id));
}

// --- Passage d'une page à l'autre (dans ce navigateur, le temps d'un aller-retour) --------------

const CLE_A_GARDER = "philo-metier:a-garder"; // résultat à garder après la connexion
const CLE_REVOIR = "philo-metier:revoir"; // résultat gardé à rouvrir sur la page d'accueil

type AGarder = { profil: string; metiers: string[]; demande: DemandeGardee };

function poser(cle: string, valeur: unknown) {
  try {
    sessionStorage.setItem(cle, JSON.stringify(valeur));
  } catch {}
}
function prendre<T>(cle: string): T | null {
  try {
    const brut = sessionStorage.getItem(cle);
    sessionStorage.removeItem(cle);
    return brut ? (JSON.parse(brut) as T) : null;
  } catch {
    return null;
  }
}

export const mettreDeCoteAGarder = (a: AGarder) => poser(CLE_A_GARDER, a);
export const reprendreAGarder = () => prendre<AGarder>(CLE_A_GARDER);
export const demanderRevoir = (d: DemandeGardee) => poser(CLE_REVOIR, d);
export const reprendreRevoir = () => prendre<DemandeGardee>(CLE_REVOIR);
