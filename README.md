# SIAP Live (sistem identifikasi aktifitas perjudian)

Aplikasi desktop moderasi komentar promosi judi online pada YouTube Live Streaming,
menggunakan Machine Learning (Naive Bayes) dengan preprocessing Bahasa Indonesia penuh.

## 📌 Tentang Proyek

SIAP Live merupakan sistem pendukung moderator live streaming YouTube yang dirancang untuk membantu mendeteksi komentar yang berpotensi mengandung promosi perjudian secara real-time. Aplikasi ini menggabungkan teknologi live chat monitoring, preprocessing teks Bahasa Indonesia, dan model klasifikasi machine learning untuk memisahkan komentar yang termasuk kategori "judi" dan "bukan judi".

Proyek ini dibuat untuk mengatasi kebutuhan moderasi yang cepat dan otomatis, terutama pada sesi live streaming dengan volume komentar yang tinggi. Dengan pendekatan ini, moderator tidak perlu memeriksa satu per satu komentar manual, karena sistem dapat menyorot komentar mencurigakan, membantu pengambilan keputusan, dan bahkan dapat diintegrasikan dengan fitur penghapusan komentar atau ban akun jika kredensial OAuth YouTube tersedia.

### Tujuan utama proyek

- Mendeteksi promosi judi atau aktivitas perjudian dalam komentar live chat YouTube.
- Membantu moderator mengontrol interaksi di ruang live streaming secara lebih efisien.
- Menggunakan pendekatan berbasis teks dan NLP agar proses deteksi dapat dilakukan otomatis.
- Menyediakan antarmuka desktop yang mudah digunakan bagi pengguna non-teknis.

### Fitur utama

- Monitoring live chat YouTube tanpa perlu API key melalui library `pytchat`.
- Preprocessing teks Bahasa Indonesia menggunakan kombinasi `anyascii`, lowercase, penghapusan URL/simbol, stopword removal, dan stemming Sastrawi.
- Klasifikasi komentar menggunakan model Naive Bayes yang di-load dari file `.pkl`.
- Fallback keyword-based detection untuk menjaga sistem tetap bekerja saat model tidak tersedia.
- Integrasi OAuth2 Google untuk fitur penghapusan komentar dan pemblokiran pengguna.
- Antarmuka desktop berbasis Electron yang menampilkan status koneksi, live chat, dan hasil prediksi.

### Alur kerja sistem

1. Aplikasi membaca live chat dari stream YouTube yang sedang aktif.
2. Setiap komentar diproses melalui pipeline preprocessing untuk menormalisasi teks.
3. Teks yang sudah bersih dikirim ke model klasifikasi.
4. Jika komentar terdeteksi sebagai promosi judi, hasilnya akan ditandai untuk ditinjau atau ditindaklanjuti.
5. Moderator dapat menggunakan fitur tambahan seperti penghapusan komentar atau ban pengguna berdasarkan izin OAuth yang telah terhubung.

Dengan arsitektur backend + frontend + desktop wrapper, sistem ini dapat dijalankan dalam lingkungan pengembangan maupun dibangun menjadi aplikasi standalone yang lebih mudah digunakan.

## 🖼️ Tampilan Aplikasi

Berikut beberapa tampilan utama dari aplikasi SIAP Live:

![Dashboard SIAP Live](image/Screenshot%202026-04-06%20201557.png)

![Live Chat SIAP Live](image/Screenshot%202026-04-06%20201600.png)

![Komentar Dihapus SIAP Live](image/Screenshot%202026-04-06%20201603.png)

![User Diblokir SIAP Live](image/Screenshot%202026-04-06%20201605.png)

![Pengaturan SIAP Live](image/Screenshot%202026-04-06%20201608.png)

---

## 📁 Struktur Folder

```
project/
├── backend/
│   ├── main.py                  ← FastAPI server (pytchat + ML + OAuth)
│   ├── preprocessing.py         ← Pipeline Sastrawi + anyascii
│   ├── youtube_auth.py          ← OAuth2 token.json (auto-refresh)
│   ├── requirements.txt
│   ├── backend.spec             ← PyInstaller config
│   ├── generate_dummy_model.py  ← Buat model dummy untuk testing
│   ├── client_secret.json       ← (download dari Google Cloud, tidak di-commit)
│   ├── token.json               ← (auto-generated setelah login, tidak di-commit)
│   └── model/
│       ├── model_nb.pkl
│       └── vectorizer.pkl
│
├── frontend/
│   ├── index.html
│   ├── script.js
│   └── style.css
│
├── electron/
│   ├── main.js
│   ├── preload.js
│   └── package.json
│
└── dist/
```

---

## ⚡ Cara Menjalankan (Development)

### 1. Setup Backend

```bash
cd backend
python -m venv venv
venv\Scripts\activate          # Windows
# source venv/bin/activate     # Linux/Mac

pip install -r requirements.txt

# Buat model dummy untuk testing
python generate_dummy_model.py

# Jalankan server
python main.py
# → http://127.0.0.1:8000
# → Docs: http://127.0.0.1:8000/docs
```

### 2. Setup Electron

