# EchoType - Offline Multi-Model Voice to Text

**EchoType** is an open-source, **100% offline** Myanmar (Burmese) + Multilingual Voice-to-Text desktop application built with **Electron**, **FastAPI**, **PyTorch**, and **SQLite**.

Dictate directly into any app or browser input box using a customizable global shortcut and a non-intrusive floating voice overlay-no cloud APIs, no internet required after model download.

---

## Features

- **100% Offline Multi-Model ASR**
  - [`freococo/myanmar_asr`](https://huggingface.co/freococo/myanmar_asr) - Fast, lightweight Myanmar-only Conformer model (~95 MB).
  - [`aungzaythant/Raj-0.6B`](https://huggingface.co/aungzaythant/Raj-0.6B) - Bilingual Myanmar + English GGUF model via `llama.cpp`.
  - **Faster-Whisper (`small`, `medium`, `large-v3-turbo`)** - Fast CTranslate2 multilingual models for English, Myanmar, and 90+ languages.
- **Floating Dictation Overlay** - Displays a sleek, always-on-top, non-focusable voice popup with live audio waveform, timer, and partial transcript above any active app or browser without stealing cursor focus.
- **Customizable Global Shortcut** - Record any custom key combination (e.g. `Ctrl+Shift+Space`, `Alt+Space`, `F9`) or pick from presets. Saved automatically in SQLite.
- **Auto-Paste into Active Input Box** - Press your shortcut to start speaking, press again to stop and automatically paste the transcribed text at your cursor.
- **Realtime Live Transcription** - Preview Myanmar text live while speaking.
- **Smart Myanmar Spacing** - Automatically removes excessive inter-syllable spaces while keeping natural spacing around English words and punctuation.
- **Audio File Support** - Drag & drop or browse WAV, MP3, M4A, OGG, FLAC, or WebM files (up to 25 MB).
- **Local SQLite History** - Automatically saves transcripts with search, edit, copy, and delete support, plus **folders**, **tags**, and filters.
- **Myanmar Voice Commands** - Say a command phrase on its own to control dictation (see below). Can be turned off in Settings.
- **Export** - Save as `.txt`, `.md`, `.docx` (Word), `.srt`, or `.vtt` (subtitles, with timestamps when using Whisper).
- **Batch Transcription** - Select several files (or drop them in a watched folder) and they are transcribed one by one in a queue.
- **Manual Profiles** - Bind a shortcut to its own model and language (for example, one shortcut for English with Whisper, another for Myanmar with `myanmar_asr`).
- **Offline Translation (NLLB-200)** - Translate between Myanmar and English with `facebook/nllb-200-distilled-600M`.
- **Model Manager** - See installed models and their sizes, delete unused models, and re-download them from Settings.
- **Password-Field Guard** - On Windows, EchoType does not paste into a detected password field (best effort).
- **UI Language** - Switch the interface between Myanmar and English in Settings.
- **Auto-Update** - Packaged Windows builds check GitHub Releases for new versions.

### Myanmar voice commands

Commands only run when the whole utterance is the command phrase, so normal sentences that contain the same words are not affected.

| Say (whole utterance) | Action |
| --- | --- |
| `ပြီးပြီ` or `ရပ်ပါ` | Stop-only utterance: nothing is inserted |
| `စာကြောင်းအသစ်` or `လိုင်းအသစ်` | Insert a new line |
| `နောက်ဆုံးစာကြောင်းဖျက်` or `နောက်ဆုံးစာကြောင်းဖျက်ပါ` | Delete the last sentence from the transcript |
| `ကော်ပီကူး` or `ကော်ပီကူးပါ` | Copy the transcript to the clipboard |

**Manual test cases**

1. Turn on **Voice commands** in Settings. Record only `စာကြောင်းအသစ်`. Expected: a new line is added to the transcript (panel mode) or a newline is pasted (dictation mode).
2. Record `ဒါက ပြီးပြီ ဆိုတဲ့ စကား`. Expected: the sentence is transcribed normally, not treated as a command.
3. Record a sentence, then `နောက်ဆုံးစာကြောင်းဖျက်`. Expected: the last sentence is removed from the transcript panel. Text already pasted into another app is not changed.
4. Record `ကော်ပီကူး`. Expected: the transcript is copied to the clipboard.
5. Turn off **Voice commands** in Settings and repeat case 1. Expected: the phrase is transcribed as normal text.

### Python requirement for Whisper and translation

**Raj 0.6B** runs through `llama.cpp` and does not need Python; its bundled runtime currently supports Windows only. On macOS, EchoType starts with **`freococo/myanmar_asr`**. That model, **Whisper**, and **NLLB translation** run in Python and need Python 3.11+ with the packages in `requirements.txt` installed (`pip install -r requirements.txt`). If Python is missing, EchoType shows a message in the status area or translation panel.

On macOS, allow microphone access when prompted. Automatic paste uses macOS Accessibility/System Events permissions; grant EchoType access under **System Settings → Privacy & Security → Accessibility**. Without that permission, you can still copy the transcript and paste it manually. The password-field guard is Windows-only.

---

## Project Structure

```text
Voice_to_text/
├── package.json
├── requirements.txt
├── data/                    # Local SQLite database (history.sqlite)
├── models/                  # Auto-downloaded ASR models on first launch
├── dist/                    # Exported installers (generated by electron-builder)
└── src/
    ├── backend/
    │   ├── __init__.py
    │   ├── asr.py           # freococo/myanmar_asr downloader & PyTorch inference
    │   └── server.py        # FastAPI local ASR server
    ├── electron/
    │   ├── main.cjs         # Electron main process, overlay window, shortcuts & IPC
    │   ├── preload.cjs      # Secure contextBridge preload
    │   └── db.cjs           # SQLite history & settings store (sql.js)
    └── renderer/
        ├── index.html       # Main desktop UI
        ├── overlay.html     # Floating always-on-top dictation popup
        ├── styles.css       # Dark glassmorphism UI styles
        └── app.js           # Mic capture, waveform, shortcut recorder & history UI
```

---

## Getting Started

### Prerequisites

- **Node.js** 18+
- **Python** 3.11+
- _(Linux only)_ `xdotool` installed for global auto-paste

### 1. Clone the repository

```bash
git clone https://github.com/<your-username>/Voice_to_text.git
cd Voice_to_text
```

### 2. Install Python dependencies

**Windows (PowerShell):**

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

**macOS / Linux:**

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

### 3. Install Node dependencies

```bash
npm install
```

### 4. Run the Desktop App

```bash
npm start
```

On first launch, the app automatically downloads `freococo/myanmar_asr` into `models/` and starts the local backend.

---

## Building Installers

Installers are packaged with `electron-builder` and output to the `dist/` directory:

- **Windows (NSIS `.exe` Installer):**
  ```bash
  npm run dist:win
  ```
- **macOS (`.dmg` & `.zip`):** _(run on macOS)_
  ```bash
  npm run dist:mac
  ```
  The first launch uses the Myanmar ASR model. For development, install Python dependencies in the project virtual environment before `npm start`:
  ```bash
  python3 -m venv .venv
  source .venv/bin/activate
  pip install -r requirements.txt
  ```
  For a packaged app, install those dependencies in a Python virtual environment and set `ECHOTYPE_PYTHON` to its `bin/python` path when launching EchoType. For example:
  ```bash
  ECHOTYPE_PYTHON="$HOME/echotype-venv/bin/python" /Applications/EchoType.app/Contents/MacOS/EchoType
  ```
- **Linux (`.AppImage` & `.deb`):** _(run on Linux)_
  ```bash
  npm run dist:linux
  ```

---

## Development with Docker

The development container includes Node.js, Python, the Python requirements, and the Linux libraries needed by Electron. On macOS with XQuartz, start it with:

```bash
docker compose up --build
```

The project folder is mounted into the container, while `node_modules`, downloaded models, and app data use Docker volumes. On macOS, install and run XQuartz, enable network client connections in XQuartz settings, then restart XQuartz before running Docker Compose. EchoType's window is displayed through XQuartz. On Linux, use the X11 socket override and allow the container to connect to your X11 session (for example, `xhost +local:docker`):

```bash
docker compose -f docker-compose.yml -f docker-compose.linux.yml up --build
```

Docker Desktop on macOS does not pass the Mac microphone into a Linux container by default, so this setup is for UI and development work there; microphone dictation may not work. For normal dictation on a Mac, run EchoType natively with `npm run start` and a local Python virtual environment.

---

## Contributing

Contributions, bug reports, and feature requests are welcome!

1. Fork the repository
2. Create your feature branch (`git checkout -b feature/my-feature`)
3. Commit your changes (`git commit -m "Add my feature"`)
4. Push to the branch (`git push origin feature/my-feature`)
5. Open a Pull Request

---

## Credits & License

- **Developed by:** Philo Tech
- **Developer:** Htet Aung Linn - [htetaunglinn.com](https://htetaunglinn.com)
- **ASR Models:** [`freococo/myanmar_asr`](https://huggingface.co/freococo/myanmar_asr), [`aungzaythant/Raj-0.6B`](https://huggingface.co/aungzaythant/Raj-0.6B)
- **License:** MIT License
