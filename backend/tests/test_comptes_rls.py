"""Étage 4 : le cloisonnement entre comptes, testé sur un vrai PostgreSQL.

On démarre un PostgreSQL jetable qui imite Supabase (schéma auth, fonction auth.uid() lue dans le
jeton, rôles anon et authenticated, droits par défaut de Supabase), on y applique la migration
supabase/migrations (dans l'ordre), puis on vérifie, en se faisant passer pour A, pour B ou
pour un visiteur anonyme, que personne ne voit, ne modifie ni ne supprime les lignes d'un autre.

Sauté s'il n'y a pas de PostgreSQL sur la machine (initdb introuvable).
"""

import os
import shutil
import subprocess
import tempfile
import uuid
from pathlib import Path

import pytest

RACINE = Path(__file__).resolve().parents[2]
MIGRATIONS = sorted((RACINE / "supabase" / "migrations").glob("*.sql"))


def _binaire(nom: str) -> str | None:
    for dossier in [*sorted(Path("/usr/lib/postgresql").glob("*/bin"), reverse=True), Path("/opt/homebrew/bin"),
                    Path("/usr/local/bin")]:
        if (dossier / nom).exists():
            return str(dossier / nom)
    return shutil.which(nom)


INITDB, PG_CTL, PSQL = _binaire("initdb"), _binaire("pg_ctl"), _binaire("psql")
pytestmark = pytest.mark.skipif(not (INITDB and PG_CTL and PSQL), reason="PostgreSQL absent")

# Ce que Supabase fournit déjà : schéma auth, auth.uid(), rôles et droits par défaut.
IMITATION_SUPABASE = """
create role anon nologin;
create role authenticated nologin;
create schema auth;
create table auth.users (id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(coalesce(current_setting('request.jwt.claim.sub', true),
                         nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'), '')::uuid
$$;
grant usage on schema auth, public to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
-- Supabase donne par défaut tous les droits aux rôles anon et authenticated sur les tables de public :
-- c'est la RLS (et nos revoke) qui doivent fermer la porte.
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant all on functions to anon, authenticated;
"""


class Base:
    def __init__(self, dossier: Path):
        self.dossier = dossier
        self.socket = dossier / "socket"

    def _comme_postgres(self, commande: list[str]) -> list[str]:
        return ["runuser", "-u", "postgres", "--", *commande] if os.geteuid() == 0 else commande

    def demarrer(self):
        self.socket.mkdir()
        if os.geteuid() == 0:
            shutil.chown(self.dossier, "postgres")
            shutil.chown(self.socket, "postgres")
        donnees = str(self.dossier / "donnees")
        subprocess.run(self._comme_postgres([INITDB, "-D", donnees, "-U", "postgres", "--auth=trust", "-E", "UTF8"]),
                       check=True, capture_output=True)
        subprocess.run(self._comme_postgres([PG_CTL, "-D", donnees, "-w", "-l", str(self.dossier / "journal"),
                                             "-o", f"-k {self.socket} -c listen_addresses='' -p 54329", "start"]),
                       check=True, capture_output=True)
        self.donnees = donnees

    def arreter(self):
        subprocess.run(self._comme_postgres([PG_CTL, "-D", self.donnees, "-m", "immediate", "stop"]), capture_output=True)

    def sql(self, requete: str, comme: str | None = None) -> str:
        """Exécute en tant que postgres, ou en tant qu'utilisateur connecté (uuid) ou « anon »."""
        prefixe = ""
        if comme == "anon":
            prefixe = "set role anon;\n"
        elif comme:
            prefixe = f"set role authenticated;\nset request.jwt.claims = '{{\"sub\": \"{comme}\", \"role\": \"authenticated\"}}';\n"
        r = subprocess.run([PSQL, "-h", str(self.socket), "-p", "54329", "-U", "postgres", "-d", "postgres",
                            "-v", "ON_ERROR_STOP=1", "-At", "-q"], input=prefixe + requete, text=True, capture_output=True)
        if r.returncode:
            raise RuntimeError(r.stderr.strip())
        return r.stdout.strip()


