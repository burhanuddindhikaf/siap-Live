"""
backend/youtube_auth.py
─────────────────────────────────────────────────────────────────────────────
OAuth2 untuk YouTube moderasi API (delete comment, ban user).
- Login browser hanya 1x → token disimpan di token.json
- Auto-refresh saat expired (tidak perlu login ulang)
- Path aman saat di-build dengan PyInstaller
"""

import os
import sys
import logging
from pathlib import Path

from google.oauth2.credentials import Credentials
from google_auth_oauthlib.flow import InstalledAppFlow
from google.auth.transport.requests import Request
from googleapiclient.discovery import build

logger = logging.getLogger(__name__)

# Scope yang dibutuhkan untuk moderasi live chat
SCOPES = ["https://www.googleapis.com/auth/youtube.force-ssl"]


def _get_token_dir() -> Path:
    """
    Direktori penyimpanan token.json & client_secret.json.
    - Dev mode    : folder backend/
    - Packaged    : %APPDATA%/YTShield/ (Windows) agar persist antar update
    """
    if getattr(sys, "frozen", False):
        # PyInstaller — simpan di AppData agar tidak tertimpa saat update
        app_data = os.environ.get("APPDATA", str(Path.home()))
        token_dir = Path(app_data) / "YTShield"
    else:
        token_dir = Path(__file__).parent

    token_dir.mkdir(parents=True, exist_ok=True)
    return token_dir


def get_youtube_service(client_secret_path: str | None = None):
    """
    Kembalikan objek YouTube API service dengan OAuth2 credentials.

    Parameters
    ----------
    client_secret_path : str, optional
        Path ke client_secret.json. Default: backend/client_secret.json
    """
    token_dir = _get_token_dir()
    token_path = token_dir / "token.json"

    if client_secret_path is None:
        client_secret_path = str(Path(__file__).parent / "client_secret.json")

    creds: Credentials | None = None

    # ── Load token yang sudah ada ─────────────────────────────────────────
    if token_path.exists():
        try:
            creds = Credentials.from_authorized_user_file(str(token_path), SCOPES)
            logger.info("Token dimuat dari %s", token_path)
        except Exception as e:
            logger.warning("Gagal membaca token.json: %s", e)
            creds = None

    # ── Refresh atau login ulang jika perlu ───────────────────────────────
    if not creds or not creds.valid:
        if creds and creds.expired and creds.refresh_token:
            try:
                creds.refresh(Request())
                logger.info("Token berhasil di-refresh.")
            except Exception as e:
                logger.warning("Refresh gagal (%s), memulai login ulang…", e)
                creds = None

        if not creds:
            if not Path(client_secret_path).exists():
                raise FileNotFoundError(
                    f"client_secret.json tidak ditemukan: {client_secret_path}\n"
                    "Download dari Google Cloud Console → OAuth2 credentials → Desktop App."
                )
            flow = InstalledAppFlow.from_client_secrets_file(
                client_secret_path, SCOPES
            )
            # Buka browser untuk login; port=0 = pilih port bebas
            creds = flow.run_local_server(port=0)
            logger.info("Login OAuth berhasil.")

        # Simpan token untuk dipakai berikutnya
        with open(token_path, "w", encoding="utf-8") as fh:
            fh.write(creds.to_json())
        logger.info("Token disimpan ke %s", token_path)

    return build("youtube", "v3", credentials=creds)


def logout() -> bool:
    """Hapus token OAuth dan coba revoke token jika memungkinkan."""
    token_path = _get_token_dir() / "token.json"
    if not token_path.exists():
        return False

    creds = None
    try:
        creds = Credentials.from_authorized_user_file(str(token_path), SCOPES)
    except Exception:
        creds = None

    if creds and creds.token:
        try:
            creds.revoke(Request())
            logger.info("Token OAuth dicabut.")
        except Exception as e:
            logger.warning("Gagal revoke token OAuth: %s", e)

    try:
        token_path.unlink()
        logger.info("token.json dihapus.")
    except Exception as e:
        logger.warning("Gagal menghapus token.json: %s", e)
        raise

    return True


def get_live_chat_id(live_id: str, client_secret_path: str | None = None) -> str:
    """Ambil activeLiveChatId untuk sebuah video live dari YouTube API."""
    youtube = get_youtube_service(client_secret_path=client_secret_path)
    request = youtube.videos().list(
        part="liveStreamingDetails",
        id=live_id,
    )
    response = request.execute()
    items = response.get("items", [])
    if not items:
        raise ValueError(f"Video tidak ditemukan atau bukan live: {live_id}")
    live_streaming_details = items[0].get("liveStreamingDetails", {})
    live_chat_id = live_streaming_details.get("activeLiveChatId")
    if not live_chat_id:
        raise ValueError(f"Live Chat ID tidak tersedia untuk video: {live_id}")
    return live_chat_id


def is_authenticated() -> bool:
    """Cek apakah token valid tersedia (tanpa membuka browser)."""
    token_path = _get_token_dir() / "token.json"
    if not token_path.exists():
        return False
    try:
        creds = Credentials.from_authorized_user_file(str(token_path), SCOPES)
        if creds.valid:
            return True
        if creds.expired and creds.refresh_token:
            creds.refresh(Request())
            return creds.valid
    except Exception:
        pass
    return False
