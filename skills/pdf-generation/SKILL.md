---
name: pdf-generation
description: Web uygulamasından PDF üretim standartları (teklif, fatura, rapor, sözleşme, form çıktıları). Kullanıcı PDF oluşturma, PDF indirme butonu, teklif/rapor PDF'i, form çıktısı, Puppeteer/html2canvas ile PDF, sunucu tarafı PDF veya PDF şablonu istediğinde MUTLAKA bu skill'i kullan. "PDF oluştur", "PDF indir", "teklifi PDF yap", "rapor çıktısı al", "form çıktısı", "yazdırılabilir versiyon" gibi ifadeler geçtiğinde de kullan. Mobil uyumlu, Türkçe karakter sorunsuz, çok sayfalı PDF üretimi sağlar. Windows sunucuda sistem Chrome ile sunucu PDF'ini (puppeteer-core, sınırlı ağ, sıra/zaman aşımı), html2canvas yakalamasında animasyon ve büyük harf (İ) tuzaklarını ve önce/sonra PDF karşılaştırmasını kapsar.
---

# PDF Generation

Web uygulamalarından PDF üretim standartları (teklif, fatura, rapor, elle doldurulan form tipi belgeler). Projeye özel detaylar (belge şablonları, marka öğeleri, alan içerikleri) CLAUDE.md'dedir — bu skill evrensel üretim desenini taşır.

## Yöntem seçimi

**Varsayılan: sunucu tarafı gerçek PDF.** Windows sunucuda `puppeteer-core` + sistem Chrome/Edge kullanılır (aşağıda); `@sparticuz/chromium` yalnız Vercel'deyken geçerlidir.

Karar sorusu — "metin seçilebilir olmalı mı?" DEĞİL, şu:

