---
name: arayuz-hareketi
description: Arayüz hareketi ve mikro etkileşim standartları — kart kalkışı (hover), basınca küçülme, imleç ışığı, kayan sekme göstergesi, sayı sayacı, iskelet, üst ilerleme çubuğu, sayfa giriş animasyonu; hareket azaltma (prefers-reduced-motion), yazdırma/PDF'te sıfır hareket, dokunmatikte yapışkan hover, odak halkası kontrastı ve Türkçe büyük harf (İ/I) kuralı. CSS denetim aracı (hareket-denetimi.mjs) dahil. Kullanıcı animasyon, hover efekti, geçiş, "Linear/Vercel gibi canlı olsun", "kartlar kalksın", sayaç, iskelet, kayan gösterge, odak halkası, reduced motion, "PDF'te yazı kaydı / üstü çizili kaydı", "büyük harfte İ yanlış çıkıyor" dediğinde ya da CSS'e animation/transition/transform veya text-transform eklerken MUTLAKA bu skill'i kullan. Renk/tipografi brand-ui'ye, PDF üretimi pdf-generation'a, sayfa geçiş hızı sayfa-hizi'na tabidir — bu skill hareketin erişilebilir, dokunmatikte ve PDF'te güvenli olmasını taşır.
---

# Arayüz Hareketi

Kural: hareket yalnız `transform` ve `opacity` ile yapılır. Hover hareketi yalnız fareli cihazda çalışır. Hareket azaltma tercihinde ve yazdırma/PDF'te tüm hareket durur. Tek istisna "işlem sürüyor" göstergeleridir (dönen simge, ilerleme çubuğu): bunlar hareket azaltmada da çalışmaya **devam eder**. Türkçe büyük harf metnin kendisine yazılır, CSS ile yapılmaz.

Her değişiklik bu skill'in klasöründeki araçla denetlenir:

```bash
node <bu-skill-klasoru>/hareket-denetimi.mjs --css app/globals.css --kaynak app --kaynak components [--ayar hareket-denetimi.json]
```

- HATA varsa çıkış kodu 1 olur; UYARI kodu değiştirmez. Araç CI'da ya da `npm test` içinde çalıştırılabilir.
- **Eski projede kademeli geçiş:** önce `--temel-yaz hareket-temel.json` ile bugünkü bulgular kaydedilir. Sonraki her çalıştırmada `--temel hareket-temel.json` verilir; yalnız YENİ bulgular raporlanır (satır kayması bulguyu "yeni" yapmaz). Eski bulguları düzeltmek ayrı bir iştir ve kullanıcı karar verir.
- Ayar dosyası (isteğe bağlı) proje köküne konur:

```json
{
  "durumGostergeleri": ["animate-spin", "ilerleme-cubugu"],
  "acikZeminler": ["#F7F4EE", "#FFFFFF"],
  "koyuYuzeyler": [{ "secici": "[data-sidebar] :focus-visible", "zeminler": ["#16202A"] }],
  "odakHalkasi": "rgb(22 133 138 / 0.5)",
  "sayfaIsareti": { "secici": "main[data-hareket]", "sureMs": 1000 },
  "buyukHarfIzinli": ["components/kod-etiketi.tsx"]
}
```

`odakHalkasi` yalnız halka CSS'te değil de bileşen sınıflarındaysa verilir. Örnek: shadcn `ring-ring/50` = `--ring` renginin %50'si. Koyu yüzeyin halkası da token'daysa o yüzeye `"halka": "rgb(255 255 255 / 0.5)"` eklenir.

## 1. Desenler (referans: Villa Villa `globals.css`, `src/components/ui/`, `src/lib/ui/`)

