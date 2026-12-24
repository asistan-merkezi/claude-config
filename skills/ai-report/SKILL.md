---
name: ai-report
description: Veriden LLM ile otomatik rapor/yorum üretme standartları (Anthropic API). Kullanıcı AI yorum katmanı, otomatik analiz raporu, LLM ile veri yorumlama, AI komite/persona yaklaşımı, zamanlanmış AI raporu veya prompt şablonu tasarımı istediğinde MUTLAKA bu skill'i kullan. "AI yorum eklesin", "rapor üretsin", "LLM'e yorumlat", "analiz yazısı oluştur", "prompt hazırla" gibi ifadeler geçtiğinde de kullan. Deterministik veri + kontrollü LLM yorumu ile güvenilir otomatik raporlar üretir.
---

# AI Report

Yapılandırılmış veriden LLM (Anthropic API) ile otomatik rapor/yorum üretme standartları. Projeye özel detaylar (rapor içerikleri, personalar, yasak ifadeler, gönderim kanalı) CLAUDE.md'dedir — bu skill evrensel deseni taşır.

## Temel felsefe

1. **Deterministik veri, yorumlayan LLM**: Sayılar, skorlar, hesaplamalar KODDA üretilir; LLM'e HAZIR verilir. LLM hesap yapmaz, veri uydurmaz — yalnızca verilen veriyi yorumlar. Prompt'ta bu açıkça yazılır: "Yalnızca sana verilen verileri kullan, veri dışı sayı üretme."
2. **LLM danışmandır, karar verici değil**: Rapor bilgilendirir; işlem/karar tetiklemez. Otomatik aksiyon gerekiyorsa o deterministik kuralla ayrı kurulur.
3. **Düzenlemeye tabi alanlarda dil sınırı** (finans, sağlık vb.): tavsiye dili YASAK — "almalısınız/satmalısınız" yerine "veriler X yönünde", "tarihsel olarak Y görülmüş". Zorunlu uyarı metni (ör. "yatırım tavsiyesi değildir") şablonda sabittir, LLM'in insafına bırakılmaz.

## Mimari desen

```
veri hazırlama (kod) → prompt şablonu + veri → API çağrısı → çıktı doğrulama (kod) → kayıt/gönderim
```

- Python varsayılan (`anthropic` SDK); Next.js tarafında gerekiyorsa route handler'da aynı desen.
- API key env'den (`ANTHROPIC_API_KEY`); istemci tarafına ASLA sızmaz.
- Model seçimi: rutin rapor/yorum işlerinde maliyet-etkin güncel model (Sonnet sınıfı); model adı config'te tutulur, koda gömülmez — model değişimi tek satır olmalı.
- Rapor üretimi pipeline'ın SON adımıdır; LLM hatası yazılmış veriyi geri almaz ve önceki adımları bozmaz (yorum üretilemezse rapor "yorumsuz" gönderilir veya atlanır).
- **Veri işini düşürmemek, hatayı gizlemek değildir.** Yalnızca log'a yazılan hata aylarca fark edilmeyebilir:
  - Kimlik/yetki/bakiye hatası (geçersiz anahtar, 401/403) kalıcıdır: ilk çağrıda dur, kalan kayıtları deneme, hangi ayarın yenileneceğini söyleyen mesajla sıfır olmayan çıkış kodu dön.
  - Geçici hata (429, 5xx, bağlantı) üstel beklemeyle en fazla 3 kez denenir.
  - Tek kaydın hatası döngüyü durdurmaz ama sayılır; iş sonunda hatalı > 0 ise çıkış kodu sıfır olmaz.
  - Üretilmesi beklenen kayıt varken 0 yorum üretildiyse iş "başarılı" bitmez.

## Prompt şablonu standartları

