# Myanmar ASR Desktop (`freococo/myanmar_asr` + SQLite)

Offline Burmese (Myanmar) Voice-to-Text Electron Desktop App powered by [`freococo/myanmar_asr`](https://huggingface.co/freococo/myanmar_asr) with local SQLite history storage.

## Project Structure

```text
Voice_to_text/
├── package.json
├── requirements.txt
├── data/                    # Local SQLite history (history.sqlite)
├── models/                  # Auto-downloaded freococo/myanmar_asr (~95 MB) on first launch
└── src/
    ├── backend/
    │   ├── __init__.py
    │   ├── asr.py           # freococo/myanmar_asr downloader & PyTorch Conformer inference
    │   └── server.py        # FastAPI local server
    ├── electron/
    │   ├── main.cjs         # Electron main process, Python backend manager & IPC
    │   ├── preload.cjs      # Secure contextBridge preload
    │   └── db.cjs           # SQLite history database (sql.js)
    └── renderer/
        ├── index.html       # Desktop UI
        ├── styles.css       # Styling
        └── app.js           # Mic recording, 16 kHz WAV resampling, history UI
```

## Setup & Run

1. **Install Python dependencies** (Python 3.11+):
   ```powershell
   python -m venv .venv
   .\.venv\Scripts\Activate.ps1
   pip install -r requirements.txt
   ```

2. **Install Node dependencies**:
   ```powershell
   npm install
   ```

3. **Run the Desktop App**:
   ```powershell
   npm start
   ```
