import { createClient } from '@supabase/supabase-js';
import { createLiveUpdates, type LiveChannel } from './liveUpdates';

// DriverHub's own server (server/) answers the same requests as before, from the
// MySQL database, on the website's own address. VITE_API_URL is needed only when
// the website and the server run on different addresses.
const apiUrl = import.meta.env.VITE_API_URL?.trim().replace(/\/+$/, '') || `${window.location.origin}/api`;

// Not a secret: it only marks a request from a visitor who is not signed in.
const VISITOR_KEY = 'driverhub-web';

/** The server is part of every deployment, so there is always a database to use. */
export const isSupabaseConfigured = true;

export const supabase = createClient(apiUrl, VISITOR_KEY, {
  auth: {
    storageKey: 'driverhub-auth',
    persistSession: true,
    autoRefreshToken: true,
  }
});

const live = createLiveUpdates(apiUrl, async () => {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? VISITOR_KEY;
});
// Live updates use ordinary requests (see liveUpdates.ts) instead of a WebSocket.
Object.assign(supabase, {
  channel: () => live.channel(),
  removeChannel: (channel: LiveChannel) => channel.unsubscribe(),
});
