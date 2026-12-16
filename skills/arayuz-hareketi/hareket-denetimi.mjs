#!/usr/bin/env node
// Hareket, yazdırma, odak halkası ve Türkçe büyük harf kurallarını CSS'ten (ve isteğe bağlı bileşen kaynaklarından) denetler.
// Kurallar: arayuz-hareketi skill'i. Bağımlılık yok (Node 20+). Veritabanına, ağa dokunmaz; yalnız dosya okur.
//
// Kullanım (proje kökünde):
//   node hareket-denetimi.mjs --css src/app/globals.css [--css diger.css] [--kaynak src] [--ayar hareket-denetimi.json] [--json]
//   Eski projede kademeli: önce --temel-yaz hareket-temel.json (bugünkü bulgular), sonra her çalıştırmada --temel hareket-temel.json
// Çıkış kodu: HATA varsa 1, yoksa 0 (UYARI çıkışı değiştirmez). Teste bağlamak için: CI'da ya da `npm test` içinde çalıştırın.
//
// Ayar dosyası (isteğe bağlı, JSON):
//   durumGostergeleri  "işlem sürüyor" göstergelerinin sınıfları; hareket azaltmada DURMAMALI (varsayılan ["animate-spin"])
//   acikZeminler       odak halkasının ölçüleceği açık zeminler (varsayılan ["#FFFFFF"] + CSS'teki --background)
//   koyuYuzeyler       [{ "secici": "[data-sidebar] :focus-visible", "zeminler": ["#16202A"] }] — koyu zeminde ayrı halka;
//                      halka CSS kuralında değil token'daysa (ör. [data-sidebar] { --ring: … }) rengi: "halka": "rgb(255 255 255 / 0.5)"
//   odakHalkasi        halka CSS'te değil bileşen sınıflarındaysa rengi: "oklch(0.708 0 0 / 0.5)" ya da "var(--ring)"
//   sayfaIsareti       { "secici": "main[data-hareket]", "sureMs": 1000 } — işaret, altındaki en uzun animasyondan uzun olmalı
//   buyukHarfIzinli    `uppercase` kullanabilecek dosyalar (yalnız Türkçe harf içermeyen sabit metinler için)
import { readFileSync, readdirSync, statSync, existsSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, extname } from 'node:path'
import { fileURLToPath } from 'node:url'

// ───────────────────────── CSS ayrıştırma ─────────────────────────
export function ustSeviyeBol(liste, ayrac = ',') {
  const parcalar = []
  let derinlik = 0
  let bas = 0
  let tirnak = null
  for (let i = 0; i < liste.length; i++) {
    const c = liste[i]
    if (tirnak) { if (c === '\\') i++; else if (c === tirnak) tirnak = null; continue }
    if (c === '"' || c === "'") tirnak = c
    else if (c === '(' || c === '[') derinlik++
    else if (c === ')' || c === ']') derinlik--
    else if (c === ayrac && derinlik === 0) { parcalar.push(liste.slice(bas, i).trim()); bas = i + 1 }
  }
  parcalar.push(liste.slice(bas).trim())
  return parcalar.filter(Boolean)
}

export function ayristir(metin, dosya = '') {
  const css = metin.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
  const satirBaslari = [0]
  for (let i = 0; i < css.length; i++) if (css[i] === '\n') satirBaslari.push(i + 1)
  const satirNo = (i) => {
    let lo = 0
    let hi = satirBaslari.length - 1
    while (lo < hi) {
      const orta = (lo + hi + 1) >> 1
      if (satirBaslari[orta] <= i) lo = orta
      else hi = orta - 1
    }
    return lo + 1
  }
  const kok = { tur: 'kok', prelude: '', cocuklar: [], bildirimler: [], ust: null, dosya }
  const yigin = [kok]
  let bas = 0
  let parantez = 0
  let tirnak = null
  const bildirimEkle = (dugum, bitis) => {
    const parca = css.slice(bas, bitis)
    const t = parca.trim()
    if (!t) return
    if (t.startsWith('@')) {
      // Tailwind @apply: sınıf listesi tek bildirim olarak tutulur (ör. "@apply uppercase" büyük harf kuralına girer)
      const m = t.match(/^@apply\s+([\s\S]+)$/i)
      if (m) dugum.bildirimler.push({ ozellik: '@apply', deger: m[1].replace(/\s*!important\s*$/i, '').trim(), onemli: false, satir: satirNo(bas + parca.search(/\S/)) })
      return
    }
    const k = t.indexOf(':')
    if (k <= 0) return
    dugum.bildirimler.push({
      ozellik: t.slice(0, k).trim().toLowerCase(),
      deger: t.slice(k + 1).replace(/\s*!important\s*$/i, '').trim(),
      onemli: /!important\s*$/i.test(t),
      satir: satirNo(bas + parca.search(/\S/)),
    })
  }
  for (let i = 0; i < css.length; i++) {
    const c = css[i]
    if (tirnak) { if (c === '\\') i++; else if (c === tirnak) tirnak = null; continue }
    if (c === '"' || c === "'") { tirnak = c; continue }
    if (c === '(') { parantez++; continue }
    if (c === ')') { parantez = Math.max(0, parantez - 1); continue }
    if (parantez > 0) continue
    if (c === '{') {
      const ham = css.slice(bas, i)
      const prelude = ham.trim()
      const ust = yigin[yigin.length - 1]
      const dugum = { tur: prelude.startsWith('@') ? 'at' : 'kural', prelude, cocuklar: [], bildirimler: [], ust, satir: satirNo(bas + Math.max(0, ham.search(/\S/))), dosya }
      ust.cocuklar.push(dugum)
      yigin.push(dugum)
      bas = i + 1
    } else if (c === ';') {
      if (yigin.length > 1) bildirimEkle(yigin[yigin.length - 1], i)
      bas = i + 1
    } else if (c === '}') {
      if (yigin.length > 1) { bildirimEkle(yigin[yigin.length - 1], i); yigin.pop() }
      bas = i + 1
    }
  }
  return kok
}

const atAdi = (d) => d.prelude.match(/^@([\w-]+)/)?.[1]?.toLowerCase() ?? ''

