import { parse } from 'yaml'
import { readWithEtag } from './graph'
import type { Klasse } from '../config'

export interface Sitzplan { stand: string; reihen: (string | null)[][] }

/** Sitzplan aus dem Vault (App/Sitzplan.yaml); null, wenn es keinen gibt */
export async function ladeSitzplan(k: Klasse): Promise<Sitzplan | null> {
  const d = await readWithEtag(`02 Schule/Klassen/${k.ordner}/App/Sitzplan.yaml`).catch(() => null)
  if (!d) return null
  const c = parse(d.text) as { stand?: unknown; reihen?: unknown[][] }
  if (!Array.isArray(c?.reihen)) return null
  const breite = Math.max(...c.reihen.map((r) => (Array.isArray(r) ? r.length : 0)))
  const reihen = c.reihen.map((r) =>
    Array.from({ length: breite }, (_, i) => {
      const v = Array.isArray(r) ? r[i] : null
      return v === null || v === undefined || v === '~' || v === '' ? null : String(v).normalize('NFC')
    }),
  )
  return { stand: String(c.stand ?? ''), reihen }
}

/** Spalten ohne Platz in keiner Reihe = Gang */
export const gaenge = (p: Sitzplan) => p.reihen[0].map((_, i) => p.reihen.every((r) => r[i] === null))
