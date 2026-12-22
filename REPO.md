# masareef

The app is one page, `index.html`, plus the Netlify functions it needs for sign-in, the
Drive sheet read and the live rate read. Nothing here is deployed from this repository yet.

## Branches

- `main` - the merged build, exactly as verified: batches 1, 2, 3, 4 and 5 together.
  `index.html` md5 f16daca124fe6ea6bbb3b0abe2b94492. Directory build: `index.html`,
  `manifest.webmanifest`, four icons, `sw.js` (cache v11), `netlify.toml`,
  `netlify/functions/*`, `netlify/lib/*`, `package.json`, `README-DEPLOY.md`.
- `base` - the page that is live today (deploy 6b2a4e3ff9ae777b4bb06680, cache v10), the
  common ancestor every batch was built on.
- `batch-1` - the local batch: clipped deduction names, end dates, the new category, the
  second save button, undo for 30 days, hide the numbers, the photo, the lock, backup and
  export.
- `batch-2` - category limits, share of income per entry, money he has with someone else,
  the leftover, transfers between circles, category comparison, month and year charts,
  this month against the last.
- `batch-3` - search across old entries, and the month as one page of pdf.
- `batch-4` - the server side: Excel on Drive, the live rate read, sign-in.
- `batch-5` - the daily nudge, the instalment warning, logging an expense by voice.

Every batch branch holds only `index.html` as it was handed over; `main` is where they were
merged, one merge commit per batch, so each batch can be read on its own.

## Notes on the merge

- The click delegate's selector list had lost a comma in the merge, which silently disabled
  every button after that point in the list. It is rebuilt as one comma-separated list.
- Batch 3 also carried its own backup and restore. `main` keeps batch 1's, which is the one
  that round-trips exactly, and batch 3's search and pdf are untouched.
- The voice mic sits inside the amount line so the add screen keeps its height.