function seciciCoz(d) {
  if (d._seciciler) return d._seciciler
  let ust = d.ust
  while (ust && ust.tur !== 'kok' && ust.tur !== 'kural' && !(ust.tur === 'at' && atAdi(ust) === 'utility')) ust = ust.ust
  const kendi = d.tur === 'at' ? ['.' + d.prelude.replace(/^@utility\s+/, '').trim()] : ustSeviyeBol(d.prelude)
  if (!ust || ust.tur === 'kok') return (d._seciciler = kendi)
  const ustler = seciciCoz(ust)
  const sonuc = []
  for (const u of ustler) for (const k of kendi) sonuc.push(k.includes('&') ? k.replaceAll('&', u) : `${u} ${k}`)
  return (d._seciciler = sonuc)
}

/** Düz kural listesi: her kural için çözülmüş seçiciler, üstteki @media koşulları ve (varsa) @keyframes adı. */
export function kurallariTopla(kok) {
  const liste = []
  const atBildirimleri = []
  const gez = (d, medyalar, kf) => {
    for (const c of d.cocuklar) {
      if (c.tur === 'at') {
        const ad = atAdi(c)
        if (c.bildirimler.length) atBildirimleri.push(...c.bildirimler.map((b) => ({ ...b, dosya: c.dosya, at: ad })))
        if (ad.endsWith('keyframes')) { gez(c, medyalar, c.prelude.replace(/^@[\w-]+\s*/, '').trim()); continue }
        if (ad === 'media') { gez(c, [...medyalar, c.prelude.slice(6).trim().toLowerCase()], kf); continue }
        if (ad === 'utility') liste.push({ d: c, seciciler: seciciCoz(c), medyalar, kf: null, bildirimler: c.bildirimler })
        gez(c, medyalar, kf)
        continue
      }
      if (kf) { liste.push({ d: c, seciciler: [c.prelude], medyalar, kf, bildirimler: c.bildirimler }); continue }
      liste.push({ d: c, seciciler: seciciCoz(c), medyalar, kf: null, bildirimler: c.bildirimler })
      gez(c, medyalar, kf)
    }
  }
  gez(kok, [], null)
  return { kurallar: liste, atBildirimleri }
}

