const { fetchAllFeedItems } = require('../discovery/fetchAllFeedItems');
const { fetchUpcomingAlbums } = require('../discovery/wikipediaAlbumList');
const { fetchArt } = require('../art/fetchArt');
const { editorial, extractWithoutAI } = require('./editorial');

const { addAlbumToPlaylist } = require('../spotify/spotifyPlaylist');
const { artists: watchlistArtists } = require('../../data/watchlist');
const { picks } = require('../../data/curated2026');
const { releaseKey, getState, saveState, addEvent, allReleases } = require('./store');

const SCORE_FOR_SPOTIFY = 85;
const MAX_RSS_ITEMS = 8;
const MAX_WIKI_NEW = 7;
const MAX_RELEASE_TRANSITIONS = 3;
const MAX_SPOTIFY_RETRIES = 2;
const watchlist = new Set(watchlistArtists.map(a => a.toLowerCase()));
const cleanName = s => String(s || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ' ').trim();
const confirmedPicks = new Set(picks.map(x => `${cleanName(x.artist)}|${cleanName(x.title)}`));
// A discovery can qualify without a single prior play. Prefer reviewed
// album-specific picks, then corroborating musical details in the release copy.
const reviewedDiscoveries = require('../../data/reviewedDiscoveries.json');
function hasAlbumEvidence(r) {
  if (reviewedDiscoveries.some(d => cleanName(d.artist) === cleanName(r.artist) &&
      cleanName(d.title) === cleanName(r.albumTitle))) return true;
  if (!r.link || !r.albumDescription) return false;
  const traits = [
    /\b(?:field recordings?|tape loops?|found sound|musique concrète)\b/i,
    /\b(?:post-rock|slowcore|chamber folk|chamber pop|shoegaze|drone metal)\b/i,
    /\b(?:through-composed|crescendo[s]?|multi-movement|longform composition)\b/i,
    /\b(?:choral arrangements?|brass ensemble|layered harmonies|two drummers)\b/i
  ];
  return traits.filter(pattern => pattern.test(r.albumDescription)).length >= 2;
}
function spotifyEligible(r) {
  if (r.lifecycle !== 'released' || confirmedPicks.has(`${cleanName(r.artist)}|${cleanName(r.albumTitle)}`)) return false;
  if (r.scoringMethod !== 'rules-v1' && r.score >= SCORE_FOR_SPOTIFY) return true;
  const band = r.attentionBand || editorial(r).attentionBand;
  return band === 'interest' || watchlist.has(r.artist.toLowerCase()) || hasAlbumEvidence(r);
}

