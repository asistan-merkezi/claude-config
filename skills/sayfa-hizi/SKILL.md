---
name: sayfa-hizi
description: Next.js (App Router) projelerinde sayfa geçişi hızı ve kayıt sonrası tazelik standartları — kenar çubuğu/menü geçişini hızlandırma, ön yükleme (prefetch) politikası ve staleTimes, kayıttan sonra bayat liste, fareyle basınca gezinme ve iyimser aktif menü, üst ilerleme çubuğu, loading.tsx iskeleti, oturumu istek başına bir kez çözme, görsel öncelikleri, Windows Server + Caddy uyarlaması (sıkıştırma, SSE/akış, paylaşılan VM bütçesi). Kullanıcı "sayfalar yavaş açılıyor", "menüye tıklayınca donuyor", "sidebar hızlansın", "%70 hızlandır", "prefetch", "kayıt ekledim liste eski görünüyor", "loading ekle", "geçiş anında olsun" dediğinde ya da gezinme, ön yükleme, yönlendirici önbelleği veya iskelet kodu yazarken MUTLAKA bu skill'i kullan. Ölçüm once-sonra-olcum'a, ilerleme çubuğu ve hareketin görünümü arayuz-hareketi'ne, sunucu kurulumu windows-sunucu-tasima'ya tabidir — bu skill hızın iş mantığına dokunmadan nasıl kazanılacağını taşır.
---

# Sayfa Geçişi Hızı ve Tazelik

Tek kural: **hız, iş mantığına dokunmadan kazanılır.** Form gönderimleri, doğrulama, API çağrıları, veritabanı yetkileri, yönlendirmeler ve hesaplar aynen kalır; hızlandırma katmanı bunları yalnız *izler*. Her adım önce/sonra ölçülür (`once-sonra-olcum`). Ölçülmemiş kazanç rapora yazılmaz.

Referans uygulama (salt-okunur): Villa Villa `src/lib/perf/{onyukleme,mutasyon,tazeleme}.ts`, `src/components/perf/PerfKatmani.tsx`, `src/lib/ui/gezinme.ts`, `src/components/layout/{AppLayout,NavigationProgress}.tsx`. Sonuç: +190 ms gecikmeli profilde 15/15 geçişte en az %70, zincir toplamı 6357 → 559 ms.

## 0. Önce teşhis

T0 ölçümünü al (`olcum.mjs`). Her geçişin `commit` / `icerik` / `gorsel` değerlerine ve istek türlerine bak:

| Ölçümde görülen | Zamanın gittiği yer | Bölüm |
|---|---|---|
| Geçişte `rsc` isteği var ve `icerik` ≈ sunucu yanıt süresi | Tıklamadan sonra sunucu render'ı bekleniyor | §1 ön yükleme, §5 sunucu süresi |
| `commit` küçük ama `icerik` büyük | İskelet görünüyor, veri bekleniyor | §1, §5 |
| `rsc` = 0 (önbellekten) ama `gorsel` hâlâ büyük; `uzunGorev`/`tbt` > 0 | İstemci render'ı | §3 iyimser durum, ağır bileşeni bölmek |
| `gorsel` − `icerik` büyük ve görsel rotası | Görseller | §6 |

Next sürümüne göre ön yükleme ve önbellek davranışı değişir. Kodlamadan önce projenin `node_modules/next/dist/docs/` klasöründe (16.2+; daha eski sürümde sürüm notları) `Link`, `prefetch` ve `staleTimes` sayfalarını oku. Next 15+ için kısa bilgi:
- `<Link>` varsayılanı dinamik rotada yalnız en yakın `loading.tsx` sınırına kadar olan kabuğu çeker.
- `prefetch={true}` sayfayı verisiyle tam render eder ve istemci önbelleğinde `staleTimes.static` süresince (varsayılan 300 sn) tutar.
- `staleTimes.dynamic` varsayılanı 0'dır.

## 1. Ön yükleme politikası

