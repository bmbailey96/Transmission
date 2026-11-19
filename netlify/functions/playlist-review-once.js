const {createHash} = require('node:crypto');
const {getAccessToken} = require('../../lib/spotify/spotifyPlaylist');
exports.handler = async event => {
  if (createHash('sha256').update(event.headers.authorization || '').digest('hex') !== '0e5175ceda6bd20b6fcec71ddb4e8fa8543254a513d39280ae57336120d120ca') return {statusCode:404,body:''};
  const token = await getAccessToken();
  const url = new URL('https://api.spotify.com/v1/playlists/6B4LOoYt8gAu2EJJxhFM8M/items');
  url.searchParams.set('limit','50');
  url.searchParams.set('offset',String(Math.max(0,Number(event.queryStringParameters?.offset)||0)));
  url.searchParams.set('fields','items(added_at,item(uri,name,album(id,name,artists(name)),artists(name))),total,next');
  const response = await fetch(url,{headers:{Authorization:'Bearer '+token}});
  return {statusCode:response.status,headers:{'Cache-Control':'private, no-store','Content-Type':'application/json'},body:await response.text()};
};
