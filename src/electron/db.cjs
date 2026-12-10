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
    this.db.run(`
      CREATE TABLE IF NOT EXISTS tags (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE
      );
    `);
    this.db.run(`
      CREATE TABLE IF NOT EXISTS transcription_tags (
        transcription_id INTEGER NOT NULL,
        tag_id INTEGER NOT NULL,
        PRIMARY KEY (transcription_id, tag_id)
      );
    `);

    const columns = this._all("PRAGMA table_info(transcriptions)").map((c) => c.name);
    if (!columns.includes("model_name")) {
      this.db.run("ALTER TABLE transcriptions ADD COLUMN model_name TEXT NOT NULL DEFAULT 'myanmar_asr'");
    }
    if (!columns.includes("folder")) {
      this.db.run("ALTER TABLE transcriptions ADD COLUMN folder TEXT NOT NULL DEFAULT ''");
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

  getEntry(id) {
    return this._all("SELECT * FROM transcriptions WHERE id = ?", [Number(id)])[0] || null;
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

  listEntries({ limit = 50, search = "", folder = "", tag = "" } = {}) {
    const where = [];
    const params = [];
    const query = String(search || "").trim();
    if (query) {
      const pattern = `%${query}%`;
      where.push("(t.transcript LIKE ? OR t.source_name LIKE ?)");
      params.push(pattern, pattern);
    }
    if (folder) {
      where.push("t.folder = ?");
      params.push(String(folder));
    }
    if (tag) {
      where.push(
        "EXISTS (SELECT 1 FROM transcription_tags tt JOIN tags g ON g.id = tt.tag_id WHERE tt.transcription_id = t.id AND g.name = ?)"
      );
      params.push(String(tag));
    }
    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
    params.push(Number(limit) || 50);
    return this._all(
      `SELECT t.*,
        (SELECT group_concat(g.name, ',') FROM transcription_tags tt JOIN tags g ON g.id = tt.tag_id WHERE tt.transcription_id = t.id) AS tags
       FROM transcriptions t
       ${whereSql}
       ORDER BY t.id DESC
       LIMIT ?`,
      params
    );
  }

  listFolders() {
    return this._all("SELECT DISTINCT folder AS name FROM transcriptions WHERE folder <> '' ORDER BY folder").map(
      (row) => row.name
    );
  }

  listTags() {
    return this._all("SELECT name FROM tags ORDER BY name").map((row) => row.name);
  }

  async updateEntry(id, transcript) {
    if (!this.db) return null;
    this.db.run("UPDATE transcriptions SET transcript = ? WHERE id = ?", [transcript, Number(id)]);
    await this.persist();
    return this.getEntry(id);
  }

  async setFolder(id, folder) {
    if (!this.db) return null;
    this.db.run("UPDATE transcriptions SET folder = ? WHERE id = ?", [String(folder || "").trim(), Number(id)]);
    await this.persist();
    return this.getEntry(id);
  }

  async addTag(id, name) {
    if (!this.db) return null;
    const tagName = String(name || "").trim();
    if (!tagName) return this.getEntry(id);
    this.db.run("INSERT OR IGNORE INTO tags (name) VALUES (?)", [tagName]);
    const tag = this._all("SELECT id FROM tags WHERE name = ?", [tagName])[0];
    this.db.run("INSERT OR IGNORE INTO transcription_tags (transcription_id, tag_id) VALUES (?, ?)", [
      Number(id),
      tag.id,
    ]);
    await this.persist();
    return this.getEntry(id);
  }

  async removeTag(id, name) {
    if (!this.db) return null;
    this.db.run(
      "DELETE FROM transcription_tags WHERE transcription_id = ? AND tag_id IN (SELECT id FROM tags WHERE name = ?)",
      [Number(id), String(name)]
    );
    this.db.run("DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM transcription_tags)");
    await this.persist();
    return this.getEntry(id);
  }

  async deleteEntry(id) {
    if (!this.db) return;
    this.db.run("DELETE FROM transcription_tags WHERE transcription_id = ?", [Number(id)]);
    this.db.run("DELETE FROM transcriptions WHERE id = ?", [Number(id)]);
    this.db.run("DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM transcription_tags)");
    await this.persist();
  }

  async clearEntries() {
    if (!this.db) return;
    this.db.run("DELETE FROM transcription_tags");
    this.db.run("DELETE FROM transcriptions");
    this.db.run("DELETE FROM tags");
    await this.persist();
  }

  async purgeOlderThan(days) {
    if (!this.db) return 0;
    const count = Math.floor(Number(days) || 0);
    if (count <= 0) return 0;
    this.db.run("DELETE FROM transcriptions WHERE created_at < datetime('now', ?)", [`-${count} days`]);
    const removed = this.db.getRowsModified();
    this.db.run("DELETE FROM transcription_tags WHERE transcription_id NOT IN (SELECT id FROM transcriptions)");
    this.db.run("DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM transcription_tags)");
    await this.persist();
    return removed;
  }

  getSetting(key, fallback = null) {
    const row = this._all("SELECT value FROM settings WHERE key = ?", [key])[0];
    return row ? row.value : fallback;
  }

  getAllSettings() {
    const rows = this._all("SELECT key, value FROM settings");
    return Object.fromEntries(rows.map((row) => [row.key, row.value]));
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
