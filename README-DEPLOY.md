# Batch 4 — what to set when this goes live

Nothing here is deployed. This is the build, the settings it needs, and the one
step that belongs to him.

## What is in the zip

    public/                 the app (index.html, sw.js v11, manifest, icons)
    netlify/functions/      rates.js, sheet.js, auth.js
    netlify/lib/            xlsx.js, sa.js, session.js, store.js, util.js
    netlify.toml            publish dir, functions dir, no-store on functions
    package.json            one dependency: @netlify/blobs (the user store)

## Environment variables

| name | what it turns on | needed for |
| --- | --- | --- |
| `SESSION_SECRET` | signs the session cookie (any long random string) | sign-in |
| `GOOGLE_SA_JSON` | the service account key, raw json or base64 of it | the Excel file on Drive |
| `ENTRUSTED_FILE_ID` | the Drive file the site reads for everyone | the sheet with no setup |
| `ENTRUSTED_CELL` | the cell, e.g. `B2` | the sheet with no setup |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | "Sign in with Google" | item 33 |
| `APPLE_CLIENT_ID`, `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY` | "Sign in with Apple" | item 33 |

With none of them set the app still works exactly as it does today: the rate
still comes from the bank, a Google Sheet link still reads by CSV, and the
account section simply says there is no account.

## The Excel file on Drive

Two routes are built. The private one is the one he asked for:

1. A Google service account exists, and its address is shown in the app under
   Settings → الأمانة من ملف على درايف. He shares the .xlsx with that address.
   Nobody else can read the file.
2. Until that account exists, a file shared with "anyone with the link" is read
   the same way, with no Google Cloud setup at all. The app tells him which of
   the two is in play only by whether the address line appears.

The file is read as an .xlsx straight from Drive. It is not converted, and the
cell is read out of the sheet's own xml.

## Verified before this zip

- 26/26 function tests: the xlsx reader (numbers, text, negative, empty, bad
  cell), the rate parser against the live bank page (same numbers as the
  deployed function), the offline fallback, and the whole sign-in flow.
- 19/19 browser tests at 390x844 in Arabic and English with real taps: the rate
  reading, creating an account, the Drive step, reading the number, and a fresh
  load reading it by itself once signed in. Zero console errors.
- 5/5 with the server down: the app opens, his numbers are there, nothing crashes.
- His existing entries were identical before and after every step.
