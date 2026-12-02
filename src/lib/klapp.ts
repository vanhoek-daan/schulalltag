// Klapp-Anbindung – NUR LESEND. Der API-Key steht nie im Code: die App liest ihn zur Laufzeit
// aus dem Vault (OneDrive, nur für den angemeldeten Besitzer) und hält ihn nur im Arbeitsspeicher.
import { parse } from 'yaml'
import { readText } from './graph'
import type { Klasse } from '../config'
import type { Sus } from './sus'

interface KlappConfig {
  umgebung: 'dev' | 'prod'
  url: string
  keyPfad: string
  klassen: Record<string, string>
  zuordnung: Record<string, string>
}

let cfg: KlappConfig | null = null
let key: string | null = null

async function konfig(): Promise<KlappConfig> {
  if (cfg) return cfg
  const c = parse(await readText('05 Vorlagen/App/Klapp.yaml')) as Record<string, any>
  const u = c.umgebung === 'prod' ? 'prod' : 'dev'
  cfg = { umgebung: u, url: String(c[u].url).replace(/\/$/, ''), keyPfad: String(c[u].key), klassen: c.klassen ?? {}, zuordnung: c.zuordnung ?? {} }
  return cfg
}

export const klappUmgebung = () => cfg?.umgebung ?? null

// Erlaubte Aufrufe (nur lesend). Nachrichten, Upload usw. sind hier bewusst nicht möglich.
const ERLAUBT = new Set(['POST /v3/external/absences', 'GET /v3/external/students'])

async function klapp(methode: 'GET' | 'POST', pfad: string, json?: unknown): Promise<any> {
  if (!ERLAUBT.has(`${methode} ${pfad}`)) throw new Error(`Klapp-Aufruf nicht erlaubt: ${methode} ${pfad}`)
  const c = await konfig()
  if (!key) key = (await readText(c.keyPfad)).trim()
  let res: Response
  try {
    res = await fetch(c.url + pfad, {
      method: methode,
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', ...(json ? { 'Content-Type': 'application/json' } : {}) },
      body: json ? JSON.stringify(json) : undefined,
    })
  } catch (e) {
    throw new Error(`Klapp nicht erreichbar (${c.umgebung}): ${e instanceof Error ? e.message : e}`)
  }
  if (!res.ok) throw new Error(`Klapp antwortet mit Fehler ${res.status} (${c.umgebung})`)
  return res.json()
}

// text: Freitext der Eltern – nur anzeigen, nie speichern
export interface KlappAbsenz { von: Date; bis: Date; ganzerTag: boolean; joker: boolean; text: string }
export interface KlappStatus {
  jetzt: Set<string>                      // SuS, die im Moment fehlen
  heute: Map<string, KlappAbsenz[]>       // alle Absenzen heute pro SuS
  nichtZugeordnet: string[]               // Klapp-Namen ohne passendes Profil
  stand: Date
  umgebung: string
}

const norm = (s: string) => s.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim()
const isoTag = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Reine Auswertung (testbar ohne Netz) */
export function werteAus(daten: any[], klasseMuster: RegExp | null, sus: Sus[], zuordnung: Record<string, string>, jetzt = new Date()): Omit<KlappStatus, 'stand' | 'umgebung'> {
  const tagStart = new Date(jetzt); tagStart.setHours(0, 0, 0, 0)
  const tagEnde = new Date(tagStart); tagEnde.setDate(tagEnde.getDate() + 1)
  const nachName = new Map(sus.map((s) => [norm(`${s.vorname} ${s.nachname}`), s.stem]))
  const zuo = new Map(Object.entries(zuordnung).map(([k, v]) => [norm(k), v]))
  const res = { jetzt: new Set<string>(), heute: new Map<string, KlappAbsenz[]>(), nichtZugeordnet: [] as string[] }
  for (const a of daten) {
    if (a.status === 'deleted' || a.deleted_at) continue
    const von = new Date(a.starts_at), bis = new Date(a.ends_at)
    if (!(von < tagEnde && bis > tagStart)) continue          // betrifft heute nicht
    const klassen: string[] = (a.classes ?? []).map((k: any) => String(k.name))
    if (klasseMuster && klassen.length && !klassen.some((k) => klasseMuster.test(k))) continue
    for (const st of a.recipients?.students ?? []) {
      const name = `${st.first_name} ${st.last_name}`
      const stem = zuo.get(norm(name)) ?? nachName.get(norm(name))
      if (!stem) { if (!res.nichtZugeordnet.includes(name)) res.nichtZugeordnet.push(name); continue }
      const e: KlappAbsenz = { von, bis, ganzerTag: !!a.is_all_day, joker: !!a.is_joker_day, text: String(a.description ?? '').trim() }
      res.heute.set(stem, [...(res.heute.get(stem) ?? []), e])
      if (von <= jetzt && jetzt < bis) res.jetzt.add(stem)
    }
  }
  return res
}

/** Absenzen von heute für eine Klasse holen */
export async function ladeKlappStatus(k: Klasse, sus: Sus[]): Promise<KlappStatus> {
  const c = await konfig()
  const heute = new Date()
  const ab = new Date(heute); ab.setDate(ab.getDate() - 30)   // mehrtägige Absenzen, die früher begonnen haben
  const bis = new Date(heute); bis.setDate(bis.getDate() + 1)   // Sicherheitsmarge (Klapp filtert nach Startzeit, teils in UTC)
  const j = await klapp('POST', '/v3/external/absences', { from_date: isoTag(ab), to_date: isoTag(bis) })
  const muster = c.klassen[k.id] ? new RegExp(c.klassen[k.id]) : null
  return { ...werteAus(j?.data ?? [], muster, sus, c.zuordnung, heute), stand: heute, umgebung: c.umgebung }
}