> **Belgede modern CSS var mı? (Tailwind v3+/v4, CSS Grid `col-span-N`, `oklch()`, `color-mix()`, custom property'li renkler)**

Varsa **html2canvas KULLANMA.** html2canvas tarayıcının layout motorunu yeniden implemente eder ve eksikleri vardır: ekranda doğru görünen sayfa PDF'te sessizce kırılır. Bu hata sınıfı yamalanarak çözülmez, her yamada bir sonraki eksik özellik çıkar.

1. **Sunucu tarafı gerçek PDF (puppeteer-core + Chrome)** — varsayılan:
   - Layout motoru gerçek Chrome'dur; CSS ne ise PDF'te o çıkar.
   - Metin seçilebilir/aranabilir, dosya küçük (tipik form < 200KB).
   - Tarayıcı başlık/altbilgisi (URL, sayfa no, tarih) `page.pdf()` içinde zaten varsayılan olarak KAPALI (`displayHeaderFooter: false`) — `window.print()`'ten kaçmak için html2canvas'a geçmeye gerek yok.
   - Bedeli: sunucuda bellek ve CPU (her eşzamanlı üretim birkaç yüz MB). Eşzamanlılık sınırı ve zaman aşımı zorunludur (aşağıda). Vercel'deyken function limitleri ve cold start.
2. **Client-side görüntü tabanlı (html2canvas + jsPDF)** — yalnızca dar bir durumda:
   - Belge basit CSS'le yazılmışsa (düz flex/blok, hex/rgb renkler, grid span yok) VE sunucu maliyeti istenmiyorsa.
   - Metin seçilemez, dosya 3-10 kat büyür.
   - Tailwind v4 kullanan bir projede bu yolu seçiyorsan `html2canvas-pro` fork'unu kullan (oklch/color-mix destekli); yine de grid span sorunu çözülmez.
3. **Programatik çizim (`pdf-lib`/`jspdf`)** — yalnızca çok basit, sabit düzenli tablolarda. Türkçe font gömme zorunlu; karmaşık tasarımda HTML → PDF tercih et.

## html2canvas'ın bilinen kırılma noktaları

Bu yolu seçtiysen ya da devraldığın kodda varsa, bilinen kırılmalar:

- **Tailwind v4 renkleri:** `color-mix(in oklab, ...)` / `oklch()` parse edilemez → üretim sessizce başarısız olur veya renkler bozulur. `html2canvas-pro` bunu çözer, diğerlerini çözmez.
- **CSS Grid `col-span-N`** (`grid-column: span N`) desteklenmez → element sınırsız genişlikte hesaplanır, içerik sağdan kesilir. Ekranda sorun görünmez.
- **`display: none`** ile gizlenmiş şablon boş canvas verir; `position: absolute; left: -9999px` kullan.
- **Harici/CORS'suz görseller** sessizce boş çıkar.
- **Animasyonlar klonda baştan başlar.** 1.4.1 kaynağında doğrulandı: stiller animasyon sıfırlanmadan ÖNCE okunur.
  - Giriş animasyonu olan bölüm ya da ata öğe (ör. `main` sayfa girişi) PDF'e ilk karesiyle girer: yazı ve üstü çizili çizgi 1–2 px kayar, bölüm soluk çıkar.
  - "PDF'ten önce bekle" bunu çözmez.
  - Çare: yakalama rotalarında giriş animasyonu olmaz; sayfa içinden alınan PDF'te giriş işareti yalnız animasyon süresince durur (`arayuz-hareketi` §3).
  - Yeni kodda `onclone` içinde klona `*,*::before,*::after{animation:none!important;transition:none!important}` eklenebilir. html2canvas parametreleri dondurulmuş projede (CLAUDE.md) `onclone` eklemek parametre değişikliğidir ve yapılmaz.
- **`text-transform: uppercase` dile bakmadan büyütür** (`toUpperCase()`): "Hasta işlemleri" PDF'te "HASTA IŞLEMLERI" olur. Büyük harf metnin kendisine yazılır ya da `toLocaleUpperCase('tr-TR')` kullanılır.
- **Ayrı `translate`/`scale`/`rotate` özellikleri okunmaz**, yalnız `transform` okunur: yakalanan alanda kalıcı kaydırma `transform` ile yazılır.
- **`line-through` çizgisi yaklaşık yere çizilir.** 1.4.1 kaynağında `text.bounds.top + middle` hesaplanır ve kaynakta "TODO" notu vardır. Ölçüldü: Segoe UI ve Georgia'da tarayıcıdan 1 CSS px aşağıda (`scale: 2`'de 2 px), Arial'da aynı yerde.
  - Yakalanan alanda üstü çizili değer için çizgi CSS kutusu olarak çizilir; html2canvas kutuyu tarayıcının yerleştirdiği yere birebir koyar (ölçülen fark 0 px):
  - `.ustu-cizili{position:relative;display:inline-block} .ustu-cizili::after{content:'';position:absolute;left:0;right:0;top:55%;border-top:1px solid currentColor}`
  - Bu yalnız CSS değişikliğidir, html2canvas parametresine dokunmaz.
- **`content-visibility: auto`** ekran dışındaki bölümü boş bırakır; **sayaç** (count-up) ara değerle yakalanır. Yakalanan alanda ikisi de kullanılmaz.

**Teşhis yöntemi (tahmin etme, ölç):** Playwright ile gerçek Chromium'da şablonun kök elementini ve tüm doğrudan çocuklarını ölç — `offsetWidth`, `scrollWidth`, `getBoundingClientRect().width`. Üçü eşitse **CSS doğrudur, sorun html2canvas'tadır**; CSS'i yamalamaya çalışma, yöntem 1'e geç.

## Windows sunucuda: puppeteer-core + sistem Chrome (varsayılan)

Referans: klinik `lib/pdf/{browser,semafor,rota,pdf-yardimcilari}.ts`. Sunucuda `@sparticuz/chromium` kullanılmaz, çünkü Lambda derlemesidir.

