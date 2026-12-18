const assert = require('node:assert/strict');
const { releaseKey } = require('../lib/v2/store');
const { lifecycleFor, spotifyBackoffHours, safeIsoDate, SCORE_FOR_SPOTIFY, spotifyEligible, spotifyBatch } = require('../lib/v2/engine');
const { picks, toHear, anticipated } = require('../data/curated2026');
const { pickTracks } = require('../lib/spotify/spotifyPlaylist');
const { buildListeningHistorySection } = require('../lib/scoring/listeningHistory');

assert.equal(releaseKey('Phoebe Bridgers', 'Lost Weekend'), 'phoebe-bridgers__lost-weekend');
assert.equal(releaseKey('Godspeed You! Black Emperor', 'NO TITLE'), 'godspeed-you-black-emperor__no-title');

assert.equal(lifecycleFor('2026-09-18', '2026-09-18'), 'released');
assert.equal(lifecycleFor('2026-09-19', '2026-09-18'), 'upcoming');
assert.equal(lifecycleFor(null, '2026-09-18'), 'upcoming');

assert.equal(spotifyBackoffHours(1), 3);
assert.equal(spotifyBackoffHours(2), 6);
assert.equal(spotifyBackoffHours(5), 48);
assert.equal(spotifyBackoffHours(9), 48);

assert.equal(safeIsoDate('2026-09-18T12:30:00Z'), '2026-09-18T12:30:00.000Z');
assert.equal(safeIsoDate('not a date'), null);
assert.equal(safeIsoDate(null), null);

assert.equal(SCORE_FOR_SPOTIFY, 85);

assert.equal(picks.length, 40);
assert.equal(toHear.length, 5);
assert.equal(anticipated.length, 11);
assert.equal(spotifyEligible({artist:'Julia Jacklin',albumTitle:'The Gem',lifecycle:'released',score:95}), false);
assert.equal(spotifyEligible({artist:'Unknown Artist',albumTitle:'New Album',lifecycle:'released',score:84}), false);
assert.equal(spotifyEligible({artist:'Unknown Artist',albumTitle:'New Album',lifecycle:'released',score:86}), true);
const sampleTracks = [
  {id:'intro',name:'Intro',duration_ms:38000,track_number:1},
  {id:'one',name:'A Real Song',duration_ms:180000,track_number:2},
  {id:'two',name:'Another Song',duration_ms:210000,track_number:3},
];
assert.equal(pickTracks(sampleTracks, [], 1)[0].id, 'one');
assert.match(buildListeningHistorySection('an artist missing from the export'), /does not establish dislike/);

console.log('Transmission V2 logic checks passed');

const skipped = { artist: 'Fixture', albumTitle: 'Release', releaseDate: '2026-09-19',
  lifecycle: 'released', scoringMethod: 'rules-v1', attentionBand: 'interest',
  spotify: { status: 'not_needed' } };
const records = [skipped, {...skipped, releaseDate:'2026-09-18'}, {...skipped, attentionBand:'explore'},
  {...skipped, spotify:{status:'added'}}, {...skipped, lifecycle:'upcoming'}];
assert.deepEqual(spotifyBatch({releases:Object.fromEntries(records.entries())}), [skipped]);
assert.equal(skipped.spotify.status, 'pending');

const waylon = { ...skipped, artist: 'Waylon Jennings', albumTitle: 'Diamonds',
  attentionBand: 'returning', archivedAiScore: 25, spotify: {status:'pending', attempts:0} };
assert.deepEqual(spotifyBatch({releases:{waylon}}), []);
assert.equal(waylon.spotify.status, 'not_needed');
assert.equal(spotifyEligible({...waylon, artist:'Fenne Lily'}), true);

const unfamiliar = { ...waylon, artist:'New Artist', attentionBand:'explore', link:'https://example.com/album' };
assert.equal(spotifyEligible({...unfamiliar, albumDescription:'Chamber folk assembled from field recordings.'}), true);
assert.equal(spotifyEligible({...unfamiliar, albumDescription:'A new album due Friday.'}), false);
assert.equal(spotifyEligible({...unfamiliar, artist:'Fenne Lily'}), true);
const {albumMatchScore} = require('../lib/spotify/spotifyPlaylist');
assert.equal(albumMatchScore({name:'Other album',artists:[{name:'Waylon Jennings'}]}, 'Waylon Jennings','Diamonds'),0);
assert.equal(albumMatchScore({name:'Diamonds',artists:[{name:'Someone else'}]}, 'Waylon Jennings','Diamonds'),0);

// Late in the year the window runs into next year: read both year pages.
{
  const { wikipediaYears, fetchWikipediaWindow } = require('../lib/v2/engine');
  assert.deepEqual(wikipediaYears('2026-12-18'), [2026, 2027]);
  assert.deepEqual(wikipediaYears('2026-03-01'), [2026]);
  assert.deepEqual(wikipediaYears('2027-01-05'), [2026, 2027]);
  (async () => {
    const asked = [];
    const both = await fetchWikipediaWindow({ events: [] }, '2026-12-18', async y => { asked.push(y); return [{ artist: 'A', albumTitle: String(y), releaseDate: `${y}-01-22` }]; });
    assert.deepEqual(asked, [2026, 2027]);
    assert.deepEqual(both.map(e => e.albumTitle), ['2026', '2027']);
    const state = { events: [] };
    const partial = await fetchWikipediaWindow(state, '2026-12-18', async y => { if (y === 2027) throw new Error('404'); return [{ artist: 'A', albumTitle: 'x', releaseDate: '2026-12-30' }]; });
    assert.equal(partial.length, 1, 'A missing next-year page does not stop this year');
    await assert.rejects(fetchWikipediaWindow({ events: [] }, '2026-12-18', async () => { throw new Error('down'); }), /down/);
    console.log('wikipedia year window tests passed');
  })().catch(err => { console.error(err); process.exit(1); });
}
