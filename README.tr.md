<img src="build/icon.png" width="96" align="right" alt="" />

# Tenki's MCTuber

Minecraft skinin, webcam'inle hareket eder. Kendi karakterinle yayın aç, görüşmelere katıl ya da video hazırla. Canlı kamerayla da olur, elindeki hazır bir videoyla da.

[English](README.md)

![Uygulama, karakter blok dans pistinde dans ediyor](docs/screenshot.png)

## Kurulum

[Releases](../../releases) kısmından bilgisayarına uygun dosyayı indir. Bir webcam, ağzı sesinle oynatmak istersen bir de mikrofon yeter. Uygulama imzalı olmadığı için bilgisayarın ilk açılışta uyarabilir.

- **Windows 10 ya da 11**: `Tenkis-MCTuber-Setup-….exe` dosyasını aç. Uyarı çıkarsa **Ek bilgi**, sonra **Yine de çalıştır** de.
- **Mac, macOS 13 ve üstü, Apple çipli ya da Intel**: `Tenkis-MCTuber-…-mac.dmg` dosyasını aç, uygulamayı **Uygulamalar**'a sürükle. Aç ve çıkan uyarıyı **Bitti** ile kapat. Sonra **Sistem Ayarları → Gizlilik ve Güvenlik**'e gir, aşağı inip **Yine de Aç** de. Bu yalnızca bir kez gerekir. Mac sorunca kameraya ve mikrofona izin ver.
- **Linux, 64 bit Intel ya da AMD**: `Tenkis-MCTuber-…-linux.AppImage` dosyasına program olarak çalışma izni ver (dosyanın özelliklerinden ya da `chmod +x` ile), sonra aç.

## Hızlı başlangıç

1. **Karakter**: skininin PNG dosyasını seç, pencereye sürükle ya da Minecraft kullanıcı adını yaz.
2. **Kamerayı başlat**'a bas, düz otur ve **Ortala**'ya (ya da `C`) bas.
3. **Takip**: masa başında oturuyorsan **VTuber**'ı, kameraya yakın ayaktaysan **Ayakta**'yı, bacakların da oynasın istiyorsan **Tüm vücut**'u seç. Her biri kendi kamerasını, hassasiyetini ve kadrajını hatırlar.
4. **Yayın**: adresi kopyala, OBS'e Tarayıcı kaynağı olarak ekle. Arka planı şeffaf gelir.

## Karakteri yayına ya da görüşmeye eklemek

1. **OBS ya da Streamlabs, Tarayıcı kaynağı olarak (yayın için en iyisi):** **Yayın** bölümünde **Kopyala**'ya bas. OBS'te *Kaynaklar → + → Tarayıcı*'yı seç, adresi yapıştır (çoğu zaman `http://127.0.0.1:8420/overlay`) ve boyutu tuvalinle aynı yap, örneğin 1920 × 1080. Arka planı saydam gelir. MCTuber'da **OBS bağlı** yazısı çıkar. OBS'i MCTuber'dan önce açtıysan kaynak boş görünür: kaynağı seçip *Yenile*'ye bas. Özelliklerinde *Sahne etkin olduğunda tarayıcıyı yenile* işaretliyse OBS bunu sahneye her geçişte kendi yapar.
2. **Discord, Zoom ya da Teams, kameran olarak:** Windows'ta **Yayın** bölümünde bir kez **Kamerayı kur**'a bas, sonra görüşmede kamera olarak *Tenki's MCTuber*'ı seç. Bunun için OBS gerekmez. Mac ve Linux'ta karakteri yukarıdaki gibi OBS'e ekle, OBS'te *Sanal Kamerayı Başlat*'a bas ve görüşmede OBS'in kamerasını seç.
3. **Pencere paylaşabilen her uygulama:** **Çıkış penceresi**'ne bas ve o pencereyi paylaş. İçinde yalnızca karakter olur, arka plan seçmediysen yeşil görünür. OBS'te yeşili *Chroma Key* filtresiyle kaldırabilirsin.

