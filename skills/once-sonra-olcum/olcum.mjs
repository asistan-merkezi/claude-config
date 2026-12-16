#!/usr/bin/env node
// Önce/sonra gezinme hızı ölçümü: production build'e karşı gerçek tarayıcıyla (playwright-core + sistem Chrome/Edge).
// Yalnız sayfa açar ve bağlantı tıklar; form göndermez, veri yazmaz. Kurallar: once-sonra-olcum skill'i.
//
// PC'DE, ayrı bir araç klasöründe (projeye paket eklenmez): C:\olcum\arac> npm init -y; npm i -D playwright-core
// (tarayıcı indirmez, sistem Chrome/Edge kullanılır; olcum.json da bu klasörde durur):
//   node olcum.mjs calistir --ayar olcum.json --cikti t0.json [--taban http://127.0.0.1:3100] [--etiket T0] [--kok C:\olcum\t0 | --commit sha]
//        [--gecikme 0] [--tur 3]   (rapordaki iddia için --tur 10: güven alt sınırı en az 8 örnekle hesaplanır)
//   node olcum.mjs karsilastir t0.json t1.json [--md rapor.md] [--hedef 70]
//   node olcum.mjs rtt https://<alan>/api/saglik [--adet 15]    gecikme profilini seçmek için (canlıya yalnız ~16 hafif GET)
//   node olcum.mjs pdf-indir --yol /teklif/12/yazdir --dugme "text=PDF İndir" --cikti t0.pdf [--taban …] [--ayar olcum.json] [--bekle 0]
//        uygulamanın KENDİ PDF düğmesine basar, inen dosyayı kaydeder (oturum ayar dosyasındaki "oturum"dan)
//   node olcum.mjs gorsel-karsilastir t0.pdf t1.pdf [--esik 24]   (ya da iki .png/.jpg) piksel farkı; fark varsa çıkış 1
//   node olcum.mjs ekran --yol /sayfa --cikti t0.png [--yazdir] [--tam] [--bekle 0]   karşılaştırma için ekran görüntüsü
//
// Ortam: OLCUM_HOVER_MS (150: imlecin bağlantı üstünde bekleyişi), OLCUM_OKUMA_MS (2000: sayfa hazır olduktan sonra bir sonraki
// tıklamaya kadar; ağın sakinleşmesi BEKLENMEZ), OLCUM_KANAL (chrome | msedge), OLCUM_GORUNUR=1 (pencereyi göster).
// Oturum kimlik bilgileri ayar dosyasına YAZILMAZ: ayar yalnız ortam değişkeninin ADINI taşır.
//
// Metrikler (bağlantıya basma anından itibaren, ms):
//   commit  adres yeni rotaya geçti (tam sayfa yüklemede: yeni belgenin ilk baytı)
//   icerik  hazır ölçütü sağlandı: kapta iskelet yok, rotanın başlığı/seçicisi var, istenen görseller çözülmüş
//   gorsel  içerik boyandı (rAF + sonraki görev) ve kararliMs boyunca geri gitmedi — ANA METRİK
//   istek/bayt  bu aralıkta başlayan istekler (ön yükleme ayrı sayılır), uzunGorev/tbt  ana iş parçacığı blokajı
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, resolve, extname } from 'node:path'
import http from 'node:http'
import { execSync } from 'node:child_process'
import { performance } from 'node:perf_hooks'

const argv = process.argv.slice(2)
const komut = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'yardim'
const secenek = (ad, varsayilan) => {
  const i = argv.indexOf(`--${ad}`)
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : varsayilan
}
const bayrak = (ad) => argv.includes(`--${ad}`)
const sayiEnv = (ad, varsayilan) => (process.env[ad] ? Number(process.env[ad]) : varsayilan)
const epoch = () => performance.timeOrigin + performance.now()
const KARE_MS = 1000 / 60

const ortanca = (dizi) => {
  const d = dizi.filter((x) => Number.isFinite(x)).sort((a, b) => a - b)
  if (!d.length) return null
  const o = Math.floor(d.length / 2)
  return d.length % 2 ? d[o] : (d[o - 1] + d[o]) / 2
}
const yuzdelik = (dizi, p) => {
  const d = dizi.filter((x) => Number.isFinite(x)).sort((a, b) => a - b)
  return d.length ? d[Math.min(d.length - 1, Math.floor((p / 100) * d.length))] : null
}
const yuvarla = (x) => (x == null ? null : Math.round(x))

function playwrightYukle() {
  try {
    return createRequire(join(process.cwd(), 'package.json'))('playwright-core')
  } catch {
    throw new Error('playwright-core bulunamadı: aracı kurulu olduğu klasörde çalıştırın → C:\\olcum\\arac> npm init -y; npm i -D playwright-core (projeye paket eklenmez; sistem Chrome/Edge kullanılır)')
  }
}

// ── Sayfaya enjekte edilen ölçüm katmanı (her belgede, sayfa betiklerinden önce). Zamanlar epoch ms: belge değişse de kıyaslanabilir ──
function olcumKatmani() {
  const simdi = () => performance.timeOrigin + performance.now()
  const B = (window.__olcum = { basma: null, adresler: [], uzunGorevler: [] })
  document.addEventListener('pointerdown', () => { B.basma = simdi() }, true)
  for (const m of ['pushState', 'replaceState']) {
    const asil = history[m]
    history[m] = function (...a) {
      const r = asil.apply(this, a)
      B.adresler.push({ t: simdi(), yol: location.pathname })
      return r
    }
  }
  addEventListener('popstate', () => B.adresler.push({ t: simdi(), yol: location.pathname }))
  try {
    new PerformanceObserver((liste) => {
      for (const e of liste.getEntries()) B.uzunGorevler.push({ s: performance.timeOrigin + e.startTime, d: e.duration })
    }).observe({ type: 'longtask', buffered: true })
  } catch {}
}

