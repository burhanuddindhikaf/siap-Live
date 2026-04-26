"""
backend/preprocessing.py
─────────────────────────────────────────────────────────────────────────────
Pipeline preprocessing Bahasa Indonesia untuk klasifikasi komentar judi.

Menggunakan kode preprocessing milik user dengan:
  - anyascii     : transliterasi Unicode → ASCII
  - Sastrawi     : stopword removal + stemming (Bahasa Indonesia)
  - gabungkan_huruf_spasi : merge token 1 huruf yang dipisah spasi
  - re           : hapus URL, simbol, whitespace berlebih
"""

import re
import logging
from functools import lru_cache

logger = logging.getLogger(__name__)

# ─── Lazy-load Sastrawi (berat, ~500ms pertama kali) ─────────────────────────
_stopwords: set[str] | None = None
_stemmer = None


def _init_sastrawi():
    """Inisialisasi Sastrawi sekali saja (lazy initialization)."""
    global _stopwords, _stemmer
    if _stopwords is not None:
        return
    try:
        from Sastrawi.StopWordRemover.StopWordRemoverFactory import StopWordRemoverFactory
        from Sastrawi.Stemmer.StemmerFactory import StemmerFactory

        _stopwords = set(StopWordRemoverFactory().get_stop_words())
        _stemmer   = StemmerFactory().create_stemmer()
        logger.info("✅ Sastrawi berhasil dimuat (%d stopwords).", len(_stopwords))
    except ImportError:
        logger.warning(
            "⚠️  PySastrawi tidak terinstall. "
            "Preprocessing berjalan tanpa stopword removal dan stemming."
        )
        _stopwords = set()
        _stemmer   = None


def gabungkan_huruf_spasi(text: str) -> str:
    """
    Gabungkan token 1 huruf yang berdiri sendiri menjadi satu kata.
    Contoh: 's l o t' → 'slot'
    """
    tokens = text.split()
    hasil, buffer = [], []
    for t in tokens:
        if len(t) == 1:
            buffer.append(t)
        else:
            if buffer:
                hasil.append("".join(buffer))
                buffer = []
            hasil.append(t)
    if buffer:
        hasil.append("".join(buffer))
    return " ".join(hasil)


def clean_text(text: str) -> str:
    """
    Pipeline preprocessing lengkap:
      1. anyascii   : unicode → ascii
      2. lowercase
      3. hapus URL
      4. hapus non-alfabet (kecuali spasi)
      5. gabungkan huruf spasi (e.g. 's l o t' → 'slot')
      6. stopword removal (Sastrawi)
      7. stemming (Sastrawi)
    """
    if not text or not str(text).strip():
        return ""

    _init_sastrawi()

    # 1. Transliterasi Unicode → ASCII
    try:
        from anyascii import anyascii
        text = anyascii(str(text))
    except ImportError:
        text = str(text)

    # 2. Lowercase
    text = text.lower()

    # 3. Hapus URL
    text = re.sub(r"http\S+|www\.\S+|t\.me/\S+", " ", text)

    # 4. Hapus karakter non-alfabet (simpan spasi)
    text = re.sub(r"[^a-z\s]", " ", text)

    # 5. Normalisasi whitespace
    text = re.sub(r"\s+", " ", text).strip()

    # 6. Gabungkan huruf yang dipisah spasi
    text = gabungkan_huruf_spasi(text)

    # 7. Stopword removal + stemming (jika Sastrawi tersedia)
    words = text.split()
    if _stemmer and _stopwords is not None:
        words = [_stemmer.stem(w) for w in words if w not in _stopwords]
    elif _stopwords:
        words = [w for w in words if w not in _stopwords]

    return " ".join(words)


# ─── Versi cached (opsional, untuk teks yang sering berulang) ────────────────
@lru_cache(maxsize=2048)
def clean_text_cached(text: str) -> str:
    """Versi clean_text dengan LRU cache — efisien untuk komentar duplikat."""
    return clean_text(text)