Menü ve hub kartı bağlantıları hedef sayfayı **görünür olunca tam ön yükler** (`prefetch={true}`). Ayar: `experimental.staleTimes: { dynamic: 0, static: 60 }`. 60 sn, başkalarının değişikliğinin en geç ne zaman görüneceğini belirler; bu süreyi kullanıcıya söyle. Karar tek bir **saf fonksiyonda** verilir (import yok, test doğrudan yükler):

```ts
// lib/perf/onyukleme.ts
// Ön yükleme bir SUNUCU RENDER'IDIR: render sırasında kayıt yazan rota, kullanıcı açmadan "görüntüledi" yazar.
export const KAYIT_YAZAN_ROTALAR: readonly string[] = ['/hastalar']   // render'da erişim/görüntüleme kaydı yazanlar
export const AGIR_ROTALAR: readonly string[] = ['/raporlar']          // tüm zamanları tarayan sayfalar
const yolu = (href: string) => href.split(/[?#]/)[0] || '/'
const eslesir = (y: string, l: readonly string[]) => l.some((r) => y === r || y.startsWith(r + '/'))

/** <Link prefetch={…}> değeri: true = tam ön yükleme, undefined = Next varsayılanı (yalnız kabuk). */
export function linkOnYuklemesi(href: string, rol: string | null, veriTasarrufu: boolean): true | undefined {
  if (veriTasarrufu || !rol) return undefined // Save-Data açık ya da rol bilinmiyor: temkinli
  const y = yolu(href)
  if (eslesir(y, KAYIT_YAZAN_ROTALAR) || eslesir(y, AGIR_ROTALAR)) return undefined
  return true
}
```

- **Kayıt yazan rota** (görüntüleme/erişim kaydı, KVKK erişim logu, "son görülme") tam ön yüklenmez. Kayıt yalnız belli rollerde yazılıyorsa istisna o rollere uygulanır. Bu listeyi bir sözleşme testi denetler: render yolunda (page, layout ve çağırdıkları) kayıt INSERT'i yapan rotalar grep'le bulunur ve hepsinin listede olduğu doğrulanır. Yeni bir kayıt yazan sayfa eklendiğinde test kırılır.
- **Ağır rota** görünürken değil, niyet (üzerine gelme) olunca ya da tıklamada yüklenir.
- `Save-Data: on` başlığı tam ön yüklemeyi kapatır. Sunucuda `headers().get('save-data')`, istemcide `navigator.connection?.saveData` ile okunur.
- Önbelleğe alma (`'use cache'`, `unstable_cache`) bu skill'in konusu değildir. Kişiye özel veriyi ve kayıt yazan fonksiyonu önbelleğe alan değişiklik yapılmaz.

## 2. Kayıttan sonra tazelik (bayat liste olmaz)

Tam ön yükleme 60 sn önbellek demektir. Kullanıcının **kendi** değişikliği bu süreyi beklemez. Kök yerleşimde görünmez bir istemci bileşeni (`PerfKatmani`) şunları yapar:

1. `window.fetch`'i sarmalar. Yalnız izler: istek ve yanıt aynen geçer. Aynı kökenli `/api/*` POST, PUT, PATCH ya da DELETE (oturum uçları hariç) veya `next-action` başlıklı POST (server action) yanıtı uygulamaya dönmeden önce:
   - varsa uygulamanın kendi önbelleğini temizler,
   - yönlendiriciyi **kirli** işaretler.
