"use client";

// Lien discret vers « Mon espace », en haut de chaque page, seulement si les comptes sont activés.
import Link from "next/link";
import { comptesActifs, useSession } from "@/lib/compte";

export default function LienEspace() {
  const session = useSession();
  if (!comptesActifs) return null;
  return (
    <nav className="lien-espace" aria-label="Compte">
      <Link href="/compte">{session ? "Mon espace" : "Se connecter"}</Link>
    </nav>
  );
}