// ── Hedef sayfa hazır mı? (sayfa içinde çalışır; kendi kendine yeterli olmalı) ──
function hazirBekle({ rota, hazir, zamanAsimi, kararliMs, basmaYedek, tazeSinir }) {
  const simdi = () => performance.timeOrigin + performance.now()
  const B = window.__olcum
  // Yalnız GÖRÜNEN öğeler sayılır: Next 16 (cacheComponents / Activity) önceki sayfayı DOM'da gizli tutabilir; gizli eski
  // başlık "hazır", gizli eski iskelet "hâlâ yükleniyor" sanılmasın.
  const gorunur = (e) => (e.checkVisibility ? e.checkVisibility() : e.getClientRects().length > 0)
  const varMi = (kok, secici) => [...kok.querySelectorAll(secici)].some(gorunur)
  const hazirMi = () => {
    if (location.pathname !== rota.yol) return false
    const kap = [...document.querySelectorAll(hazir.kap || 'main')].find(gorunur)
    if (!kap) return false
    if (hazir.iskelet && varMi(kap, hazir.iskelet)) return false
    if (rota.yokSecici && varMi(kap, rota.yokSecici)) return false
    if (rota.baslik && ![...kap.querySelectorAll(hazir.baslikSecici || 'h1')].some((h) => gorunur(h) && h.textContent.trim() === rota.baslik)) return false
    if (rota.secici && !varMi(kap, rota.secici)) return false
    if (!rota.gorseller) return true
    const resimler = [...kap.querySelectorAll('img')].filter(gorunur)
    if (!resimler.length) return rota.bosMetin ? new RegExp(rota.bosMetin, 'i').test(kap.textContent) : false
    const gorunen = resimler
      .filter((i) => { const r = i.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.top < innerHeight })
      .slice(0, rota.gorseller)
    return gorunen.length > 0 && gorunen.every((i) => i.complete && i.naturalWidth > 0)
  }
  return new Promise((coz) => {
    const bitis = simdi() + zamanAsimi
    let icerikAt = null
    let boyaAt = null
    let gozlemci = null
    const kontrol = () => {
      const t = simdi()
      if (hazirMi()) {
        if (icerikAt == null) {
          icerikAt = t
          boyaAt = null
          const buTur = icerikAt
          // rAF boyamadan hemen önce çalışır; içinde kuyruğa atılan görev o karenin boyaması bitince çalışır = "ekrana çizildi"
          requestAnimationFrame(() => {
            const kanal = new MessageChannel()
            kanal.port1.onmessage = () => { if (icerikAt === buTur) boyaAt = simdi() }
            kanal.port2.postMessage(0)
          })
        }
        if (boyaAt != null && t - icerikAt >= kararliMs) {
          gozlemci?.disconnect()
          // Basma anı bu tıklamaya ait olmalı: değerlendirme başlamadan önceki Node saatinden (epoch) yeni. Sıfırlama yapılmaz:
          // evaluate sayfaya pointerdown'dan SONRA ulaşabilir ve taze değeri silerdi.
          const tazeBasma = B && B.basma && B.basma >= tazeSinir - 5 ? B.basma : null
          const basma = tazeBasma || basmaYedek
          if (!basma) return coz({ ok: false, neden: 'basma anı yakalanamadı' })
          const yeniBelge = !tazeBasma
          const nav = performance.getEntriesByType('navigation')[0]
          const commitAt = yeniBelge
            ? performance.timeOrigin + (nav?.responseStart || 0)
            : (B?.adresler.find((u) => u.yol === rota.yol && u.t >= basma)?.t ?? null)
          const uzun = (B?.uzunGorevler ?? []).filter((g) => g.s + g.d >= basma && g.s <= boyaAt)
          return coz({
            ok: true,
            tamYukleme: yeniBelge,
            commit: commitAt == null ? null : commitAt - basma,
            icerik: icerikAt - basma,
            gorsel: boyaAt - basma,
            uzunGorev: uzun.length,
            tbt: uzun.reduce((s, g) => s + Math.max(0, g.d - 50), 0),
          })
        }
      } else {
        icerikAt = null // içerik geri gitti (yeniden yükleniyor): kararlı an yeniden aranır
        boyaAt = null
      }
      if (t > bitis) {
        gozlemci?.disconnect()
        return coz({ ok: false, neden: `zaman aşımı (${location.pathname})` })
      }
      requestAnimationFrame(kontrol)
    }
    gozlemci = new MutationObserver(() => { if (icerikAt == null && hazirMi()) kontrol() })
    gozlemci.observe(document, { subtree: true, childList: true, attributes: true, characterData: true })
    kontrol()
  })
}

// ── Oturum ──
async function oturumHazirla(context, taban, oturum) {
  const tur = oturum?.tur ?? 'yok'
  if (tur === 'yok') return 'yok'
  const ortam = (ad) => {
    const v = process.env[ad]
    if (!v) throw new Error(`ortam değişkeni boş: ${ad} (ayar dosyası değeri değil ADI taşır)`)
    return v
  }
  if (tur === 'cerez') {
    await context.addCookies([{ name: oturum.ad, value: ortam(oturum.deger), url: taban }])
    return 'cerez'
  }
  if (tur === 'form') {
    const p = await context.newPage()
    await p.goto(taban + oturum.yol, { waitUntil: 'domcontentloaded' })
    for (const [secici, degisken] of Object.entries(oturum.alanlar)) await p.fill(secici, ortam(degisken))
    await Promise.all([
      p.waitForURL((u) => !u.pathname.startsWith(oturum.yol), { timeout: 30000 }),
      p.click(oturum.gonder ?? 'button[type="submit"]'),
    ])
    await p.close()
    return 'form'
  }
  throw new Error(`bilinmeyen oturum türü: ${tur} (yok | cerez | form)`)
}

// ── Ağ izleme (bağlam düzeyinde, Node saatiyle) ──
function agIzleyici(context) {
  const kayitlar = []
  const boyutlar = new Set()
  const tur = (req) => {
    const url = req.url()
    const h = req.headers()
    if (h['next-router-prefetch'] || h['purpose'] === 'prefetch' || h['sec-purpose']?.includes('prefetch')) return 'onYukleme'
    if (h.rsc === '1' || url.includes('_rsc=')) return 'rsc'
    const rt = req.resourceType()
    if (rt === 'document') return 'belge'
    if (rt === 'image') return 'gorsel'
    if ((rt === 'fetch' || rt === 'xhr') && new URL(url).pathname.startsWith('/api/')) return 'api'
    return 'diger'
  }
  context.on('request', (req) => {
    const k = { t: performance.now(), tur: tur(req), sw: !!req.serviceWorker(), bayt: 0 }
    kayitlar.push(k)
    req.__olcumKaydi = k
  })
  context.on('requestfinished', (req) => {
    const k = req.__olcumKaydi
    if (!k) return
    const is = req
      .sizes()
      .then((s) => { k.bayt = (s.responseBodySize || 0) + (s.responseHeadersSize || 0) })
      .catch(() => {})
      .finally(() => boyutlar.delete(is))
    boyutlar.add(is)
  })
  const ozetle = (secili) => {
    const sayim = { rsc: 0, onYukleme: 0, api: 0, belge: 0, gorsel: 0, diger: 0 }
    const baytTur = { rsc: 0, onYukleme: 0, api: 0, belge: 0, gorsel: 0, diger: 0 }
    for (const k of secili) { sayim[k.tur]++; baytTur[k.tur] += k.bayt }
    return { istek: secili.length, sayim, bayt: secili.reduce((t, k) => t + k.bayt, 0), baytTur }
  }
  return {
    // gezinmenin beklediği trafik: arka plan ön yüklemeleri ayrıca sayılır, toplama katılmaz
    aralik(bas, son) {
      const o = ozetle(kayitlar.filter((k) => !k.sw && k.t >= bas && k.t <= son))
      return { ...o, istek: o.istek - o.sayim.onYukleme, bayt: o.bayt - o.baytTur.onYukleme }
    },
    toplam: (bas) => ozetle(kayitlar.filter((k) => !k.sw && k.t >= bas)),
    async boyutlarHazir(enFazlaMs = 5000) {
      await Promise.race([Promise.allSettled([...boyutlar]), new Promise((r) => setTimeout(r, enFazlaMs))])
    },
  }
}