```bash
cd electron
npm install
npm start
```

---

## 🎯 Cara Kerja (Arsitektur Baru)

```
YouTube Live Stream
        │
        ▼  (tanpa API key)
   pytchat thread
        │
        ▼
  asyncio.Queue ──→ GET /livechat/poll (tiap N detik)
        │
        ▼ setiap pesan
  preprocessing.py
  (anyascii → lowercase → hapus URL → hapus simbol →
   gabungkan_huruf_spasi → stopword → stemming Sastrawi)
        │
        ▼
   model_nb.pkl  +  vectorizer.pkl
        │
        ├─ "judi"  → highlight merah + auto-hapus/ban (jika aktif)
        └─ "bukan" → tampil normal
```

---

## 🔑 Setup OAuth (Untuk Hapus & Ban)

> Fitur membaca live chat menggunakan **pytchat — TIDAK butuh API key**.
> OAuth hanya diperlukan untuk **delete comment** dan **ban user**.

### Langkah sekali jalan:

1. **Google Cloud Console** → https://console.cloud.google.com
2. Buat project → Enable **YouTube Data API v3**
3. Credentials → Create → **OAuth client ID** → Desktop App
4. Download JSON → rename jadi `client_secret.json`
5. Letakkan di folder `backend/`
6. Di aplikasi → **Settings → Login OAuth (sekali saja)**
   - Browser terbuka → login Google Anda
   - Token tersimpan otomatis ke `token.json`
   - Selanjutnya auto-refresh, tidak perlu login lagi

---

## 🛠️ API Endpoints (v2.0)

| Endpoint                | Method | Keterangan                                      |
| ----------------------- | ------ | ----------------------------------------------- |
| `GET  /health`          | GET    | Status backend, model, pytchat thread           |
| `POST /predict`         | POST   | Klasifikasi satu teks                           |
| `POST /livechat/start`  | POST   | Mulai pytchat thread (input: video_id)          |
| `POST /livechat/stop`   | POST   | Hentikan pytchat                                |
| `GET  /livechat/poll`   | GET    | Ambil pesan dari queue (max_messages=50)        |
| `GET  /auth/status`     | GET    | Cek apakah token OAuth valid                    |
| `POST /auth/login`      | POST   | Trigger login browser (1x saja)                 |
| `POST /moderate/delete` | POST   | Hapus komentar (butuh token.json)               |
| `POST /moderate/ban`    | POST   | Ban user temporary/permanent (butuh token.json) |

### Contoh `/livechat/start`:

```json
POST /livechat/start
{ "video_id": "dQw4w9WgXcQ" }
```

### Contoh `/livechat/poll`:

```
GET /livechat/poll?max_messages=100
→ { "messages": [...], "remaining": 12, "active": true }
```

### Contoh `/moderate/ban`:

```json
POST /moderate/ban
{
  "channel_id":   "UC...",
  "live_chat_id": "Cg...",
  "ban_type":     "temporary",
  "ban_seconds":  300
}
```

---

## 🏗️ Build menjadi .exe

### Step 1 — Build backend (PyInstaller)

```bash
cd backend
venv\Scripts\activate
pip install pyinstaller
pyinstaller backend.spec
# Output: backend/dist/yt-moderator-backend/
```

### Step 2 — Build Electron installer

```bash
cd electron
npm install
npm run build
# Output: dist/SIAP Live  Moderator Setup 1.0.0.exe
```

---

## 🐛 Troubleshooting

**pytchat error "chat is not available":**

- Pastikan video sedang LIVE (bukan VOD/premiere)
- Pastikan live chat diaktifkan di pengaturan stream

**pytchat tidak install:**

```bash
pip install pytchat==0.5.5
```

**Sastrawi tidak install:**

```bash
pip install PySastrawi anyascii
# Jika error di Windows: pip install PySastrawi --no-build-isolation
```

**Login OAuth gagal — "client_secret.json not found":**

- Pastikan file ada di `backend/client_secret.json`
- Type harus "Desktop App" bukan "Web App"

**Ban gagal — live_chat_id kosong:**

- Isi field "Live Chat ID" di Settings
- Live Chat ID dapat dilihat di response health: `active_video`

**Queue menumpuk (remaining > 100):**

- Kurangi `poll-interval` atau naikkan `max_messages`
- Artinya chat sangat ramai — pertimbangkan filter threshold lebih longgar

---

## 📦 Dependensi Utama

| Paket                    | Versi | Fungsi                          |
| ------------------------ | ----- | ------------------------------- |
| fastapi                  | 0.111 | REST API backend                |
| pytchat                  | 0.5.5 | Baca live chat YouTube          |
| PySastrawi               | 1.2   | Stemming + stopword Indonesia   |
| anyascii                 | 0.3.2 | Unicode → ASCII transliteration |
| scikit-learn             | 1.4.2 | Naive Bayes classifier          |
| google-api-python-client | 2.127 | Delete & ban via YouTube API    |
| google-auth-oauthlib     | 1.2   | OAuth2 flow + token refresh     |
| Electron                 | 30    | Desktop app wrapper             |
