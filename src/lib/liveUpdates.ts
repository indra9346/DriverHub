/**
 * Live updates from the DriverHub server.
 *
 * One request per browser tab asks "has anything changed since change N?" and
 * the server answers as soon as something does. It works on every host and
 * network because it is an ordinary request. Pages only learn which table
 * changed, then reload their data as usual, so a missed or repeated signal can
 * never show wrong data. A hidden tab asks once a minute and catches up at once
 * when it is shown again.
 */
type ChangeHandler = (payload: { table: string; eventType: string }) => void;

export interface LiveChannel {
  on(type: string, filter: { table?: string }, handler: ChangeHandler): LiveChannel;
  subscribe(callback?: (status: string) => void): LiveChannel;
  unsubscribe(): Promise<'ok'>;
}

const HIDDEN_WAIT_MS = 60_000;
const MAX_RETRY_MS = 60_000;
const REQUEST_TIMEOUT_MS = 45_000;

export function createLiveUpdates(baseUrl: string, getToken: () => Promise<string>) {
  const channels = new Set<{ handlers: Array<{ table: string; handler: ChangeHandler }> }>();
  let since: number | null = null;
  let running = false;
  let current: AbortController | null = null;
  let wake: (() => void) | null = null;

  const isHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';
  const pause = (ms: number) => new Promise<void>(resolve => {
    const timer = setTimeout(done, ms);
    function done() { clearTimeout(timer); wake = null; resolve(); }
    wake = done;
  });

  const ask = async (): Promise<number> => {
    const tables = [...new Set([...channels].flatMap(channel => channel.handlers.map(item => item.table)))].sort();
    const query = new URLSearchParams({ tables: tables.join(',') });
    if (since !== null) query.set('since', String(since));
    if (!isHidden()) query.set('hold', '1');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    current = controller;
    try {
      const token = await getToken();
      const response = await fetch(`${baseUrl}/live/v1/changes?${query}`, {
        headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: controller.signal
      });
      if (!response.ok) throw new Error(`Live updates: ${response.status}`);
      const answer = await response.json() as { last: number; tables: string[]; wait: number };
      since = answer.last;
      for (const table of answer.tables) {
        for (const channel of [...channels]) {
          for (const item of channel.handlers) if (item.table === table) item.handler({ table, eventType: '*' });
        }
      }
      return answer.wait;
    } finally {
      clearTimeout(timer);
      current = null;
    }
  };

  const run = async () => {
    if (running) return;
    running = true;
    let failures = 0;
    while (channels.size) {
      let wait: number;
      try {
        wait = await ask();
        failures = 0;
      } catch {
        // Interrupted on purpose (new subscription, tab shown): ask again at once.
        failures += 1;
        wait = Math.min(1000 * 2 ** failures, MAX_RETRY_MS) * (0.75 + Math.random() / 2);
      }
      if (interrupted) { interrupted = false; failures = 0; continue; }
      if (isHidden()) wait = Math.max(wait, HIDDEN_WAIT_MS);
      if (wait > 0) await pause(wait);
      interrupted = false;
    }
    running = false;
  };

  let interrupted = false;
  const askNow = () => {
    if (!running) { void run(); return; }
    interrupted = true;
    current?.abort();
    wake?.();
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => { if (!isHidden() && channels.size) askNow(); });
    window.addEventListener('online', () => { if (channels.size) askNow(); });
  }

  return {
    channel(): LiveChannel {
      const entry: { handlers: Array<{ table: string; handler: ChangeHandler }> } = { handlers: [] };
      const channel: LiveChannel = {
        on(_type, filter, handler) {
          if (filter.table) entry.handlers.push({ table: filter.table, handler });
          return channel;
        },
        subscribe(callback) {
          channels.add(entry);
          askNow();
          callback?.('SUBSCRIBED');
          return channel;
        },
        async unsubscribe() {
          channels.delete(entry);
          if (!channels.size) { current?.abort(); wake?.(); }
          return 'ok';
        }
      };
      return channel;
    }
  };
}