Yayında ya da görüşmede MCTuber açık kalsın, takibi o yapıyor. Diğer pencerelerin, tam ekran oyunun bile arkasında durabilir.

Ayarların, skinin ve yüzlerin Windows'ta `%APPDATA%\Tenki's MCTuber`, Mac'te `~/Library/Application Support/Tenki's MCTuber`, Linux'ta `~/.config/Tenki's MCTuber` klasöründe durur. **Yayın** bölümündeki **Yedek** kısmında **Dosyaya kaydet** dersen hepsi tek dosyaya girer. Onu saklayabilir ya da başka bilgisayarda açabilirsin. Arka plan resmi dosyaya girmez.

## Kamera çıkışı

Bu kısım Windows içindir. **Yayın** bölümündeki **Kamerayı kur** düğmesi, bilgisayarına *Tenki's MCTuber* adında ayrı bir kamera ekler. Windows bir kez yönetici izni ister. Sonra OBS, Discord ya da Zoom'da kamera olarak onu seç. Uygulama açık olmalı. Kamerayı kimse kullanmıyorken bilgisayarı yormaz.

- OBS'te saydam arka plan için kaynağın özelliklerinde *Çözünürlük/FPS Türü*'nü *Özel*, *Video Formatı*'nı *ARGB* yap.
- Kamerayı aynı bölümden kaldırabilirsin. Uygulamayı kaldırırken de kalkar, Windows yine izin ister.
- Uygulama kapalıyken kamera seçilirse yeşil sarı bir deneme görüntüsü çıkar. Uygulamayı açınca düzelir.

**Kendini ve karakteri birlikte çekmek:** bir kamerayı çoğu zaman tek uygulama kullanabilir. Kamerayı OBS'e bırak. OBS'te *Sanal Kamerayı Başlat*'ın yanındaki çarka bas, *Çıktı Türü*'nü *Kaynak* yap, kameranı seç ve başlat. MCTuber'da kamera olarak *OBS Virtual Camera*'yı seç. Kamera meşgulse uygulama bunu tek düğmeyle önerir.

## Dans videosu çekmek

**Takip** kısmında **Kamera ayarı**'nı **Tüm vücut** yap, tüm vücudun kamerada görünsün. Ortala ve Kaydet artık 3'ten geri sayar, yerini almaya vaktin olur. Karakter geç kalıyorsa **Algı hassasiyeti**'ni yükselt, titriyorsa düşür.