function todayMountain() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Denver', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date());
  const p = Object.fromEntries(parts.map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

function isoDaysFrom(date, days) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function lifecycleFor(releaseDate, today) {
  return releaseDate && releaseDate <= today ? 'released' : 'upcoming';
}

function safeIsoDate(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function wikiEvidence(e) {
  return `Confirmed release listing: ${e.artist} - "${e.albumTitle}", scheduled for ${e.releaseDate}${e.label ? `, label: ${e.label}` : ''}. No assumptions about the album's sound beyond that listing.`;
}

async function scoreNew({ artist, albumTitle, releaseDate, evidenceText, albumDescription, link, sourceFeed, announcedAt }, today) {
  const released = releaseDate && releaseDate <= today;
  const [scored, art] = await Promise.all([
    Promise.resolve(editorial({artist,albumTitle,releaseDate,evidenceText,sourceFeed,lifecycle:released?'released':'upcoming'})),
    fetchArt({ artist, title: albumTitle, pressUrl: link }).catch(() => ({ url: null, source: 'placeholder' })),
  ]);
  return {
    artist, albumTitle, releaseDate: releaseDate || null,
    lifecycle: released ? 'released' : 'upcoming',
    category: released ? 'already-released' : undefined,
    score: scored.score,
    scoringMethod: scored.scoringMethod,
    attentionBand: scored.attentionBand,
    attentionRank: scored.attentionRank,
    headline: scored.headline,
    reasoning: scored.reasoning,
    evidenceLevel: scored.evidenceLevel || (released ? 'full' : 'none'),
    standoutTracks: scored.standoutTracks || [],
    art,
    link: link || null,
    sourceFeed: sourceFeed || null,
    evidenceText: evidenceText || null,
    albumDescription,
    announcedAt: announcedAt || null,
    discoveredAt: new Date().toISOString(),
    scoredUpcomingAt: released ? null : new Date().toISOString(),
    scoredReleasedAt: released ? new Date().toISOString() : null,
    spotify: released && spotifyEligible({ artist, albumTitle, lifecycle: 'released', albumDescription, link, ...scored })
      ? { status: 'pending', attempts: 0 }
      : { status: 'not_needed', attempts: 0 },
  };
}

function spotifyBackoffHours(attempts) {
  return Math.min(48, 3 * Math.pow(2, Math.max(0, attempts - 1)));
}

async function syncSpotify(release, state) {
  if (!spotifyEligible(release)) {
    release.spotify = { status: 'not_needed', attempts: release.spotify?.attempts || 0 };
    return;
  }
  const attempts = (release.spotify?.attempts || 0) + 1;
  try {
    const result = await addAlbumToPlaylist({
      artist: release.artist,
      albumTitle: release.albumTitle,
      releaseDate: release.releaseDate,
      standoutTrackNames: release.standoutTracks || [],
    });
    if (!result.found) {
      release.spotify = { status: 'not_found', attempts, lastAttemptAt: new Date().toISOString() };
      addEvent(state, 'spotify', `${release.artist} - ${release.albumTitle}: not on Spotify.`);
      return;
    }
    release.spotify = {
      status: 'added', attempts, lastAttemptAt: new Date().toISOString(),
      albumId: result.spotifyAlbumId, tracksAdded: result.tracksAdded || [],
      duplicates: result.tracksSkippedAsDuplicate || 0,
    };
    addEvent(state, 'spotify', `${release.artist} - ${release.albumTitle}: Spotify synced.`);
  } catch (err) {
    const retryMs = err?.retryAfterSeconds
      ? (err.retryAfterSeconds + 15) * 1000
      : spotifyBackoffHours(attempts) * 3600000;
    const next = new Date(Date.now() + retryMs).toISOString();
    release.spotify = {
      status: attempts >= 5 ? 'quarantined' : 'error',
      attempts, lastAttemptAt: new Date().toISOString(), nextRetryAt: next, error: err.message,
    };
    addEvent(state, 'error', `${release.artist} - ${release.albumTitle}: Spotify failed.`, err.message);
  }
}

async function processRss(state, today) {
  const seen = new Set(state.seenLinks || []);
  const { allItems, feedErrors } = await fetchAllFeedItems();
  const fresh = allItems.filter(i => i.link && !seen.has(i.link)).slice(0, MAX_RSS_ITEMS);
  let added = 0;

  for (const item of fresh) {
    let x;
    try { x = extractWithoutAI(item); }
    catch (err) {
      // A transient extraction/API failure is NOT "seen". Leave the link out
      // of the ledger so the next engine pass gets another chance.
      addEvent(state, 'error', `RSS extraction failed: ${item.title}`, err.message);
      continue;
    }

    if(x.needsReview){
      state.candidateInbox=(state.candidateInbox||[]).filter(x=>x.link!==item.link);
      state.candidateInbox.push({title:item.title,link:item.link,sourceFeed:item.sourceFeed});
      state.candidateInbox=state.candidateInbox.slice(-80);
    }
    if (!x.isAlbumAnnouncement || !x.artist || !x.albumTitle) {
      seen.add(item.link);
      continue;
    }

    const key = releaseKey(x.artist, x.albumTitle);
    const existing = state.releases[key];
    if (existing) {
      if (!existing.releaseDate && x.releaseDate) existing.releaseDate = x.releaseDate;
      if (x.albumDescription && !existing.albumDescription) {
        existing.albumDescription = x.albumDescription;
        existing.link = item.link;
      }
      if (!existing.link) existing.link = item.link;
      seen.add(item.link);
      continue;
    }

    try {
      const r = await scoreNew({
        artist: x.artist, albumTitle: x.albumTitle, releaseDate: x.releaseDate,
        evidenceText: x.evidenceText, albumDescription: x.albumDescription, link: item.link, sourceFeed: item.sourceFeed,
        announcedAt: safeIsoDate(item.pubDate),
      }, today);
      state.releases[key] = r;
      if (r.spotify.status === 'pending') await syncSpotify(r, state);
      addEvent(state, 'new', `New signal: ${r.artist} - ${r.albumTitle} (${r.attentionBand}).`);
      seen.add(item.link);
      added++;
    } catch (err) {
      // Scoring/storage failed. Do not burn the source article; retry it next
      // time instead of silently losing a real release forever.
      addEvent(state, 'error', `Could not score ${x.artist} - ${x.albumTitle}.`, err.message);
    }
  }

  state.seenLinks = [...seen].slice(-350);
  for (const e of feedErrors || []) addEvent(state, 'warning', `${e.feed} feed failed.`, e.error);
  return added;
}

// Every Wikipedia year page the discovery window touches. In late year the
// window runs into next year, and only next year's page lists those records.
function wikipediaYears(today) {
  const low = isoDaysFrom(today, -14), high = isoDaysFrom(today, 210);
  const years = [];
  for (let y = Number(low.slice(0, 4)); y <= Number(high.slice(0, 4)); y++) years.push(y);
  return years;
}

async function fetchWikipediaWindow(state, today, fetchYear = fetchUpcomingAlbums) {
  const entries = [], failed = [];
  for (const year of wikipediaYears(today)) {
    try { entries.push(...await fetchYear(year)); }
    catch (err) { failed.push({ year, err }); }
  }
  // A page that does not exist yet is not fatal while another year answered.
  if (!entries.length && failed.length) throw failed[0].err;
  for (const f of failed) addEvent(state, 'warning', `Wikipedia ${f.year} album list failed.`, f.err.message);
  return entries;
}

async function processWikipedia(state, today, fetchYear) {
  const entries = await fetchWikipediaWindow(state, today, fetchYear);
  const byKey = new Map(entries.map(e => [releaseKey(e.artist, e.albumTitle), e]));

  // Wikipedia is the date authority. Patch missing dates without rescoring.
  for (const [key, release] of Object.entries(state.releases)) {
    const e = byKey.get(key);
    if (e && !release.releaseDate && e.releaseDate) release.releaseDate = e.releaseDate;
  }

  const low = isoDaysFrom(today, -14);
  const high = isoDaysFrom(today, 210);
  const unknown = entries
    .filter(e => e.releaseDate >= low && e.releaseDate <= high && !state.releases[releaseKey(e.artist, e.albumTitle)])
    .sort((a, b) => a.releaseDate.localeCompare(b.releaseDate));

  const priority = unknown.filter(e => watchlist.has(e.artist.toLowerCase()));
  const ordinary = unknown.filter(e => !watchlist.has(e.artist.toLowerCase()));
  const chosen = [...priority.slice(0, 4), ...ordinary.slice(0, MAX_WIKI_NEW)].slice(0, MAX_WIKI_NEW);
  let added = 0;
  for (const e of chosen) {
    try {
      const r = await scoreNew({
        artist: e.artist, albumTitle: e.albumTitle, releaseDate: e.releaseDate,
        evidenceText: wikiEvidence(e), sourceFeed: e.sourceFeed,
      }, today);
      state.releases[releaseKey(r.artist, r.albumTitle)] = r;
      if (r.spotify.status === 'pending') await syncSpotify(r, state);
      addEvent(state, 'new', `New listing: ${r.artist} - ${r.albumTitle} (${r.attentionBand}).`);
      added++;
    } catch (err) {
      addEvent(state, 'error', `Wikipedia candidate failed: ${e.artist} - ${e.albumTitle}.`, err.message);
    }
  }
  return added;
}

async function transitionReleases(state, today) {
  const due = allReleases(state)
    .filter(r => r.lifecycle === 'upcoming' && r.releaseDate && r.releaseDate <= today)
    .sort((a, b) => (b.score || 0) - (a.score || 0) || a.releaseDate.localeCompare(b.releaseDate))
    .slice(0, MAX_RELEASE_TRANSITIONS);
  let transitioned = 0;
  for (const r of due) {
    try {
      r.lifecycle = 'released';
      r.category = 'already-released';
      if(r.scoringMethod!=='rules-v1'&&typeof r.score==='number')r.archivedAiScore=r.score;
      const scored=editorial(r);
      Object.assign(r,scored);
      r.scoredReleasedAt=new Date().toISOString();
      delete r.releaseScoreError;
      delete r.releaseScoreRetryAt;
      r.spotify = spotifyEligible(r) ? { status: 'pending', attempts: 0 } : { status: 'not_needed', attempts: 0 };
      if (!r.art?.url) {
        r.art = await fetchArt({ artist: r.artist, title: r.albumTitle, pressUrl: r.link }).catch(() => r.art);
      }
      if (r.spotify.status === 'pending') await syncSpotify(r, state);
      delete r.releaseTransitionError;
      transitioned++;
      addEvent(state, 'released', `Released: ${r.artist} - ${r.albumTitle} (release date advanced; no AI request).`);
    } catch (err) {
      r.releaseTransitionError = err.message;
      addEvent(state, 'error', `Release transition failed: ${r.artist} - ${r.albumTitle}.`, err.message);
    }
  }
  return transitioned;
}

async function retryReleaseScores(state) {
  const due=allReleases(state).filter(r=>r.releaseScoreError);
  for(const r of due){
    if(typeof r.score==='number')r.archivedAiScore=r.score;
    Object.assign(r,editorial(r));
    delete r.releaseScoreError;
    delete r.releaseScoreRetryAt;
  }
  return due.length;
}

function spotifyBatch(state, now = Date.now()) {
  const releases = allReleases(state);
  for (const r of releases) {
    if (['pending', 'error'].includes(r.spotify?.status) && !spotifyEligible(r)) {
      r.spotify = { status: 'not_needed', attempts: r.spotify.attempts || 0 };
    }
    // Last confirmed sync was September 19. Reopen only previously skipped
    // records from the outage, never an album already processed by Spotify.
    if (r.releaseDate >= '2026-09-19' && r.spotify?.status === 'not_needed' && spotifyEligible(r)) {
      r.spotify = { status: 'pending', attempts: 0 };
    }
  }
  return releases.filter(r =>
    (r.spotify?.status === 'pending' || r.spotify?.status === 'error') &&
    spotifyEligible(r) && (r.spotify.attempts || 0) < 5 &&
    (!r.spotify.nextRetryAt || Date.parse(r.spotify.nextRetryAt) <= now)
  ).sort((a, b) => (b.score - a.score) ||
    String(b.releaseDate || '').localeCompare(String(a.releaseDate || '')));
}

async function retrySpotify(state) {
  const retry = spotifyBatch(state).slice(0, MAX_SPOTIFY_RETRIES);
  for (const r of retry) await syncSpotify(r, state);
  return retry.length;
}

function prune(state, today) {
  const floor = isoDaysFrom(today, -120);
  for (const [key, r] of Object.entries(state.releases)) {
    if (r.scoringMethod !== 'rules-v1' && r.lifecycle === 'released' && !r.releaseScoreError && r.releaseDate && r.releaseDate < floor && (r.score || 0) < 70) {
      delete state.releases[key];
    }
  }
}

async function runPhase(state, summary, name, field, fn) {
  try {
    summary[field] = await fn();
    // Checkpoint useful work after each independent phase. If a later
    // provider times out, earlier discoveries are already durable.
    await saveState(state);
    return true;
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    summary.errors.push({ phase: name, error: message });
    addEvent(state, 'error', `Engine phase failed: ${name}.`, message);
    await saveState(state).catch(() => {});
    return false;
  }
}

async function runEngine() {
  const started = Date.now();
  const today = todayMountain();
  const state = await getState();
  const summary = {
    mode:'rules-v1', rssAdded: 0, wikiAdded: 0, transitioned: 0, spotifyRetried: 0,
    errors: [],
  };

  // Each external subsystem is an independent phase. One broken feed/provider
  // must not roll back useful work from the other phases.
  await runPhase(state, summary, 'RSS discovery', 'rssAdded', () => processRss(state, today));
  await runPhase(state, summary, 'Wikipedia discovery', 'wikiAdded', () => processWikipedia(state, today));
  await runPhase(state, summary, 'release transitions', 'transitioned', () => transitionReleases(state, today));
  await runPhase(state, summary, 'deferred release scores', 'rescoringRetried', () => retryReleaseScores(state));
  await runPhase(state, summary, 'Spotify retry', 'spotifyRetried', () => retrySpotify(state));

  try {
    prune(state, today);
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    summary.errors.push({ phase: 'prune', error: message });
    addEvent(state, 'error', 'Engine phase failed: prune.', message);
  }

  const creditFailures = (state.events || []).filter(e =>
    Date.parse(e.at) >= started && /credit balance is too low/i.test(e.detail || '')
  );
  if (creditFailures.length) summary.errors.push({ phase: 'scoring', error: 'Anthropic credits exhausted' });

  summary.releaseCount = allReleases(state).length;
  summary.ms = Date.now() - started;
  state.lastRun = {
    at: new Date().toISOString(),
    ok: summary.errors.length === 0,
    ...summary,
  };

  // Saving state is the one failure that remains fatal: if this fails, it
  // would be dishonest to report that any in-memory work was committed.
  await saveState(state);
  return summary;
}

module.exports = {
  runEngine, scoreNew, processRss, wikipediaYears, fetchWikipediaWindow, todayMountain, lifecycleFor, spotifyBackoffHours, safeIsoDate, SCORE_FOR_SPOTIFY, spotifyEligible, spotifyBatch, syncSpotify, transitionReleases,
};
