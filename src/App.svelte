<script lang="ts">
  import { onMount } from 'svelte'
  import type { AccountInfo } from '@azure/msal-browser'
  import { initAuth, login, logout, istBesitzer, neuAnmelden } from './lib/auth'
  import { pruefeDrive } from './lib/graph'
  import { ladeKlasse, type Sus } from './lib/sus'
  import { ladeButtons, type ButtonConfig, type Bewertung, type Schnellbutton } from './lib/schnellbuttons'
  import {
    speichern, entfernen, ladeTag, heute, jetzt, warteschlangeSenden, anzahlWartend,
    type GespeicherteBeobachtung,
  } from './lib/beobachtungen'
  import { CONFIG, type Klasse } from './config'
  import Zufall from './Zufall.svelte'
  import Gruppen from './Gruppen.svelte'
  import Ruecklauf from './Ruecklauf.svelte'
  import { ladeMarkierungen, setzeMarkierung, wirksamAbwesend, nachTipp, type Markierungen } from './lib/anwesenheit'
  import { seriell } from './lib/seriell'
  import { ladeKlappStatus, type KlappStatus } from './lib/klapp'
  import { ladeHalbtage, type HalbtageStand } from './lib/halbtage'
  import { ladeSitzplan, gaenge, type Sitzplan } from './lib/sitzplan'
  import { ladeFormsConfig, erzeugeGastlink, type FormsConfig } from './lib/gastlink-erzeugen'
  import { ladeHinweisConfig, semesterStart, ladeSemester, ladeQuittungen, quittieren, berechne, type HinweisConfig, type Hinweis } from './lib/hinweise'

  let konto = $state<AccountInfo | null>(null)
  let bereit = $state(false)
  let fehler = $state('')
  let warnung = $state('')
  let klasse = $state<Klasse>(CONFIG.klassen[0])
  let sus = $state<Sus[]>([])
  let laedt = $state(false)
  let auswahl = $state(new Set<string>())
  let config = $state<ButtonConfig | null>(null)
  let tagesListe = $state<GespeicherteBeobachtung[]>([])
  let speichert = $state(false)
  let wartend = $state(0)
  let formsConfig = $state<FormsConfig | null>(null)

  // Hinweise bei gehäuften negativen Einträgen
  let hinweisConfig: HinweisConfig | null = null
  let semesterDaten = new Map<string, GespeicherteBeobachtung[]>()
  let quittungen: Awaited<ReturnType<typeof ladeQuittungen>> = []
  let hinweise = $state<Hinweis[]>([])
  let hinweiseOffen = $state(false)
  const hinweisStems = $derived(new Set(hinweise.map((h) => h.stem)))

  function hinweiseNeu() {
    if (!hinweisConfig || !config) { hinweise = []; return }
    semesterDaten.set(heute(), tagesListe)
    hinweise = berechne(hinweisConfig, config.kategorien, semesterDaten.values(), quittungen, semesterStart(hinweisConfig))
  }

  async function ladeHinweise() {
    const k = klasse
    hinweise = []
    if (!hinweisConfig) hinweisConfig = await ladeHinweisConfig()
    if (!hinweisConfig) return
    try {
      const [d, q] = await Promise.all([ladeSemester(k, semesterStart(hinweisConfig)), ladeQuittungen(k)])
      if (klasse.id !== k.id) return
      semesterDaten = d
      quittungen = q
      hinweiseNeu()
    } catch (e) { fehler = String(e) }
  }

  async function hinweisQuittieren(h: Hinweis) {
    if (!hinweisConfig) return
    try {
      quittungen = await seriell(() => quittieren(klasse, h, semesterStart(hinweisConfig!)))
      hinweiseNeu()
      if (!hinweise.length) hinweiseOffen = false
    } catch (e) { fehler = String(e) }
  }
  let gastlink = $state('')
  let gastTest = $state('')   // Gastmodus (Schulkonto): vorerst nur Verbindungstest
  // Klapp-Absenzen (nur lesend) für die Seite Anwesenheit
  let klapp = $state<KlappStatus | null>(null)
  let klappLaedt = $state(false)
  let klappFehler = $state('')
  async function ladeKlapp() {
    const k = klasse
    klappLaedt = true
    klappFehler = ''
    try {
      const st = await ladeKlappStatus(k, sus)
      if (klasse.id === k.id) klapp = st
    } catch (e) {
      klappFehler = e instanceof Error ? e.message : String(e)
      klapp = null
    } finally {
      klappLaedt = false
    }
  }
  const zeitKurz = (d: Date) => d.toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' })
  function klappText(stem: string): string {
    const l = klapp?.heute.get(stem)
    if (!l?.length) return ''
    return l.map((a) => (a.joker ? 'Joker ' : '') + (a.ganzerTag || (a.von.getHours() === 0 && a.bis.getHours() >= 23) ? 'ganzer Tag' : `${zeitKurz(a.von)}–${zeitKurz(a.bis)}`)).join(', ')
  }

  let modus = $state<'beobachten' | 'ruecklauf' | 'zufall' | 'gruppen' | 'anwesenheit'>('beobachten')

  // Abwesende des Tages: im Vault gespeichert (App/Anwesenheit/), gilt für alle Modi und Geräte
  // Markierungen von Hand (im Vault, alle Geräte) + Klapp → wirksame Abwesenheit
  let markierungen = $state<Markierungen>({ abwesend: new Set(), anwesend: new Set() })
  const klappJetzt = $derived(klapp?.jetzt ?? new Set<string>())
  const abwesend = $derived(wirksamAbwesend(markierungen, klappJetzt))
  async function ladeAbwesend() {
    const k = klasse
    try {
      const m = await ladeMarkierungen(k)
      if (klasse.id === k.id) markierungen = m
    } catch (e) { fehler = String(e) }
  }
  function toggleAbwesend(stem: string) {
    const k = klasse
    const wert = nachTipp(markierungen, klappJetzt, stem)
    const m: Markierungen = { abwesend: new Set(markierungen.abwesend), anwesend: new Set(markierungen.anwesend) }
    m.abwesend.delete(stem); m.anwesend.delete(stem)
    if (wert === 'abwesend') m.abwesend.add(stem)
    if (wert === 'anwesend') m.anwesend.add(stem)
    markierungen = m   // sofort anzeigen
    seriell(() => setzeMarkierung(k, stem, wert))
      .then((neu) => { if (klasse.id === k.id) markierungen = neu })
      .catch((e) => { fehler = String(e); ladeAbwesend() })
  }
  // Langer Druck auf eine Kachel (nur Seite Anwesenheit): Klapp-Freitext anzeigen, nichts speichern
  // Sitzplan (nur Anzeige auf der Seite Anwesenheit)
  let sitzplan = $state<Sitzplan | null>(null)
  let ansicht = $state<'raster' | 'sitzplan'>((() => { try { return localStorage.getItem('schulalltag.ansicht') === 'sitzplan' ? 'sitzplan' : 'raster' } catch { return 'raster' } })())
  function setzeAnsicht(a: 'raster' | 'sitzplan') { ansicht = a; try { localStorage.setItem('schulalltag.ansicht', a) } catch { /* egal */ } }
  const susNachStem = $derived(new Map(sus.map((s) => [s.stem.normalize('NFC'), s])))
  const nichtImPlan = $derived(sitzplan ? sus.filter((s) => !sitzplan!.reihen.some((r) => r.includes(s.stem.normalize('NFC')))) : [])

  let grundFuer = $state<string | null>(null)
  let halbtage = $state<HalbtageStand | null>(null)
  let druckTimer: ReturnType<typeof setTimeout> | undefined
  let langGedrueckt = false
  function druckStart(stem: string) {
    if (modus !== 'anwesenheit') return
    langGedrueckt = false
    clearTimeout(druckTimer)
    druckTimer = setTimeout(() => { langGedrueckt = true; grundFuer = stem; navigator.vibrate?.(30); ladeHalbtageFuerDialog() }, 550)
  }
  function druckEnde() { clearTimeout(druckTimer) }
  async function ladeHalbtageFuerDialog() {
    const k = klasse
    if (!hinweisConfig) hinweisConfig = await ladeHinweisConfig()
    if (!hinweisConfig) return
    const h = await ladeHalbtage(k, semesterStart(hinweisConfig))
    if (klasse.id === k.id) halbtage = h
  }
  function kachelKlick(stem: string) {
    if (langGedrueckt) { langGedrueckt = false; return }   // Klick nach langem Druck ignorieren
    modus === 'beobachten' ? toggle(stem) : toggleAbwesend(stem)
  }
  function zeitText(a: { von: Date; bis: Date; ganzerTag: boolean }) {
    return a.ganzerTag || (a.von.getHours() === 0 && a.bis.getHours() >= 23) ? 'ganzer Tag'
      : `${a.von.toLocaleDateString('de-CH')} ${zeitKurz(a.von)} – ${a.bis.toLocaleDateString('de-CH')} ${zeitKurz(a.bis)}`
  }

  // Klapp neu abfragen, wenn älter als 5 Minuten
  function klappAktuell() {
    if (!klappLaedt && (!klapp || Date.now() - klapp.stand.getTime() > 5 * 60_000)) ladeKlapp()
  }
  const anwesend = $derived(sus.map((s) => s.stem).filter((s) => !abwesend.has(s)))

  // Meldung unten mit optionalem "Rückgängig"
  let toast = $state<{ text: string; rueckgaengig?: () => void } | null>(null)
  let toastTimer: ReturnType<typeof setTimeout> | undefined

  // Freie Eingabe
  let freiOffen = $state(false)
  let frei = $state({ bez: '', kat: 'a', bew: 'ungenügend' as Bewertung, beschr: '' })

  // Nachfrage bei Buttons mit "eingabe" (Minuten bei Verspätung, Text bei Vorfällen)
  let nachfrage = $state<{ btn: Schnellbutton; minuten: string; text: string } | null>(null)

  // Löschen in der Tagesliste (zweistufig)
  let loeschKandidat = $state<string | null>(null)

  const cache = new Map<string, Sus[]>()
  /** Erfasser: aus Schnellbuttons.yaml, sonst aus dem Microsoft-Konto («Daan van Hoek» → «D. van Hoek») */
  function erfasserName(): string {
    if (config?.erfasser) return config.erfasser
    const teile = (konto?.name ?? '').trim().split(/\s+/).filter(Boolean)
    return teile.length > 1 ? `${teile[0].charAt(0)}. ${teile.slice(1).join(' ')}` : (teile[0] ?? '')
  }

  const nameVon = (stem: string) => sus.find((s) => s.stem === stem)?.anzeige ?? stem.replace(/_/g, ' ')

  function zeigeToast(text: string, rueckgaengig?: () => void) {
    clearTimeout(toastTimer)
    toast = { text, rueckgaengig }
    toastTimer = setTimeout(() => (toast = null), 6000)
  }

  async function ladeHeute() {
    try {
      tagesListe = (await ladeTag(klasse)).reverse()
      hinweiseNeu()
    } catch (e) {
      fehler = String(e)
    }
  }

  async function zeigeKlasse(k: Klasse) {
    klasse = k
    auswahl = new Set()
    fehler = ''
    tagesListe = []
    markierungen = { abwesend: new Set(), anwesend: new Set() }
    ladeAbwesend()
    if (cache.has(k.id)) {
      sus = cache.get(k.id)!
    } else {
      laedt = true
      sus = []
      try {
        const liste = await ladeKlasse(k)
        cache.set(k.id, liste)
        if (klasse.id === k.id) sus = liste
      } catch (e) {
        fehler = String(e)
      } finally {
        laedt = false
      }
    }
    await ladeHeute()
    ladeHinweise()
    klapp = null
    klappFehler = ''
    sitzplan = null
    ladeSitzplan(k).then((p) => { if (klasse.id === k.id) sitzplan = p })
    ladeKlapp()   // immer: Klapp-Absenzen gelten auch für Zufall, Gruppen, Rücklauf
  }

  function toggle(stem: string) {
    const s = new Set(auswahl)
    s.has(stem) ? s.delete(stem) : s.add(stem)
    auswahl = s
  }

  /** Beobachtung speichern; stems = explizite SuS (sonst aktuelle Auswahl). Rückgabe: true bei Erfolg */
  async function erfassen(b: { bez: string; kat: string; bew: Bewertung; beschr?: string }, explizit?: string[]): Promise<boolean> {
    const stems = [...(explizit ?? auswahl)].sort()
    if (!stems.length || speichert) return false
    speichert = true
    const k = klasse
    const datum = heute()
    // Kategorie ausgeschrieben speichern (Buchstabe → Text gemäss Schnellbuttons.yaml)
    const katText = config?.kategorien[b.kat] ?? b.kat
    try {
      const r = await speichern(k, { zeit: jetzt(), sus: stems, kat: katText, bew: b.bew, bez: b.bez, beschr: b.beschr, erfasser: erfasserName(), klus: 'offen' }, datum)
      auswahl = new Set()
      const wer = stems.length === 1 ? nameVon(stems[0]) : `${stems.length} SuS`
      if (r.ok) {
        zeigeToast(`✓ ${b.bez} – ${wer}`, async () => {
          toast = null
          try { await entfernen(k, datum, r.zeile); await ladeHeute() } catch (e) { fehler = String(e) }
        })
        await ladeHeute()
      } else {
        wartend = anzahlWartend()
        zeigeToast(`Kein Netz – ${b.bez} (${wer}) wird später gespeichert`)
      }
      return true
    } catch (e) {
      fehler = String(e)
      return false
    } finally {
      speichert = false
    }
  }

  function schnell(btn: Schnellbutton) {
    if (btn.eingabe) { nachfrage = { btn, minuten: '', text: '' }; return }
    erfassen({ bez: btn.bez, kat: btn.kat, bew: btn.bew })
  }

  async function nachfrageSpeichern(minuten?: number) {
    if (!nachfrage) return
    const { btn, text } = nachfrage
    const m = minuten ?? (nachfrage.minuten ? Number(nachfrage.minuten) : 0)
    nachfrage = null
    const bez = btn.eingabe === 'minuten' && m > 0 ? `${btn.bez} (${m} Min.)` : btn.bez
    await erfassen({ bez, kat: btn.kat, bew: btn.bew, beschr: btn.eingabe === 'text' ? text : undefined })
  }

  function freiOeffnen() {
    frei = { bez: '', kat: 'a', bew: 'ungenügend', beschr: '' }
    freiOffen = true
  }

  async function freiSpeichern() {
    if (!frei.bez.trim()) return
    freiOffen = false
    await erfassen({ bez: frei.bez.trim(), kat: frei.kat, bew: frei.bew, beschr: frei.beschr })
  }

  async function loeschen(b: GespeicherteBeobachtung) {
    loeschKandidat = null
    try { await entfernen(klasse, heute(), b.zeile); await ladeHeute() } catch (e) { fehler = String(e) }
  }

  function gastlinkZeigen() {
    if (!formsConfig || !config) return
    gastlink = erzeugeGastlink(formsConfig, sus.map((s) => `${s.vorname} ${s.nachname}`), config.buttons.map((b) => ({ label: b.label, bez: b.bez })))
  }

  async function kopieren(t: string) {
    try { await navigator.clipboard.writeText(t); zeigeToast('Link kopiert') } catch { zeigeToast('Kopieren nicht möglich – Link markieren und kopieren') }
  }

  async function nachreichen() {
    if (!anzahlWartend()) return
    const n = await warteschlangeSenden()
    wartend = anzahlWartend()
    if (n) { zeigeToast(`${n} wartende Einträge gespeichert`); await ladeHeute() }
  }

  onMount(async () => {
    try {
      konto = await initAuth()
      if (konto && !istBesitzer(konto)) {
        try { gastTest = `✓ Anmeldung und OneDrive-Zugriff funktionieren (Laufwerk von ${await pruefeDrive()}).` }
        catch (e) { gastTest = `✗ Anmeldung ok, aber kein OneDrive-Zugriff: ${e}` }
      } else if (konto) {
        const [b] = await Promise.all([ladeButtons(), zeigeKlasse(klasse)])
        config = b.config
        ladeFormsConfig().then((c) => (formsConfig = c))
        if (b.warnung) warnung = b.warnung
        wartend = anzahlWartend()
        await nachreichen()
      }
    } catch (e) {
      fehler = String(e)
    } finally {
      bereit = true
    }
    window.addEventListener('online', nachreichen)
  })