- **Tarayıcı:** `CHROMIUM_PATH` sistem Chrome'u ya da Edge'i gösterir (`C:\Program Files\Google\Chrome\Application\chrome.exe`). Boşsa bilinen yollar denenir; tarayıcı bulunamazsa açık hata verilir. Kurulum `npm i puppeteer-core --save-exact` ile yapılır; tarayıcı indirmez.
- **Sertleştirme (hepsi birlikte):**
  - Ağ kapalıdır: `--proxy-server=http://127.0.0.1:9` + `--host-resolver-rules=MAP * ~NOTFOUND`.
  - İstek yakalama yalnız `data:` ve `about:blank`'a izin verir; gerisi iptal edilir ve kaydedilir.
  - Sayfada JavaScript kapalıdır (`setJavaScriptEnabled(false)`). Şablonda CSP meta etiketi bulunur: `default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'`.
  - `--renderer-process-limit=1` ve `--js-flags=--max-old-space-size=384` verilir; eklenti, senkronizasyon ve arka plan ağı kapalıdır.
  - `pipe: true` ile başlatılır. Varsayılan modda Chrome `127.0.0.1` üzerinde hata ayıklama portu açar ve aynı VM'deki diğer süreçler bu porta bağlanabilir. puppeteer-core 25 + sistem Chrome ile Windows'ta denendi.
  - `--no-sandbox` kullanılmaz: başlatma hatasını örter ve korumayı kapatır.
- **Eşzamanlılık ve zaman aşımı:**
  - Semafor en çok 2 üretime izin verir, kuyrukta en çok 8 iş bekler.
  - Sırada 20 sn'den uzun bekleyen istek `503` + `Retry-After` alır.
  - 30 sn'yi aşan üretimde Chrome süreci öldürülür ve `504` döner.
  - Her iş kendi tarayıcısını açar ve `finally`'de kapatır.
- **Üretim:**
  - HTML sunucuda, oturum ve yetki denetiminden sonra string olarak üretilir.
  - Oturumlu sayfaya `page.goto` yapılmaz: çerez aktarılmazsa PDF'e giriş ekranı basılır, aktarılırsa oturum Chrome'a taşınır.
  - Sıra: `setContent(html, { waitUntil: 'load' })` → `emulateMediaType('print')` → `page.pdf({ format: 'A4', printBackground: true, displayHeaderFooter: false, margin })`.
  - Hareket kuralları print medyasıyla gelir (`arayuz-hareketi` §2.4).
- **Font:**
  - Türkçe glifli font (latin + latin-ext) base64 woff2 olarak şablona gömülür, `font-display: block` verilir. Sunucunun sistem fontlarına güvenilmez. Base64 derlemede pakete giren bir modülden gelir (klinik: `lib/pdf/fonts/inter-base64.ts`). Font çalışma anında dosyadan okunacaksa (`readFileSync`) dosya standalone pakete `outputFileTracingIncludes` ile açıkça eklenir ve sunucuda denenir.
  - `page.pdf()` yazı tiplerinin yüklenmesini kendisi bekler (`waitForFonts` varsayılan açık).
  - `displayHeaderFooter` ile `footerTemplate` kullanılırsa, şablon sayfanın fontlarını görmez; fontu kendi içine gömer.
