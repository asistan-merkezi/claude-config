---
name: once-sonra-olcum
description: Önce/sonra ölçüm ve kanıt standardı. Sayfa geçiş hızı (T0/T1 production derlemesi, gerçek tarayıcı, geçiş başına karar, güven alt sınırı), ekran ve PDF piksel karşılaştırması ile yayından sonra "gerçekten canlıda mı" doğrulamasını kapsar. Windows sunucu + PostgreSQL 18 düzenine göredir. Ölçüm aracı (olcum.mjs) dahildir. Kullanıcı "önce/sonra ölç", "%70 hızlandı mı", "hızlanmayı kanıtla", "performans raporu", "benchmark", "ölçüm tablosu", "canlıda ölçelim mi", "PDF değişti mi", "görsel regresyon", "ekran görüntüsü karşılaştır" ya da "iyileştirme yayında mı" dediğinde MUTLAKA bu skill'i kullan. Neyin hızlandırılacağı sayfa-hizi'na, hareket kuralları arayuz-hareketi'ne, sunucu ve yayın düzeni windows-sunucu-tasima'ya tabidir; bu skill iddianın nasıl kanıtlanacağını taşır.
---

# Önce/Sonra Ölçüm

Kural: Bir iyileştirme iddiası (hız, görünüm, PDF) yalnız aynı yöntemle ölçülmüş iki production derlemesinin karşılaştırmasıyla söylenir.

- **T0** değişiklikten önceki commit'tir, **T1** sonrakidir.
- İkisi aynı PC'de, aynı veriyle, aynı tarayıcı ve ağ profiliyle ölçülür.
- Canlı sunucu ölçüm ortamı değildir.
- Sonuç geçiş geçiş raporlanır; tutmayan geçiş açıkça yazılır.

Araç bu skill'in klasöründedir: `node <bu-skill-klasoru>/olcum.mjs <komut>`. Araç yalnız sayfa açar, bağlantı tıklar ve dosya indirir; form göndermez.

## 0. Nerede ölçülür

| Yer | Ne yapılır | Neden |
|---|---|---|
| **Geliştirme PC'si** (yerel PostgreSQL 18, sentetik veri) | T0/T1 derleme, hız ölçümü, ekran/PDF karşılaştırması | Kontrollü, tekrarlanabilir, gerçek kişisel veri yok |
| **Canlı sunucu** | Yalnız `rtt` (sağlık ucuna ~16 hafif GET) ve yayın doğrulaması (§5) | Paylaşımlı VM'de diğer projeler aynı CPU ve DB'yi kullanır: ölçüm gürültülü olur, ölçüm yükü de onları yavaşlatır. Ekranlar özel nitelikli kişisel veri taşır; performans testi bu verinin işlenme amacı değildir (KVKK m.4, m.6). Ölçülecek kod canlıda yoktur |
| **Canlıyla aynı VM'deki deneme ortamı** | **Ölçülmez** | Canlıyla aynı CPU ve DB'yi paylaşır; iki yönlü gürültü olur |
| **Ayrı, canlı boyutunda deneme VM'i** | Ölçülebilir, `--uzak-onay` ile | Araç yerel olmayan adresi bu bayrak olmadan reddeder |

**Veri:**
- Canlıdan veri kopyalanmaz, "anonimleştirilmiş" döküm de alınmaz: yarım anonimleştirme hâlâ kişisel veridir.
- Canlıdan yalnız iki şey alınır, ikisini de DB yetkilisi salt okunur rolle alır:
  - satır sayıları: `SELECT relname, n_live_tup FROM pg_stat_user_tables`
  - şema: `pg_dump --schema-only --no-owner --no-privileges`
- Sentetik veri:
  - Canlıyla aynı hacimde ve dağılımdadır (ör. bugünün randevu yoğunluğu canlının günlük ortancası).
  - Tohumludur: aynı tohum her seferinde aynı veriyi üretir.
  - Adlar Türkçedir, böylece İ/ı sıralama maliyeti gerçekçi olur.
  - E-postalar `@ornek.invalid`, telefonlar `0500 000 …` biçimindedir; kimlik numaraları gerçek bir kişiye ait olamayacak biçimdedir.
- T0 ve T1 **aynı satırları** görür:
  1. Veri T0 veritabanına bir kez yüklenir.
  2. `createdb -T olcum_t0 olcum_t1` ile kopyalanır. T0 sunucusu bu sırada kapalı olmalıdır: şablon veritabanına bağlı oturum varsa komut hata verir.
  3. T1'in yeni migration'ları yalnız kopyaya uygulanır.
  4. İkisinde de `VACUUM ANALYZE` çalıştırılır.

