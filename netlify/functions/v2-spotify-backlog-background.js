const { connectLambda } = require('@netlify/blobs');
const { getState, saveState } = require('../../lib/v2/store');
const { syncSpotify, spotifyBatch } = require('../../lib/v2/engine');

const MAX_PER_RUN = 2;

exports.handler = async function (event) {
  connectLambda(event);

  try {
    const state = await getState();
    const candidates = spotifyBatch(state);
    const batch = candidates.slice(0, MAX_PER_RUN);
    const results = [];

    for (const release of batch) {
      await syncSpotify(release, state);
      await saveState(state);
      results.push({
        artist: release.artist,
        albumTitle: release.albumTitle,
        score: release.score,
        spotify: release.spotify,
      });
    }

    await saveState(state);

    console.log('V2 Spotify backlog batch:', JSON.stringify({
      ok: true,
      candidatesBeforeRun: candidates.length,
      processed: results.length,
      remaining: Math.max(0, candidates.length - results.length),
      results,
    }));
    return { statusCode: 200 };
  } catch (err) {
    console.error('V2 Spotify backlog failed:', err);
    return { statusCode: 200 };
  }
};
