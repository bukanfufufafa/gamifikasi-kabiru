# Kabiru — Side Quest Blok Coding

Modul front-end mandiri menggunakan HTML, CSS, JavaScript, Blockly lokal, dan Three.js lokal (`lib/`). Tidak memerlukan build atau instalasi npm untuk dimainkan.

## Menjalankan

Dari folder proyek:

```sh
py -m http.server 8000
```

Buka http://localhost:8000. Seluruh library (Blockly dan Three.js) sudah tersedia secara lokal sehingga dapat dimainkan secara offline; musik dan lampu menggunakan panel DOM, bukan WebGL. Suara musik opsional dan dibuat dengan Web Audio setelah pengguna menekan Jalankan. Tidak ada layanan audio eksternal.

## Konten

| Jenjang | Quest | Materi / mekanik |
| --- | --- | --- |
| SD awal (1–3) | Robot Pengantar Bekal | Menghitung, menjumlah, merencanakan pengiriman |
| SD awal (1–3) | Studio Musik Pola | Pola AB/AAB/ABC, urutan keluaran dan perulangan |
| SD akhir (4–6) | Misi Bank Sampah | Material, pola, klasifikasi dengan kondisi |
| SD akhir (4–6) | Petani Blok | Rute, pengulangan dan sensor; contoh dan lima level lama dipertahankan |
| SMP (7–9) | Ekspedisi Robot Penjelajah | Koordinat Kartesius dan perencanaan rute |
| SMP (7–9) | Laboratorium Lampu Pintar | Boolean, DAN/ATAU, percabangan dan pengujian skenario |

Total: 20 tantangan dan satu contoh. Pemetaan materi/usia masih perlu validasi pendidik. Lampu Pintar merupakan simulasi aturan kendali, bukan simulasi fisika rangkaian listrik.

### Aturan aktivitas baru

- Musik: jenis, urutan, dan jumlah keluaran harus tepat. Pola benar yang disusul bunyi tambahan tetap gagal. Ikon dan nama alat musik membuat aktivitas dapat diselesaikan tanpa suara; tempo bukan unsur penilaian.
- Lampu: program yang sama dijalankan ulang untuk setiap kombinasi masukan relevan (2, 4, atau 8 skenario). Keadaan lampu direset menjadi belum diatur pada setiap kasus. Semua skenario harus lulus; cabang yang tidak mengatur lampu bukan otomatis berarti mati.
- Semua quest memakai rentang 1–5 bintang berdasarkan jumlah blok terhubung, termasuk blok mulai dan kondisi. Empat batas inklusif `starThresholds` menentukan 5, 4, 3, 2 bintang; di atas batas terakhir mendapat 1. Bintang diberikan hanya setelah misi selesai. Ambang Petani lama tidak diubah.
- Hasil terbaik yang sudah tersimpan tidak diturunkan ketika ambang bintang diperbarui. Pengulangan level mengikuti aturan baru.

## Struktur

- `index.html`, `levels.html`: halaman utama aplikasi dan redirect singkat.
- `css/`: `style.css` dan `activities.css`.
- `js/`: modul utama game (`config.js`, `world.js`, `interpreter.js`, `activity-view.js`, `view.js`, `editor.js`, `progress.js`, `main.js`).
- `lib/`: library lokal (`three.min.js`, `blockly.min.js`) beserta aset media Blockly di `lib/media/`.
- `scripts/export-kabiru.mjs`: bundler 3-file (`dist/kabiru/`) untuk impor ke Kabiru Game Module Studio.
- `tests/`: pengujian logika (`check-levels.js`) dan UI Playwright (`studio-musik.spec.js`).
- `docs/`: dokumentasi & template pengujian.

## Validasi

Dengan Node.js:

```sh
node tests/check-levels.js
```

Menguji solusi contoh seluruh level, batas semua tingkat bintang, keluaran musik salah/kurang/berlebih, aturan lampu salah, seluruh kombinasi masukan, isolasi antar-skenario, dan penjaga loop pada test runner.

Checklist browser:

- Jalankan tiap quest dan buka info bintang: semua lima tingkat harus terlihat.
- Coba musik tanpa audio, salah urutan, bunyi tambahan, serta Berhenti saat berjalan.
- Coba lampu selalu menyala dan kondisi tanpa cabang selain itu: tidak boleh lulus semua kasus.
- Berpindah musik/lampu ke Petani dan kembali: arena 3D harus pulih.
- Uji tab Kode/Arena, scrolling tabel skenario, dan drag blok pada HP fisik.

## Ekspor untuk Kabiru CMS

Eksportir membutuhkan Node.js 20 atau lebih baru. Jalankan dari folder proyek sesuai mode yang diinginkan:

```sh
# 1. Build 1 level saja (cocok untuk Quiz Interaktif: masuk -> kerjain -> hasil)
node scripts/export-kabiru.mjs --level bekal:1

# 2. Build semua 20 level sekaligus ke dist/kabiru-levels/<level>/
npm run export:kabiru:levels

# 3. Build 1 quest saja (3–5 level) atau semua 6 quest ke dist/kabiru-quests/<quest>/
node scripts/export-kabiru.mjs --quest petani
npm run export:kabiru:quests

# 4. Build versi lengkap semua 20 level ke dist/kabiru/
npm run export:kabiru
```

Opsi tambahan:
- `--unlock-all`: membuka semua level secara otomatis pada mode quest/lengkap.
- `--output <folder>`: menentukan folder tujuan hasil ekspor.
- Daftar ID quest: `bekal`, `musik`, `sampah`, `petani`, `ekspedisi`, `lampu` (format level: `<questId>:<nomor>`, misal `bekal:1`, `lampu:3`).

Setiap paket berisi 3 file siap impor (`index.html`, `style.css`, `script.js`) dengan Three.js r128 dan ikon Blockly sudah ter-bundle secara lokal (tanpa CDN eksternal, ukuran total ~1.46 MB dari batas 5 MB Kabiru).

### Tabel Bintang & XP Misi

| Bintang | XP Misi |
| --- | ---: |
| 5 bintang | 150 EXP |
| 4 bintang | 120 EXP |
| 3 bintang | 90 EXP |
| 2 bintang | 50 EXP |
| 1 bintang | 20 EXP |

*(XP Misi ditampilkan di dalam game; EXP resmi akun siswa tetap ditentukan oleh layanan progres Kabiru.)*

### Langkah impor di Kabiru Dashboard
1. Buka **Modul Game → Buat Modul Game Baru → Buat Game Custom (Monaco)**.
2. Di Studio, klik **Impor Kode** lalu pilih 3 file dari folder hasil ekspor (`index.html`, `style.css`, `script.js`). Pastikan `index.html` menjadi **entrypoint**.
3. Tetapkan **Max Score** ke `100` dan aktifkan **Layar Skor Kustom di Dalam Game (`custom_result_screen`)** jika tidak ingin modal skor ganda.
4. Klik **Simpan Kode** dan uji di panel preview hingga muncul log `kabiru:complete` dan `kabiru:result`.
5. Klik **Publikasikan**, lalu buka **Kurikulum SMA** → klik **Tautkan Quiz ke Game Module** (atau tab **Side Quest**) dan pilih versi modul yang baru dipublikasikan.
6. Klik **Uji Runtime Quiz** pada kartu Quiz lalu ubah ke **Mode Siswa** untuk menguji penyimpanan skor dan EXP resmi ke server Kabiru.
