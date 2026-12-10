const fs = require("node:fs");
const path = require("node:path");
const initSqlJs = require("sql.js");

class HistoryDatabase {
  constructor(dbPath) {
    this.dbPath = dbPath;
    this.db = null;
  }

  async init() {
    const SQL = await initSqlJs();
    await fs.promises.mkdir(path.dirname(this.dbPath), { recursive: true });

    if (fs.existsSync(this.dbPath)) {
      const fileBuffer = await fs.promises.readFile(this.dbPath);
      this.db = new SQL.Database(fileBuffer);
    } else {
      this.db = new SQL.Database();
    }

    this.db.run(`
      CREATE TABLE IF NOT EXISTS transcriptions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        source_name TEXT NOT NULL,
        source_type TEXT NOT NULL,
        model_name TEXT NOT NULL DEFAULT 'myanmar_asr',
        duration_sec REAL NOT NULL DEFAULT 0,
        transcript TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);
    this.db.run(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
    const columns = this._all("PRAGMA table_info(transcriptions)").map((c) => c.name);
    if (!columns.includes("model_name")) {
      this.db.run("ALTER TABLE transcriptions ADD COLUMN model_name TEXT NOT NULL DEFAULT 'myanmar_asr'");
    }
    await this.persist();
  }

  async persist() {
    if (!this.db) return;
    const data = Buffer.from(this.db.export());
    const tmpPath = `${this.dbPath}.tmp`;
    await fs.promises.writeFile(tmpPath, data);
    await fs.promises.rename(tmpPath, this.dbPath);
  }

  _all(sql, params = []) {
    if (!this.db) return [];
    const stmt = this.db.prepare(sql);
    stmt.bind(params);
    const rows = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject());
    }
    stmt.free();
    return rows;
  }

  async addEntry({ sourceName, sourceType, modelName, durationSec, transcript }) {
    if (!this.db) throw new Error("History database is not initialized.");
    this.db.run(
      `INSERT INTO transcriptions (source_name, source_type, model_name, duration_sec, transcript)
       VALUES (?, ?, ?, ?, ?)`,
      [sourceName || "Audio", sourceType || "file", modelName || "myanmar_asr", Number(durationSec) || 0, transcript]
    );
    const inserted = this._all("SELECT * FROM transcriptions WHERE id = last_insert_rowid()")[0];
    await this.persist();
    return inserted;
  }

  listEntries(limit = 50, search = "") {
    const query = String(search || "").trim();
    if (query) {
      const pattern = `%${query}%`;
      return this._all(
        `SELECT * FROM transcriptions
         WHERE transcript LIKE ? OR source_name LIKE ?
         ORDER BY id DESC LIMIT ?`,
        [pattern, pattern, Number(limit) || 50]
      );
    }
    return this._all("SELECT * FROM transcriptions ORDER BY id DESC LIMIT ?", [Number(limit) || 50]);
  }

  async updateEntry(id, transcript) {
    if (!this.db) return null;
    this.db.run("UPDATE transcriptions SET transcript = ? WHERE id = ?", [transcript, Number(id)]);
    const updated = this._all("SELECT * FROM transcriptions WHERE id = ?", [Number(id)])[0] || null;
    await this.persist();
    return updated;
  }

  async deleteEntry(id) {
    if (!this.db) return;
    this.db.run("DELETE FROM transcriptions WHERE id = ?", [Number(id)]);
    await this.persist();
  }

  async clearEntries() {
    if (!this.db) return;
    this.db.run("DELETE FROM transcriptions");
    await this.persist();
  }

  getSetting(key, fallback = null) {
    const row = this._all("SELECT value FROM settings WHERE key = ?", [key])[0];
    return row ? row.value : fallback;
  }

  async setSetting(key, value) {
    if (!this.db) return;
    this.db.run(
      "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      [key, String(value)]
    );
    await this.persist();
  }
}

module.exports = { HistoryDatabase };
