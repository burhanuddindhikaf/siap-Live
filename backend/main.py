"""
backend/main.py
─────────────────────────────────────────────────────────────────────────────
FastAPI backend untuk SIAP Live  — Live Chat Moderation
Menggunakan:
  • pytchat          → ambil live chat (tanpa API key)
  • Sastrawi + anyascii → preprocessing Bahasa Indonesia
  • Naive Bayes .pkl → klasifikasi promosi judi
  • token.json OAuth → delete comment & ban user
"""

import sys
import pickle
import asyncio
import logging
import threading
from pathlib import Path
from typing import Optional
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import uvicorn

# ─── Logging ──────────────────────────────────────────────────────────────────
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s"
)
logger = logging.getLogger(__name__)

# ─── Path resolution (aman untuk PyInstaller) ─────────────────────────────────
def get_base_path() -> Path:
    if getattr(sys, "frozen", False):
        return Path(sys._MEIPASS)
    return Path(__file__).parent

BASE_PATH         = get_base_path()
MODEL_PATH        = BASE_PATH / "model" / "model_nb.pkl"
ALT_MODEL_PATH    = BASE_PATH / "model" / "naive_bayes_model.pkl"
VECTORIZER_PATH   = BASE_PATH / "model" / "vectorizer.pkl"
ALT_VEC_PATH      = BASE_PATH / "model" / "TfidfVectorizer.pkl"
ALT_VEC_PATH_2    = BASE_PATH / "model" / "tfidf_vectorizer.pkl"

# ─── Global ML state ───────────────────────────────────────────────────────────────
ml_model        = None
ml_vectorizer   = None

# ─── pytchat session state ─────────────────────────────────────────────────────
# Setiap video memiliki 1 pytchat instance yang berjalan di thread terpisah.
# Pesan baru dimasukkan ke asyncio.Queue agar bisa di-fetch oleh endpoint.

_pytchat_thread: Optional[threading.Thread] = None
_pytchat_stop   = threading.Event()
_chat_queue: asyncio.Queue = asyncio.Queue(maxsize=1000)
_active_video_id: Optional[str] = None

# ─── Load model ───────────────────────────────────────────────────────────────
def _try_load_model(path: Path, description: str):
    try:
        try:
            import joblib
            obj = joblib.load(path)
        except Exception:
            with open(path, "rb") as f:
                obj = pickle.load(f)
        return obj
    except Exception as e:
        logger.warning("⚠️  Gagal load %s dari %s: %s", description, path, e)
        return None


def load_model():
    global ml_model, ml_vectorizer
    model_candidates = [MODEL_PATH, ALT_MODEL_PATH]
    vectorizer_candidates = [VECTORIZER_PATH, ALT_VEC_PATH, ALT_VEC_PATH_2]

    for candidate in model_candidates:
        if candidate.exists():
            ml_model = _try_load_model(candidate, "model")
            if ml_model is not None:
                logger.info("✅ Model berhasil dimuat dari %s", candidate)
                break

    for candidate in vectorizer_candidates:
        if candidate.exists():
            ml_vectorizer = _try_load_model(candidate, "vectorizer")
            if ml_vectorizer is not None:
                logger.info("✅ Vectorizer berhasil dimuat dari %s", candidate)
                break

    if ml_model is None or ml_vectorizer is None:
        missing = []
        if ml_model is None:
            missing.extend([str(MODEL_PATH), str(ALT_MODEL_PATH)])
        if ml_vectorizer is None:
            missing.extend([str(VECTORIZER_PATH), str(ALT_VEC_PATH), str(ALT_VEC_PATH_2)])
        logger.warning(
            "⚠️  Tidak dapat memuat model atau vectorizer. "
            "Fallback ke keyword-based detection. Kandidat: %s", ", ".join(missing)
        )

# ─── Preprocessing (import dari preprocessing.py) ────────────────────────────
from preprocessing import clean_text_cached as clean_text

# ─── Keyword fallback ─────────────────────────────────────────────────────────
GAMBLING_KEYWORDS = {
    "slot", "gacor", "jp", "jackpot", "scatter", "maxwin", "togel",
    "sbobet", "casino", "poker", "betting", "taruhan", "judi",
    "pragmatic", "pg soft", "habanero", "olympus", "zeus", "depo",
    "bonus deposit", "agen judi", "situs judi", "link alternatif",
    "daftar sekarang", "menang jutaan", "maxwin hari",
}

