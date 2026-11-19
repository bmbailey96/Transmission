# Transmission V2

Transmission is a personal album-release radar. V2 is intentionally one engine, not a collection of independent background jobs.

## One source of truth

All active state lives in one Netlify Blob store: `transmission-v2`.

The active data flow is:

`discover -> score upcoming once -> release date arrives -> score released album once -> Spotify side effect`

The homepage and Monday digest are read-only views of that same V2 state.

The user's direct 2026 picks, albums to hear, and anticipated records live in
`data/curated2026.js`. They are separate from the model's guesses in V2 state.

Legacy discovery/mover/backfill functions remain in the repository for reference and rollback, but they are unscheduled.

## Discovery

The V2 engine combines:

- the existing music-news RSS feeds
- Wikipedia's current-year album list
- the existing taste/watchlist data for priority

A temporary extraction or scoring failure does **not** mark an RSS item seen. It is retried on a later engine run.

The engine checkpoints state after each mutating stage so a late timeout cannot erase earlier discoveries from the same run.

## Scoring

Upcoming records get one score based on confirmed pre-release evidence and the taste profile.

When the release date arrives, the record gets one fresh post-release score using real evidence about the released album.

There is no score jitter, rescore carousel, or second AI call grading the first AI call's number.

## Spotify

Spotify is a side effect, not release state.

For released albums above the threshold:

- `pending` and real API `error` states are retryable
- 429 responses obey Spotify's Retry-After guidance
- retries use bounded exponential backoff
- `added`, `not_found`, `not_needed`, and `quarantined` are terminal
- album search validates artist/title before tracks are added

A Spotify failure cannot make the album disappear from Transmission.

The active discovery playlist accepts one track per released album from returning artists on the Transmission watchlist, artists marked for future listening, or legacy predictions of 85+. Existing songs are not pruned by the engine.
`node scripts/spotify-audit.js` makes a read-only full playlist report using
the deployment's Spotify environment variables. Applying a reviewed report
requires `--apply` and `SPOTIFY_EXPECTED_SNAPSHOT`; the script copies the entire
playlist to a private archive and verifies its count before replacing tracks.

## Interface

The radar/signal design stays.

The primary page opens on the full chronological upcoming feed, with an out-now
feed and a separate My Albums tab for direct picks, to-hear, and anticipated
records. Each release retains its cover, score band, evidence level, short
headline, expandable reasoning, and Spotify status when released. Scores under
60 are collapsed within each date. There is no 30-record cutoff. If credits
block scoring, the status says so instead of reporting a healthy scan. Records
whose date has passed appear in Out Now even while the engine is paused; an
unrescored record is labeled as a pre-release score. A direct pick overrides
its older model score and explanation in the feed.

The old interface remains at `/legacy.html`.


### Release scoring outages and Rewind email checks

Release-date transitions retain the existing prediction when Anthropic scoring
fails. These records remain explicitly unrescored and retry once per day; no
replacement score is invented. Spotify excludes confirmed picks and appends one song per eligible release. Rules-based discovery runs without AI credits.

Rewind uses this site's existing `RESEND_API_KEY` and `DIGEST_FROM_EMAIL` for daily
selected-film checks at 14:20 UTC. `rewind-watchlist` verifies the browser's GitHub
sign-in against `bmbailey96`, never stores that token, and stores only film IDs and
titles in the separate `rewind-alerts` store. Coyote vs. Acme is the initial film.
The recipient is fixed to `bmbailey96@gmail.com`. Provider/date changes are deduped
per film; failed fetches and failed emails do not advance the notification cursor.
The first check reports current providers and future dates. US theatrical dates
are national listings, not proof of local showtimes. Optional `TMDB_API_KEY`
overrides Rewind's existing public API key.

## Rewind price alerts
`rewind-prices` serves cached US rental and purchase quotes from JustWatch. Search results are accepted only when their external TMDB ID exactly matches the requested film; only numeric USD prices with HTTPS store links count. Formats stay distinct, failures return an unavailable response, and the six-hour quote check timestamp is retained. The daily Rewind worker uses the same price module/cache. Watchmode remains an optional second quote source. Price digests keep five films per email and honor each film’s rental ceiling; unpriced availability never becomes a price-threshold event.