// ── Ağ profili: sunucunun önünde her isteği sabit süre geciktiren vekil (yalnız ölçüm içindir) ──
// Uygulama isteği vekilsiz gelmiş gibi görür: Host, Origin ve Referer sunucunun kendi adresine çevrilir, mutlak
// yönlendirmeler (Location) vekile geri çevrilir. Böylece kimlik doğrulamanın köken denetimi (ör. Better Auth
// "Invalid origin") ölçülen koda dokunmadan geçer. Vekil aynı ana makine adını kullanır: çerezler bağlantı noktasına bakmaz.
function gecikmeVekiliBaslat(hedef, gecikmeMs) {
  const h = new URL(hedef)
  const ajan = new http.Agent({ keepAlive: true, maxSockets: 64 })
  let vekilKoken = ''
  const sunucu = http.createServer((istek, yanit) => {
    setTimeout(() => {
      const basliklar = { ...istek.headers, host: h.host }
      if (basliklar.origin === vekilKoken) basliklar.origin = h.origin
      if (basliklar.referer?.startsWith(vekilKoken + '/')) basliklar.referer = h.origin + basliklar.referer.slice(vekilKoken.length)
      const ust = http.request(
        { host: h.hostname.replace(/^\[|\]$/g, ''), port: h.port, method: istek.method, path: istek.url, headers: basliklar, agent: ajan },
        (y) => {
          const yb = { ...y.headers }
          if (typeof yb.location === 'string' && (yb.location === h.origin || yb.location.startsWith(h.origin + '/'))) {
            yb.location = vekilKoken + yb.location.slice(h.origin.length)
          }
          yanit.writeHead(y.statusCode ?? 502, yb)
          y.pipe(yanit)
        },
      )
      ust.on('error', () => { if (!yanit.headersSent) yanit.writeHead(502); yanit.end() })
      yanit.on('close', () => { if (!yanit.writableFinished) ust.destroy() })
      istek.pipe(ust)
    }, gecikmeMs)
  })
  return new Promise((coz) => {
    sunucu.listen(0, '127.0.0.1', () => {
      vekilKoken = `http://127.0.0.1:${sunucu.address().port}`
      coz({ url: vekilKoken, kapat: () => sunucu.close() })
    })
  })
}

function ayarOku() {
  const yol = secenek('ayar', 'olcum.json')
  if (!existsSync(resolve(yol))) throw new Error(`ayar dosyası yok: ${yol}`)
  const ayar = JSON.parse(readFileSync(resolve(yol), 'utf8'))
  const { rotalar, zincir, baslangic } = ayar
  if (!rotalar?.[baslangic]) throw new Error(`"baslangic" (${baslangic}) rotalar içinde yok`)
  if (!Array.isArray(zincir) || !zincir.length) throw new Error('"zincir" boş')
  for (const [hedef, yer] of zincir) {
    if (!rotalar[hedef]) throw new Error(`zincirdeki rota tanımsız: ${hedef}`)
    if (!ayar.baglanti?.[yer]) throw new Error(`"baglanti" içinde "${yer}" seçicisi yok`)
  }
  if (zincir[zincir.length - 1][0] !== baslangic) {
    throw new Error(`zincir başlangıca (${baslangic}) dönmeli: sıcak turlar aynı geçişleri tekrar ölçsün`)
  }
  return ayar
}

// --yol değeri: Git Bash "/sayfa"yı "C:/Program Files/Git/sayfa"ya çevirir (MSYS yol dönüşümü)
function yolSecenegi() {
  const deger = secenek('yol', null)
  if (deger && /^[A-Za-z]:[\\/]/.test(deger)) {
    throw new Error(`--yol bir dosya yoluna dönüşmüş (${deger}): Git Bash'te MSYS_NO_PATHCONV=1 ile çalıştırın ya da PowerShell kullanın`)
  }
  if (deger && !deger.startsWith('/')) throw new Error(`--yol "/" ile başlamalı: ${deger}`)
  return deger
}

function yerelTabanIste(taban) {
  const host = new URL(taban).hostname
  if (!['localhost', '127.0.0.1', '::1'].includes(host) && !bayrak('uzak-onay')) {
    throw new Error(
      `ölçüm yalnız PC'deki yerel production sunucusunda yapılır (taban: ${taban}). Canlı sunucu diğer projelerle CPU paylaşır ve gerçek ` +
        'veri taşır; canlıyı yalnız "rtt" ile yoklayın. Ayrı bir deneme VM\'i ise --uzak-onay ekleyin.',
    )
  }
}