</script>

<main class:mit-leiste={auswahl.size > 0}>
  {#if !bereit}
    <p class="info">Lade …</p>
  {:else if konto && !istBesitzer(konto)}
    <div class="login">
      <h1>Schulalltag – Gastzugang</h1>
      <p>Angemeldet als {konto.username}</p>
      <p>{gastTest || 'Prüfe Zugriff …'}</p>
      <p class="info">Der Gastzugang ist noch im Aufbau.</p>
      <button onclick={logout}>Abmelden</button>
    </div>
  {:else if !konto}
    <div class="login">
      <h1>Schulalltag</h1>
      <button class="primary" onclick={login}>Mit Microsoft anmelden</button>
    </div>
  {:else}
    <header>
      <nav>
        {#each CONFIG.klassen as k}
          <button class:aktiv={k.id === klasse.id} onclick={() => zeigeKlasse(k)}>{k.id}</button>
        {/each}
      </nav>
      <div class="kopf-rechts">
        <button class="klein" class:aktiv-chip={modus === 'anwesenheit'} onclick={() => { modus = 'anwesenheit'; auswahl = new Set(); ladeKlapp() }}>
          Anwesenheit{abwesend.size ? ` (${abwesend.size} fehlen)` : ''}
        </button>
        <button class="klein" onclick={neuAnmelden} title="Login erneuern">↻</button>
        <button class="klein" onclick={logout} title={konto.username}>Abmelden</button>
      </div>
    </header>

    <div class="modi">
      <button class:aktiv={modus === 'beobachten'} onclick={() => (modus = 'beobachten')}>Beobachten</button>
      <button class:aktiv={modus === 'ruecklauf'} onclick={() => { modus = 'ruecklauf'; auswahl = new Set(); klappAktuell() }}>Rücklauf</button>
      <button class:aktiv={modus === 'zufall'} onclick={() => { modus = 'zufall'; auswahl = new Set(); klappAktuell() }}>Zufall</button>
      <button class:aktiv={modus === 'gruppen'} onclick={() => { modus = 'gruppen'; auswahl = new Set(); klappAktuell() }}>Gruppen</button>
    </div>

    {#if modus === 'anwesenheit'}
      <div class="klapp-kopf">
        <span>
          {#if klappLaedt}Frage Klapp ab …{:else if klapp}Klapp {klapp.umgebung === 'dev' ? '(TEST)' : ''} · Stand {zeitKurz(klapp.stand)} · {klapp.jetzt.size} fehlen jetzt{/if}
        </span>
        <button class="klein" onclick={ladeKlapp} disabled={klappLaedt}>↻ Klapp</button>
      </div>
      {#if klappFehler}<p class="klapp-fehler">⚠ {klappFehler}</p>{/if}
      {#if klapp?.nichtZugeordnet.length}<p class="info-inline">In Klapp, aber ohne Profil: {klapp.nichtZugeordnet.join(', ')}</p>{/if}
      <p class="info">Grün = da · Rot = fehlt · Orange = heute zeitweise abwesend (jetzt da). Antippen wechselt da ↔ fehlt – auch gegen Klapp. Gilt für Zufall, Gruppen und Rücklauf. Lange drücken = Grund aus Klapp.</p>
    {:else if modus === 'ruecklauf' && config}
      <Ruecklauf {klasse} {sus} {nameVon} {abwesend} buttons={config.buttons} erfasse={erfassen} />
    {:else if modus === 'zufall'}
      <Zufall klasseId={klasse.id} {anwesend} {nameVon} />
    {:else if modus === 'gruppen'}
      <Gruppen {klasse} {anwesend} alle={sus} {nameVon} />
    {/if}
    {#if (modus === 'zufall' || modus === 'gruppen') && sus.length}
      <p class="info">Anwesenheit: {abwesend.size} abwesend{klapp ? ' (inkl. Klapp)' : ''} – antippen zum Ändern{klappFehler ? ' · ⚠ Klapp nicht verfügbar' : ''}</p>
    {/if}

    {#if wartend > 0}
      <button class="hinweis" onclick={nachreichen}>{wartend} Eintrag/Einträge warten auf Netz – jetzt senden</button>
    {/if}
    {#if warnung}<p class="warnung">{warnung}</p>{/if}
    {#if laedt}<p class="info">Lade Klasse {klasse.id} …</p>{/if}

    {#if modus === 'beobachten' && hinweise.length}
      <button class="hinweis-balken" onclick={() => (hinweiseOffen = !hinweiseOffen)}>
        ⚠ {hinweise.length} {hinweise.length === 1 ? 'Hinweis' : 'Hinweise'} {hinweiseOffen ? '▴' : '▾'}
      </button>
      {#if hinweiseOffen}
        <ul class="hinweis-liste">
          {#each hinweise as h (h.stem + h.kat)}
            <li>
              <span><strong>{nameVon(h.stem)}</strong> · Stufe {h.stufeNr}/{h.stufen} ({h.anzahl} Einträge)<br />
                <span class="kat">{h.katText}</span></span>
              <button class="klein" onclick={() => hinweisQuittieren(h)}>Quittieren</button>
            </li>
          {/each}
        </ul>
      {/if}
    {/if}

    {#snippet kachel(s: Sus)}
        <button class="kachel" class:gewaehlt={modus === 'beobachten' && auswahl.has(s.stem)}
          class:abwesend={modus !== 'beobachten' && modus !== 'anwesenheit' && abwesend.has(s.stem)}
          class:abwesend-leicht={modus === 'beobachten' && abwesend.has(s.stem)}
          class:mit-hinweis={modus === 'beobachten' && hinweisStems.has(s.stem)}
          class:klapp-da={modus === 'anwesenheit' && !abwesend.has(s.stem) && !(klapp?.heute.has(s.stem) && !markierungen.anwesend.has(s.stem))}
          class:klapp-fehlt={modus === 'anwesenheit' && abwesend.has(s.stem)}
          class:klapp-zeitweise={modus === 'anwesenheit' && !abwesend.has(s.stem) && !!klapp?.heute.has(s.stem) && !markierungen.anwesend.has(s.stem)}
          onclick={() => kachelKlick(s.stem)}
          onpointerdown={() => druckStart(s.stem)} onpointerup={druckEnde} onpointerleave={druckEnde} onpointercancel={druckEnde}
          oncontextmenu={(e) => { if (modus === 'anwesenheit') e.preventDefault() }}>
          {s.anzeige}
          {#if modus === 'anwesenheit'}
            {#if markierungen.anwesend.has(s.stem)}<span class="klapp-zeit">da (trotz Klapp)</span>
            {:else if markierungen.abwesend.has(s.stem)}<span class="klapp-zeit">fehlt (von Hand)</span>
            {:else if klappText(s.stem)}<span class="klapp-zeit">{klappText(s.stem)}</span>{/if}
          {/if}
        </button>
    {/snippet}

    {#if modus === 'anwesenheit' && sitzplan}
      <div class="umschalter ansicht">
        <button class:aktiv={ansicht === 'raster'} onclick={() => setzeAnsicht('raster')}>Namen</button>
        <button class:aktiv={ansicht === 'sitzplan'} onclick={() => setzeAnsicht('sitzplan')}>Sitzplan</button>
      </div>
    {/if}

    {#if modus === 'anwesenheit' && sitzplan && ansicht === 'sitzplan'}
      {@const g = gaenge(sitzplan)}
      <div class="sitzplan" style:grid-template-columns={g.map((x) => (x ? '14px' : 'minmax(0, 1fr)')).join(' ')}>
        {#each sitzplan.reihen as reihe}
          {#each reihe as platz, i}
            {#if platz && susNachStem.get(platz)}
              {@render kachel(susNachStem.get(platz)!)}
            {:else if g[i]}
              <div></div>
            {:else}
              <div class="platz-leer"></div>
            {/if}
          {/each}
        {/each}
      </div>
      <div class="pult">Pult</div>
      {#if nichtImPlan.length}
        <p class="info-inline">Nicht im Sitzplan:</p>
        <div class="raster">{#each nichtImPlan as s (s.stem)}{@render kachel(s)}{/each}</div>
      {/if}
      {#if sitzplan.stand}<p class="info-inline">Sitzplan Stand {sitzplan.stand} · ändern in App/Sitzplan.yaml</p>{/if}
    {:else if modus !== 'ruecklauf'}
    <div class="raster">
      {#each sus as s (s.stem)}
        {@render kachel(s)}
      {/each}
    </div>
    {/if}

    {#if modus === 'beobachten' && tagesListe.length}
      <section class="heute">
        <h2>Heute erfasst ({tagesListe.length})</h2>
        <ul>
          {#each tagesListe as b (b.zeile)}
            <li class:positiv={b.bew === 'sehr gut'}>
              <span class="zeit">{b.zeit}</span>
              <span class="text"><strong>{b.bez}</strong><br />
                <span class="kat">{b.kat}</span><br />
                <span class="namen">{b.sus.map(nameVon).join(', ')}</span>
                {#if b.beschr}<br /><em>{b.beschr}</em>{/if}
                {#if b.erfasser}<br /><span class="kat">erfasst von {b.erfasser}</span>{/if}
              </span>
              {#if loeschKandidat === b.zeile}
                <button class="weg bestaetigen" onclick={() => loeschen(b)}>Löschen?</button>
              {:else}
                <button class="weg" onclick={() => (loeschKandidat = b.zeile)} aria-label="Löschen">×</button>
              {/if}
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    {#if modus === 'beobachten' && auswahl.size > 0 && config}
      <div class="leiste">
        <div class="leiste-kopf">
          <span>{auswahl.size === 1 ? nameVon([...auswahl][0]) : `${auswahl.size} SuS`}</span>
          <button class="klein" onclick={() => (auswahl = new Set())}>Abbrechen</button>
        </div>
        <div class="schnell">
          {#each config.buttons as btn}
            <button class:positiv={btn.bew === 'sehr gut'} disabled={speichert} onclick={() => schnell(btn)}>{btn.label}</button>
          {/each}
          <button class="frei" disabled={speichert} onclick={freiOeffnen}>Frei …</button>
        </div>
      </div>
    {/if}

    {#if freiOffen && config}
      <div class="dialog-hg" role="presentation" onclick={(e) => e.target === e.currentTarget && (freiOffen = false)}>
        <form class="dialog" onsubmit={(e) => { e.preventDefault(); freiSpeichern() }}>
          <h2>Beobachtung – {auswahl.size === 1 ? nameVon([...auswahl][0]) : `${auswahl.size} SuS`}</h2>
          <label>Bezeichnung (max. 50 Zeichen)
            <input bind:value={frei.bez} maxlength="50" required list="bez-vorschlaege" />
            <datalist id="bez-vorschlaege">
              {#each config.buttons as btn}<option value={btn.bez}></option>{/each}
            </datalist>
          </label>
          <label>Verhalten
            <select bind:value={frei.kat}>
              {#each Object.entries(config.kategorien) as [k, t]}<option value={k}>{t}</option>{/each}
            </select>
          </label>
          <div class="bew">
            <button type="button" class:aktiv={frei.bew === 'ungenügend'} onclick={() => (frei.bew = 'ungenügend')}>ungenügend</button>
            <button type="button" class:aktiv={frei.bew === 'sehr gut'} onclick={() => (frei.bew = 'sehr gut')}>sehr gut</button>
          </div>
          <label>Beschreibung (optional)
            <textarea bind:value={frei.beschr} rows="3"></textarea>
          </label>
          <div class="dialog-knoepfe">
            <button type="button" onclick={() => (freiOffen = false)}>Abbrechen</button>
            <button type="submit" class="primary">Speichern</button>
          </div>
        </form>
      </div>
    {/if}

    {#if nachfrage}
      <div class="dialog-hg" role="presentation" onclick={(e) => e.target === e.currentTarget && (nachfrage = null)}>
        <form class="dialog" onsubmit={(e) => { e.preventDefault(); nachfrageSpeichern() }}>
          <h2>{nachfrage.btn.bez} – {auswahl.size === 1 ? nameVon([...auswahl][0]) : `${auswahl.size} SuS`}</h2>
          {#if nachfrage.btn.eingabe === 'minuten'}
            <div class="chips">
              <button type="button" onclick={() => nachfrageSpeichern(0)}>ohne</button>
              {#each [5, 10, 15, 20, 30] as m}
                <button type="button" onclick={() => nachfrageSpeichern(m)}>{m} Min.</button>
              {/each}
            </div>
            <label>Andere Anzahl Minuten
              <input type="number" inputmode="numeric" min="1" max="300" bind:value={nachfrage.minuten} />
            </label>
          {:else}
            <label>Was ist vorgefallen? (optional)
              <!-- svelte-ignore a11y_autofocus -->
              <textarea bind:value={nachfrage.text} rows="4" autofocus></textarea>
            </label>
          {/if}
          <div class="dialog-knoepfe">
            <button type="button" onclick={() => (nachfrage = null)}>Abbrechen</button>
            <button type="submit" class="primary">Speichern</button>
          </div>
        </form>
      </div>
    {/if}

    {#if modus === 'beobachten' && formsConfig && formsConfig.klasse === klasse.id && !auswahl.size}
      <div class="fuss"><button class="klein" onclick={gastlinkZeigen}>Link für Kolleg:innen</button></div>
    {/if}

    {#if gastlink}
      <div class="dialog-hg" role="presentation" onclick={(e) => e.target === e.currentTarget && (gastlink = '')}>
        <div class="dialog">
          <h2>Schnellerfassung für Kolleg:innen ({klasse.id})</h2>
          <p class="info-inline">Der Link enthält Namen und Schnellbuttons (nur im Teil nach «#», wird nicht an einen Server gesendet). Nur an Lehrpersonen der Klasse weitergeben. Nach Änderungen an Klasse oder Buttons neu verteilen.</p>
          <div class="gastlink">{gastlink}</div>
          <div class="dialog-knoepfe">
            <button onclick={() => window.open(gastlink, '_blank')}>Testen</button>
            <button class="primary" onclick={() => kopieren(gastlink)}>Kopieren</button>
            <button onclick={() => (gastlink = '')}>Schliessen</button>
          </div>
        </div>
      </div>
    {/if}

    {#if grundFuer}
      <div class="dialog-hg" role="presentation" onclick={(e) => e.target === e.currentTarget && (grundFuer = null)}>
        <div class="dialog">
          <h2>{nameVon(grundFuer)} – Klapp heute</h2>
          {#if klapp?.heute.get(grundFuer)?.length}
            {#each klapp.heute.get(grundFuer) ?? [] as a}
              <div class="grund">
                <div class="info-inline">{a.joker ? 'Jokertag · ' : ''}{zeitText(a)}</div>
                <div>{a.text || '(kein Text)'}</div>
              </div>
            {/each}
          {:else}
            <p class="info-inline">Keine Klapp-Absenz für heute.</p>
          {/if}
          {#if halbtage?.ht.has(grundFuer)}
            <p class="halbtage">Halbtage Krankheit/Arzt dieses Semester: <strong>{halbtage.ht.get(grundFuer)}</strong>
              <span class="info-inline">(Stand Import {halbtage.stand.slice(8, 10)}.{halbtage.stand.slice(5, 7)}.)</span></p>
          {/if}
          <div class="dialog-knoepfe"><button class="primary" onclick={() => (grundFuer = null)}>Schliessen</button></div>
        </div>
      </div>
    {/if}

    {#if toast}
      <div class="toast">
        <span>{toast.text}</span>
        {#if toast.rueckgaengig}<button onclick={toast.rueckgaengig}>Rückgängig</button>{/if}
      </div>
    {/if}
  {/if}

  {#if fehler}
    <pre class="fehler">{fehler}</pre>
    <div class="fuss"><button class="primary" onclick={neuAnmelden}>Neu anmelden</button></div>
  {/if}
</main>