## 1. Hazırlık (PC'DE)

```powershell
# T0 ve T1 ayrı çalışma ağaçlarında (proje klonunda çalıştırılır): kendi çalışma kopyana ve commit'lenmemiş işe dokunulmaz
git worktree add --detach C:\olcum\t0 <T0-commit>
git worktree add --detach C:\olcum\t1 <T1-commit>
# Her ağaçta: env dosyasını elle yaz → npm ci → npm run build → production sunucusu
#   C:\olcum\t0> npx next start -p 3100 -H 127.0.0.1     (standalone: $env:PORT=3100; $env:HOSTNAME='127.0.0.1'; node .next\standalone\server.js)
#   C:\olcum\t1> npx next start -p 3101 -H 127.0.0.1
Invoke-RestMethod http://127.0.0.1:3100/api/saglik; Invoke-RestMethod http://127.0.0.1:3101/api/saglik   # sürümler T0/T1 commit'i mi?
# Araç klasörü: projeye paket eklenmez, ölçülen ağaçlar değişmez. olcum.json ve ölçüm komutları burada
New-Item -ItemType Directory -Force C:\olcum\arac | Out-Null; cd C:\olcum\arac
npm init -y | Out-Null; npm i -D playwright-core   # tarayıcı indirmez, sistem Chrome/Edge kullanılır
Copy-Item <bu-skill-klasoru>\olcum.mjs .
```

- **Env dosyası elle yazılır** (`.env.production.local`).
  - `DATABASE_URL` yerel ölçüm veritabanını (`127.0.0.1`) gösterir.
  - SMS, e-posta ve entegrasyon anahtarları yoktur; zamanlanmış işler kapalıdır.
  - Projenin `.env.local`'ı körü körüne kopyalanmaz: canlı adres taşıyorsa ölçüm canlıya yazar.
- **Dev sunucusu (`next dev`) ölçülmez**: istek anında derleme sonucu çarpıtır.
- **Adres `localhost` değil `127.0.0.1`'dir**: Windows'ta `localhost` önce `::1`'i dener.
- **Ölçüm kullanıcısı en yaygın roldedir** (ör. resepsiyon, yönetici değil). Rol, ön yükleme politikasını ve sorguları değiştirir (`sayfa-hizi` §1). Kullanıcı yerel veritabanında uygulamanın kendi kayıt yoluyla açılır. Elle imzalanmış oturum belirteci kullanılmaz.
- PC'de güç planı "Yüksek performans" olur ve ölçüm sürerken başka iş yapılmaz.
- Bitince sunucular kapatılır ve ağaçlar silinir: `git worktree remove C:\olcum\t0`.

## 2. Ayar dosyası (`olcum.json`, araç klasöründe; kimlik bilgisi içermez)

```json
{
  "taban": "http://127.0.0.1:3100",
  "baslangic": "ana",
  "baglanti": { "menu": "[data-sidebar] a[href=\"{yol}\"]" },
  "rotalar": {
    "ana": { "yol": "/panel", "baslik": "Ana Ekran", "ad": "Ana Ekran" },
    "hastalar": { "yol": "/panel/hastalar", "baslik": "Hastalar", "ad": "Hastalar", "secici": "table tbody tr" },
    "galeri": { "yol": "/panel/fotograflar", "baslik": "Fotoğraflar", "ad": "Fotoğraflar", "gorseller": 8, "bosMetin": "Henüz fotoğraf yok" }
  },
  "zincir": [["hastalar", "menu"], ["galeri", "menu"], ["ana", "menu"]],
  "hazir": { "kap": "main", "baslikSecici": "h1", "iskelet": "[aria-busy=\"true\"], [data-iskelet]" },
  "gorunum": { "width": 1440, "height": 900 },
  "kararliMs": 400,
  "oturum": { "tur": "form", "yol": "/giris", "alanlar": { "#telefon": "OLCUM_TELEFON", "#sifre": "OLCUM_SIFRE" } }
}
```

- **`zincir` başlangıca döner.** Böylece sıcak turlar aynı geçişleri tekrar ölçer.
- **Hazır olma ölçütü:**
  - Kapta görünen iskelet kalmamış olmalı.
  - Rotanın başlığı **görünür** olmalı.
  - `secici` yalnız gerçek veri gelince oluşan bir öğe olmalı.
  - `gorseller: N` verilmişse ekrandaki ilk N görsel çözülmüş olmalı.
