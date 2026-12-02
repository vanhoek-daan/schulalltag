import { readWithEtag, updateText } from './graph'
import { heute } from './beobachtungen'
import type { Klasse } from '../config'

// Anwesenheit pro Klasse und Tag im Vault: App/Anwesenheit/JJJJ-MM-TT.md
//   - [[SuS]]                     → von Hand als abwesend markiert
//   - [[SuS]] [anwesend:: ja]     → trotz Klapp-Absenz anwesend (Überschreibung)
const pfad = (k: Klasse, datum: string) => `02 Schule/Klassen/${k.ordner}/App/Anwesenheit/${datum}.md`

export interface Markierungen { abwesend: Set<string>; anwesend: Set<string> }

function lese(text: string | null): Markierungen {
  const m: Markierungen = { abwesend: new Set(), anwesend: new Set() }
  for (const z of (text ?? '').split(/\r?\n/)) {
    const t = z.match(/^- \[\[([^\]]+)\]\](.*)$/)
    if (!t) continue
    if (/\[anwesend:: ja\]/.test(t[2])) m.anwesend.add(t[1])
    else m.abwesend.add(t[1])
  }
  return m
}

export async function ladeMarkierungen(k: Klasse, datum = heute()): Promise<Markierungen> {
  return lese((await readWithEtag(pfad(k, datum)))?.text ?? null)
}

/** Markierung eines SuS setzen: 'abwesend', 'anwesend' (Überschreibung) oder null (keine) */
export async function setzeMarkierung(k: Klasse, stem: string, wert: 'abwesend' | 'anwesend' | null, datum = heute()): Promise<Markierungen> {
  let ergebnis: Markierungen = { abwesend: new Set(), anwesend: new Set() }
  await updateText(pfad(k, datum), (alt) => {
    const m = lese(alt)
    m.abwesend.delete(stem); m.anwesend.delete(stem)
    if (wert === 'abwesend') m.abwesend.add(stem)
    if (wert === 'anwesend') m.anwesend.add(stem)
    ergebnis = m
    const zeilen = [...[...m.abwesend].map((x) => `- [[${x}]]`), ...[...m.anwesend].map((x) => `- [[${x}]] [anwesend:: ja]`)].sort()
    return `---\ndatum: ${datum}\nklasse: ${k.id}\n---\n# Anwesenheit ${k.id} ${datum}\n\n${zeilen.join('\n')}\n`
  })
  return ergebnis
}

/** Wirksam abwesend = (Klapp jetzt ∪ von Hand abwesend) − von Hand anwesend */
export function wirksamAbwesend(m: Markierungen, klappJetzt: Set<string>): Set<string> {
  const s = new Set([...klappJetzt, ...m.abwesend])
  for (const x of m.anwesend) s.delete(x)
  return s
}

/** Neue Markierung nach einem Tipp auf die Kachel */
export function nachTipp(m: Markierungen, klappJetzt: Set<string>, stem: string): 'abwesend' | 'anwesend' | null {
  const istAbwesend = wirksamAbwesend(m, klappJetzt).has(stem)
  if (istAbwesend) return klappJetzt.has(stem) ? 'anwesend' : null   // → da
  return klappJetzt.has(stem) ? null : 'abwesend'                     // → fehlt
}