@pytest.fixture(scope="module")
def base():
    with tempfile.TemporaryDirectory() as tmp:
        b = Base(Path(tmp))
        try:
            b.demarrer()
        except (subprocess.CalledProcessError, FileNotFoundError) as e:
            pytest.skip(f"PostgreSQL n'a pas pu démarrer : {e}")
        try:
            b.sql(IMITATION_SUPABASE)
            for _ in range(2):  # chaque migration se rejoue sans erreur
                for migration in MIGRATIONS:
                    b.sql(migration.read_text(encoding="utf-8"))
            yield b
        finally:
            b.arreter()


@pytest.fixture
def deux_comptes(base):
    a, b = str(uuid.uuid4()), str(uuid.uuid4())
    base.sql(f"insert into auth.users (id, email) values ('{a}', 'a@exemple.fr'), ('{b}', 'b@exemple.fr');")
    for qui in (a, b):
        base.sql("insert into resultats (profil, metiers, demande) values ('Le stoïque', '{electricien}', '{\"reponses\": []}');"
                 "insert into favoris (type, cle, metier, donnees) values ('offre', 'o|x|1', 'Électricien', '{\"titre\": \"Apprenti\"}');"
                 "insert into candidatures (titre, organisme, url) values ('Apprenti électricien', 'Entreprise', 'https://exemple.fr');",
                 comme=qui)
    return a, b


TABLES = ["resultats", "favoris", "candidatures"]


@pytest.mark.parametrize("table", TABLES)
def test_chacun_ne_voit_que_ses_lignes(base, deux_comptes, table):
    a, b = deux_comptes
    assert base.sql(f"select count(*) from {table};", comme=a) == "1"
    assert base.sql(f"select count(*) from {table} where user_id = '{b}';", comme=a) == "0"
    assert base.sql(f"select user_id from {table};", comme=a) == a


@pytest.mark.parametrize("table", TABLES)
def test_personne_ne_modifie_ni_ne_supprime_les_lignes_d_un_autre(base, deux_comptes, table):
    a, b = deux_comptes
    id_b = base.sql(f"select id from {table} where user_id = '{b}';")
    # A vise directement la ligne de B : 0 ligne touchée, rien ne change.
    assert base.sql(f"with m as (update {table} set cree_le = now() - interval '1 year' where id = '{id_b}' returning 1) "
                    f"select count(*) from m;", comme=a) == "0"
    assert base.sql(f"with s as (delete from {table} where id = '{id_b}' returning 1) select count(*) from s;", comme=a) == "0"
    assert base.sql(f"select count(*) from {table} where id = '{id_b}' and cree_le > now() - interval '1 day';") == "1"


@pytest.mark.parametrize("table", TABLES)
def test_on_ne_peut_ni_creer_pour_un_autre_ni_lui_donner_sa_ligne(base, deux_comptes, table):
    a, b = deux_comptes
    valeurs = {"resultats": "(user_id, profil, demande) values ('{u}', 'X', '{{}}')",
               "favoris": "(user_id, type, cle, donnees) values ('{u}', 'offre', 'o|piege', '{{}}')",
               "candidatures": "(user_id, titre) values ('{u}', 'Piège')"}[table]
    with pytest.raises(RuntimeError, match="row-level security"):
        base.sql(f"insert into {table} {valeurs.format(u=b)};", comme=a)
    with pytest.raises(RuntimeError, match="row-level security"):
        base.sql(f"update {table} set user_id = '{b}' where user_id = '{a}';", comme=a)


@pytest.mark.parametrize("table", TABLES)
def test_un_visiteur_non_connecte_n_a_acces_a_rien(base, deux_comptes, table):
    with pytest.raises(RuntimeError, match="permission denied"):
        base.sql(f"select count(*) from {table};", comme="anon")
    with pytest.raises(RuntimeError, match="permission denied"):
        base.sql(f"delete from {table};", comme="anon")


def test_supprimer_son_compte_efface_ses_donnees_et_seulement_les_siennes(base, deux_comptes):
    a, b = deux_comptes
    with pytest.raises(RuntimeError, match="permission denied"):
        base.sql("select supprimer_mon_compte();", comme="anon")
    base.sql("select supprimer_mon_compte();", comme=a)
    assert base.sql(f"select count(*) from auth.users where id = '{a}';") == "0"
    for table in TABLES:
        assert base.sql(f"select count(*) from {table} where user_id = '{a}';") == "0"
        assert base.sql(f"select count(*) from {table} where user_id = '{b}';") == "1"