- **Gizli öğe sayılmaz:** Next 16 önceki sayfayı DOM'da gizli tutabilir. `secici` iki sürümde de aynı veriyi bulmalıdır.
- **`oturum` türleri** `yok`, `cerez` (`ad`, `deger`) ve `form` (`yol`, `alanlar`, `gonder`) şeklindedir. Değerler ortam değişkeninin **adıdır**; şifre dosyaya yazılmaz.

## 3. Hız ölçümü

```powershell
$env:OLCUM_TELEFON='…'; $env:OLCUM_SIFRE='…'                                   # yerel ölçüm kullanıcısı
node olcum.mjs rtt https://<deneme-alani>/api/saglik                              # kullanıcıların ağından: ortanca → --gecikme
node olcum.mjs calistir --ayar olcum.json --taban http://127.0.0.1:3100 --kok C:\olcum\t0 --etiket T0 --tur 10 --cikti t0.json
node olcum.mjs calistir --ayar olcum.json --taban http://127.0.0.1:3101 --kok C:\olcum\t1 --etiket T1 --tur 10 --cikti t1.json
node olcum.mjs calistir --ayar olcum.json --taban http://127.0.0.1:3100 --kok C:\olcum\t0 --etiket T0b --tur 10 --cikti t0b.json
node olcum.mjs karsilastir t0.json t0b.json                                       # kararlılık: her geçiş ±%10 içinde olmalı
node olcum.mjs karsilastir t0.json t1.json --md rapor.md --hedef 70
# Gecikme profili: aynı üç koşu --gecikme <rtt ortancası> ile (t0-g.json, t1-g.json) → ayrıca karşılaştır
```

- **Ana metrik `gorsel`'dir:** bağlantıya basma anından, gerçek içeriğin boyandığı ve `kararliMs` boyunca geri gitmediği ana kadar geçen süre. İskeletin göründüğü an "hazır" değildir.
- **Basarak gezinmenin (`sayfa-hizi` §3) kazancı sayılara girmez.** Otomasyon basıp hemen bırakır; kazanç kullanıcının basılı tuttuğu süredir. Raporda yalnız "ayrıca basma anında gezinme var" diye not düşülür; sayı verilmez, yüzdeye eklenmez.
- **Soğuk ve sıcak ayrı raporlanır.** Tur 1 ilk ziyarettir; sonraki turlar yönlendirici önbelleği ve ön yükleme etkisini gösterir.
- **İki profil vardır:** yerel (ek gecikme yok) ve gecikmeli (`rtt` ortancası). Gecikmeli profil kullanıcıların bağlandığı ağdan, ör. klinikteki bir PC'den ölçülür.
  - Bu profilde araç bir gecikme vekili açar. Uygulama isteği vekilsiz gelmiş gibi görür: Host, Origin, Referer ve mutlak yönlendirmeler çevrilir. Giriş köken denetimine (Better Auth "Invalid origin") takılmaz; ölçülen koda `trustedOrigins` gibi bir şey eklenmez.
  - Sayfa mutlak bir adresle ölçülen kökenden çıkarsa araç koşuyu hatayla durdurur. Env'deki taban adresleri (`BETTER_AUTH_URL`, `NEXT_PUBLIC_*`) düzeltilir. Menü bağlantıları mutlak adresle yazılmışsa bu profil o uygulamada kullanılamaz; raporda belirtilir.
- **Kararlılık denetimi:** T0 → T1 → T0b sırasıyla ölçülür. T0 ile T0b arasında ±%10'u aşan geçiş varsa ortam kararsızdır (ısınma, arka plan işi) ve ölçüm geçersizdir.
- **Karar her geçiş için ayrı verilir; ortalama karar ölçütü değildir.**

| İşaret | Anlamı | Raporda |
|---|---|---|
| ✅ | T1 ortancası ≤ 0,30 × T0. En az 8 örnek varsa, önyüklemeyle (bootstrap) hesaplanan %95 alt sınır da ≥ %70 | "Hedefi tuttu" |
| 🟡 sınırda | Ortanca hedefi geçti ama alt sınır geçmedi | "Kanıtlanmadı" |
| ⚪ kare tabanı | T0 zaten çok kısa: hedef 2 karenin altına iniyor ve T1 ≤ 3 kare | Tutmuş **sayılmaz**; gecikmeli profilde ayrıca gösterilir |
| ❌ | Ortanca hedefi geçmedi | Neden ve plan ile yazılır |

