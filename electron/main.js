/**
 * electron/main.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Entry point Electron. Menjalankan backend Python secara otomatis,
 * lalu membuka jendela utama dengan frontend.
 */

const {
  app,
  BrowserWindow,
  Notification,
  ipcMain,
  dialog,
} = require("electron");
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const http = require("http");

// ─── Konfigurasi ─────────────────────────────────────────────────────────────
const BACKEND_PORT = 8000;
const BACKEND_HOST = "127.0.0.1";
const BACKEND_URL = `http://${BACKEND_HOST}:${BACKEND_PORT}`;
const HEALTH_ENDPOINT = `${BACKEND_URL}/health`;
const MAX_WAIT_MS = 20000; // tunggu backend maksimal 20 detik
const POLL_INTERVAL = 500; // cek health tiap 500ms

let mainWindow = null;
let backendProc = null;
let backendReady = false;

// ─── Resolve path backend (dev vs packaged) ────────────────────────────────
function getBackendPath() {
  if (app.isPackaged) {
    // Saat dikemas: backend .exe ada di resources/backend/
    return path.join(
      process.resourcesPath,
      "backend",
      "yt-moderator-backend.exe"
    );
  }
  // Dev mode: jalankan dengan Python
  return null;
}

function getBackendPythonPath() {
  // Cari interpreter Python yang tersedia.
  const scriptDir = path.join(__dirname, "..", "backend");
  const venvPythonWin = path.join(scriptDir, "venv", "Scripts", "python.exe");
  const venvPythonNix = path.join(scriptDir, "venv", "bin", "python");

  const candidates = [];
  if (process.platform === "win32") {
    if (fs.existsSync(venvPythonWin)) {
      candidates.push([venvPythonWin]);
    }
    candidates.push(["python"]);
    candidates.push(["python3"]);
    candidates.push(["py", "-3"]);
  } else {
    if (fs.existsSync(venvPythonNix)) {
      candidates.push([venvPythonNix]);
    }
    candidates.push(["python3"]);
    candidates.push(["python"]);
  }

  for (const candidate of candidates) {
    try {
      const proc = require("child_process").spawnSync(
        candidate[0],
        ["--version"],
        {
          windowsHide: true,
          stdio: "ignore",
        }
      );
      if (proc && proc.status === 0) {
        return { command: candidate[0], args: candidate.slice(1) };
      }
    } catch (_) {
      // ignore and continue
    }
  }

  return null;
}