def fallback_predict(text: str) -> dict:
    cleaned = clean_text(text)
    for kw in GAMBLING_KEYWORDS:
        if kw in cleaned:
            return {"label": "judi",  "confidence": 0.91, "method": "keyword_fallback"}
    return     {"label": "bukan", "confidence": 0.85, "method": "keyword_fallback"}

# ─── pytchat background thread ────────────────────────────────────────────────
def _pytchat_worker(video_id: str, stop_event: threading.Event, loop: asyncio.AbstractEventLoop):
    """
    Berjalan di thread terpisah.
    Membaca live chat dengan pytchat (blocking) dan menaruh pesan ke asyncio.Queue.
    """
    try:
        import pytchat
    except ImportError:
        logger.error("pytchat tidak terinstall. Jalankan: pip install pytchat")
        return

    logger.info("[pytchat] Memulai untuk video: %s", video_id)
    chat = pytchat.create(video_id=video_id, interruptable=False)

    while not stop_event.is_set():
        if not chat.is_alive():
            logger.warning("[pytchat] Chat tidak lagi aktif untuk video: %s", video_id)
            break
        try:
            for c in chat.get().sync_items():
                # Format pesan agar konsisten dengan skema API
                msg = {
                    "id":                 "LCC.E" + c.id[1:],   # format ID seperti kode Anda
                    "text":               c.message,
                    "author":             c.author.name,
                    "author_channel_id":  c.author.channelId,
                    "author_profile_image": getattr(c.author, "imageUrl", ""),
                    "published_at":       str(c.datetime),
                    "is_moderator":       getattr(c.author, "isChatModerator", False),
                    "is_owner":           getattr(c.author, "isChatOwner", False),
                }
                # asyncio.Queue.put_nowait dari thread non-async
                future = asyncio.run_coroutine_threadsafe(
                    _chat_queue.put(msg), loop
                )
                try:
                    future.result(timeout=1)
                except Exception:
                    pass  # queue penuh, skip
        except AttributeError:
            logger.warning("[pytchat] AttributeError, restart chat…")
            chat = pytchat.create(video_id=video_id, interruptable=False)
        except Exception as e:
            logger.error("[pytchat] Error: %s", e)
            break

    chat.terminate()
    logger.info("[pytchat] Thread selesai untuk video: %s", video_id)


def start_pytchat(video_id: str, loop: asyncio.AbstractEventLoop):
    global _pytchat_thread, _pytchat_stop, _active_video_id

    # Hentikan sesi sebelumnya jika ada
    stop_pytchat()

    _active_video_id = video_id
    _pytchat_stop    = threading.Event()
    _pytchat_thread  = threading.Thread(
        target=_pytchat_worker,
        args=(video_id, _pytchat_stop, loop),
        daemon=True,
        name=f"pytchat-{video_id}"
    )
    _pytchat_thread.start()
    logger.info("[App] Thread pytchat dimulai untuk video: %s", video_id)


def stop_pytchat():
    global _pytchat_thread, _active_video_id
    if _pytchat_thread and _pytchat_thread.is_alive():
        _pytchat_stop.set()
        _pytchat_thread.join(timeout=3)
        logger.info("[App] Thread pytchat dihentikan.")
    _pytchat_thread  = None
    _active_video_id = None
    # Kosongkan queue
    while not _chat_queue.empty():
        try:
            _chat_queue.get_nowait()
        except asyncio.QueueEmpty:
            break

# ─── Lifespan ─────────────────────────────────────────────────────────────────
@asynccontextmanager
async def lifespan(app: FastAPI):
    load_model()
    yield
    stop_pytchat()
    logger.info("Backend berhenti.")