async function calistir() {
  const ayar = ayarOku()
  const asilTaban = String(secenek('taban', ayar.taban ?? 'http://127.0.0.1:3100')).replace(/\/$/, '')
  yerelTabanIste(asilTaban)
  const gecikmeMs = Number(secenek('gecikme', 0))
  const vekil = gecikmeMs > 0 ? await gecikmeVekiliBaslat(asilTaban, gecikmeMs) : null
  const taban = vekil ? vekil.url : asilTaban
  const tabanKoken = new URL(taban).origin
  const cikti = secenek('cikti', null)
  const etiket = secenek('etiket', '')
  const sicakTur = Number(secenek('tur', 3))
  const hoverMs = sayiEnv('OLCUM_HOVER_MS', 150)
  const okumaMs = sayiEnv('OLCUM_OKUMA_MS', 2000)
  const kararliMs = ayar.kararliMs ?? 400
  const kanal = process.env.OLCUM_KANAL ?? 'chrome'
  const hazir = { kap: 'main', baslikSecici: 'h1', iskelet: '[aria-busy="true"], [data-iskelet]', ...(ayar.hazir ?? {}) }
  const gorunum = ayar.gorunum ?? { width: 1440, height: 900 }
  let commit = null
  // Ölçülen kodun commit'i: sunucunun çalıştığı ağaçtan alınır (--kok C:\olcum\t0) ya da açıkça verilir (--commit abc123).
  // Komutun çalıştırıldığı klasörün HEAD'i KULLANILMAZ: T0 ve T1 aynı kökten ölçülünce ikisine aynı commit yazılırdı.
  commit = secenek('commit', null)
  const kok = secenek('kok', null)
  if (!commit && kok) {
    try { commit = execSync('git rev-parse --short HEAD', { cwd: kok, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() } catch {}
  }
  if (!commit) console.log('Not: ölçülen commit bilinmiyor (--kok <sunucunun-ağacı> ya da --commit <sha> verin); rapora elle yazılmalı')

  const { chromium } = playwrightYukle()
  const tarayici = await chromium.launch({ channel: kanal, headless: process.env.OLCUM_GORUNUR !== '1' })
  try {
    // Sunucu ısınması (ölçülmez): her rota bir kez tam yüklenir — ilk istekte modül derleme/yükleme ölçüme karışmasın
    {
      const c = await tarayici.newContext({ viewport: gorunum })
      await oturumHazirla(c, taban, ayar.oturum)
      const p = await c.newPage()
      for (const r of Object.values(ayar.rotalar)) await p.goto(taban + r.yol, { waitUntil: 'load', timeout: 60000 }).catch(() => {})
      await c.close()
    }

    const context = await tarayici.newContext({ viewport: gorunum, serviceWorkers: ayar.serviceWorker === false ? 'block' : 'allow' })
    const oturum = await oturumHazirla(context, taban, ayar.oturum)
    await context.addInitScript(olcumKatmani)
    const ag = agIzleyici(context)
    const page = await context.newPage()
    const ilk = ayar.rotalar[ayar.baslangic]
    await page.goto(taban + ilk.yol, { waitUntil: 'load', timeout: 60000 })
    const [ilkHedef, ilkYer] = ayar.zincir[0]
    await page.waitForSelector(ayar.baglanti[ilkYer].replaceAll('{yol}', ayar.rotalar[ilkHedef].yol), { timeout: 30000 })

    const gecisler = new Map()
    const olcumBas = performance.now()
    let suanki = ayar.baslangic
    for (let tur = 0; tur <= sicakTur; tur++) {
      for (const [hedef, yer] of ayar.zincir) {
        const r = { ad: hedef, ...ayar.rotalar[hedef] }
        const anahtar = `${suanki}>${hedef}`
        if (!gecisler.has(anahtar)) {
          gecisler.set(anahtar, { anahtar, kaynak: ayar.rotalar[suanki].ad ?? suanki, hedef: r.ad, yer, ornekler: [] })
        }
        await page.waitForTimeout(okumaMs)
        // İmleç boş bir alanda dinlenir, bağlantıya gelir, kısa süre bekler, basar
        await page.mouse.move(gorunum.width - 40, gorunum.height - 20)
        await page.waitForTimeout(80)
        const secici = ayar.baglanti[yer].replaceAll('{yol}', r.yol)
        const baglanti = page.locator(secici).first()
        await baglanti.scrollIntoViewIfNeeded()
        const kutu = await baglanti.boundingBox()
        if (!kutu) throw new Error(`bağlantı görünmüyor: ${secici}`)
        const hoverBas = performance.now()
        await page.mouse.move(kutu.x + Math.min(kutu.width / 2, 60), kutu.y + kutu.height / 2, { steps: 3 })
        await page.waitForTimeout(hoverMs)
        const args = { rota: r, hazir, zamanAsimi: 30000, kararliMs, basmaYedek: null, tazeSinir: epoch() }
        const bekle = page.evaluate(hazirBekle, args).catch((e) => ({
          ok: false,
          belgeDegisti: /context was destroyed|navigat/i.test(String(e?.message ?? e)),
          neden: String(e?.message ?? e).slice(0, 160),
        }))
        const tikBas = performance.now()
        const basmaAni = epoch()
        await page.mouse.down()
        await page.mouse.up()
        let sonuc = await bekle
        if (sonuc.belgeDegisti) {
          // Tam sayfa yüklemesi (düz <a>, sert yönlendirme): yeni belgede ölç; basma anı Node saatinden
          await page.waitForURL((u) => u.pathname === r.yol, { waitUntil: 'commit', timeout: 30000 }).catch(() => {})
          sonuc = await page.evaluate(hazirBekle, { ...args, basmaYedek: basmaAni }).catch((e) => ({ ok: false, neden: String(e?.message ?? e).slice(0, 160) }))
        }
        if (new URL(page.url()).origin !== tabanKoken) {
          // Mutlak adresle başka kökene geçen sayfa ölçülen yoldan (ve gecikme vekilinden) çıkmıştır: sessizce ölçmeye devam edilmez
          throw new Error(
            `sayfa ölçülen adresin dışına çıktı: ${page.url()} (beklenen ${tabanKoken}). Uygulama mutlak adres üretiyor ` +
              '(env dosyasındaki taban adresi, ör. BETTER_AUTH_URL ya da NEXT_PUBLIC_*, farklı olabilir)' +
              (vekil ? '; gecikme vekili bu adrese giden istekleri geciktirmez' : '') +
              '. Bu koşu geçersiz: adresi düzeltip baştan ölçün.',
          )
        }
        const tikSon = performance.now()
        await ag.boyutlarHazir()
        const agOzet = ag.aralik(tikBas, tikBas + (sonuc.gorsel ?? tikSon - tikBas))
        const ornek = { tur, tip: tur === 0 ? 'soguk' : 'sicak', ...sonuc, ...agOzet, hoverIstek: ag.aralik(hoverBas, tikBas).istek }
        gecisler.get(anahtar).ornekler.push(ornek)
        const g = (v) => (v == null ? '    –' : String(Math.round(v)).padStart(5))
        console.log(
          `${tur === 0 ? 'S' : 'W'}${tur} ${anahtar.padEnd(28)} commit${g(sonuc.commit)} icerik${g(sonuc.icerik)} gorsel${g(sonuc.gorsel)} ` +
            `istek ${String(agOzet.istek).padStart(2)} (rsc ${agOzet.sayim.rsc}, api ${agOzet.sayim.api}, önyük ${agOzet.sayim.onYukleme}) ` +
            `${(agOzet.bayt / 1024).toFixed(0)} KB${sonuc.tamYukleme ? ' [tam yükleme]' : ''}${sonuc.ok ? '' : `  ✗ ${sonuc.neden}`}`,
        )
        if (!sonuc.ok) await page.goto(taban + r.yol, { waitUntil: 'load' }).catch(() => {}) // zincir hedeften devam etsin
        suanki = hedef
      }
    }

    const ozet = []
    for (const g of gecisler.values()) {
      const tum = g.ornekler.filter((o) => o.ok)
      const sicak = tum.filter((o) => o.tip === 'sicak')
      const soguk = tum.find((o) => o.tip === 'soguk')
      ozet.push({
        anahtar: g.anahtar,
        kaynak: g.kaynak,
        hedef: g.hedef,
        yer: g.yer,
        basarisiz: g.ornekler.length - tum.length,
        tamYukleme: tum.some((o) => o.tamYukleme),
        gorsel: { ortanca: yuvarla(ortanca(tum.map((o) => o.gorsel))), soguk: yuvarla(soguk?.gorsel), sicakOrtanca: yuvarla(ortanca(sicak.map((o) => o.gorsel))) },
        icerik: { ortanca: yuvarla(ortanca(tum.map((o) => o.icerik))), soguk: yuvarla(soguk?.icerik), sicakOrtanca: yuvarla(ortanca(sicak.map((o) => o.icerik))) },
        commit: { ortanca: yuvarla(ortanca(tum.map((o) => o.commit))) },
        istekOrtanca: ortanca(tum.map((o) => o.istek)),
        baytOrtanca: yuvarla(ortanca(tum.map((o) => o.bayt))),
        tbtOrtanca: yuvarla(ortanca(tum.map((o) => o.tbt))),
      })
    }
    await ag.boyutlarHazir()
    const agToplam = ag.toplam(olcumBas)
    const sonucDosyasi = {
      meta: {
        etiket,
        taban: asilTaban,
        agProfili: gecikmeMs > 0 ? `istek başına +${gecikmeMs} ms gecikme (vekil)` : 'yerel, ek gecikme yok',
        gecikmeMs,
        commit,
        tarih: new Date().toISOString(),
        tarayici: `${kanal} ${tarayici.version()}`,
        gorunum,
        oturum,
        hoverMs,
        okumaMs,
        kararliMs,
        turlar: { soguk: 1, sicak: sicakTur },
        not: 'Süreler basma anından itibaren ms. "gorsel" ana metrik: gerçek içerik boyanmış ve kararliMs boyunca kararlı.',
      },
      agToplam,
      ozet,
      gecisler: [...gecisler.values()],
    }
    if (cikti) writeFileSync(cikti, JSON.stringify(sonucDosyasi, null, 2))
    console.log('\nGeçiş'.padEnd(46) + 'görsel ort.  soğuk  sıcak ort.  istek  KB')
    for (const o of ozet) {
      console.log(
        `${(o.kaynak + ' → ' + o.hedef).padEnd(45)}${String(o.gorsel.ortanca).padStart(8)}${String(o.gorsel.soguk).padStart(8)}` +
          `${String(o.gorsel.sicakOrtanca).padStart(11)}${String(o.istekOrtanca).padStart(7)}${String(Math.round((o.baytOrtanca ?? 0) / 1024)).padStart(6)}` +
          (o.basarisiz ? `  (${o.basarisiz} başarısız)` : ''),
      )
    }
    console.log(`\nOturum ağ toplamı (ısınma hariç): ${agToplam.istek} istek, ${Math.round(agToplam.bayt / 1024)} KB`)
    if (cikti) console.log(`Kaydedildi: ${cikti}`)
    if (ozet.some((o) => o.basarisiz)) process.exitCode = 1
  } finally {
    await tarayici.close()
    vekil?.kapat()
  }
}

// Önyükleme (bootstrap): hızlanma oranının %95 alt sınırı. Tohumlu üreteç → aynı dosyalar her seferinde aynı sonucu verir.
const EN_AZ_ORNEK = 8
function hizlanmaAltSiniri(a, b, tekrar = 2000) {
  let s = 0x9e3779b9
  const rastgele = () => {
    s = (s + 0x6d2b79f5) | 0
    let x = Math.imul(s ^ (s >>> 15), 1 | s)
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
  const yeniden = (d) => d.map(() => d[Math.floor(rastgele() * d.length)])
  const oranlar = Array.from({ length: tekrar }, () => 1 - ortanca(yeniden(b)) / ortanca(yeniden(a))).sort((x, y) => x - y)
  return oranlar[Math.floor(tekrar * 0.025)] * 100
}

function karsilastir() {
  const [t0Yol, t1Yol] = argv.slice(1).filter((a, i, d) => !a.startsWith('--') && !(i > 0 && d[i - 1].startsWith('--')))
  if (!t0Yol || !t1Yol) throw new Error('kullanım: karsilastir <t0.json> <t1.json> [--md rapor.md] [--hedef 70]')
  const hedefYuzde = Number(secenek('hedef', 70))
  const oran = 1 - hedefYuzde / 100
  const mdYol = secenek('md', null)
  const t0 = JSON.parse(readFileSync(t0Yol, 'utf8'))
  const t1 = JSON.parse(readFileSync(t1Yol, 'utf8'))
  // Adil kıyas: aynı yöntem, aynı ağ profili, aynı pencere
  for (const alan of ['gecikmeMs', 'hoverMs', 'okumaMs', 'kararliMs']) {
    if ((t0.meta?.[alan] ?? null) !== (t1.meta?.[alan] ?? null)) {
      throw new Error(`T0 ve T1 farklı yöntemle ölçülmüş: ${alan} = ${t0.meta?.[alan]} / ${t1.meta?.[alan]} — aynı ayarla yeniden ölçün`)
    }
  }
  if (JSON.stringify(t0.meta?.gorunum) !== JSON.stringify(t1.meta?.gorunum)) throw new Error('T0 ve T1 farklı pencere boyutuyla ölçülmüş')
  if (t0.meta?.turlar?.sicak !== t1.meta?.turlar?.sicak) throw new Error('T0 ve T1 farklı sıcak tur sayısıyla ölçülmüş')
  const uyarilar = []
  if (t0.meta?.commit && t0.meta.commit === t1.meta?.commit) uyarilar.push(`T0 ve T1 aynı commit'te (${t0.meta.commit}): aynı kod iki kez mi ölçüldü? (T0/T0b kararlılık denetiminde beklenir)`)
  if (t0.meta?.tarayici !== t1.meta?.tarayici) uyarilar.push(`tarayıcı sürümü farklı (${t0.meta?.tarayici} / ${t1.meta?.tarayici})`)
  const kareTabani = 2 * KARE_MS
  const ornekler = (dosya, anahtar) =>
    (dosya.gecisler?.find((g) => g.anahtar === anahtar)?.ornekler ?? []).filter((o) => o.ok && o.gorsel != null).map((o) => o.gorsel)
  let azOrnek = 0
  const t1Map = new Map(t1.ozet.map((o) => [o.anahtar, o]))
  const satirlar = []
  for (const a of t0.ozet) {
    const b = t1Map.get(a.anahtar)
    if (!b || a.gorsel.ortanca == null || b.gorsel.ortanca == null) {
      uyarilar.push(`${a.kaynak} → ${a.hedef}: ${!b ? 'T1\'de yok' : 'ölçüm başarısız'} — tabloya alınmadı`)
      continue
    }
    const h = ((a.gorsel.ortanca - b.gorsel.ortanca) / a.gorsel.ortanca) * 100
    const hedefMs = a.gorsel.ortanca * oran
    const ortancaTamam = b.gorsel.ortanca <= hedefMs
    // Yeterli örnek varsa karar güven alt sınırına göre: ortanca hedefi geçse de alt sınır geçmiyorsa "sınırda" (kanıtlanmadı)
    const oa = ornekler(t0, a.anahtar)
    const ob = ornekler(t1, a.anahtar)
    const alt = oa.length >= EN_AZ_ORNEK && ob.length >= EN_AZ_ORNEK ? hizlanmaAltSiniri(oa, ob) : null
    if (alt == null) azOrnek++
    const tamam = ortancaTamam && (alt == null || alt >= hedefYuzde)
    const durum = tamam
      ? '✅'
      : hedefMs < kareTabani && b.gorsel.ortanca <= 3 * KARE_MS
        ? '⚪ kare tabanı'
        : ortancaTamam
          ? '🟡 sınırda'
          : '❌'
    satirlar.push({
      gecis: `${a.kaynak} → ${a.hedef}`,
      t0: a.gorsel.ortanca,
      t1: b.gorsel.ortanca,
      hedefMs: Math.round(hedefMs),
      h,
      alt,
      tamam,
      durum,
      t0s: a.gorsel.soguk,
      t1s: b.gorsel.soguk,
      t0w: a.gorsel.sicakOrtanca,
      t1w: b.gorsel.sicakOrtanca,
      istek: `${a.istekOrtanca} → ${b.istekOrtanca}`,
      kb: `${Math.round((a.baytOrtanca ?? 0) / 1024)} → ${Math.round((b.baytOrtanca ?? 0) / 1024)}`,
      tam: a.tamYukleme || b.tamYukleme ? ` (tam yükleme: ${a.tamYukleme ? 'T0' : ''}${a.tamYukleme && b.tamYukleme ? '+' : ''}${b.tamYukleme ? 'T1' : ''})` : '',
    })
  }
  const topT0 = satirlar.reduce((t, s) => t + s.t0, 0)
  const topT1 = satirlar.reduce((t, s) => t + s.t1, 0)
  const ort = satirlar.reduce((t, s) => t + s.h, 0) / (satirlar.length || 1)
  const kareSayisi = satirlar.filter((s) => s.durum.startsWith('⚪')).length
  const md = [
    `Ağ profili: ${t0.meta?.agProfili ?? 'bilinmiyor'} · her geçiş 1 soğuk + ${t0.meta?.turlar?.sicak ?? '?'} sıcak ölçüm, ortanca · süre: basma → gerçek içerik boyandı · T0 ${t0.meta?.commit ?? '?'} / T1 ${t1.meta?.commit ?? '?'}`,
    '',
    `| Geçiş Rotası | Önceki Süre (T0) | Yeni Süre (T1) | Hızlanma (%) | %${hedefYuzde} Hedef Durumu (T1 ≤ ${oran.toFixed(2).replace('.', ',')}·T0) |`,
    '|---|---:|---:|---:|---|',
    ...satirlar.map((s) => `| ${s.gecis}${s.tam} | ${s.t0} ms | ${s.t1} ms | %${s.h.toFixed(1)}${s.alt == null ? '' : ` (alt %${s.alt.toFixed(1)})`} | ${s.durum} hedef ≤ ${s.hedefMs} ms |`),
    '',
    `Hedefi tutturan: ${satirlar.filter((s) => s.tamam).length}/${satirlar.length} (karar her geçiş için ayrı; ortalama karar ölçütü DEĞİL) · ` +
      `ortalama hızlanma %${ort.toFixed(1)} · zincir toplamı ${Math.round(topT0)} → ${Math.round(topT1)} ms`,
    ...(kareSayisi
      ? ['', `⚪ kare tabanı (${kareSayisi}): T0 zaten çok kısa; hedef ${Math.round(kareTabani)} ms'nin (2 kare) altına iniyor ve T1 ≤ 3 karede. Bu geçişler hedefi TUTTURMUŞ sayılmaz; gecikmeli profilde ayrıca raporlanır.`]
      : []),
    ...(satirlar.some((s) => s.durum.startsWith('🟡'))
      ? ['', `🟡 sınırda (${satirlar.filter((s) => s.durum.startsWith('🟡')).length}): ortanca hedefi geçti ama %95 alt sınırı %${hedefYuzde}'in altında — "kanıtlanmadı" diye raporlanır. Önceden duyurulan tek ek ölçüm (daha çok tur) yapılabilir; iki sonuç da raporda kalır.`]
      : []),
    ...(azOrnek
      ? ['', `Not: ${azOrnek} geçişte örnek sayısı ${EN_AZ_ORNEK}'in altında; güven alt sınırı hesaplanmadı, karar ortancaya göre. Rapordaki %${hedefYuzde} iddiası için T0 ve T1'i --tur 10 ile ölçün.`]
      : []),
    '',
    '| Geçiş Rotası | Soğuk T0 → T1 | Sıcak ortanca T0 → T1 | Gezinmenin beklediği istek (ortanca) | Aktarım KB (ortanca) |',
    '|---|---|---|---|---|',
    ...satirlar.map((s) => `| ${s.gecis} | ${s.t0s} → ${s.t1s} ms | ${s.t0w} → ${s.t1w} ms | ${s.istek} | ${s.kb} |`),
    '',
    `Oturum ağ toplamı (ön yüklemeler dahil): T0 ${t0.agToplam?.istek ?? '?'} istek / ${Math.round((t0.agToplam?.bayt ?? 0) / 1024)} KB → ` +
      `T1 ${t1.agToplam?.istek ?? '?'} istek / ${Math.round((t1.agToplam?.bayt ?? 0) / 1024)} KB`,
    ...(uyarilar.length ? ['', ...uyarilar.map((u) => `> Uyarı: ${u}`)] : []),
  ].join('\n')
  console.log(md)
  if (mdYol) writeFileSync(mdYol, md + '\n')
}

async function rtt() {
  const url = argv[1]
  if (!url || url.startsWith('--')) throw new Error('kullanım: rtt https://<alan>/api/saglik [--adet 15]')
  const adet = Math.min(50, Number(secenek('adet', 15)))
  const sureler = []
  for (let i = 0; i <= adet; i++) {
    const t = performance.now()
    const y = await fetch(url, { headers: { 'cache-control': 'no-cache' } })
    const ilkBayt = performance.now() - t // fetch başlıklar gelince çözülür
    await y.arrayBuffer()
    if (i > 0) sureler.push(ilkBayt) // ilk istek bağlantı + TLS kurar: ısınma, sayılmaz
    await new Promise((r) => setTimeout(r, 200))
  }
  const o = Math.round(ortanca(sureler))
  console.log(`${url} → ${adet} istek: en az ${Math.round(Math.min(...sureler))} ms, ortanca ${o} ms, p90 ${Math.round(yuzdelik(sureler, 90))} ms`)
  console.log(`Gecikme profili önerisi: --gecikme ${o}  (T0 ve T1 aynı değerle ölçülür)`)
}

// ── PDF: uygulamanın kendi düğmesiyle indir (html2canvas/jsPDF ya da sunucu PDF'i fark etmez) ──
async function pdfIndir() {
  const ayarYolu = secenek('ayar', null)
  const ayar = ayarYolu ? JSON.parse(readFileSync(resolve(ayarYolu), 'utf8')) : {}
  const taban = String(secenek('taban', ayar.taban ?? 'http://127.0.0.1:3100')).replace(/\/$/, '')
  yerelTabanIste(taban)
  const yol = yolSecenegi()
  const dugme = secenek('dugme', null)
  const cikti = secenek('cikti', null)
  if (!yol || !dugme || !cikti) throw new Error('kullanım: pdf-indir --yol /sayfa --dugme "text=PDF İndir" --cikti t0.pdf [--taban …] [--ayar olcum.json] [--bekle 0]')
  const bekleMs = Number(secenek('bekle', 0))
  const { chromium } = playwrightYukle()
  const tarayici = await chromium.launch({ channel: process.env.OLCUM_KANAL ?? 'chrome', headless: process.env.OLCUM_GORUNUR !== '1' })
  try {
    const context = await tarayici.newContext({ viewport: ayar.gorunum ?? { width: 1440, height: 900 }, acceptDownloads: true })
    await oturumHazirla(context, taban, ayar.oturum)
    const page = await context.newPage()
    await page.goto(taban + yol, { waitUntil: 'load', timeout: 60000 })
    const hedef = page.locator(dugme).first()
    await hedef.waitFor({ state: 'visible', timeout: 30000 }).catch(() => {
      throw new Error(`düğme 30 sn içinde görünmedi: ${dugme} (seçiciyi ve oturumu denetleyin; sayfa: ${page.url()})`)
    })
    if (bekleMs) await page.waitForTimeout(bekleMs)
    // Basma anında çalışan animasyonlar: html2canvas klonu bunları BAŞTAN oynatır (ilk kare PDF'e girer)
    const calisan = await page.evaluate(() => document.getAnimations()
      .filter((a) => a.playState === 'running')
      .map((a) => { const h = a.effect?.target; return h ? `${h.tagName.toLowerCase()}${(h.getAttribute('class') ?? '').split(/\s+/).filter(Boolean).slice(0, 2).map((c) => '.' + c).join('')}` : '?' }))
    const [indirme] = await Promise.all([
      page.waitForEvent('download', { timeout: 60000 }).catch(() => { throw new Error('indirme olayı gelmedi: düğme PDF\'i yeni sekmede açıyor olabilir ya da seçici yanlış') }),
      hedef.click(),
    ])
    await indirme.saveAs(cikti)
    await page.emulateMedia({ media: 'print' })
    const yazdirmaAnim = await page.evaluate(() => document.getAnimations().length)
    console.log(`Kaydedildi: ${cikti} (${(readFileSync(cikti).length / 1024).toFixed(0)} KB, ${bekleMs} ms beklendi)`)
    console.log(calisan.length ? `Basma anında çalışan animasyon ${calisan.length}: ${[...new Set(calisan)].slice(0, 6).join(', ')}` : 'Basma anında çalışan animasyon yok')
    // Uyarıdır, çıkış kodunu değiştirmez: T0 (eski sürüm) indirmesi de betikte kesilmeden alınabilsin
    console.log(yazdirmaAnim ? `UYARI: yazdırma medyasında ${yazdirmaAnim} animasyon çalışıyor (@media print sıfırlaması eksik — arayuz-hareketi §2.4)` : 'Yazdırma medyasında animasyon yok')
  } finally {
    await tarayici.close()
  }
}

// ── Ekran görüntüsü: önce/sonra görsel karşılaştırma için (animasyonlar sona sarılır, imleç gizlenir) ──
async function ekran() {
  const ayarYolu = secenek('ayar', null)
  const ayar = ayarYolu ? JSON.parse(readFileSync(resolve(ayarYolu), 'utf8')) : {}
  const taban = String(secenek('taban', ayar.taban ?? 'http://127.0.0.1:3100')).replace(/\/$/, '')
  yerelTabanIste(taban)
  const yol = yolSecenegi()
  const cikti = secenek('cikti', null)
  if (!yol || !cikti || !cikti.toLowerCase().endsWith('.png')) {
    throw new Error('kullanım: ekran --yol /sayfa --cikti t0.png [--yazdir] [--tam] [--bekle 0] [--taban …] [--ayar olcum.json]')
  }
  const { chromium } = playwrightYukle()
  const tarayici = await chromium.launch({ channel: process.env.OLCUM_KANAL ?? 'chrome', headless: process.env.OLCUM_GORUNUR !== '1' })
  try {
    const context = await tarayici.newContext({ viewport: ayar.gorunum ?? { width: 1440, height: 900 }, deviceScaleFactor: 1 })
    await oturumHazirla(context, taban, ayar.oturum)
    const page = await context.newPage()
    if (bayrak('yazdir')) await page.emulateMedia({ media: 'print' })
    await page.goto(taban + yol, { waitUntil: 'load', timeout: 60000 })
    await page.evaluate(() => document.fonts.ready)
    const bekleMs = Number(secenek('bekle', 0))
    if (bekleMs) await page.waitForTimeout(bekleMs)
    await page.screenshot({ path: cikti, fullPage: bayrak('tam'), animations: 'disabled', caret: 'hide' })
    console.log(`Kaydedildi: ${cikti}${bayrak('yazdir') ? ' (print medyası)' : ''}`)
  } finally {
    await tarayici.close()
  }
}

// PDF içindeki JPEG görüntü akışları (html2canvas + jsPDF sayfaları böyle gömülür)
function jpegAkislari(buf) {
  const s = buf.toString('latin1')
  const liste = []
  let i = 0
  while ((i = s.indexOf('/DCTDecode', i)) !== -1) {
    const st = s.indexOf('stream', i)
    if (st === -1) break
    let bas = st + 6
    if (s[bas] === '\r') bas++
    if (s[bas] === '\n') bas++
    const son = s.indexOf('endstream', bas)
    if (son === -1) break
    liste.push(buf.subarray(bas, son))
    i = son
  }
  return liste
}

async function gorselKarsilastir() {
  const [aYol, bYol] = argv.slice(1).filter((a, i, d) => !a.startsWith('--') && !(i > 0 && d[i - 1].startsWith('--')))
  if (!aYol || !bYol) throw new Error('kullanım: gorsel-karsilastir t0.pdf t1.pdf [--esik 24]  (ya da iki .png/.jpg)')
  const esik = Number(secenek('esik', 24))
  const oku = (yol) => {
    const buf = readFileSync(yol)
    const uz = extname(yol).toLowerCase()
    if (uz === '.pdf') {
      const sayfa = (buf.toString('latin1').match(/\/Type\s*\/Page(?![A-Za-z])/g) ?? []).length
      return { pdf: true, sayfa, resimler: jpegAkislari(buf).map((b) => `data:image/jpeg;base64,${b.toString('base64')}`) }
    }
    const tur = uz === '.png' ? 'image/png' : uz === '.jpg' || uz === '.jpeg' ? 'image/jpeg' : null
    if (!tur) throw new Error(`desteklenmeyen dosya: ${yol} (.pdf, .png, .jpg)`)
    return { pdf: false, sayfa: 1, resimler: [`data:${tur};base64,${buf.toString('base64')}`] }
  }
  const A = oku(aYol)
  const B = oku(bYol)
  let farkVar = false
  if (A.sayfa !== B.sayfa) { console.log(`Sayfa sayısı farklı: ${A.sayfa} → ${B.sayfa}`); farkVar = true }
  if (A.pdf && !A.resimler.length && !B.resimler.length) {
    console.log('Metin tabanlı PDF (gömülü JPEG yok; sunucu Chrome PDF\'i böyledir). Poppler kuruluysa sayfaları görüntüye çevirin ' +
      '(pdftoppm -r 100 -png t0.pdf t0 → t0-1.png …) ve sayfa sayfa bu komuta .png olarak verin; değilse şablonu gösteren sayfayı ' +
      '"ekran --yazdir" ile T0 ve T1\'de çekip karşılaştırın.')
    process.exitCode = 2
    return
  }
  if (A.resimler.length !== B.resimler.length) { console.log(`Görüntü sayısı farklı: ${A.resimler.length} → ${B.resimler.length}`); farkVar = true }
  const { chromium } = playwrightYukle()
  const tarayici = await chromium.launch({ channel: process.env.OLCUM_KANAL ?? 'chrome', headless: true })
  try {
    const page = await tarayici.newPage()
    const adet = Math.min(A.resimler.length, B.resimler.length)
    for (let k = 0; k < adet; k++) {
      const r = await page.evaluate(async ({ a, b, esik }) => {
        const yukle = (src) => new Promise((ok, hata) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => hata(new Error('görüntü çözülemedi')); i.src = src })
        const [ia, ib] = await Promise.all([yukle(a), yukle(b)])
        if (ia.naturalWidth !== ib.naturalWidth || ia.naturalHeight !== ib.naturalHeight) {
          return { boyut: `${ia.naturalWidth}×${ia.naturalHeight} → ${ib.naturalWidth}×${ib.naturalHeight}` }
        }
        const w = ia.naturalWidth
        const h = ia.naturalHeight
        const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })
        ctx.drawImage(ia, 0, 0)
        const da = ctx.getImageData(0, 0, w, h).data
        ctx.clearRect(0, 0, w, h)
        ctx.drawImage(ib, 0, 0)
        const db = ctx.getImageData(0, 0, w, h).data
        let enBuyuk = 0
        let fark = 0
        let x0 = w, y0 = h, x1 = -1, y1 = -1
        for (let i = 0; i < da.length; i += 4) {
          const d = Math.max(Math.abs(da[i] - db[i]), Math.abs(da[i + 1] - db[i + 1]), Math.abs(da[i + 2] - db[i + 2]))
          if (d > enBuyuk) enBuyuk = d
          if (d > esik) {
            fark++
            const p = i / 4
            const x = p % w
            const y = (p - x) / w
            if (x < x0) x0 = x
            if (y < y0) y0 = y
            if (x > x1) x1 = x
            if (y > y1) y1 = y
          }
        }
        return { w, h, enBuyuk, fark, kutu: fark ? [x0, y0, x1, y1] : null }
      }, { a: A.resimler[k], b: B.resimler[k], esik })
      const ad = A.pdf ? `görüntü ${k + 1}` : 'görüntü'
      if (r.boyut) { console.log(`${ad}: boyut farklı ${r.boyut}`); farkVar = true; continue }
      if (r.fark) farkVar = true
      console.log(
        `${ad} (${r.w}×${r.h}): ${r.fark ? `FARK ${r.fark} piksel (%${((r.fark / (r.w * r.h)) * 100).toFixed(3)}), en büyük kanal farkı ${r.enBuyuk}, ` +
          `bölge x ${r.kutu[0]}–${r.kutu[2]}, y ${r.kutu[1]}–${r.kutu[3]}` : `aynı (en büyük kanal farkı ${r.enBuyuk} ≤ eşik ${esik})`}`,
      )
    }
  } finally {
    await tarayici.close()
  }
  console.log(farkVar ? 'Sonuç: FARK VAR — görüntüleri yan yana inceleyin (bilinçli değişiklik mi, kayma mı?)' : 'Sonuç: aynı')
  if (farkVar) process.exitCode = 1
}