// ─── Jalankan backend ──────────────────────────────────────────────────────
function startBackend() {
  return new Promise((resolve, reject) => {
    const exePath = getBackendPath();
    console.log(
      "[Backend] Executable path:",
      exePath,
      "exists:",
      exePath ? fs.existsSync(exePath) : false
    );

    if (exePath && fs.existsSync(exePath)) {
      // ── Packaged: jalankan .exe ────────────────────────────────────────
      console.log("[Backend] Memulai:", exePath);
      backendProc = spawn(exePath, [], {
        cwd: path.dirname(exePath),
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } else {
      // ── Dev: jalankan dengan Python ────────────────────────────────────
      const scriptDir = path.join(__dirname, "..", "backend");
      const scriptPath = path.join(scriptDir, "main.py");
      console.log("[Backend] Dev mode:", scriptPath);

      if (!fs.existsSync(scriptPath)) {
        return reject(new Error(`Backend tidak ditemukan: ${scriptPath}`));
      }

      const pythonPath = getBackendPythonPath();
      if (!pythonPath) {
        return reject(
          new Error(
            "Interpreter Python tidak ditemukan. Pastikan python, python3, atau py tersedia di PATH, atau buat virtual environment di backend/venv."
          )
        );
      }
      console.log(
        "[Backend] Menggunakan interpreter Python:",
        pythonPath.command,
        pythonPath.args.join(" ")
      );

      backendProc = spawn(
        pythonPath.command,
        [...pythonPath.args, scriptPath],
        {
          cwd: scriptDir,
          windowsHide: false,
          stdio: ["ignore", "pipe", "pipe"],
        }
      );
    }

    let stderrData = "";
    backendProc.stdout.on("data", (d) =>
      console.log("[Backend STDOUT]", d.toString().trim())
    );
    backendProc.stderr.on("data", (d) => {
      const text = d.toString();
      stderrData += text;
      console.error("[Backend STDERR]", text.trim());
    });
    backendProc.on("error", (err) => {
      console.error("[Backend] Gagal start:", err);
      reject(err);
    });
    backendProc.on("exit", (code) => {
      console.warn(`[Backend] Berhenti dengan kode: ${code}`);
      if (!backendReady) {
        const detail = stderrData
          ? `Backend stderr:\n${stderrData.trim()}`
          : "Tidak ada output stderr.";
        reject(
          new Error(`Backend berhenti terlalu awal (code ${code})\n${detail}`)
        );
      }
    });

    // Poll health endpoint
    waitForBackend(MAX_WAIT_MS, POLL_INTERVAL)
      .then(() => {
        backendReady = true;
        resolve();
      })
      .catch(reject);
  });
}

function waitForBackend(maxMs, intervalMs) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const check = () => {
      http
        .get(HEALTH_ENDPOINT, (res) => {
          if (res.statusCode === 200) {
            console.log("[Backend] Health OK");
            resolve();
          } else {
            retry();
          }
        })
        .on("error", retry);
    };
    const retry = () => {
      if (Date.now() - start > maxMs) {
        reject(
          new Error("Backend tidak merespons dalam waktu yang ditentukan")
        );
      } else {
        setTimeout(check, intervalMs);
      }
    };
    check();
  });
}

// ─── Buat window utama ─────────────────────────────────────────────────────
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    title: "SIAP Live  — Live Chat Moderator",
    backgroundColor: "#0a0b0e",
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, "preload.js"),
      webSecurity: false, // izinkan fetch ke localhost
    },
    // Frame kustom (opsional)
    // frame: false,
    // titleBarStyle: 'hiddenInset',
  });

  const indexPath = app.isPackaged
    ? path.join(process.resourcesPath, "frontend", "index.html")
    : path.join(__dirname, "..", "frontend", "index.html");

  mainWindow.loadFile(indexPath);

  mainWindow.once("ready-to-show", () => {
    mainWindow.show();
    if (!app.isPackaged) {
      mainWindow.webContents.openDevTools({ mode: "detach" });
    }
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

// ─── App lifecycle ─────────────────────────────────────────────────────────
app.whenReady().then(async () => {
  try {
    console.log("[App] Memulai backend…");
    await startBackend();
    console.log("[App] Backend siap. Membuka jendela…");
    createWindow();
  } catch (err) {
    console.error("[App] Gagal memulai backend:", err);
    const result = await dialog.showMessageBox({
      type: "error",
      title: "Backend Error",
      message: "Gagal memulai backend Python.",
      detail:
        err.message +
        "\n\nAplikasi tetap dibuka, beberapa fitur mungkin tidak berjalan.",
      buttons: ["Lanjutkan Tanpa Backend", "Keluar"],
    });
    if (result.response === 1) {
      app.quit();
      return;
    }
    createWindow();
  }
});

app.on("window-all-closed", () => {
  killBackend();
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", killBackend);
app.on("will-quit", killBackend);

process.on("SIGTERM", () => {
  killBackend();
  process.exit(0);
});
process.on("SIGINT", () => {
  killBackend();
  process.exit(0);
});

function killBackend() {
  if (backendProc) {
    console.log("[App] Menghentikan backend…");
    try {
      if (process.platform === "win32") {
        spawn("taskkill", ["/pid", String(backendProc.pid), "/T", "/F"], {
          windowsHide: true,
        });
      } else {
        backendProc.kill("SIGTERM");
      }
    } catch (_) {}
    backendProc = null;
  }
}

// ─── IPC ──────────────────────────────────────────────────────────────────
ipcMain.handle("app-version", () => app.getVersion());
ipcMain.handle("backend-url", () => BACKEND_URL);
