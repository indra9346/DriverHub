// Live updates. A page asks "anything new since change N?" and the answer waits
// a few seconds for the next change. Only table names are sent, and only for
// rows the asker may see; the page then reloads its data through the normal API.
const POLL_MS = 1500;
const BATCH = 500;

export class Live {
  constructor({ db, holdSeconds }) {
    Object.assign(this, { db, holdSeconds });
    this.waiters = new Set();
    this.latest = 0;
  }

  /** Called after each commit in this process: wake everybody at once. */
  changed(id) {
    if (id > this.latest) this.latest = id;
    for (const wake of [...this.waiters]) wake();
  }

  start() {
    // Another server process may have written the change: look for it while somebody waits.
    this.poller = setInterval(async () => {
      if (!this.waiters.size || this.polling) return;
      this.polling = true;
      try {
        const value = await this.counter();
        if (value > this.latest) this.changed(value);
      } catch { /* The database is briefly away; the next round tries again. */ } finally {
        this.polling = false;
      }
    }, POLL_MS);
    this.cleaner = setInterval(() => {
      this.db.pool.query('DELETE FROM change_log WHERE created_at < UTC_TIMESTAMP(6) - INTERVAL 2 DAY').catch(() => {});
    }, 3600 * 1000);
    this.poller.unref();
    this.cleaner.unref();
  }

  stop() {
    clearInterval(this.poller);
    clearInterval(this.cleaner);
    for (const wake of [...this.waiters]) wake();
  }

  async counter() { return Number((await this.db.pool.query('SELECT value FROM change_counter WHERE id = 1'))[0][0].value); }

  async look(uid, since, tables) {
    return this.db.read(uid, async c => {
      const last = Number((await c.one('SELECT value FROM change_counter WHERE id = 1')).value);
      if (last === since) return { last, tables: [] };
      const oldest = (await c.one('SELECT MIN(id) AS id FROM change_log')).id;
      // Away for longer than the log goes back (or a restored database): refresh everything.
      if (since > last || oldest === null || since < Number(oldest) - 1) return { last, tables: [...tables] };
      const rows = await c.rows('SELECT id, table_name, audience FROM change_log WHERE id > ? AND id <= ? ORDER BY id LIMIT ?', [since, last, BATCH]);
      const admin = await c.isAdmin();
      const news = new Set(rows.filter(r => tables.has(r.table_name)
        && (admin || r.audience === '*' || (uid && r.audience.includes(uid)))).map(r => r.table_name));
      return { last: rows.length === BATCH ? Number(rows.at(-1).id) : last, tables: [...news] };
    });
  }

  async changes(uid, { since, tables, hold }, onClose) {
    if (since === null) return { last: await this.counter(), tables: [], wait: 0 };
    const until = Date.now() + (hold ? this.holdSeconds * 1000 : 0);
    let closed = false, wake = () => {};
    onClose(() => { closed = true; wake(); });
    for (;;) {
      const found = await this.look(uid, since, tables);
      since = found.last;
      if (found.tables.length || closed || Date.now() >= until) return { ...found, wait: this.holdSeconds ? 0 : 5000 };
      if (this.latest > since) { await new Promise(r => setTimeout(r, 50)); continue; }
      await new Promise(resolve => {
        const timer = setTimeout(done, until - Date.now());
        const self = this;
        function done() { clearTimeout(timer); self.waiters.delete(done); resolve(); }
        wake = done;
        this.waiters.add(done);
      });
    }
  }
}
