"""
generate_dummy_model.py
-----------------------
Buat model dummy untuk testing saat model asli belum tersedia.
Ganti dengan model yang sudah dilatih sebelum build production.

Jalankan: python generate_dummy_model.py
"""

import os
import pickle
import numpy as np
from pathlib import Path

# Pastikan folder model ada
Path("model").mkdir(exist_ok=True)

# ── Training data contoh ──────────────────────────────────────────────────────
GAMBLING_TEXTS = [
    "slot gacor maxwin hari ini jp terus",
    "daftar sekarang bonus deposit 100 persen",
    "link alternatif sbobet terpercaya 2024",
    "agen judi online terbaik scatter unlimited",
    "togel sydney pools prediksi jitu",
    "situs judi slot pragmatic pg soft",
    "casino online deposit pulsa tanpa potongan",
    "jackpot zeus olympus x500 hari ini",
    "poker online uang asli daftar gratis",
    "taruhan bola online liga champions",
    "habanero slot gacor malam ini",
    "bet minimal 500 perak menang jutaan",
]

NORMAL_TEXTS = [
    "mantap kontennya keren banget",
    "halo semua selamat datang di stream",
    "pertanyaan dong kapan upload lagi",
    "suka banget sama konten kamu",
    "makasih udah share ilmunya",
    "keren banget penjelasannya mudah dipahami",
    "semangat terus bikin konten berkualitas",
    "aku sudah subscribe dan nyalain notif",
    "wah bagus sekali videonya informatif",
    "terimakasih sudah membagikan tutorial ini",
    "selamat malam dari Surabaya",
    "request dong untuk materi berikutnya",
]

texts = GAMBLING_TEXTS + NORMAL_TEXTS
labels = ["judi"] * len(GAMBLING_TEXTS) + ["bukan"] * len(NORMAL_TEXTS)

# ── Train vectorizer + model ──────────────────────────────────────────────────
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.naive_bayes import MultinomialNB

vectorizer = TfidfVectorizer(ngram_range=(1, 2), min_df=1)
X = vectorizer.fit_transform(texts)

model = MultinomialNB()
model.fit(X, labels)

# ── Simpan ke file .pkl ───────────────────────────────────────────────────────
with open("model/vectorizer.pkl", "wb") as f:
    pickle.dump(vectorizer, f)

with open("model/model_nb.pkl", "wb") as f:
    pickle.dump(model, f)

print("✅ model/vectorizer.pkl dan model/model_nb.pkl berhasil dibuat.")
print(f"   Classes: {model.classes_}")

# ── Quick test ────────────────────────────────────────────────────────────────
test_cases = [
    "slot gacor maxwin jackpot hari ini",
    "halo selamat datang di live streaming kita",
    "daftar sekarang bonus 100% new member",
    "terimakasih kontennya sangat bermanfaat",
]

print("\n── Test Prediksi ────────────────────────")
for t in test_cases:
    x = vectorizer.transform([t])
    pred = model.predict(x)[0]
    prob = max(model.predict_proba(x)[0])
    print(f"  [{pred.upper():5s} {prob:.2f}] {t}")