def test_limites_et_formats(base):
    u = str(uuid.uuid4())
    base.sql(f"insert into auth.users (id) values ('{u}');")
    with pytest.raises(RuntimeError, match="check constraint"):
        base.sql("insert into candidatures (titre, url) values ('X', 'javascript:alert(1)');", comme=u)
    with pytest.raises(RuntimeError, match="check constraint"):
        base.sql("insert into candidatures (titre, statut) values ('X', 'piratee');", comme=u)
    base.sql(";".join(f"insert into resultats (profil, demande) values ('P', '{{\"reponses\": [{i}]}}')"
                      for i in range(20)) + ";", comme=u)
    with pytest.raises(RuntimeError, match="Limite atteinte"):
        base.sql("insert into resultats (profil, demande) values ('P', '{\"reponses\": [99]}');", comme=u)


def test_la_date_de_mise_a_jour_suit_les_changements(base, deux_comptes):
    a, _ = deux_comptes
    avant = base.sql("select mis_a_jour_le from candidatures;", comme=a)
    base.sql("select pg_sleep(0.01); update candidatures set statut = 'envoyee';", comme=a)
    assert base.sql("select mis_a_jour_le > %s::timestamptz from candidatures;" % f"'{avant}'", comme=a) == "t"


def test_un_meme_resultat_n_est_garde_qu_une_fois_par_compte(base):
    u, v = str(uuid.uuid4()), str(uuid.uuid4())
    base.sql(f"insert into auth.users (id) values ('{u}'), ('{v}');")
    demande = '{"entree": {"poste": "x", "statut": "etudiant"}, "reponses": [{"q": 1, "choix": ["a"]}]}'
    # Même demande avec les clés dans un autre ordre et une rédaction en plus : c'est le même résultat.
    meme = '{"redaction": {"texte": "..."}, "reponses": [{"choix": ["a"], "q": 1}], "entree": {"statut": "etudiant", "poste": "x"}}'
    garder = "insert into resultats (profil, demande) values ('P', '{d}') on conflict (user_id, empreinte) do nothing;"
    base.sql(garder.format(d=demande), comme=u)
    base.sql(garder.format(d=meme), comme=u)
    assert base.sql("select count(*) from resultats;", comme=u) == "1"
    with pytest.raises(RuntimeError, match="resultats_une_fois_par_compte"):
        base.sql(f"insert into resultats (profil, demande) values ('P', '{demande}');", comme=u)
    # D'autres réponses : un autre résultat. Un autre compte : il garde le sien, sans rien voir de u.
    base.sql(garder.format(d=demande.replace('"a"', '"b"')), comme=u)
    base.sql(garder.format(d=demande), comme=v)
    assert base.sql("select count(*) from resultats;", comme=u) == "2"
    assert base.sql("select count(*) from resultats;", comme=v) == "1"


def test_la_migration_efface_les_doublons_deja_gardes(base):
    u = str(uuid.uuid4())
    base.sql(f"insert into auth.users (id) values ('{u}');")
    # Situation d'avant la migration : pas encore de règle, deux exemplaires du même résultat.
    base.sql("alter table resultats drop constraint resultats_une_fois_par_compte;")
    un, deux = '{"reponses": [1]}', '{"reponses": [2]}'
    base.sql(f"""insert into resultats (user_id, profil, demande, cree_le) values
                 ('{u}', 'P', '{un}', now() - interval '1 day'),
                 ('{u}', 'P', '{un}', now()),
                 ('{u}', 'P', '{deux}', now());""")
    for migration in MIGRATIONS:
        base.sql(migration.read_text(encoding="utf-8"))
    # Il reste un exemplaire de chaque, et c'est le plus ancien qui est gardé.
    assert base.sql(f"select count(*) from resultats where user_id = '{u}';") == "2"
    assert base.sql(f"select count(*) from resultats where user_id = '{u}' and cree_le < now() - interval '1 hour';") == "1"