| Desen | Nasıl | Dikkat |
|---|---|---|
| Kart kalkışı | Hover'da `translate: 0 -5px; scale: 1.024`, 300 ms, yaylı eğri; gölge derinleşir | Ayrı `translate`/`scale` özellikleri kullanılır, böylece basmadaki `scale` kalkışı ezmez. Karta `overflow-hidden` verilmez, yoksa alt uzantı (§2.6) kırpılır |
| Basınca küçülme | `:active { scale: .98 }`, ana eylem butonunda `.97` | Tıklama alanı korunur (§2.7) |
| İmleç ışığı | Tek bir belge dinleyicisi `--mouse-x/--mouse-y` yazar; React durumu tutulmaz | Yalnız fare + hover destekli ekranda; hareket azaltmada ve yazdırmada kapalı |
| Kayan gösterge | Aktif sekmenin altında 240 ms FLIP | Konum `transform` ile verilir (§3). İlk konum geçişsiz uygulanır. Dolgulu hap grubunda kullanılmaz (beyaz yazı beyaz zeminde kalır) |
| Sayaç | 420 ms, `tabular-nums` | Sunucu HTML'i ve son kare kesin değeri yazar; ilk tam sayfa yüklemesinde saymaz. Hareket azaltmada anında son değere geçer. Biçim tek yardımcıdan gelir (sunucu = istemci). Yakalanan (PDF) alanda kullanılmaz |
| İskelet | Işıltılı; kapsayıcıda `aria-busy="true"` / `data-iskelet` | Hareket azaltmada ışıltı durur, iskelet kalır. Yazdırmada gizlenir |
| İlerleme çubuğu | 140 ms gecikmeyle görünür (`sayfa-hizi` §3) | Durum göstergesidir, hareket azaltmada ÇALIŞIR. `pointer-events: none`, `aria-hidden`, yazdırmada gizli |
| Sayfa girişi | `main[data-hareket] > *` 450 ms opacity (+ küçük kayma), `backwards` | İşaret yalnız animasyon süresince durur; yakalama rotalarında hiç yoktur (§3) |

Belirteçler tek kaynaktan gelir. CSS'te `--ease-yay` ve `--ease-cikis` değişkenleri, JS'te aynı değerler kullanılır:

```ts
export const HAREKET = { yay: 'cubic-bezier(0.34, 1.56, 0.64, 1)', cikis: 'cubic-bezier(0.22, 1, 0.36, 1)', kaymaMs: 240, sayacMs: 420, icerikMs: 180 } as const
```

## 2. Kurallar (araç her birini denetler)

1. **Yalnız transform/opacity.** `width`, `height`, `top`, `left`, `margin`, `padding` ve `background-position` canlandırılmaz. Bunlar her karede yerleşimi yeniden hesaplatır.
2. **Giriş animasyonu `backwards` dolgu kullanır**, `forwards`/`both` değil. Tutulan son kare dönüşüm iki sorun çıkarır: öğe `position: fixed` çocuklarının kapsayıcısı olur (modal ve toast kayar), animasyon değeri de sonraki hover/disabled stillerini ezer. Gecikmeli animasyon `backwards` olmadan önce görünür, sonra kaybolup yeniden belirir. Çıkış animasyonu (son karesi `opacity: 0`) `forwards` kullanabilir.
3. **Hareket azaltma: süs durur, gösterge durmaz.**

```css
@media (prefers-reduced-motion: reduce) {
  *:not(.animate-spin, .ilerleme-cubugu), *::before, *::after { animation: none !important; }
  *, *::before, *::after { transition-duration: 0.01ms !important; scroll-behavior: auto !important; }
  .kart:hover, .ikon-kutu:hover { translate: none; scale: none; rotate: none; } /* hover kurallarından SONRA: özgüllük aynı, sıra kazanır */
}
```

   `motion-safe:animate-spin` ve `motion-reduce:animate-none` **kullanılmaz**: dönen simge durursa "yükleniyor" bilgisi kaybolur. Her yeni durum göstergesi hem `:not(...)` listesine hem ayardaki `durumGostergeleri`'ne eklenir.

4. **Yazdırma ve sunucu PDF'i (print medyası): sıfır hareket.**

```css
@media print {
  *, *::before, *::after { animation: none !important; transition: none !important; }
  .kart, .ikon-kutu { translate: none !important; scale: none !important; rotate: none !important; }
  .cam-panel, .imlec-isigi { backdrop-filter: none !important; box-shadow: none !important; }
}
```

5. **Hover dönüşümü yalnız fareli cihazda:** `@media (hover: hover) and (pointer: fine) { … }`. Aksi halde dokunmatikte "yapışkan hover" olur.
   - Tailwind 4'te `hover:` varyantı zaten `@media (hover: hover)` içindedir.
   - Tailwind 3'te `future: { hoverOnlyWhenSupported: true }` açılır.
   - Elle yazılan CSS'te media sorgusu şarttır.
6. **Kalkan öğenin altında uzantı.** Kart 2 px ve üstü kalkınca alt kenardaki imleç kartın dışına düşer: hover biter, kart iner, hover yeniden başlar ve kenarda titreme olur. Önlemi:

```css
.kart:hover::after { content: ''; position: absolute; left: 0; right: 0; top: 100%; height: 6px; } /* ≥ kalkış */
```