const azaltmaMedyasi = (m) => /prefers-reduced-motion\s*:\s*reduce/.test(m)
const guvenliMedya = (m) => /prefers-reduced-motion\s*:\s*no-preference/.test(m)
const yazdirmaMedyasi = (m) => /(^|[\s,(])print\b/.test(m) && !/not\s+print/.test(m)
const hoverMedyasi = (m) => /\(\s*hover\s*:\s*hover\s*\)/.test(m)

// ───────────────────────── Seçici modeli ─────────────────────────
// Seçicinin öznesi: en sağdaki birleşik seçici (ata koşulları "olabilir" sayılır)
export function ozneBirlesigi(secici) {
  let derinlik = 0
  let bas = 0
  for (let i = 0; i < secici.length; i++) {
    const c = secici[i]
    if (c === '(' || c === '[') derinlik++
    else if (c === ')' || c === ']') derinlik--
    else if (derinlik === 0 && ' >+~'.includes(c)) bas = i + 1
  }
  return secici.slice(bas).trim()
}

const BASIT = /\*|[a-z][\w-]*|\.((?:\\.|[\w-])+)|#((?:\\.|[\w-])+)|\[\s*([\w-]+)\s*(?:([*~^$|]?=)\s*["']?([^"'\]]*)["']?\s*)?\]|(::?)([\w-]+)(?:\(((?:[^()]|\([^()]*\))*)\))?|&/giy

function basitleriAyir(birlesik) {
  const parcalar = []
  BASIT.lastIndex = 0
  while (BASIT.lastIndex < birlesik.length) {
    const bas = BASIT.lastIndex
    const m = BASIT.exec(birlesik)
    if (!m || m.index !== bas) return null
    parcalar.push(m)
  }
  return parcalar
}

/** Birleşik seçiciden öğe modeli: etiket, sınıflar, öznitelikler, sözde-öğe. */
export function modelKur(birlesik) {
  const model = { etiket: null, siniflar: new Set(), oznitelikler: new Map(), sozdeOge: null }
  for (const m of basitleriAyir(birlesik) ?? []) {
    const [t, sinif, , oznitelik, , deger, ikiNokta, ad] = m
    if (sinif !== undefined) model.siniflar.add(sinif.replace(/\\(.)/g, '$1'))
    else if (oznitelik !== undefined) model.oznitelikler.set(oznitelik, deger ?? true)
    else if (ikiNokta === '::') model.sozdeOge = ad.toLowerCase()
    else if (ikiNokta === ':' && ['before', 'after'].includes(ad.toLowerCase())) model.sozdeOge = ad.toLowerCase()
    else if (!ikiNokta && t !== '*' && t !== '&' && /^[a-z]/i.test(t)) model.etiket = t.toLowerCase()
  }
  return model
}

/** Desen birleşik seçicisi, modeldeki öğeyi seçebilir mi? Bilinemeyen durumlar "olabilir" sayılır. */
export function birlesikSecebilir(birlesik, model) {
  const parcalar = basitleriAyir(birlesik)
  if (!parcalar) return true
  let sozde = null
  for (const m of parcalar) {
    const [t, sinif, , oznitelik, islec, deger, ikiNokta, ad, arg] = m
    if (t === '*' || t === '&') continue
    if (sinif !== undefined) { if (!model.siniflar.has(sinif.replace(/\\(.)/g, '$1'))) return false; continue }
    if (oznitelik !== undefined) {
      if (oznitelik === 'class') {
        const s = [...model.siniflar].join(' ')
        const tutar = !islec ? s !== '' : islec === '=' ? s === deger : islec === '~=' ? model.siniflar.has(deger)
          : islec === '*=' ? s.includes(deger) : islec === '^=' ? s.startsWith(deger) : islec === '$=' ? s.endsWith(deger) : true
        if (!tutar) return false
        continue
      }
      if (!model.oznitelikler.has(oznitelik)) return false
      const v = model.oznitelikler.get(oznitelik)
      if (islec === '=' && v !== true && v !== deger) return false
      continue
    }
    if (ikiNokta === '::' || (ikiNokta === ':' && ['before', 'after'].includes(ad.toLowerCase()))) { sozde = ad.toLowerCase(); continue }
    if (ad !== undefined) {
      const a = ad.toLowerCase()
      if (a === 'not' && arg !== undefined) {
        const ic = ustSeviyeBol(arg)
        if (ic.some((p) => p.includes(':') || /[\s>+~]/.test(p))) continue
        if (ic.some((p) => birlesikSecebilir(p, model))) return false
        continue
      }
      if ((a === 'is' || a === 'where' || a === 'matches') && arg !== undefined) {
        if (!ustSeviyeBol(arg).some((p) => birlesikSecebilir(ozneBirlesigi(p), model))) return false
        continue
      }
      continue // :hover, :active, :nth-child(...) … durum sözde-sınıfları: olabilir
    }
    if (model.etiket && t.toLowerCase() !== model.etiket) return false
  }
  return (sozde ?? null) === (model.sozdeOge ?? null)
}

export const secebilir = (secici, model) => birlesikSecebilir(ozneBirlesigi(secici), model)

// ───────────────────────── Değer yardımcıları ─────────────────────────
const msCoz = (t) => {
  const m = String(t).trim().match(/^(-?\d*\.?\d+)(ms|s)$/i)
  if (!m) return null
  return m[2].toLowerCase() === 's' ? parseFloat(m[1]) * 1000 : parseFloat(m[1])
}

export function animasyonlariCoz(deger) {
  if (/^\s*none\s*$/i.test(deger)) return []
  return ustSeviyeBol(deger).map((tek) => {
    const a = { ad: null, sure: null, gecikme: null, sonsuz: false, dolgu: null, ham: tek.trim() }
    for (const t of tek.match(/[\w-]+\((?:[^()]|\([^()]*\))*\)|[^\s]+/g) ?? []) {
      const ms = msCoz(t)
      if (ms !== null) { if (a.sure === null) a.sure = ms; else if (a.gecikme === null) a.gecikme = ms; continue }
      const k = t.toLowerCase()
      if (k === 'infinite') { a.sonsuz = true; continue }
      if (k === 'forwards' || k === 'backwards' || k === 'both') { a.dolgu = k; continue }
      if (/^\d*\.?\d+$/.test(k)) continue
      if (/^(none|ease|ease-in|ease-out|ease-in-out|linear|step-start|step-end|normal|reverse|alternate|alternate-reverse|running|paused|initial|inherit|unset)$/.test(k)) continue
      if (/^(cubic-bezier|steps|linear|var)\(/.test(k)) continue
      if (!a.ad) a.ad = t
    }
    return a
  })
}

const DONUSUM = /^(transform|translate|scale|rotate)$/
// Görünürlük için kimliğe dönen değer (alt çizginin scaleX(0) → scaleX(1) açılması gibi): hareket değil, durum değişimi
const kimlikDonusumu = (d) => /^\s*(none|1|0|0 0|0px|0px 0px|(scale[XYZ]?\(\s*1\s*\)|translate[XYZ]?\(\s*0(px|%)?\s*\)|rotate\(\s*0(deg)?\s*\))(\s+(scale[XYZ]?\(\s*1\s*\)|translate[XYZ]?\(\s*0(px|%)?\s*\)|rotate\(\s*0(deg)?\s*\)))*)\s*$/i.test(d)
const hareketEttirir = (b) => DONUSUM.test(b.ozellik) && !kimlikDonusumu(b.deger)

/** Yukarı kaldırma miktarı (px, pozitif) — translate / transform içinden; yoksa 0. */
function yukariKaldirma(bildirimler) {
  let enFazla = 0
  for (const b of bildirimler) {
    let y = null
    if (b.ozellik === 'translate') {
      const p = b.deger.split(/\s+/)
      y = p.length >= 2 ? p[1] : null
    } else if (b.ozellik === 'transform') {
      const ty = b.deger.match(/translateY\(\s*([^)]+)\)/i) ?? b.deger.match(/translate(?:3d)?\(\s*[^,]+,\s*([^,)]+)/i)
      y = ty ? ty[1] : null
    }
    const m = y && String(y).trim().match(/^-(\d*\.?\d+)px$/)
    if (m) enFazla = Math.max(enFazla, parseFloat(m[1]))
  }
  return enFazla
}

function basmaOlcegi(bildirimler) {
  for (const b of bildirimler) {
    if (b.ozellik === 'scale') { const v = parseFloat(b.deger); if (v > 0 && v < 1) return v }
    if (b.ozellik === 'transform') { const m = b.deger.match(/scale\(\s*(0?\.\d+)\s*\)/i); if (m) return parseFloat(m[1]) }
  }
  return null
}

// ── Renk: hex, rgb(), hsl(), oklch(), adlı birkaç renk; var(--x) çözümü ──
function degiskenCoz(deger, degiskenler, derinlik = 0) {
  if (derinlik > 8) return deger
  return deger.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*(?:\([^()]*\))?[^()]*))?\)/g, (_, ad, yedek) => {
    const v = degiskenler.get(ad) ?? yedek
    return v === undefined ? `var(${ad})` : degiskenCoz(v.trim(), degiskenler, derinlik + 1)
  })
}

const ADLI = { white: [255, 255, 255, 1], black: [0, 0, 0, 1], transparent: [0, 0, 0, 0] }
const alfaCoz = (v) => (v === undefined ? 1 : v.trim().endsWith('%') ? parseFloat(v) / 100 : parseFloat(v))

function oklchRgb(L, C, H) {
  const h = (H * Math.PI) / 180
  const a = C * Math.cos(h)
  const b = C * Math.sin(h)
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  const dogrusal = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
  return dogrusal.map((x) => {
    const g = x <= 0.0031308 ? 12.92 * x : 1.055 * Math.max(0, x) ** (1 / 2.4) - 0.055
    return Math.round(Math.min(1, Math.max(0, g)) * 255)
  })
}

function hslRgb(h, s, l) {
  s /= 100
  l /= 100
  const k = (n) => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  return [f(0), f(8), f(4)].map((x) => Math.round(x * 255))
}