2. Yanıt koduna göre işaret:
   - **4xx:** istek reddedilmiş, veri değişmemiştir; işaretlenmez.
   - **2xx, 3xx, 5xx ve ağ hatası:** işaretlenir (5xx'te sunucu yazmış olabilir).
3. Kirliyken başlayan **bir sonraki gezinmeden hemen önce** `router.refresh()` çağrılır; bu, yönlendirici önbelleğini düşürür. Gezinme şu yollarla başlar ve her biri yakalanır:
   - bağlantı tıklaması (`document` üzerinde capture aşamasında `click`),
   - sarmalanmış `router.push` ve `router.replace`,
   - basınca gezinme (§3).
4. Bulunulan sayfa kendiliğinden yenilenmez; uygulamanın akışı değişmez. Uygulama kendisi `router.refresh()` çağırırsa işaret kalkar.
5. Kayıt yazan sayfada (§1) bulunurken tazeleme yapılmaz, çünkü `router.refresh()` o sayfayı yeniden render eder ve ikinci bir "görüntüledi" kaydı oluşur. İşaret kalır, tazeleme kayıt yazmayan ilk sayfada yapılır.

Kararlar saf fonksiyonlardadır (`istekTuru`, `yanitSonrasiGecersizKilinsinMi`, `tazelemeDurumu`) ve birim testiyle denenir. "Bayat liste için tüm kayıtları Server Action + `revalidatePath`'e çevirelim" önerisi **iş mantığı değişikliğidir**; bu katman aynı tazeliği mevcut akışlara dokunmadan sağlar. Geri ve ileri gezinme sarmalanmaz. `router.back()` ile listeye dönen akış T1'de ayrıca denenir.

## 3. Basınca gezin, aktif öğe hemen değişsin

İnsan tıklamasında basma ile bırakma arası ~80–120 ms sürer. Menü bağlantısı fareyle **basıldığı anda** gezinir:

```tsx
const basildi = (e: React.PointerEvent<HTMLAnchorElement>, href: string) => {
  if (e.pointerType !== 'mouse' || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
  if (new URL(href, location.href).pathname === location.pathname) return
  sonBasma = { href, zaman: performance.now() }
  setBekleyenYol(href)           // iyimser aktif öğe: AYNI olayda, push'tan ÖNCE
  gezinmedenOnceTazele()         // §2
  router.push(href)
}
const tiklandi = (e: React.MouseEvent<HTMLAnchorElement>, href: string) => {
  if (sonBasma?.href === href && performance.now() - sonBasma.zaman < 1000) { e.preventDefault(); sonBasma = null } // çift geçmiş kaydı olmasın
}
// <Link href={href} prefetch={linkOnYuklemesi(…)} onPointerDown={(e) => basildi(e, href)} onClick={(e) => tiklandi(e, href)} aria-current={…}>
```

- Dokunmatikte basma, kaydırmanın başlangıcı olabilir. Klavyede Enter zaten `click` üretir. Bu yüzden ikisi normal tıklamayla çalışır. Ctrl/orta tıkla yeni sekme davranışı korunur.
- **İyimser durum geciktirilmez.** `setTimeout`, `startTransition` sonrası ya da rAF ile yazılan durum, yarım kalan geçiş render'ını kesip baştan başlatır. Ölçülen etki: önbellekten açılan sayfa 34 ms'den 119–257 ms'ye çıktı. Yol değişince ya da 10 sn sonra iyimser durum bırakılır.
- Bu kazanç `olcum.mjs` tablosuna girmez, çünkü araç basıp hemen bırakır. Rapora tahmini kazanç olarak yazılmaz.
- Üst ilerleme çubuğu:
  - 140 ms gecikmeyle görünür; önbellekten anında açılan geçişte hiç çıkmaz.
  - pathname değişince biter; 10 sn güvenlik sınırı vardır.
  - Basınca başlayan gezinmeyi bir olayla öğrenir; ardından gelen tıklama çubuğu yeniden başlatmaz.
  - Görünümü ve hareket azaltmada çalışmaya devam etmesi `arayuz-hareketi` skill'indedir.

## 4. loading.tsx

- **Yalnız alt ağacında `redirect()`, `permanentRedirect()` ya da `notFound()` olmayan rotaya eklenir.** İskelet akmaya başlayınca HTTP durum kodu değişemez: `notFound()` 200 döner, `redirect()` tam yüklemede 307 yerine istemcide olur ve kullanıcı önce iskeleti görür. Denetim için page, layout, alt bileşenler ve çağrılan yardımcılar taranır. Örneğin `requireSession()` içinde redirect varsa o rota da bu kapsama girer.
- Sayfadaki yönlendirmeyi Suspense sınırının üstüne (layout'a) taşımak iş mantığı değişikliğidir; kullanıcı onayı olmadan yapılmaz.
- İskelet JS'siz olur ve sayfanın şeklini taşır, böylece içerik gelince kayma olmaz. Kapsayıcısında `aria-busy="true"` ya da `data-iskelet` bulunur; ölçüm bu işaretin kalkmasını bekler.
- İskelet algıyı hızlandırır, veriyi hızlandırmaz. %70 hedefi `gorsel` (gerçek içerik) metriğiyle değerlendirilir.

## 5. Sunucu süresi

- **Oturum istek başına bir kez çözülür:** `export const oturumAl = cache(async () => …)` (React `cache`). Layout, sayfa ve yardımcılar aynı sonucu paylaşır. Doğrulama mantığı aynen kalır, yalnız tekrar çağrılmaz.
- Bağımsız sorgular `Promise.all` ile paralel çalışır; döngü içinde sorgu atılmaz. Sorgu planı ve indeks işleri `sql-queries` ile `sql-migration`'a tabidir.
- Tam ön yükleme sunucu süresini ortadan kaldırmaz, tıklamanın önüne taşır. Bu yüzden ağır sayfa önce burada hızlandırılır.

## 6. Görseller

- İlk görünen görseller (Villa Villa'da 8 tane) `loading="eager"` ve `fetchPriority="high"` alır; diğerleri `lazy` olur. Uzak satırlara `content-visibility: auto` ve `contain-intrinsic-size` verilir. **PDF/yakalama sayfalarında `content-visibility` kullanılmaz**: ekran dışı içerik yakalamada boş çıkabilir.
- Galeri listesi (küçük JSON) boşta (`requestIdleCallback`) önceden alınır. Menüde galeri bağlantısının üzerine ~90 ms gelinince ilk görseller ısıtılır. `Save-Data` açıksa ikisi de yapılmaz.
- Küçük resimler **yükleme anında bir kez** üretilir (sharp ile, diske), istek anında boyutlandırılmaz. `next/image` optimizer'ı paylaşılan VM'de CPU harcar ve `.next/cache/images` klasörü diskte büyür. sharp yerel (native) bir modüldür: Windows sunucusu için derleme CI'da `windows-latest` üzerinde yapılır (`windows-sunucu-tasima`).

## 7. Windows Server (Vodafone) uyarlaması

| Konu | Sunucuda | Vercel'deyken |
|---|---|---|
| Uygulama–DB mesafesi | DB aynı makinede olduğu için bölge ayarı yoktur. Bağlantı adresinde `localhost` yerine `127.0.0.1` yazılır: Windows'ta `localhost` önce `::1`'i dener ve yeni bağlantıya gecikme ekleyebilir. | `vercel.json → "regions"` DB'nin bölgesine (ör. Supabase eu-central-1 → `fra1`) |
| Bağlantı açma | Windows'ta PostgreSQL her yeni bağlantı için ayrı süreç başlatır (fork yoktur); bağlantı kurmak Linux'takinden belirgin pahalıdır. node-postgres havuzu boşta bekleyen bağlantıyı varsayılan 10 sn sonra kapatır; az trafikli klinikte sonraki gezinme bu bedeli yeniden öder. T0'da (yerel PG'de `log_connections` açıkken) geçişlerde yeni bağlantı açıldığı görülürse `idleTimeoutMillis` uzatılır (ör. 300 000). `max` §13 bütçesinden gelir, büyütülmez. | Supabase havuzlayıcısı |
| Sıkıştırma | Caddy `encode zstd gzip`, `next.config` içinde `compress: false`. Böylece çift sıkıştırma olmaz ve tek iş parçacıklı Node render'a kalır. | CDN yapar |
| Önbellek başlığı | Next `/_next/static/*` için `immutable` başlığını zaten verir. HTML/RSC yanıtına Caddy'de önbellek başlığı **eklenmez**. | CDN |
| SSE ve akış | Caddy `text/event-stream` ve uzunluğu belli olmayan yanıtları kendiliğinden anında iletir; `flush_interval` gerekmez. Akış yolunu ayrı `handle` ile `encode` dışında tutmak (klinik `deploy/windows/Caddyfile`) güvenli tercihtir. 15–30 sn'lik kalp atışı şarttır: boşta kalan bağlantıyı ara cihazlar kapatır, kopan istemci de ancak bir sonraki yazımda fark edilir (`flush_interval -1` yazılırsa Caddy, istemci kopunca isteği iptal etmez). | Fonksiyon akışı |
| Ön yükleme yükü | Tam ön yükleme, her sayfa açılışında görünen bağlantı sayısı kadar ek sunucu render'ı demektir; aynı bağlantı `staleTimes.static` süresince tekrar çekilmez. Listeyi en çok kullanılan rotalarla sınırla. T0→T1 raporuna oturumun toplam istek artışını (`agToplam`) yaz. Bu render'lar da havuzdan bağlantı alır: havuz `max` değeri `windows-sunucu-tasima` §13 bütçesinden gelir, ön yükleme için büyütülmez. | Otomatik ölçeklenir |
| Ölçüm yeri | PC'de: yerel production build, yerel PostgreSQL ve sentetik veri. Canlı sunucuda ve aynı VM'de "staging"de ölçülmez; komşu projelerle CPU paylaşılır. Sunucuya karşı yalnız gecikme profili alınır (`olcum.mjs rtt`). | Önizleme dağıtımı |

## 8. Yayından önce kontrol

- [ ] `once-sonra-olcum` T0/T1 tablosu hazır: her geçiş için ayrı karar verildi, yerel ve gecikmeli profil ölçüldü.
- [ ] Ön yükleme sözleşme testi geçiyor (kayıt yazan rotalar ⊆ liste) ve politika fonksiyonunun birim testleri geçiyor (rol yok, Save-Data, ağır rota, kayıt yazan rota).
- [ ] Ön yükleme kayıt yazmıyor. Yerel DB'de kayıt tablosu sayılır, menülü sayfada 10 sn beklenir ve sayı değişmez. Kayıt yazan sayfa açılınca tam 1 kayıt oluşur. Canlı DB'ye test yazması yapılmaz.
- [ ] Tazelik çalışıyor: kayıt eklenip listeye bağlantıyla gidilince yeni kayıt görünür. 4xx alan istekten sonra tazeleme yapılmaz. `router.back()` ile dönülen akış ayrıca denendi.
- [ ] `loading.tsx` eklenen her rotada `redirect`/`notFound` taraması boş çıktı.
- [ ] Basınca gezinme doğru: fareyle tek geçmiş kaydı oluşur (Geri tuşu bir önceki sayfaya döner), dokunmatik ve klavye normal çalışır, Ctrl+tık yeni sekme açar.
- [ ] Sunucuda (deneme alanında):
  - `curl.exe -sI --compressed https://<alan>/giris` yanıtında `content-encoding: zstd` ya da `gzip` var.
  - SSE yolunda `curl.exe -N` ile olaylar tek tek geliyor.

## Sık hatalar

| Düşünce | Gerçek |
|---|---|
| "Her bağlantıya `prefetch={true}` verelim" | Kayıt yazan rotada kullanıcı açmadan "görüntüledi" yazılır; ağır rapor her sayfa açılışında çalışır. |
| "Ön yükleme riskli, yalnız `loading.tsx` yeter" | İskelet algıyı hızlandırır, veri yine tıklamadan sonra gelir. Politikayla tam ön yükleme + istisnalar + §2 tazelik birlikte kurulur. |
| "Bayat liste için kayıtları Server Action'a çevirelim" | Bu iş mantığı değişikliğidir. Fetch sarmalı aynı tazeliği akışlara dokunmadan verir. |
| "`staleTimes.dynamic`'i yükseltelim" | Ön yüklenmemiş sayfalar da bayatlar. Tazelik yalnız tam ön yüklenen sayfalarda `static` ile yönetilir. |
| "İyimser durumu `startTransition`/`setTimeout` ile yazalım" | Yarım render kesilir: 34 ms → 119–257 ms. |
| "Her rotaya `loading.tsx` ekleyelim" | `notFound` 200 döner, `redirect` istemciye kayar. |
| "SSE için `flush_interval -1` şart" | Caddy akışı zaten anında iletir. Ezber ayar ekleme, `curl.exe -N` ile doğrula. |
| "Ölçümü aynı VM'de staging'de yapalım" | Ölçüm komşu projeleri yavaşlatır, komşular da ölçümü bozar. Ölçüm PC'de yapılır. |