7. **Basınca küçülen öğe tıklama alanını korur.** Kenara yakın basışta bırakma öğenin dışına düşerse `click` ebeveyne gider. Görünmez katman şu koşulu sağlamalıdır: ölçek × (1 + 2 × inset) ≥ 1. Ölçek 0,98 için inset −%1,5; 0,97 için −%2.

```css
.buton:not(:disabled):active { scale: 0.98; }
.buton:not(:disabled):active::after { content: ''; position: absolute; inset: -1.5%; }
```

   **Aynı öğe hem kalkıp hem basılıyorsa** (tıklanabilir kart, CTA) iki katman aynı sözde öğeyi paylaşamaz: kurallar birbirini ezer, hover'ın `height: 6px`'i kalır ve basma katmanı ya hiç oluşmaz ya da 6 px'lik şeride iner; koruma sessizce bozulur. Villa Villa CTA'sındaki gibi uzantı `::before`'a, basma katmanı `::after`'a konur ve basınca kalkış geri alınır (`:active { translate: 0 0; scale: 0.98; }`). `::before` imleç ışığına ayrılmışsa ışık bir alt öğeye (`<span aria-hidden>`) taşınır.

8. **Odak halkası açık ve koyu zeminde en az 3:1 kontrast verir** (WCAG 1.4.11). Genel kural `:focus-visible { outline: 2px solid <renk>; outline-offset: 2px }` şeklindedir. Koyu yüzey (kenar çubuğu, ışık kutusu perdesi) kendi açık renkli halkasını alır. Örnek: Villa Villa'da açık zeminde `rgb(123 63 142 / .85)`, `[data-vv-sidebar]` içinde `rgb(255 255 255 / .7)`. **Ölç, varsayma:** shadcn varsayılanı `ring-ring/50` krem zeminde (#F7F4EE) 1,92:1 verir ve kalır; tam opak halka 4,02:1 verir. shadcn'de üstüne genel `outline` eklemek çift halka verir: katmansız kural bileşenlerin katmanlı `outline-none`'ını ezer. Tek halka için düzeltme token'dadır: `--ring` açık zeminde ≥3:1 verecek renge çekilir, koyu yüzeyde `[data-koyu-yuzey] { --ring: … }` ile yeniden tanımlanır. Bileşendeki `/50` saydamlığıyla birlikte ayardaki `odakHalkasi` ve yüzeyin `halka` alanıyla ölçülür.
9. **Türkçe büyük harf CSS ile yapılmaz.** `text-transform: uppercase`, `uppercase` sınıfı ve `@apply uppercase` yasaktır.
   - Sabit metin doğrudan doğru harflerle yazılır: "HASTA İŞLEMLERİ".
   - Veriden gelen metin `toLocaleUpperCase('tr-TR')` ile büyütülür; sunucu ve tarayıcı aynı sonucu verir.
   - `<html lang="tr">` varken tarayıcı ekranda doğru gösterse bile CSS yolu yine kullanılmaz:
     - html2canvas `text-transform`'u dile bakmayan `toUpperCase()` ile uygular ve PDF'te "İŞLEMLERI" çıkar (html2canvas 1.4.1 kaynağında doğrulandı).
     - Kopyala-yapıştır ve ekran okuyucu küçük harfli asıl metni alır.
     - `lang` vermeyen portal, e-posta ve şablonlarda bozulur.
   - Türkçe harf içermeyen sabit kodlar (ör. "PDF", "KDV") için `buyukHarfIzinli` kullanılır.

## 3. Yakalama (PDF) ile hareket

html2canvas belgeyi klonlar ve **klonda CSS animasyonları baştan başlar**. Kütüphane stilleri animasyonu sıfırlamadan *önce* okur. Bu yüzden giriş animasyonunun ilk karesi PDF'e girer: bölüm yarı saydam çıkar ya da yazı birkaç piksel kayar. Villa Villa Cari PDF'inde üstü çizili satır 1,5 px kaymıştı. "PDF'ten önce 500 ms bekle" bunu çözmez, çünkü klon animasyonu yine baştan oynatır.

- Yakalama rotalarında (`/yazdir`, `/pdf`) sayfa giriş animasyonu hiç yoktur.
- Sayfa içinden PDF alınan ekranlar için: giriş işareti **yalnız animasyon süresince** durur, sonra kalkar. İşaret süresi, altındaki en uzun animasyon + gecikmeden uzun olmalıdır; araç bunu `sayfaIsareti` ayarıyla denetler. Düğme bu süre dolmadan basılırsa yakalama önce işaretin kalkmasını bekler; sabit süre değil koşul beklenir, üst sınır ~1,5 sn: `while (document.querySelector('[data-hareket]') && Date.now() < son) await new Promise((r) => setTimeout(r, 50))`.