# ─── FastAPI ──────────────────────────────────────────────────────────────────
app = FastAPI(
    title="SIAP Live  — Moderasi Live Chat",
    version="2.0.0",
    lifespan=lifespan
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# ─── Schemas ──────────────────────────────────────────────────────────────────
class PredictRequest(BaseModel):
    text: str

class PredictResponse(BaseModel):
    label:         str        # "judi" | "bukan"
    confidence:    float
    method:        str        # "naive_bayes" | "keyword_fallback"
    original_text: str
    cleaned_text:  str

class StartChatRequest(BaseModel):
    video_id: str             # Video ID YouTube (tanpa API key!)

class StopChatRequest(BaseModel):
    video_id: Optional[str] = None

class DeleteRequest(BaseModel):
    message_id: str

class BanRequest(BaseModel):
    channel_id:    str
    live_chat_id:  str
    ban_type:      str   = "temporary"   # "temporary" | "permanent"
    ban_seconds:   int   = 300           # default 5 menit

class AuthStatusResponse(BaseModel):
    authenticated: bool
    message:       str

class LiveChatIdResponse(BaseModel):
    live_chat_id: str

# ─── Endpoints ────────────────────────────────────────────────────────────────

@app.get("/")
async def root():
    return {
        "message": "SIAP Live  backend running.",
        "health": "/health",
        "docs": "/docs",
        "openapi": "/openapi.json"
    }


@app.get("/health")
async def health():
    return {
        "status":             "ok",
        "model_loaded":       ml_model is not None,
        "vectorizer_loaded":  ml_vectorizer is not None,
        "pytchat_active":     _pytchat_thread is not None and _pytchat_thread.is_alive(),
        "active_video":       _active_video_id,
        "queue_size":         _chat_queue.qsize(),
    }


@app.post("/predict", response_model=PredictResponse)
async def predict(req: PredictRequest):
    """
    Klasifikasikan satu teks komentar.
    Input  : {"text": "slot gacor maxwin hari ini"}
    Output : {"label": "judi", "confidence": 0.97, ...}
    """
    if not req.text or not req.text.strip():
        raise HTTPException(status_code=400, detail="Teks tidak boleh kosong.")

    # Preprocessing dengan pipeline Sastrawi
    cleaned = clean_text(req.text)

    # ── Model Naive Bayes ──────────────────────────────────────────────────
    if ml_model is not None and ml_vectorizer is not None:
        try:
            X    = ml_vectorizer.transform([cleaned])
            pred = ml_model.predict(X)[0]
            prob = float(max(ml_model.predict_proba(X)[0]))

            # Normalisasi label (handle "0"/"1", "spam"/"ham", dll.)
            label = str(pred).strip().lower()
            if label in ("1", "spam", "gambling", "judi"):
                label = "judi"
            elif label in ("0", "ham", "normal", "bukan"):
                label = "bukan"

            return PredictResponse(
                label=label,
                confidence=prob,
                method="naive_bayes",
                original_text=req.text,
                cleaned_text=cleaned,
            )
        except Exception as e:
            logger.error("Prediksi ML gagal: %s. Fallback ke keyword.", e)

    # ── Fallback keyword ───────────────────────────────────────────────────
    result = fallback_predict(req.text)
    return PredictResponse(
        label=result["label"],
        confidence=result["confidence"],
        method=result["method"],
        original_text=req.text,
        cleaned_text=cleaned,
    )


@app.post("/livechat/start")
async def livechat_start(req: StartChatRequest):
    """
    Mulai mengambil live chat menggunakan pytchat.
    TIDAK memerlukan YouTube API key.
    """
    loop = asyncio.get_event_loop()
    start_pytchat(req.video_id, loop)
    return {
        "status":   "started",
        "video_id": req.video_id,
        "message":  "pytchat thread dimulai. Panggil /livechat/poll untuk ambil pesan."
    }


@app.post("/livechat/stop")
async def livechat_stop():
    """Hentikan sesi pytchat."""
    stop_pytchat()
    return {"status": "stopped"}


@app.get("/livechat/poll")
async def livechat_poll(max_messages: int = 50):
    """
    Ambil batch pesan terbaru dari queue.
    Frontend memanggil endpoint ini setiap N detik (polling).

    Returns:
        messages : list pesan baru
        remaining: pesan yang masih ada di queue
    """
    messages = []
    count = min(max_messages, _chat_queue.qsize())
    for _ in range(count):
        try:
            msg = _chat_queue.get_nowait()
            messages.append(msg)
        except asyncio.QueueEmpty:
            break
    return {
        "messages":  messages,
        "remaining": _chat_queue.qsize(),
        "active":    _pytchat_thread is not None and _pytchat_thread.is_alive(),
        "video_id":  _active_video_id,
    }


# ─── Moderasi (butuh OAuth token.json) ────────────────────────────────────────

@app.get("/auth/status", response_model=AuthStatusResponse)
async def auth_status():
    """Cek apakah token OAuth sudah valid."""
    try:
        from youtube_auth import is_authenticated
        ok = is_authenticated()
        return AuthStatusResponse(
            authenticated=ok,
            message="Token valid" if ok else "Belum login. Panggil /auth/login."
        )
    except Exception as e:
        return AuthStatusResponse(authenticated=False, message=str(e))


@app.post("/auth/login")
async def auth_login():
    """
    Trigger login OAuth2 via browser.
    Hanya diperlukan 1x. Token disimpan di token.json dan auto-refresh.
    """
    try:
        from youtube_auth import get_youtube_service
        # Ini akan membuka browser jika belum ada token
        get_youtube_service()
        return {"status": "ok", "message": "Login berhasil. Token disimpan."}
    except FileNotFoundError as e:
        raise HTTPException(status_code=503, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/auth/logout")
async def auth_logout():
    """Hapus token OAuth dan keluarkan sesi login."""
    try:
        from youtube_auth import logout
        removed = logout()
        if not removed:
            return {"status": "ok", "message": "Tidak ada token OAuth yang ditemukan."}
        return {"status": "ok", "message": "Logout berhasil. Token OAuth dihapus."}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/auth/livechat-id", response_model=LiveChatIdResponse)
async def auth_livechat_id(video_id: str):
    """Ambil Live Chat ID otomatis dari ID video live YouTube."""
    try:
        from youtube_auth import get_live_chat_id
        live_chat_id = get_live_chat_id(video_id)
        return LiveChatIdResponse(live_chat_id=live_chat_id)
    except FileNotFoundError as e:
        raise HTTPException(status_code=503, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/moderate/delete")
async def delete_message(req: DeleteRequest):
    """
    Hapus komentar dari live chat.
    Menggunakan token.json (auto-refresh, tidak butuh input manual).
    """
    try:
        from youtube_auth import get_youtube_service
        from googleapiclient.errors import HttpError

        yt = get_youtube_service()
        yt.liveChatMessages().delete(id=req.message_id).execute()
        logger.info("✅ Komentar dihapus: %s", req.message_id)
        return {"success": True, "deleted_id": req.message_id}

    except ImportError:
        raise HTTPException(status_code=503, detail="youtube_auth tidak tersedia.")
    except Exception as e:
        # Coba parse HttpError
        detail = str(e)
        try:
            from googleapiclient.errors import HttpError
            if isinstance(e, HttpError):
                detail = f"YouTube API Error {e.resp.status}: {e.reason}"
        except Exception:
            pass
        logger.error("Delete error: %s", detail)
        raise HTTPException(status_code=500, detail=detail)


@app.post("/moderate/ban")
async def ban_user(req: BanRequest):
    """
    Ban user dari live chat.
    - ban_type: "temporary" (default, 5 menit) atau "permanent"
    - ban_seconds: durasi ban jika temporary (default 300 = 5 menit)
    """
    try:
        from youtube_auth import get_youtube_service
        from googleapiclient.errors import HttpError

        yt = get_youtube_service()

        body = {
            "snippet": {
                "liveChatId": req.live_chat_id,
                "type":       req.ban_type,
                "bannedUserDetails": {
                    "channelId": req.channel_id
                }
            }
        }
        # Tambah durasi hanya untuk temporary ban
        if req.ban_type == "temporary":
            body["snippet"]["banDurationSeconds"] = req.ban_seconds

        response = yt.liveChatBans().insert(part="snippet", body=body).execute()
        ban_id   = response.get("id", "")

        logger.info("✅ User dibanned: %s (type=%s)", req.channel_id, req.ban_type)
        return {
            "success":    True,
            "ban_id":     ban_id,
            "channel_id": req.channel_id,
            "ban_type":   req.ban_type,
        }

    except ImportError:
        raise HTTPException(status_code=503, detail="youtube_auth tidak tersedia.")
    except Exception as e:
        detail = str(e)
        try:
            from googleapiclient.errors import HttpError
            if isinstance(e, HttpError):
                detail = f"YouTube API Error {e.resp.status}: {e.reason}"
        except Exception:
            pass
        logger.error("Ban error: %s", detail)
        raise HTTPException(status_code=500, detail=detail)


# ─── Entry point ──────────────────────────────────────────────────────────────
if __name__ == "__main__":
    uvicorn.run(
        app,
        host="127.0.0.1",
        port=8000,
        log_level="info",
        reload=False
    )