/** Metinden ilk rengi çözer → [r, g, b, a] ya da null. */
export function renkCoz(metin, degiskenler = new Map()) {
  const t = degiskenCoz(String(metin), degiskenler).trim()
  let m = t.match(/#([0-9a-f]{3,8})\b/i)
  if (m) {
    let h = m[1]
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('')
    if (h.length === 6 || h.length === 8) {
      const n = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16))
      return [...n, h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1]
    }
  }
  m = t.match(/rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*(?:[,/]\s*([\d.]+%?))?\s*\)/i)
  if (m) return [+m[1], +m[2], +m[3], alfaCoz(m[4])]
  m = t.match(/hsla?\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%\s*(?:[,/]\s*([\d.]+%?))?\s*\)/i)
  if (m) return [...hslRgb(+m[1], +m[2], +m[3]), alfaCoz(m[4])]
  m = t.match(/oklch\(\s*([\d.]+%?)\s+([\d.]+)\s+([\d.]+)(?:deg)?\s*(?:\/\s*([\d.]+%?))?\s*\)/i)
  if (m) {
    const L = m[1].endsWith('%') ? parseFloat(m[1]) / 100 : parseFloat(m[1])
    return [...oklchRgb(L, +m[2], +m[3]), alfaCoz(m[4])]
  }
  m = t.match(/(?:^|\s)(white|black|transparent)(?:\s|$)/i)
  if (m) return ADLI[m[1].toLowerCase()]
  return null
}