```tsx
const [sakinYol, setSakinYol] = useState<string | null>(null)
const hareket = !YAKALAMA_ROTASI.test(pathname) && sakinYol !== pathname
useEffect(() => {
  if (!hareket) return
  const t = window.setTimeout(() => setSakinYol(pathname), SAYFA_HAREKETI_SURESI_MS) // 1000
  return () => window.clearTimeout(t)
}, [hareket, pathname])
// <main data-hareket={hareket ? '' : undefined} data-yakalama={YAKALAMA_ROTASI.test(pathname) ? '' : undefined}>
```

- Yeni kodda html2canvas `onclone` içinde klona `*,*::before,*::after{animation:none!important;transition:none!important}` eklenebilir. **html2canvas parametreleri dondurulmuş projede** (ör. Villa Villa `CLAUDE.md`, `PdfActions.tsx`) parametre eklenmez; yukarıdaki işaret yöntemi kullanılır.
- Yakalanan alanda kalıcı durum gösteren dönüşüm (kayan gösterge) `transform` ile yazılır. html2canvas 1.x ayrı `translate`/`scale`/`rotate` özelliklerini okumaz. Hover dönüşümleri yakalamaya girmediği için onlarda ayrı özellik kullanılabilir.
- Yakalanan alanda sayaç ve `content-visibility: auto` kullanılmaz: ara değer ya da boş alan PDF'e girer.
- Sunucu Chrome PDF'i (`page.pdf()`) print medyasını kullanır, yani §2.4 kuralları yeter. Ayrıntılar `pdf-generation`'da.

## 4. Doğrulama

- [ ] `hareket-denetimi.mjs` sonucu 0 HATA (eski projede: temel dosyasına göre 0 yeni HATA).
- [ ] Tarayıcı testi (Playwright):

```js
await page.emulateMedia({ reducedMotion: 'reduce' })
const kalan = await page.evaluate(() => document.getAnimations()
  .map((a) => a.effect?.target?.getAttribute?.('class') ?? '')
  .filter((c) => !/animate-spin|ilerleme-cubugu/.test(c)))
// kalan.length === 0; dönen simge ve ilerleme çubuğu hâlâ animasyonlu olmalı
await page.emulateMedia({ media: 'print' })
// await page.evaluate(() => document.getAnimations().length) === 0
```

- [ ] Dokunmatik görünümde (DevTools cihaz modu) hover efekti yapışmıyor.
- [ ] Klavyeyle Tab'da her etkileşimli öğede halka görünüyor, koyu kenar çubuğunda da.
- [ ] PDF: sayfa açılır açılmaz "PDF İndir" yapıldı ve önce/sonra piksel karşılaştırması temiz (`once-sonra-olcum`). "İ" içeren başlık doğru basılıyor.
- [ ] Sunucuya uzak masaüstüyle bakarken hareket görünmüyorsa: RDP ve Windows'ta kapalı "Animasyon efektleri" ayarı tarayıcıya `reduce` bildirir. Bu hata değildir, düzeltmeye çalışılmaz.

## Sık hatalar

| Düşünce | Gerçek |
|---|---|
| "`lang="tr"` var, CSS uppercase İ'yi doğru yapar" | html2canvas `toUpperCase()` kullanır ve PDF'te "İŞLEMLERI" çıkar; kopyalanan metin küçük harfli kalır. Metni büyük harfle yaz. |
| "2 px kalkış küçük, uzantıya gerek yok" | Alt kenardaki 2 px'te imleç kartın dışına düşer ve kart titrer (§2.6). |
| "%1,5 küçülme fark edilmez" | Kenara yakın basışta `click` ebeveyne kaçar (§2.7). |
| "Hareket azaltmada her animasyonu durduralım" | Dönen simge ve ilerleme çubuğu durursa kullanıcı işlemin sürdüğünü göremez. |
| "Giriş animasyonu `both` ile kalsın" | Tutulan dönüşüm modal ve toast'ı kaydırır, hover/disabled stilini ezer. |
| "PDF'ten önce biraz bekleyelim" | Klon animasyonu baştan oynatır; çare işaret yöntemi ya da `onclone`. |
| "shadcn halkası zaten erişilebilir" | `ring-ring/50` krem zeminde 1,92:1 verir. Araçla ölç. |
| "Hover'ı `motion-safe:` içine alalım, yeter" | Dokunmatikte yapışkan hover sorunu ayrıdır; `(hover: hover)` sorgusu yine şarttır. |