- Rapordaki iddia için `--tur 10` kullanılır. `--tur 3` hızlı denemedir; araç az örnekte alt sınır hesaplamaz ve bunu not düşer.
- `karsilastir` farklı yöntemle ölçülmüş dosyaları (gecikme, bekleme süreleri, kararlılık penceresi, pencere boyutu, tur sayısı) **reddeder**. JSON elle düzeltilmez, yeniden ölçülür.
- Tutmayan geçiş için şunlar yapılmaz:
  - geçene kadar yeniden ölçmek;
  - aykırı değer ayıklamak;
  - tanımı sonradan değiştirmek ("iskelet göründü", "1,7 kat hızlı");
  - yalnız iyi çıkan profili raporlamak.
- 🟡 için önceden duyurulan **tek** ek koşu yapılabilir; iki sonuç da raporda kalır.

## 4. Ekran ve PDF karşılaştırması

```powershell
node olcum.mjs ekran --taban http://127.0.0.1:3100 --yol /panel/hastalar --cikti t0-hastalar.png        # T1 için 3101
node olcum.mjs gorsel-karsilastir t0-hastalar.png t1-hastalar.png
node olcum.mjs pdf-indir --taban http://127.0.0.1:3100 --ayar olcum.json --yol /tedarikci/12 --dugme "text=PDF İndir" --cikti t0-cari.pdf
node olcum.mjs pdf-indir --taban http://127.0.0.1:3101 --ayar olcum.json --yol /tedarikci/12 --dugme "text=PDF İndir" --cikti t1-cari.pdf
node olcum.mjs gorsel-karsilastir t0-cari.pdf t1-cari.pdf      # beklenen: "Sonuç: aynı"; fark varsa çıkış 1
```

- **Ekran:** animasyonlar sona sarılır ve imleç gizlenir. Tasarım değişikliğinde ekranlar farklı çıkar; fark yan yana incelenir: bilinçli değişiklik mi, kayma mı?
- **html2canvas + jsPDF PDF'i:** `pdf-indir` uygulamanın **kendi** düğmesine basar. Araç PDF'teki sayfa görüntülerini piksel piksel karşılaştırır; JPEG gürültüsü için kanal eşiği 24'tür.
  - `--bekle 0` (sayfa açılır açılmaz) en riskli andır ve mutlaka ölçülür. Ayrıca `--bekle 3000` da ölçülür.
  - Çıktıdaki "Basma anında çalışan animasyon" satırı, html2canvas'ın klonda baştan oynatacağı animasyonları listeler (`arayuz-hareketi` §3).
  - "Yazdırma medyasında animasyon" uyarısı eksik `@media print` sıfırlamasını gösterir.
- **Sunucu Chrome PDF'i (metin tabanlı):** içinde gömülü görüntü yoktur, bu yüzden piksel karşılaştırması doğrudan yapılamaz.
  - Poppler kuruluysa sayfalar görüntüye çevrilir (`pdftoppm -r 100 -png t0.pdf t0`) ve sayfa sayfa karşılaştırılır.
  - Metin `pdftotext` ile çıkarılıp karşılaştırılır (Türkçe harfler, büyük "İ").
  - Poppler yoksa şablonu gösteren önizleme sayfası `ekran --yazdir --tam` ile çekilir.
- **Örnekler:** uygulamanın ürettiği her belge türü (teklif, cari, rapor, fatura…) karşılaştırılır; uygulama destekliyorsa mobil görünüm de. Örnekler arasında üstü çizili satır, "İ" içeren başlık ve çok sayfalı bir belge mutlaka bulunur.
- **Git Bash'te `--yol /x` dosya yoluna dönüşür.** `MSYS_NO_PATHCONV=1` ile çalıştırılır ya da PowerShell kullanılır; araç bu durumu yakalar.

## 5. Yayından sonra: iyileştirme gerçekten canlıda mı?

Canlıda Playwright çalıştırılmaz ve hiçbir kişi ekranı açılmaz. Aşağıdakiler tutmadan raporda "yayında" yazılmaz:

```powershell
# HERHANGİ BİR PC'DE: canlının sürümü ve ölçülen commit'i içerip içermediği
Invoke-RestMethod https://<alan>/api/saglik                         # sürüm/commit
git merge-base --is-ancestor <T1-commit> <canli-commit>; if ($?) { 'ölçülen kod canlıda' } else { 'YAYINDA DEĞİL' }
git diff --stat <T1-commit> <canli-commit>                          # ölçümden sonra başka değişiklik girdi mi?
curl.exe -sI --compressed https://<alan>/giris                      # sıkıştırma ve başlıklar (sayfa-hizi §7)
# SUNUCUDA: servis yeni paketle yeniden başladı mı → windows-sunucu-tasima'daki yayın doğrulaması
```

