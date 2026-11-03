# Pacts server (Firebase)

`pacts/index.html` works in two modes:

- **Cloud**: pacts live in Firestore. Links carry a 10-character id
  (`getphonepact.com/pacts/#k7x2m9qa3b`), everyone in a pact sees the same pact,
  signatures included, and people can save their pacts to an email with a
  one-tap link (no password).
- **Local**: no server reachable, for example the design preview. Pacts live in
  the browser and links carry the whole pact (but not signature drawings).

The page uses cloud mode with the project below, or, on `localhost`, the local
emulator when it is running.

## How a pact opens fast

- **Reading needs no account.** A pact's link is its key: the rules let anyone
  read a pact, its signatures, breaks and end choices by its id, and nobody can
  list pacts. So a script at the top of the page starts reading the pact in the
  link from Firestore's web API right away, while the rest of the page and the
  Firebase code are still downloading.
- **One request for what a friend sees.** The pact and its ten possible
  signature lines come back in a single `batchGet`: several requests sent to
  Firestore at once come back slower (in testing, one answered in about 0.25s
  and the rest in about 0.9s). The breaks and end choices, which only
  a pact's own page shows, are read only for the people in it.
- **Nobody gets an account just for looking.** The invisible guest account is
  made when someone first starts drawing a signature, so it is ready by the time
  they press Sign.
- **Pacts you're in are kept in the browser** and open from that copy at once;
  the page then checks the server and redraws if anything changed.

## Changing a pact before it starts

Until a pact's start date, someone who hasn't signed it can change its terms
(name, rule, length, start, what breaking it costs). That makes a new version:
the pact's `ver` goes up by one, `was` keeps the previous terms and `ch` who
changed them, and whoever changed it signs the new version in the same step.
Each signature carries the `ver` it was made on and only counts for that
version, so everyone else reads the changes and signs their own spot again.

## Your own end

Each signature can carry an `end`: that person's own version of the rule, easier
or harder (two workouts a week in a three-a-week pact) or their own thing
entirely. It is set when they sign, and until the start date they can change it
by signing their own spot again. It changes only what they are held to, so it
cancels nobody else's signature, and everyone sees it on the pact.

Deploy rule changes before a page that relies on them. The page with versions
needs the rules with versions: the older rules refuse a signature that
carries `ver`. With the older rules
(reading needed an account) the page still works: it signs in first, just
slower.

## The project

Set up on 28 September 2026. It is a **separate Firebase project from the
PhonePact app** (`phonepact-001`), so pact data never mixes with app users.

- Project `pacts-by-phonepact`, display name "Pacts by PhonePact", on the free
  Spark plan.
- Firestore: the `(default)` database in `nam5` (United States), with delete
  protection on. Its rules are `firestore.rules` in this folder.
- Sign-in: guest (anonymous) and email link (passwordless) are on. Google
  sign-in is off; it was switched on for a moment only to set the public name
  "Pacts by PhonePact" that sign-in emails show. Allowed domains:
  `getphonepact.com` and the project's own `firebaseapp.com` / `web.app`.
- Web app "Pacts web": its public config is `FIREBASE_CONFIG` in
  `pacts/index.html`. These values are public by design; the rules protect the
  data.
- On the Spark plan, Firebase sends at most 5 sign-in link emails a day for the
  whole project, and in testing on 28 September 2026 none arrived at all. So the
  page hides "Save it to your email" (`EMAIL_SIGNIN = false` in
  `pacts/index.html`) until the project has a billing account (the Blaze plan).
  Turn it back on there, then send yourself a test link before telling anyone.

Deploy rule changes with:

```bash
firebase deploy --only firestore:rules --project pacts-by-phonepact --config pacts/firebase/firebase.json
```

Sign-in settings are not in `firebase.json` on purpose: deploying an `auth`
section there turns email links back into password sign-in. Change them in the
Firebase console instead.

## Try it locally

```bash
firebase emulators:start --only auth,firestore --project demo-pacts --config pacts/firebase/firebase.json
python -m http.server 8765 --bind 127.0.0.1
```

Open `http://localhost:8765/pacts/`. To play the friend, open the same link on
`http://127.0.0.1:8765/pacts/`, which is a separate browser origin and therefore
a separate person. Sign-in emails are not sent by the emulator; the page shows a
"test link" button instead. With the emulator stopped, `localhost` uses the real
project, so keep the emulator running while you test.

## Personal pacts, deals and community suggestions (3 Nov 2026)

- A pact can have **one name**: a personal pact, signed by yourself. It starts the midnight after
  you sign (or its start date). Nobody can be added to it. It can be `vis: 'private'`, which only
  its maker can read.
- Optional `g` turns a pact into a deal: "You can **g**, only after **r**." `c` is still the price.
- `suggest` (default true) on the pact; when it's on, the page also writes the terms (no names)
  to `suggestions/{pactId}` with `status: 'pending'`. Approved ones show on the homepage.
- `#admin` reviews suggestions. It signs in with Google; `isAdmin()` in `firestore.rules` names
  the allowed email (or a custom claim `admin: true`). Google sign-in must be on in the console.
- Collection names are `PACTS_COL`, `SUGGEST_COL`, `USER_PACTS` at the top of `index.html`.