- **Rota kapısı:**
  - Oturum, rol ve tenant denetlenir.
  - Kullanıcı başına hız sınırı uygulanır; sayaç okunamazsa istek reddedilir.
  - Yanıt başlıkları `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, `Content-Disposition: attachment` olur.
- **Kaynak bütçesi:** eşzamanlı üretim sayısı × Chrome tepe belleği `windows-sunucu-tasima` §13 RAM bütçesine yazılır.
- **Servis olarak çalışırken (NSSM, `NT SERVICE\<servis>`):** "yerelde çalışıyor, serviste `Failed to launch the browser process`" tipik belirtidir. Önlemler:
  - Ortam değişkenleri `AppEnvironmentExtra` ile eklenir. `AppEnvironment` ortamın tamamını değiştirir: `SystemRoot` ve `TEMP` kaybolur, Chrome açılmaz. `nssm set <servis> AppEnvironmentExtra A=1` de listenin tamamını yazar: önce `nssm get <servis> AppEnvironmentExtra` ile mevcut satırlar alınır ve yenileriyle birlikte verilir, yoksa `DATABASE_URL` gibi değişkenler silinir.
  - Her projenin kendi TEMP klasörü olur ve servis hesabına yazma izni verilir (`icacls <klasör> /grant "NT SERVICE\<servis>:(OI)(CI)M"`). Chrome geçici profilini buraya açar.
  - `AppKillProcessTree 1` ayarlanır: servis durunca Chrome alt süreçleri de kapanır.
  - Teşhis için bir kez `dumpio: true` açılır ve Chrome'un hata çıktısı NSSM `AppStderr` dosyasında okunur.
  - Artık Chrome süreçleri yalnız komut satırında kendi TEMP yolu geçenler seçilerek temizlenir. `taskkill /im chrome.exe` kullanılmaz: aynı VM'deki diğer projelerin PDF'ini de öldürür.
  - Deneme etkileşimli oturumda değil, servis hesabıyla yapılır.
- **Mevcut `/yazdir/[id]` sayfası korunacaksa (`setContent` yerine `goto`):**
  - Kullanıcının oturum çerezi Chrome'a aktarılmaz.
  - Rota yetkiyi denetler ve belgeye bağlı, 60 sn ömürlü, ayrı anahtarla imzalı bir belirteç üretir. Yazdırma sayfası yalnız bu belirteci kabul eder; belirteç geçersizse `notFound()` döner, yönlendirme yapmaz.
  - `/yazdir/*` dışarıya Caddy'de kapalıdır; sayfaya iç adresten (`127.0.0.1`) gidilir. İstek süzgeci yalnız bu iç adrese ve `data:`'ya izin verir.
  - Sayfada beklenen işaret (ör. `[data-pdf-belge]`) yoksa PDF basılmaz: giriş ekranı PDF'e girmez.
- **Chrome güncellemesi:** sunucuda Chrome kendini günceller. Her yayından ve Chrome güncellemesinden sonra gerçek Chrome'la PDF üreten bir duman testi çalıştırılır.

## Vercel'deyken: Puppeteer + `@sparticuz/chromium` tuzakları

Sunucuya taşınan projede bu bölümün yalnız ortak maddeleri geçerlidir: `setContent`, base64 gömme, font, emoji, sayfa kırılımı ve kod hijyeni. Bunlar sırayla en çok zaman kaybettiren maddelerdir:

- **Sürüm eşleştirme (en kritik):** `puppeteer-core` ile `@sparticuz/chromium` AYNI Chrome sürümüne exact-pin edilmeli. Uyumsuzluk CDP protokol hatası verir ve hata mesajı yanıltıcıdır. Doğrulanmış çift: `puppeteer-core@25.1.0` + `@sparticuz/chromium@149.0.0` (Chrome 149). `npm update` bunu tekrar bozabilir — pinli tut.
- **`headless`:** yeni sürümlerde `chromium.args` zaten shell-mode flag'i içerir; `headless: true` yerine `headless: "shell"` kullan, çakışan mod verme.
- **Auth arkasındaki sayfalar:** `page.goto()` KULLANMA — login ekranını PDF'e basar. HTML'i sunucuda string olarak render edip `page.setContent(html, { waitUntil: 'networkidle0' })` kullan.
- **`setContent` ile göreli yollar kırılır:** logoyu base64 data URI olarak göm, CSS'i inline `<style>` olarak göm. Harici stylesheet/görsel linki yüklenmez.
- **Font eksikliği (Lambda):** Chromium'un Lambda derlemesinde sistem fontu minimaldir. Türkçe karakterler genelde sorunsuzdur ama garanti için `chromium.font(...)` veya `@font-face` ile base64 gömülü font kullan. Yerelde doğru görünüp production'da bozulan hataların çoğu budur.
- **Emoji KULLANMA:** `⚠` `🩸` gibi emoji karakterlerinin glyph'i emoji font'undan gelir; Lambda'da o font yoktur → boş kutu çıkar veya hiç görünmez. Bunun yerine **inline SVG ikon** kullan (`stroke="currentColor"`, 16-18px). Emoji font'u gömme — ~10MB'dır ve siyah-beyaz baskıda renkli emoji zaten anlamsızdır.
- **Route yapılandırması:** `export const runtime = 'nodejs'` (edge DEĞİL), `export const maxDuration = 60`, function memory 1769MB. Chromium cold start tek başına 3-6 saniye.
- **Bundle'a dahil etme:** `next.config` içinde `serverExternalPackages: ['@sparticuz/chromium', 'puppeteer-core']` (Next 14'te `experimental.serverComponentsExternalPackages`). Eksikse çalışma anında "Could not find Chromium" / ENOENT.
- **Kod hijyeni:** `chromium.executablePath()` **await** edilmeli (edilmezse Promise geçer, hata mesajı yanıltıcı olur); `browser.close()` `finally` bloğunda olmalı; route'ta `console.error` ile gerçek hata loglanmalı — sessiz 500 teşhis edilemez.
- **Sayfa kırılımı CSS ile:** `@media print { .bolum { break-after: page; } .bolum:last-child { break-after: auto; } .satir { break-inside: avoid; } }`. Sabit px genişlik verme — A4 genişliğini `format: 'A4'` belirler, içerik akar.

## Client-side desen (html2canvas + jsPDF)

Yalnızca yöntem 2'yi seçtiysen geçerlidir.

**Şablon component kuralları:**
- PDF görünümü ayrı bir component'tir (`TeklifPdfSablonu` gibi), sabit genişlikte tasarlanır (A4: 794px, 96dpi).
- Ekran dışında konumlandır (`position: absolute; left: -9999px`), `display: none` kullanma.
- Görseller CORS güvenli olmalı; şablonda hex/rgb renk kullan.
- Tam genişlikteki bölümlerde CSS Grid span yerine `flex flex-col` kullan.

**Çok sayfalı üretim:**
- Her sayfa AYRI DOM bloğu (`.pdf-sayfa`, A4 oranında sabit yükseklik), her blok ayrı `html2canvas` çağrısıyla yakalanıp `jsPDF.addPage()` ile eklenir. Satır ortasından bölünmeyi kökten çözer.
- Dinamik içerikte kalemleri sayfa kapasitesine göre grupla; kapasiteyi içerik yüksekliğinden hesapla.
- `scale: 2` (baskı netliği), JPEG `quality 0.9` (PNG dosyayı 3-5 kat büyütür).

**İndirme (mobil uyumluluk kritik):**
- Masaüstü: `pdf.save('dosya-adi.pdf')`.
- iOS Safari `save()` ile sorunludur: blob URL + yeni sekme veya `navigator.share`. Android WebView'da blob + anchor click daha güvenilir.
- Desen: `navigator.canShare` → share sheet → blob URL indirme → son çare yeni sekme. "İndiriliyor..." durumu göster.
- Dosya adı tarihli, Türkçe karakter ve boşluksuz: `teklif-{no}-{yyyy-mm-dd}.pdf`.

Not: Sunucu tarafı üretimde indirme, route'un `Content-Disposition: attachment; filename="..."` header'ıyla döndürülmesiyle olur; yukarıdaki mobil akış gerekmez.

## Belge tasarım standartları

### Ortak (her belge tipi)
- Yazdırma dostu: beyaz zemin, koyu metin; büyük renk blokları mürekkep israfıdır, marka rengini vurgu olarak kullan.
- Türkçe format: `Intl.NumberFormat('tr-TR')` ile para/sayı (`1.250,00 ₺`), tarih `gg.aa.yyyy`.
- Satır/tablo ortasından sayfa bölünmesi yok (`break-inside: avoid`).

### Ticari belgeler (teklif, fatura, makbuz, sözleşme)
- **HER sayfada** üstbilgi (logo + belge adı) ve altbilgi (sayfa no, tarih, iletişim) — sayfalar ayrı dolaşabildiği için her sayfanın kime ait olduğu anlaşılmalı.
- İlk sayfada belge kimliği bloğu (no, tarih, taraflar) net şekilde.
- Tablo başlık satırı her sayfada tekrar eder; sayısal kolonlar sağa hizalı.
- Toplam/özet bloğu son sayfada: ara toplam, KDV, genel toplam ayrı satırlar.

### Elle doldurulan formlar (hasta kayıt, başvuru, anket)
- **Logo ve başlık yalnızca 1. sayfada** — tekrar eden üstbilgi doldurma alanını daraltır. Çok sayfalı ve ayrılma riski varsa sadece küçük altbilgi (`s. 2/3`), logo değil.
- Belgenin bütünlüğünü son sayfadaki imza bloğu sağlar.
- Doldurma çizgileri arası en az 10mm (el yazısı için); çizgi açık gri (`#d1d5db` civarı), 1px.
- Checkbox en az 12×12px, etiketle arası boşluk yeterli.
- Onay/rıza metinleri küçük punto olabilir ama okunabilirlik sınırının altına inme.
- Bölüm başlıkları arasında tek ayırıcı yeter; üst üste çizgi görsel gürültüdür.

## Kalite kontrol listesi

- [ ] **PDF gerçekten indirilip AÇILDI** — `tsc --noEmit` / `lint` / `build` temizliği yeterli DEĞİL
- [ ] **Canlıya çıkmadan önce sunucunun deneme alanında test edildi** (Vercel'deyken: preview deployment)
- [ ] **Önce/sonra PDF piksel karşılaştırması temiz** (`once-sonra-olcum` §4): PDF'ler sayfa açılır açılmaz ve 3 sn sonra alındı; üstü çizili satırlı, "İ" başlıklı ve çok sayfalı örnek dahil
- [ ] Metin seçilebilir/aranabilir (sunucu tarafı üretimde Ctrl+F ile bir kelime bulunuyor)
- [ ] Türkçe karakterler tüm alanlarda doğru; büyük harfli başlıklarda "İ" doğru (CSS `uppercase` yok)
- [ ] Emoji karakteri yok; ikonlar inline SVG
- [ ] Hiçbir metin sağ/alt kenardan kesilmiyor; tüm sayfalar aynı genişlikte
- [ ] Satır/tablo ortasından sayfa bölünmesi yok
- [ ] Logo ve görseller çıktıda görünüyor
- [ ] Dosya boyutu makul (form < 500KB, teklif < 2MB)
- [ ] Para/tarih formatları tr-TR
- [ ] (Client-side seçildiyse) iOS ve Android'de indirme test edildi
- [ ] (Sunucu PDF'i) aynı anda 3+ istek denendi: 2'si üretildi, fazlası sırada bekledi ya da 503 aldı; takılan üretim 30 sn'de kesildi
- [ ] (Sunucu PDF'i) servis hesabıyla denendi. Poppler kuruluysa `pdffonts belge.pdf` yalnız gömülü fontu gösteriyor (`emb yes`, sistem yedeği yok). PDF'te Ctrl+F ile "İ" içeren kelime ve "₺" bulunuyor.

## Çıktı formatı

- Kod dosya yollarıyla: şablon (server component / HTML string üreteci) + route (`/api/.../pdf`) + varsa indirme yardımcısı ayrı ve net.
- Kurulum (sunucu): `npm install puppeteer-core --save-exact` + `CHROMIUM_PATH`. Vercel'deyken: `npm install puppeteer-core@25.1.0 @sparticuz/chromium@149.0.0 --save-exact`. Client-side seçildiyse: `npm install jspdf html2canvas-pro`.
- Sürüm pinlemesinin NEDEN exact olduğunu koda kısa yorumla yaz — sonraki `npm update` bunu bozmasın.
