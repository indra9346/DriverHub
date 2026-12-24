# DriverHub server

One Node.js program (Node 22) serves the website (`dist/`) and its API (`/api`) from a MySQL or MariaDB database.
The pages keep using the `@supabase/supabase-js` library as a client; nothing is stored at Supabase.

| Address | What it does | Code |
| --- | --- | --- |
| `/api/auth/v1` | sign-up, sign-in, sessions, password reset by emailed code | `src/auth.js` |
| `/api/rest/v1` | reading and saving data, with the rules of every role | `src/rest.js`, `src/access.js`, `src/rules.js`, `src/functions.js` |
| `/api/storage/v1` | documents and photos (kept in the database, so a new upload never loses them) | `src/storage.js` |
| `/api/functions/v1` | Razorpay orders, confirmation and webhook | `src/payments.js` |
| `/api/live/v1` | live updates | `src/live.js` |

`src/tables.js` describes every table; the database tables are created from it at start. Creating them is safe to repeat and never changes existing data.

## Settings (environment variables)

| Name | Needed | Meaning |
| --- | --- | --- |
| `DATABASE_URL` or `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | yes | the database; on Hostinger use host `127.0.0.1` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | for password reset | the mailbox that sends the codes |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | for online payment | without them the plans page says online payment is not available yet |
| `AUTH_SECRET` | no | signs sessions; one is made and kept in the database when this is empty |
| `LIVE_HOLD_SECONDS` | no | how long a live-update request may wait (20); `0` answers at once and pages ask every 5 seconds |

## On this computer

    npm install
    npm run build
    npm start              # website and API on http://localhost:3000
    npm run dev            # pages with instant reload; uses the API of `npm start`

Tests need an empty throwaway MySQL without a root password (`TEST_DB_PORT`, default 33999). They delete and create their own databases on this computer and never use the settings above:

    npm run test:server
    node server/tests/demo.js    # a full copy of the site with made-up people

## Administrator access

Register normally, then run `scripts/make-admin.sql` with that email in phpMyAdmin.

## A plan paid outside the website

`scripts/activate-plan.sql` in phpMyAdmin gives an employer a plan by email, exactly like a verified online payment.

## Moving the data from Supabase

1. Run `scripts/export-supabase.sql` in the Supabase SQL Editor and download the result.
2. Download the files of the four buckets into `<folder>/<bucket>/<path>`.
3. `node server/scripts/build-import.js <export> <folder> <out.sql>` stops if anything would be lost.
4. Import the file into an empty database (phpMyAdmin > Import). A second import is refused.
5. `node server/scripts/check-import.js <export> <folder>` compares every value and file.

These files hold personal data. Keep them out of Git and delete them when the move is finished.