- Prompt'lar koddan AYRI dosyada yaşar (`prompts/rapor_v1.md` gibi) ve sürümlenir — prompt değişikliği kod değişikliğinden bağımsız izlenebilir olmalı.
- Şablon yapısı:
  1. **Rol tanımı**: kim olarak yazıyor (analist, komite üyesi...)
  2. **Görev**: ne üretecek, kim okuyacak
  3. **Veri bloğu**: yapılandırılmış veri (JSON veya etiketli bölümler halinde enjekte edilir)
  4. **Kurallar**: dil sınırları, uzunluk, YASAK ifadeler listesi, "veri dışına çıkma" emri
  5. **Çıktı formatı**: kesin şema (başlıklar, bölüm sırası, karakter limiti)
- Türkçe çıktı isteniyorsa açıkça belirt ve örnek ton ver; "resmi ama kuru olmayan" gibi soyut tarif yerine 1-2 örnek cümle koy.
- Değişken veri şablona string birleştirmeyle değil net ayraçlarla girer (`<veri>...</veri>` etiketleri) — LLM veri ile talimatı karıştırmasın.

## Persona / komite deseni

Tek konuya birden çok bakış açısı istendiğinde (ör. makro analist + teknik analist + risk yöneticisi):

- Tek API çağrısında tüm komite üretilebilir (prompt'ta her persona ayrı bölüm ister) — ucuz ve tutarlı; varsayılan bu.
- Personalar gerçekten bağımsız görüş üretmeliyse (birbirini görmemeli) ayrı çağrılar yapılır, sonra kod birleştirir. Maliyet farkını kullanıcıya belirt.
- Her personanın rolü, uzmanlık alanı ve ÇATIŞMA hakkı prompt'ta tanımlanır: "Personalar aynı fikirde olmak zorunda değildir" — hepsi aynı şeyi söylüyorsa komite tiyatrodur.

## Çıktı doğrulama (zorunlu katman)

LLM çıktısı doğrulanmadan kullanıcıya/kanala GİTMEZ. Kuralın prompt'ta yazması doğrulama sayılmaz; kontrol, kayıttan önce çalışan ayrı bir fonksiyondur ve testi vardır. Otomatik yayın açıksa (insan onayı yoksa) bu katman olmadan yayın yapılmaz:

- **Bitiş nedeni**: `stop_reason` `max_tokens` ise metin yarım kalmıştır, `refusal` ise yorum yoktur; ikisi de yayınlanmaz.

- **Yapı kontrolü**: JSON istendiyse parse edilir (markdown çit temizliği ile); beklenen alanlar/bölümler var mı kontrol edilir. Bozuksa 1 kez yeniden dene, yine bozuksa "yorumsuz" moda düş.
- **İçerik kontrolü** (basit kod kuralları): yasak ifade taraması (tavsiye kalıpları vb.), uzunluk sınırı, zorunlu uyarı metninin varlığı. Kural ihlalinde çıktı kullanılmaz.
- **Sayı tutarlılığı** (kritik raporlarda): LLM metninde geçen anahtar sayılar kaynaktan regex/parse ile doğrulanabilir; uyuşmazlıkta rapor işaretlenir.

## Maliyet ve izleme

- Girdi veriyi buda: LLM'e ham tablo dökme; yorum için gereken özet/öne çıkan satırları gönder. Token = para.
- Her çağrının model, token sayıları ve maliyeti loglanır; günlük zamanlanmış işlerde aylık maliyet tahmini baştan hesaplanıp kullanıcıya söylenir.
- Zamanlanmış iş aynı gün birden çok kez çalışabilir: üretmeden önce kaydın bu prompt sürümüyle zaten var olup olmadığına bakılır, varsa atlanır (`--yeniden` ile zorlanır).
- Aynı veriyle tekrar üretim (retry hariç) yapılmaz; üretilen rapor veritabanına kaydedilir (tarih, prompt sürümü, model, çıktı) — hem arşiv hem tekrar-kullanım.

## Çıktı formatı

- Kod dosya yollarıyla: veri hazırlama + prompt dosyası + üretim scripti + doğrulama ayrı ve net.
- Prompt dosyası tam haliyle verilir (özet değil).
- Sonda "Kurulum" notu: env değişkeni, tahmini çağrı maliyeti, test komutu (gerçek gönderim kapalı bayrakla).