const dogrusal = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }
const parlaklik = ([r, g, b]) => 0.2126 * dogrusal(r) + 0.7152 * dogrusal(g) + 0.0722 * dogrusal(b)
const karistir = ([r, g, b, a], [R, G, B]) => [r * a + R * (1 - a), g * a + G * (1 - a), b * a + B * (1 - a)]
export function kontrast(on, zemin) {
  const z = zemin.length === 4 && zemin[3] < 1 ? karistir(zemin, [255, 255, 255]) : zemin
  const o = karistir(on, z)
  const [x, y] = [parlaklik(o), parlaklik(z)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

// ───────────────────────── Kaynak dosyaları ─────────────────────────
const KAYNAK_UZANTILARI = new Set(['.tsx', '.jsx', '.ts', '.js', '.mjs', '.html', '.vue', '.svelte', '.astro', '.mdx'])
const ATLANAN = new Set(['node_modules', '.next', 'dist', 'build', 'out', '.git', 'coverage', '.turbo', '.vercel', '.worktrees'])

function dosyalariTopla(kok, liste = []) {
  let st
  try { st = statSync(kok) } catch { return liste }
  if (st.isFile()) { if (KAYNAK_UZANTILARI.has(extname(kok))) liste.push(kok); return liste }
  for (const ad of readdirSync(kok)) {
    if (ATLANAN.has(ad)) continue
    dosyalariTopla(join(kok, ad), liste)
  }
  return liste
}

// ───────────────────────── Denetim ─────────────────────────
export function denetle({ cssDosyalari, kaynakKokleri = [], ayar = {}, kokDizin = process.cwd() }) {
  const bulgular = []
  // iz: bulgunun satır numarasından bağımsız parmak izi (temel dosyası bununla eşler; satırlar kayınca bulgu "yeni" sayılmaz)
  const ekle = (duzey, kural, dosya, satir, mesaj, iz = mesaj) => bulgular.push({ duzey, kural, dosya: (relative(kokDizin, dosya) || dosya).replaceAll('\\', '/'), satir, mesaj, iz })
  const durumSiniflari = ayar.durumGostergeleri ?? ['animate-spin']

  const tum = []
  const atBildirimleri = []
  for (const yol of cssDosyalari) {
    const t = kurallariTopla(ayristir(readFileSync(yol, 'utf8'), yol))
    tum.push(...t.kurallar)
    atBildirimleri.push(...t.atBildirimleri)
  }
  const stil = tum.filter((k) => !k.kf)
  const ilkDosya = cssDosyalari[0]

  // Değişkenler: :root / @theme bildirimlerinden (son yazılan kazanır; koyu tema kapsamları hariç)
  const degiskenler = new Map()
  for (const b of atBildirimleri) if (b.ozellik.startsWith('--')) degiskenler.set(b.ozellik, b.deger)
  for (const k of stil) {
    if (!k.seciciler.some((s) => /^(:root|html)\b/.test(s) && !/\.dark|data-theme|\[data-mode/.test(s))) continue
    if (k.medyalar.some((m) => /prefers-color-scheme\s*:\s*dark/.test(m))) continue
    for (const b of k.bildirimler) if (b.ozellik.startsWith('--')) degiskenler.set(b.ozellik, b.deger)
  }

  // ── 1) Dolgu modu: giriş animasyonu bitişte dönüşüm bırakmamalı, gecikmeli olan başlamadan görünmemeli ──
  // Çıkış animasyonu (son karede opacity: 0 / visibility: hidden) gizli kalmak için forwards kullanabilir.
  const cikisAnimasyonu = (ad) => tum.some((k) => k.kf === ad && ustSeviyeBol(k.seciciler[0]).some((s) => /^(to|100%)$/i.test(s.trim())) &&
    k.bildirimler.some((b) => (b.ozellik === 'opacity' && parseFloat(b.deger) === 0) || (b.ozellik === 'visibility' && /hidden/i.test(b.deger))))
  const DOLGU_NEDENI = 'bitişte son kareyi tutar: tutulan translate/scale öğeyi fixed çocukların kapsayıcısı yapar ve sonraki hover/disabled stillerini ezer'
  const animasyonlu = []
  for (const k of stil) {
    const longDolgu = k.bildirimler.find((b) => b.ozellik === 'animation-fill-mode')?.deger?.toLowerCase()
    const longGecikme = msCoz(k.bildirimler.find((b) => b.ozellik === 'animation-delay')?.deger ?? '')
    for (const b of k.bildirimler) {
      if (b.ozellik !== 'animation' && b.ozellik !== 'animation-name') continue
      const anims = b.ozellik === 'animation' ? animasyonlariCoz(b.deger) : /^\s*none\s*$/i.test(b.deger) ? [] : [{ ad: b.deger, sure: null, gecikme: null, sonsuz: false, dolgu: null, ham: b.deger }]
      if (!anims.length) continue
      const azaltmaIci = k.medyalar.some(azaltmaMedyasi)
      const yazdirmaIci = k.medyalar.some(yazdirmaMedyasi)
      if (!azaltmaIci && !yazdirmaIci) animasyonlu.push({ k, b, anims })
      for (const a of anims) {
        if (a.sonsuz || azaltmaIci || yazdirmaIci) continue
        const dolgu = a.dolgu ?? longDolgu ?? null
        const gecikme = a.gecikme ?? longGecikme ?? 0
        if ((dolgu === 'forwards' || dolgu === 'both') && !cikisAnimasyonu(a.ad)) {
          ekle('HATA', 'dolgu', k.d.dosya, b.satir, `"${k.seciciler.join(', ')}" → ${a.ham}: "${dolgu}" ${DOLGU_NEDENI}; giriş animasyonunda "backwards" kullanın`)
        } else if (gecikme > 0 && dolgu !== 'backwards') {
          ekle('HATA', 'dolgu', k.d.dosya, b.satir, `"${k.seciciler.join(', ')}" → ${a.ham}: ${gecikme} ms gecikmeli ama "backwards" yok; öğe gecikme boyunca görünür, sonra kaybolup yeniden belirir`)
        }
      }
    }
  }
  for (const b of atBildirimleri) {
    if (!/^--animate-/.test(b.ozellik)) continue
    for (const a of animasyonlariCoz(b.deger)) {
      if (!a.sonsuz && (a.dolgu === 'forwards' || a.dolgu === 'both') && !cikisAnimasyonu(a.ad)) {
        ekle('HATA', 'dolgu', b.dosya, b.satir, `${b.ozellik}: ${a.ham} — "${a.dolgu}" ${DOLGU_NEDENI}; "backwards" kullanın`)
      }
    }
  }

  // ── 2) Hareket azaltma: süsleyici hareket durur, "işlem sürüyor" göstergeleri DURMAZ ──
  const durduranlar = []
  for (const k of stil) {
    if (!k.medyalar.some(azaltmaMedyasi)) continue
    const durdurur = k.bildirimler.some((b) =>
      (b.ozellik === 'animation' && /^\s*none\b/i.test(b.deger)) ||
      (b.ozellik === 'animation-name' && /^\s*none\s*$/i.test(b.deger)) ||
      (b.ozellik === 'animation-play-state' && /paused/i.test(b.deger)) ||
      (b.ozellik === 'animation-iteration-count' && /^\s*1\s*$/.test(b.deger)) ||
      (b.ozellik === 'animation-duration' && (msCoz(b.deger) ?? 1e9) <= 1),
    )
    if (durdurur) for (const s of k.seciciler) durduranlar.push({ secici: s, k })
  }
  if (!durduranlar.length) {
    ekle('HATA', 'azaltma', ilkDosya, 1, '@media (prefers-reduced-motion: reduce) içinde animasyonu durduran kural yok')
  } else {
    for (const sinif of durumSiniflari) {
      const model = { etiket: null, siniflar: new Set([sinif]), oznitelikler: new Map(), sozdeOge: null }
      const durduran = durduranlar.filter((d) => secebilir(d.secici, model))
      for (const d of durduran) {
        ekle('HATA', 'azaltma', d.k.d.dosya, d.k.d.satir, `hareket azaltmada "${sinif}" (işlem sürüyor göstergesi) duruyor: "${d.secici}". Göstergeyi :not(...) listesine ekleyin`)
      }
    }
    const genel = durduranlar.some((d) => /^\*(:not\([^)]*\))?$/.test(ozneBirlesigi(d.secici)))
    if (!genel) {
      ekle('UYARI', 'azaltma', ilkDosya, durduranlar[0].k.d.satir, 'hareket azaltmada genel bir "*:not(<göstergeler>)" kuralı yok: yardımcı sınıflarla gelen animasyonlar (animate-in, animate-pulse, tw-animate-css) durmaz')
    }
    for (const { k, b, anims } of animasyonlu) {
      if (k.medyalar.some(guvenliMedya)) continue
      if (anims.every((a) => a.ad === 'none')) continue
      for (const s of k.seciciler) {
        const model = modelKur(ozneBirlesigi(s))
        if ([...model.siniflar].some((c) => durumSiniflari.includes(c))) continue
        if (!durduranlar.some((d) => secebilir(d.secici, model))) {
          ekle('HATA', 'azaltma', k.d.dosya, b.satir, `"${s}" animasyonu hareket azaltma tercihinde durmuyor`)
        }
      }
    }
    const hoverDonusum = stil.filter((k) => !k.medyalar.some(azaltmaMedyasi) && !k.medyalar.some(guvenliMedya) && k.seciciler.some((s) => /:hover/.test(ozneBirlesigi(s))) && k.bildirimler.some(hareketEttirir))
    const notr = stil.filter((k) => k.medyalar.some(azaltmaMedyasi) && k.bildirimler.some((b) => DONUSUM.test(b.ozellik) && /^\s*none\s*$/i.test(b.deger)))
    for (const k of hoverDonusum) {
      const kapali = k.seciciler.every((s) => notr.some((n) => n.seciciler.includes(s)))
      if (!kapali) ekle('UYARI', 'azaltma', k.d.dosya, k.d.satir, `hover dönüşümü hareket azaltmada kaldırılmıyor: "${k.seciciler.join(', ')}" (translate/scale/rotate: none)`)
    }
  }

  // ── 3) Yazdırma: hiçbir animasyon/geçiş yok ──
  const yazdirma = stil.filter((k) => k.medyalar.some(yazdirmaMedyasi))
  const herkesi = (k) => k.seciciler.some((s) => s.trim() === '*')
  const yAnim = yazdirma.some((k) => herkesi(k) && k.bildirimler.some((b) => (b.ozellik === 'animation' || b.ozellik === 'animation-name') && /^\s*none\b/i.test(b.deger)))
  const yGecis = yazdirma.some((k) => herkesi(k) && k.bildirimler.some((b) => (b.ozellik === 'transition' && /^\s*none\b/i.test(b.deger)) || (b.ozellik === 'transition-duration' && (msCoz(b.deger) ?? 1e9) <= 1)))
  if (!yAnim) ekle('HATA', 'yazdirma', ilkDosya, 1, '@media print içinde "*, *::before, *::after { animation: none !important }" yok — sunucu PDF\'i (print medyası) yarım animasyonla basılabilir')
  if (!yGecis) ekle('UYARI', 'yazdirma', ilkDosya, 1, '@media print içinde "transition: none !important" yok')

  // ── 4) Hover dönüşümleri yalnız gerçek fareli cihazda ──
  const hoverDisi = stil.filter((k) => !k.medyalar.some(hoverMedyasi) && !k.medyalar.some(azaltmaMedyasi) && k.seciciler.some((s) => /:hover/.test(s)) && k.bildirimler.some(hareketEttirir))
  for (const k of hoverDisi) {
    ekle('HATA', 'hover-cihaz', k.d.dosya, k.d.satir, `"${k.seciciler.join(', ')}" hover dönüşümü @media (hover: hover) and (pointer: fine) dışında: dokunmatikte "yapışkan hover" olur`)
  }

  // ── 5) Yükselen öğenin altında hover süresince görünmez uzantı (kenarda titreme olmasın) ──
  const uzantilar = stil.filter((k) => k.seciciler.some((s) => /:hover\s*::?(after|before)\s*$/.test(s)))
  for (const k of stil.filter((x) => x.medyalar.some(hoverMedyasi))) {
    const kaldirma = yukariKaldirma(k.bildirimler)
    if (!kaldirma) continue
    for (const s of k.seciciler) {
      const ozne = ozneBirlesigi(s)
      if (!/:hover/.test(ozne)) continue // hover ata öğede: taşınan çocuk, imleç ataya bağlı
      const model = modelKur(ozne.replace(/::?(after|before)$/, ''))
      const karsilayan = uzantilar.some((u) => u.seciciler.some((us) => {
        if (!/:hover\s*::?(after|before)\s*$/.test(us)) return false
        const taban = ozneBirlesigi(us).replace(/::?(after|before)$/, '')
        if (!birlesikSecebilir(taban, { ...model, sozdeOge: null })) return false
        const ust = u.bildirimler.find((b) => b.ozellik === 'top')?.deger
        const yuk = parseFloat(u.bildirimler.find((b) => b.ozellik === 'height')?.deger ?? '0')
        return ust === '100%' && yuk >= kaldirma
      }))
      if (!karsilayan) {
        ekle(kaldirma >= 2 ? 'HATA' : 'UYARI', 'hover-bosluk', k.d.dosya, k.d.satir, `"${s}" ${kaldirma}px yükseliyor ama altında "${ozne}::after { top: 100%; height: ≥${kaldirma}px }" uzantısı yok: kenarda titreme`)
      }
    }
  }

  // ── 6) Basılıyken küçülen öğe tıklama alanını korur: ölçek × (1 + 2 × inset) ≥ 1 ──
  // Aynı seçici birden çok kuralda geçebilir: CSS'teki gibi SONRAKİ bildirim kazanır (aynı özgüllük varsayımı).
  const norm = (s) => s.replace(/\s+/g, '')
  const sonDeger = (secici, ozellik) => {
    let deger = null
    for (const r of stil) {
      if (r.medyalar.some(azaltmaMedyasi) || r.medyalar.some(yazdirmaMedyasi)) continue
      if (!r.seciciler.some((x) => norm(x) === norm(secici))) continue
      for (const b of r.bildirimler) if (b.ozellik === ozellik) deger = b.deger
    }
    return deger
  }
  const kontrolEdilen = new Set()
  for (const k of stil.filter((x) => !x.medyalar.some(azaltmaMedyasi) && x.seciciler.some((s) => /:active/.test(ozneBirlesigi(s))))) {
    for (const s of k.seciciler) {
      if (!/:active/.test(ozneBirlesigi(s)) || kontrolEdilen.has(norm(s))) continue
      const olcekDegeri = sonDeger(s, 'scale') ?? sonDeger(s, 'transform')
      const olcek = olcekDegeri && basmaOlcegi([{ ozellik: /scale\(/i.test(olcekDegeri) ? 'transform' : 'scale', deger: olcekDegeri }])
      if (!olcek) continue
      kontrolEdilen.add(norm(s))
      const gereken = ((1 / olcek - 1) / 2) * 100
      const adaylar = [`${s}::after`, `${s}::before`, `${s.replace(/:active/g, '')}::after`, `${s.replace(/:active/g, '')}::before`]
      const tamam = adaylar.some((a) => {
        const inset = sonDeger(a, 'inset')?.match(/^-(\d*\.?\d+)%$/)
        return sonDeger(a, 'content') !== null && sonDeger(a, 'position') === 'absolute' && inset && olcek * (1 + (2 * parseFloat(inset[1])) / 100) >= 1 - 1e-9
      })
      if (!tamam) {
        ekle('HATA', 'basma-alani', k.d.dosya, k.d.satir, `"${s}" basılıyken ${olcek} ölçekleniyor; "${s}::after { content: ''; position: absolute; inset: -${Math.ceil(gereken * 10) / 10}%; }" yok ya da yetersiz — kenara yakın basışta tıklama ebeveyne kaçar`, s)
      }
    }
  }

  // ── 7) Odak halkası: açık ve koyu zeminde ≥ 3:1 ──
  const parantezsiz = (s) => { let x = s; while (/\([^()]*\)/.test(x)) x = x.replace(/\([^()]*\)/g, ''); return x.trim() }
  const genelOdak = stil.find((k) => !k.medyalar.length && k.seciciler.some((s) => /^(\*|:where|:is)?:focus-visible$/.test(parantezsiz(s))))
  let cozulemeyen = null
  const halkaRengi = (k) => {
    for (const b of k.bildirimler) {
      if (b.ozellik === 'outline-color' || b.ozellik === 'outline') {
        const r = renkCoz(b.deger, degiskenler)
        if (r) return { renk: r, satir: b.satir }
        if (/var\(/.test(b.deger)) cozulemeyen ??= { deger: b.deger, dosya: k.d.dosya, satir: b.satir }
      }
    }
    return null
  }
  let genelHalka = genelOdak ? halkaRengi(genelOdak) : null
  if (!genelHalka && ayar.odakHalkasi) {
    const r = renkCoz(ayar.odakHalkasi, degiskenler)
    if (r) genelHalka = { renk: r, satir: 0 }
  }
  if (!genelHalka && cozulemeyen) {
    ekle('UYARI', 'odak', cozulemeyen.dosya, cozulemeyen.satir, `odak halkasının rengi çözülemedi (${cozulemeyen.deger}): değişkeni tanımlayan CSS dosyasını da --css ile verin ya da rengi ayar dosyasında "odakHalkasi" ile verin`)
  } else if (!genelHalka) {
    ekle('UYARI', 'odak', ilkDosya, 1, 'CSS\'te renkli bir ":focus-visible" halkası bulunamadı; halka bileşen sınıflarındaysa (ör. focus-visible:ring-ring/50) rengini ayar dosyasında "odakHalkasi" ile verin')
  } else {
    const zeminler = [...(ayar.acikZeminler ?? ['#FFFFFF'])]
    if (!ayar.acikZeminler && degiskenler.has('--background')) zeminler.push(degiskenler.get('--background'))
    const olculen = new Set()
    for (const z of zeminler) {
      const zr = renkCoz(z, degiskenler)
      if (!zr || olculen.has(zr.join())) continue
      olculen.add(zr.join())
      const o = kontrast(genelHalka.renk, zr)
      if (o < 3) ekle('HATA', 'odak', genelOdak?.d.dosya ?? ilkDosya, genelHalka.satir || genelOdak?.d.satir || 1, `odak halkası açık zeminde ${z}: ${o.toFixed(2)}:1 (en az 3:1)`)
    }
    for (const y of ayar.koyuYuzeyler ?? []) {
      const kural = stil.find((k) => k.seciciler.some((s) => s.replace(/\s+/g, ' ').trim() === y.secici.replace(/\s+/g, ' ').trim()))
      const yuzeyRengi = y.halka ? renkCoz(y.halka, degiskenler) : null
      if (y.halka && !yuzeyRengi) ekle('UYARI', 'odak', ilkDosya, 1, `koyu yüzeyin "halka" rengi çözülemedi (${y.halka}); düz renk verin`)
      const halka = (kural && halkaRengi(kural)) ?? (yuzeyRengi ? { renk: yuzeyRengi, satir: 0 } : null) ?? genelHalka
      for (const z of y.zeminler ?? []) {
        const zr = renkCoz(z, degiskenler)
        if (!zr) continue
        const o = kontrast(halka.renk, zr)
        if (o < 3) ekle('HATA', 'odak', kural?.d.dosya ?? ilkDosya, kural?.d.satir ?? 1, `odak halkası koyu yüzeyde (${y.secici}, ${z}): ${o.toFixed(2)}:1 (en az 3:1)${kural || yuzeyRengi ? '' : ' — bu yüzey için ayrı açık renkli halka kuralı yok (halka token\'daysa ayarda "halka" verin)'}`)
      }
    }
    if (!ayar.koyuYuzeyler) {
      const koyu = ['--sidebar', '--sidebar-background'].map((d) => degiskenler.get(d)).map((v) => v && renkCoz(v, degiskenler)).find((r) => r && parlaklik(r) < 0.15)
      if (koyu) ekle('UYARI', 'odak', ilkDosya, 1, 'koyu kenar çubuğu zemini var (--sidebar); odak halkasını orada da ölçmek için ayar dosyasına "koyuYuzeyler" ekleyin')
    }
  }

  // ── 8) Türkçe büyük harf: text-transform ile değil, metnin kendisiyle ──
  for (const k of stil) {
    for (const b of k.bildirimler) {
      if (b.ozellik === 'text-transform' && /uppercase/i.test(b.deger)) {
        ekle('HATA', 'buyuk-harf', k.d.dosya, b.satir, `"${k.seciciler.join(', ')}" text-transform: uppercase — Türkçe metni doğrudan büyük harfle yazın ya da toLocaleUpperCase('tr-TR') kullanın (html2canvas "i"yi "I" yapar)`)
      }
      if (b.ozellik === '@apply' && /(^|\s)uppercase(\s|$)/.test(b.deger)) {
        ekle('HATA', 'buyuk-harf', k.d.dosya, b.satir, `"${k.seciciler.join(', ')}" @apply uppercase — Türkçe metni doğrudan büyük harfle yazın ya da toLocaleUpperCase('tr-TR') kullanın (html2canvas "i"yi "I" yapar)`)
      }
    }
  }

  // ── 9) Sayfa işareti, altındaki en uzun animasyondan uzun olmalı ──
  if (ayar.sayfaIsareti?.secici) {
    let enUzun = 0
    let bulundu = 0
    for (const k of stil) {
      if (!k.seciciler.some((s) => s.includes(ayar.sayfaIsareti.secici))) continue
      if (k.medyalar.some(azaltmaMedyasi) || k.medyalar.some(yazdirmaMedyasi)) continue
      bulundu++
      let sure = 0
      let gecikme = 0
      for (const b of k.bildirimler) {
        if (b.ozellik === 'animation') for (const a of animasyonlariCoz(b.deger)) { sure = Math.max(sure, a.sure ?? 0); gecikme = Math.max(gecikme, a.gecikme ?? 0) }
        if (b.ozellik === 'animation-duration') sure = Math.max(sure, msCoz(b.deger) ?? 0)
        if (b.ozellik === 'animation-delay') gecikme = Math.max(gecikme, msCoz(b.deger) ?? 0)
      }
      enUzun = Math.max(enUzun, sure + gecikme)
    }
    if (!bulundu) ekle('HATA', 'sayfa-isareti', ilkDosya, 1, `"${ayar.sayfaIsareti.secici}" ile başlayan kural bulunamadı`)
    else if (!(ayar.sayfaIsareti.sureMs > enUzun)) ekle('HATA', 'sayfa-isareti', ilkDosya, 1, `işaret süresi ${ayar.sayfaIsareti.sureMs} ms ≤ altındaki en uzun animasyon ${enUzun} ms (gecikme dahil)`)
  }

  // ── 10) Yalnız transform/opacity canlandırılır ──
  const bildirilenKare = new Set()
  for (const k of tum.filter((x) => x.kf)) {
    for (const b of k.bildirimler) {
      if (/^(width|height|top|left|right|bottom|margin.*|padding.*|background-position|inset)$/.test(b.ozellik) && !bildirilenKare.has(`${k.kf}|${b.ozellik}`)) {
        bildirilenKare.add(`${k.kf}|${b.ozellik}`)
        ekle('UYARI', 'ozellik', k.d.dosya, b.satir, `@keyframes ${k.kf} "${b.ozellik}" canlandırıyor (her karede yerleşim/boyama); transform/opacity kullanın`)
      }
    }
  }
  for (const k of stil) {
    for (const b of k.bildirimler) {
      const ozellikler = b.ozellik === 'transition' ? ustSeviyeBol(b.deger).map((p) => p.split(/\s+/)[0]) : b.ozellik === 'transition-property' ? ustSeviyeBol(b.deger) : []
      const kotu = ozellikler.filter((o) => /^(width|height|top|left|right|bottom|margin.*|padding.*|inset)$/.test(o))
      if (kotu.length) ekle('UYARI', 'ozellik', k.d.dosya, b.satir, `"${k.seciciler.join(', ')}" geçişte ${kotu.join(', ')} canlandırıyor; transform/opacity kullanın`)
    }
  }

  // ── 11) Bileşen kaynakları: Türkçe büyük harf, durum göstergeleri, Tailwind 3 hover ──
  if (kaynakKokleri.length) {
    const izinli = new Set((ayar.buyukHarfIzinli ?? []).map((p) => resolve(kokDizin, p)))
    const dosyalar = kaynakKokleri.flatMap((k) => dosyalariTopla(resolve(kokDizin, k)))
    let tw3 = false
    try {
      const paket = JSON.parse(readFileSync(join(kokDizin, 'package.json'), 'utf8'))
      const surum = paket.dependencies?.tailwindcss ?? paket.devDependencies?.tailwindcss ?? ''
      tw3 = /^[\^~]?3\./.test(surum)
    } catch {}
    let hoverDestekli = false
    if (tw3) {
      for (const ad of ['tailwind.config.js', 'tailwind.config.ts', 'tailwind.config.cjs', 'tailwind.config.mjs']) {
        const yol = join(kokDizin, ad)
        if (existsSync(yol) && /hoverOnlyWhenSupported\s*:\s*true/.test(readFileSync(yol, 'utf8'))) hoverDestekli = true
      }
    }
    const tw3Hover = []
    for (const yol of dosyalar) {
      const satirlar = readFileSync(yol, 'utf8').split(/\r?\n/)
      const buyukHarfSerbest = izinli.has(resolve(yol))
      satirlar.forEach((satir, i) => {
        const s = satir.trim()
        if (s.startsWith('//') || s.startsWith('*') || s.startsWith('/*')) return
        if (!buyukHarfSerbest && /(^|[\s"'`{:])uppercase(?=[\s"'`}]|$)/.test(satir)) {
          ekle('HATA', 'buyuk-harf', yol, i + 1, '"uppercase" sınıfı — Türkçe metni doğrudan büyük harfle yazın ya da toLocaleUpperCase(\'tr-TR\') kullanın', s)
        }
        if (/motion-safe:animate-spin/.test(satir) || (/\banimate-spin\b/.test(satir) && /motion-reduce:(animate-none|hidden)/.test(satir))) {
          ekle('HATA', 'azaltma', yol, i + 1, 'yükleniyor simgesi hareket azaltmada duruyor (motion-safe:animate-spin / motion-reduce:animate-none); düz "animate-spin" kullanın', s)
        }
        if (tw3 && !hoverDestekli && /(^|[\s"'`])hover:-?(translate|scale|rotate)/.test(satir)) tw3Hover.push(`${relative(kokDizin, yol)}:${i + 1}`)
      })
    }
    if (tw3Hover.length) {
      ekle('UYARI', 'hover-cihaz', join(kokDizin, 'tailwind.config.js'), 1, `Tailwind 3'te "hover:" dokunmatikte de çalışır; ${tw3Hover.length} yerde hover dönüşümü var (${tw3Hover.slice(0, 3).join(', ')}${tw3Hover.length > 3 ? ', …' : ''}). tailwind.config'e future: { hoverOnlyWhenSupported: true } ekleyin`)
    }
  }

  return bulgular
}

// ───────────────────────── Komut satırı ─────────────────────────
const anaModul = process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()
if (anaModul) {
  const argv = process.argv.slice(2)
  const coklu = (ad) => argv.flatMap((a, i) => (a === `--${ad}` && argv[i + 1] ? [argv[i + 1]] : []))
  const tek = (ad) => coklu(ad)[0]
  const cssDosyalari = coklu('css').map((p) => resolve(p))
  if (!cssDosyalari.length) {
    console.error('kullanım: node hareket-denetimi.mjs --css <globals.css> [--css …] [--kaynak src] [--ayar hareket-denetimi.json] [--json]')
    process.exit(2)
  }
  for (const yol of cssDosyalari) if (!existsSync(yol)) { console.error(`CSS dosyası yok: ${yol}`); process.exit(2) }
  const ayarYolu = tek('ayar')
  const ayar = ayarYolu ? JSON.parse(readFileSync(resolve(ayarYolu), 'utf8')) : {}
  const kokDizin = resolve(tek('kok') ?? process.cwd())
  const tumBulgular = denetle({ cssDosyalari, kaynakKokleri: coklu('kaynak'), ayar, kokDizin })
  const anahtar = (b) => `${b.kural}|${b.dosya}|${b.iz}`

  // Temel (baseline): eski projede bugünkü bulgular kaydedilir, sonraki çalıştırmalar yalnız YENİ bulguda başarısız olur.
  const temelYaz = tek('temel-yaz')
  if (temelYaz) {
    writeFileSync(resolve(temelYaz), JSON.stringify(tumBulgular.map(anahtar).sort(), null, 2) + '\n')
    console.log(`temel yazıldı: ${tumBulgular.length} bulgu → ${temelYaz} (yalnız bunlardan sonra eklenenler hata verir; temeli küçültmek için düzeltip yeniden yazın)`)
    process.exit(0)
  }
  let bulgular = tumBulgular
  let bastirilan = 0
  const temelYolu = tek('temel')
  if (temelYolu) {
    if (!existsSync(resolve(temelYolu))) { console.error(`temel dosyası yok: ${temelYolu} (önce --temel-yaz ile üretin)`); process.exit(2) }
    const kalan = new Map()
    for (const a of JSON.parse(readFileSync(resolve(temelYolu), 'utf8'))) kalan.set(a, (kalan.get(a) ?? 0) + 1)
    bulgular = tumBulgular.filter((b) => {
      const n = kalan.get(anahtar(b)) ?? 0
      if (n > 0) { kalan.set(anahtar(b), n - 1); bastirilan++; return false }
      return true
    })
  }

  if (argv.includes('--json')) {
    console.log(JSON.stringify(bulgular, null, 2))
  } else {
    const hata = bulgular.filter((b) => b.duzey === 'HATA').length
    const uyari = bulgular.length - hata
    for (const b of bulgular.sort((a, c) => (a.duzey === c.duzey ? 0 : a.duzey === 'HATA' ? -1 : 1))) {
      console.log(`${b.duzey.padEnd(5)} [${b.kural}] ${b.dosya}:${b.satir}  ${b.mesaj}`)
    }
    console.log(`\nhareket-denetimi: ${hata} HATA, ${uyari} UYARI${temelYolu ? ` (temelde kayıtlı ${bastirilan} eski bulgu gösterilmedi)` : ''}`)
  }
  process.exit(bulgular.some((b) => b.duzey === 'HATA') ? 1 : 0)
}
