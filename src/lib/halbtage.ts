import { readWithEtag } from './graph'
import type { Klasse } from '../config'

/** Semesterbezeichnung wie im Vault, z.B. «2026-27 S1» (Semesterbeginn ≥ August = S1) */
export function semesterLabel(start: string): string {
  const y = Number(start.slice(0, 4)), m = Number(start.slice(5, 7))
  return m >= 8 ? `${y}-${String(y + 1).slice(2)} S1` : `${y - 1}-${String(y).slice(2)} S2`
}

export interface HalbtageStand { stand: string; ht: Map<string, number> }

/** Halbtage-Zwischenstand aus der Absenzen-Datei (vom Import-Skript geschrieben); null, wenn es keine gibt */
export async function ladeHalbtage(k: Klasse, semesterStart: string): Promise<HalbtageStand | null> {
  const d = await readWithEtag(`02 Schule/Klassen/${k.ordner}/Absenzen/Absenzen ${k.id} ${semesterLabel(semesterStart)}.md`).catch(() => null)
  if (!d) return null
  const stand = d.text.match(/^stand: (\S+)/m)?.[1] ?? ''
  const ht = new Map<string, number>()
  for (const m of d.text.matchAll(/^\| \[\[([^\]]+)\]\] \| \*\*(\d+)\*\* \|/gm)) ht.set(m[1], Number(m[2]))
  return { stand, ht }
}