**Pasif teyit:** gerçek kullanıcıların gezinme istekleri Caddy JSON erişim günlüğünden okunur. Yayından önceki 7 gün ile sonraki 7 gün karşılaştırılır; sonraki dönemin ilk günü sayılmaz, çünkü açık sekmeler eski JS'te kalır.

```powershell
# SUNUCUDA. Çıktıda yalnız yol, adet ve ortanca olur: adres satırında arama metni (kişi adı) bulunabilir, tam URI yazdırılmaz
Get-Content <caddy-gunlugu> | ForEach-Object { $_ | ConvertFrom-Json } |
  Where-Object { $_.request.headers.Rsc -and -not ($_.request.headers.'Next-Router-Prefetch' -or $_.request.headers.'Next-Router-Segment-Prefetch') } |
  Group-Object { ($_.request.uri -split '\?')[0] } |
  ForEach-Object { $d = @($_.Group.duration | Sort-Object); '{0,-30} n={1,6} ortanca={2:N0} ms' -f $_.Name, $_.Count, ($d[[int]($d.Count / 2)] * 1000) }
```

- Bu teyit kanıt değildir; yalnız sunucu payını gösterir.
- Laboratuvarda sunucu payı düşen geçişlerde canlı ortanca da belirgin düşmelidir. Düşmüyorsa raporda "canlıda teyit edilemedi" yazılır.
- Sitenin erişim günlüğü kapalıysa yayından **önce** açılır; sonradan açılırsa önce/sonra karşılaştırması yapılamaz.

## 6. Rapor

1. **Yöntem satırı:**
   - T0/T1 commit'leri, tarayıcı sürümü, profil (yerel / +N ms), örnek sayısı.
   - Veri hacmi ve "sentetik veri, canlı/kişisel veri kullanılmadı".
   - "Süre = basma → gerçek içerik boyandı".
2. **`karsilastir --md` tablosu.** Bu tablo düzeltilmez, olduğu gibi konur.
3. **Hedefi tutmayan, 🟡 ve ⚪ geçişler** tek tek yazılır. Her biri için ölçülen değer, neden (iz: sunucu payı / istemci payı) ve plan verilir. Ana cümle bunlara göre kurulur: "30 geçişten 27'si hedefi tuttu", "tümü %70 hızlandı" değil.
4. **Basarak gezinme notu** ve oturum ağ toplamı: ön yükleme kaç istek ve KB ekledi?
5. **PDF/ekran sonucu:** "5/5 belge piksel olarak aynı" ya da farkın bölgesi ve açıklaması.
6. **Canlı teyidi** (§5) ve tarihi.

## Sık hatalar

| Düşünce | Gerçek |
|---|---|
| "Gerçek veri canlıda, orada ölçelim" | Paylaşımlı VM'de ölçüm gürültülüdür, ölçüm yükü diğer projeleri yavaşlatır; ekranlar kişisel veri taşır; ölçülecek kod canlıda değildir. |
| "Aynı VM'deki deneme ortamında ölçeriz" | Canlıyla aynı CPU ve DB'yi paylaşır. |
| "Canlı dökümünü anonimleştirip PC'ye aldım" | Yarım anonimleştirme kişisel veridir. Sentetik veri ve yalnız satır sayıları kullanılır. |
| "`next dev`'de ölçtüm" | İstek anında derleme süreleri çarpıtır. Production derlemesi ölçülür. |
| "Ortalama %72, hedef tuttu" | Karar geçiş başınadır; tutmayan geçiş ortalamaya gömülmez. |
| "Bir kez daha ölçeyim, belki geçer" | Tek, önceden duyurulan ek koşu yapılır ve iki sonuç da raporda kalır. |
| "İskelet 50 ms'de geliyor, hızlandı" | Hazır = gerçek içerik boyandı. |
| "T1'i ertesi gün ölçtüm" | T0/T1/T0b aynı oturumda, aynı makinede ölçülür. |
| "Ekran aynı, PDF'e bakmaya gerek yok" | html2canvas animasyonları klonda baştan oynatır; PDF ayrıca karşılaştırılır. |
| "Commit'i sonra yazarım" | `--kok`/`--commit` verilir; araç aynı commit'li T0/T1'i uyarır. |