**Kaydet**, karakteri ve arka planı birlikte videolarının içindeki `Tenki's MCTuber` klasörüne kaydeder (Mac'te *Filmler*). Yatay ya da dikey çekebilirsin. Arka plan Şeffaf ise video da şeffaf olur.

## Hazır video kullanma

Bunun için kamera gerekmez. **Video** kısmını aç, bir dosya yükle ya da pencereye sürükle: karakterin videodaki kişiyi taklit eder, konuşsa da el kol hareketi yapsa da dans etse de. Birkaç kişi varsa takip edilecek olana tıkla.

- **OBS'e gönder**, Tarayıcı kaynağı için adresi kopyalar. Video oynarken karakter OBS'te canlı görünür. Videonun sesi OBS'e Masaüstü Sesi'nden gelir.
- **Baştan kaydet**, videonun tamamını senin karakterinle ve sesiyle kaydeder.

Kameranın sabit durduğu videolar en iyisidir. Bacakların da oynaması için tüm vücut görünmeli. Video bilgisayarından çıkmaz. Videoyu başkası çektiyse paylaşmadan önce kullanma iznin olduğundan emin ol.

## Neler var

- Baş, göz, ağız, omuz, kol, el, bacak, dönme, çömelme ve zıplama takibi
- Elin ağzına, gözüne ya da saçına gidince karakterin eli de oraya gider, kafanın içine girmez. Ellerini birleştirince onunkiler de birleşir
- Kameranın görmediği yer uydurma hareket yapmaz, sabit kalır
- Sen ileri, geri ya da yana gidince pistte o da gider, ne kadar gideceğini ayarlarsın
- Bacakların görünmese de dönmeni, zıplamanı ve çömelmeni kalçandan ve omuzlarından anlar
- Sen belirgin kıvırınca bilekten kıvrılan eller (miktarı ayarlanır), baktığın yere bakan gözler, kaşlar ve gülümseme
- Ağzı sesin, gerçek ağzın ya da ikisi birden oynatır
- Her tür skin: klasik, ince kollu, eski 64×32 ve HD. Dış katman gerçek 3D piksellerle görünür
- Kapalı göz, konuşma ve bağırma yüzleri kendiliğinden çizilir, yüz editöründe değiştirirsin
- Yüz tasarımcısı: gözü, göz bebeğini, kaşı ve ağzı ayrı ayrı çiz, istediğin yere koy
- Pelerin, sallanan saç, isim etiketi, istersen altına bir tabure
- Yüklediğin videodaki konuşmayı, hareketleri ve dansı taklit etme
- Kamera kapalıyken duruşlar, yürüme ve dans
- Elde kılıç, kazma, mikrofon, meşale, ışık çubuğu, çiçek ya da kendi resmin
- Blok zeminler, kar, konfeti, renk filtreleri, çizgi ve parıltı, hazır ışıklar ve istediğin kadar kendi ışığın
- Renk, resim ya da video arka plan, dosyadan ya da adresten
- Bütün ayarlarda arama, her duruşa istediğin tuş
- Ayarların, skinin ve yüzlerin tek dosyada
- Tam ekran oyunun arkasında da takip
- Türkçe, İngilizce, İspanyolca, Portekizce, Almanca, Fransızca ve Rusça

## Tuşlar

`C` ortalar, `H` menüyü gizler ya da gösterir, `Ctrl+F` ayarlarda arar, `0`–`9` duruşları açar, `Ctrl+Z` yüz editöründe geri alır. Mac'te `Ctrl` yerine `⌘` kullan. Karakteri sürükleyerek çevir, `Shift` ile sürükleyerek taşı, tekerlekle yakınlaştır, çift tıklayarak sıfırla.

## Sorun olursa

- **Kamera açılmıyor**: onu kullanan diğer uygulamaları kapat. Mac'te *Sistem Ayarları → Gizlilik ve Güvenlik → Kamera* kısmında uygulamaya izin verildiğine de bak. DroidCam gibi telefon kameralarında önce telefondaki uygulamayı bağla, sonra Takip kısmından seç.
- **Yavaş çalışıyor**: Yayın kısmından **Hızlı mod**'u aç. Bu mod **Kol modeli**'ni de **Hafif** yapar: daha az yorar ama çömelmeyi ve kolları biraz daha az hassas görür. İstersen Takip kısmındaki kol ayarlarından geri alabilirsin.
- **Karakter ya da bacakları yamuk duruyor**: düz dur ve `C`'ye bas.

## Gizlilik

Kamera görüntün ve sesin bilgisayarından çıkmaz. Uygulama interneti yalnızca sen oradan bir şey isteyince kullanır: kullanıcı adıyla skin Mojang'ın sunucularından, pelerin listesi Mineskin'den, pelerin resimleri Minecraft'ın sunucusundan, arka plan da yazdığın adresten gelir.

## Kaynak koddan çalıştırma

[Node.js](https://nodejs.org/) 22 ya da üstü gerekir. `start.bat` dosyasına çift tıkla ya da klasörde `npm install`, sonra `npm start` yaz. Mac ve Linux sürümlerini [GitHub Actions](.github/workflows/build.yml) üretip deniyor.

## Yapan

Tenki. Bazı parçalar ve fikirler Niam'ın [Minecraft VTuber Engine](https://github.com/niam-n/minecraft-vtuber) uygulamasından. O ve kullanılan kütüphaneler [THIRD-PARTY.md](THIRD-PARTY.md) dosyasında. Mojang ya da Microsoft ile bağlantısı yoktur.

Kod [MIT lisansıyla](LICENSE) paylaşılıyor.