try {
  if (komut === 'calistir') await calistir()
  else if (komut === 'karsilastir') karsilastir()
  else if (komut === 'rtt') await rtt()
  else if (komut === 'pdf-indir') await pdfIndir()
  else if (komut === 'gorsel-karsilastir') await gorselKarsilastir()
  else if (komut === 'ekran') await ekran()
  else {
    console.log('kullanım:\n  node olcum.mjs calistir --ayar olcum.json --cikti t0.json [--taban …] [--etiket T0] [--gecikme ms] [--tur 3]\n' +
      '  node olcum.mjs karsilastir t0.json t1.json [--md rapor.md] [--hedef 70]\n  node olcum.mjs rtt https://<alan>/api/saglik [--adet 15]\n' +
      '  node olcum.mjs pdf-indir --yol /sayfa --dugme "text=PDF İndir" --cikti t0.pdf [--taban …] [--ayar olcum.json] [--bekle 0]\n' +
      '  node olcum.mjs gorsel-karsilastir t0.pdf t1.pdf [--esik 24]\n' +
      '  node olcum.mjs ekran --yol /sayfa --cikti t0.png [--yazdir] [--tam] [--bekle 0]')
    process.exitCode = 2
  }
} catch (e) {
  console.error(`HATA: ${e.message}`)
  process.exitCode = 1
}
