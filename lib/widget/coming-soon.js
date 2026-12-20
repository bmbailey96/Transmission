// Builds the small JSON feed behind the "Streaming soon" iPhone widget.
// Reads REWIND's library and snapshots and Transmission V2 releases. Writes nothing to either.
const Model=require('../rewind/rewind-model');
const RENT_CAP=8,DAY=86400000,TMDB_IMG='https://image.tmdb.org/t/p/';
const dayKey=ms=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Denver',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(ms));
const WINDOW=21;
const addDays=(iso,n)=>dayKey(Date.parse(iso+'T12:00:00Z')+n*DAY);
const SA_SERVICES={netflix:'Netflix',prime:'Prime Video',hbo:'HBO Max',hulu:'Hulu',disney:'Disney+',apple:'Apple TV+',paramount:'Paramount+',peacock:'Peacock',mubi:'MUBI'};

// Films on his REWIND list with an announced date on a service he pays for, a week back to three weeks out.
function listArrivals(library,snapshots,today){
 const out=[];
 for(const m of library.movies||[]){
  const s=snapshots?.films?.[m.id];if(!s)continue;
  const a=(s.announcements||[]).filter(a=>a.kind==='subscription'&&a.date&&a.date>=addDays(today,-7)&&a.date<=addDays(today,21)&&Model.included(a.provider,library.services)).sort((x,y)=>x.date.localeCompare(y.date))[0];
  if(a)out.push({key:'list:'+m.id,source:'list',tmdbId:Number(m.id)||null,poster:posterURL(m.poster_path),title:m.title,provider:a.provider,date:a.date,link:Model.safeLink(a.sourceUrl),followed:!!m.followRelease});
 }
 return out;
}

// Films on his list he can rent now at or under the cap, and can't already stream on a service he has.
function listRentals(library,snapshots,cap=RENT_CAP){
 const out=[];
 for(const m of library.movies||[]){
  const s=snapshots?.films?.[m.id];if(!s)continue;const offers=s.offers||[];
  if(offers.some(o=>o.kind==='free'||o.kind==='subscription'&&o.included))continue;
  const rent=offers.filter(o=>o.kind==='rent'&&Number.isFinite(o.price)&&o.price<=cap).sort((a,b)=>a.price-b.price)[0];
  if(rent)out.push({key:'rent:'+m.id,source:'list',tmdbId:Number(m.id)||null,poster:posterURL(m.poster_path),title:m.title,provider:rent.provider,price:rent.price,link:Model.safeLink(rent.link),followed:!!m.followRelease});
 }
 return out.sort((a,b)=>(b.followed-a.followed)||a.price-b.price);
}

// His REWIND series with a season premiere in the next 30 days.
function listPremieres(library,snapshots,today){
 const out=[],end=addDays(today,30);
 for(const row of library.series||[]){
  const d=snapshots?.series?.[row.id]?.detail;if(!d)continue;
  const dates=(d.seasons||[]).filter(s=>s.season_number>0&&s.air_date&&s.air_date>=today&&s.air_date<=end).map(s=>({season:s.season_number,date:s.air_date}));
  const e=d.next_episode_to_air;if(e?.episode_number===1&&e.air_date>=today&&e.air_date<=end)dates.push({season:e.season_number,date:e.air_date});
  const next=dates.sort((a,b)=>a.date.localeCompare(b.date))[0];if(!next)continue;
  out.push({key:'tv:'+row.id,source:'list',tmdbId:row.tmdbId,title:d.name||row.title,season:next.season,date:next.date,network:d.networks?.[0]?.name||null,backdrop:d.backdrop_path||null,link:Model.safeLink(snapshots.series[row.id].providerURL),followed:!!row.followRelease});
 }
 return out.sort((a,b)=>(b.followed-a.followed)||a.date.localeCompare(b.date));
}

// Streaming Availability "changes" pages turned into candidates on services he has (or free).
function fromChanges(json,services,today,skip=()=>{}){
 const out=new Map();
 for(const c of json?.changes||[]){
  const show=json.shows?.[c.showId],svc=c.service||{};if(!show){skip(String(c.showId),'no show details');continue;}
  const provider=svc.name||SA_SERVICES[svc.id]||svc.id||'';const type=c.streamingOptionType||svc.streamingOptionType;
  if(!(type==='free'||type==='subscription'&&Model.included(provider,services))){skip(show.title,type==='subscription'?provider+' is not in your services':(type||'unknown')+' on '+provider);continue;}
  const date=Number.isFinite(c.timestamp)?dayKey(c.timestamp*1000):null;if(date&&date<addDays(today,-7)){skip(show.title,'older than a week ('+date+')');continue;}
  const tmdb=String(show.tmdbId||'').split('/'),key='sa:'+show.id;
  if(out.has(key)&&(out.get(key).date||'9')<=(date||'9'))continue;
  out.set(key,{key,source:'new',tmdbId:Number(tmdb.pop())||null,mediaType:tmdb.pop()==='tv'?'tv':'movie',title:show.title,year:show.releaseYear??null,overview:String(show.overview||'').slice(0,400),directors:(show.directors||[]).slice(0,3),genres:(show.genres||[]).map(g=>g.name).filter(Boolean).slice(0,4),provider,date,season:c.season??null,link:Model.safeLink(c.link)});
 }
 return [...out.values()];
}

// Up to three TV premieres: shows on his REWIND list first, then rated new ones, soonest first.
function pickShows(premieres,ranked,n=3){
 const seen=new Set(),out=[];
 for(const c of [...[...premieres].sort((a,b)=>String(a.date).localeCompare(String(b.date))),...ranked]){
  const k=(c.tmdbId||String(c.title).toLowerCase())+':'+(c.season??'');if(seen.has(k))continue;seen.add(k);out.push(c);if(out.length>=n)break;
 }
 return out.sort((a,b)=>String(a.date).localeCompare(String(b.date)));
}

// Order free picks: films he flagged as must-follow first, then Claude's fit score, then soonest.
function rankFree(cands,fits){
 return cands.map(c=>({...c,fit:c.followed?10:fits[c.key]?.fit??null,why:fits[c.key]?.why||null}))
  .filter(c=>c.followed||c.fit!=null&&c.fit>=(c.source==='list'?6:7))
  .sort((a,b)=>(b.followed-a.followed)||(b.fit-a.fit)||String(a.date).localeCompare(String(b.date)));
}

// One free and one rental, or two free when the second free one scores 8+, then a third from what is left.
// A rental of a film he follows always shows, as the third poster if needed.
function pickFilms(free,rentals){
 const out=[],mustSee=rentals.find(r=>r.followed)||null,rental=mustSee||rentals[0]||null;
 if(free[0])out.push(free[0]);
 const second=free[1]&&free[1].fit>=8?free[1]:null;
 if(second)out.push(second);
 if(rental&&(!second||mustSee))out.push({...rental,mustSee:!!mustSee&&rental===mustSee});
 for(const extra of [free[1],rentals[1]])if(out.length<2&&extra&&!out.some(o=>o.key===extra.key))out.push(extra);
 // The shelf has room for three: the next best free pick, then the next rental, fill a third poster so it is never half empty.
 for(const extra of [free[1],free[2],rental,rentals[1]])if(out.length<3&&extra&&!out.some(o=>o.key===extra.key))out.push(extra);
 return out.slice(0,3);
}

function pickAlbums(releases,today,n=4,{from=today,to=addDays(today,WINDOW),soonest=false}={}){
 const seen=new Set();
 return releases.filter(r=>r.lifecycle!=='released'&&r.releaseDate&&r.releaseDate>from&&r.releaseDate<=to&&r.attentionBand&&r.attentionBand!=='explore')
  .sort((a,b)=>soonest?a.releaseDate.localeCompare(b.releaseDate)||(b.attentionRank||0)-(a.attentionRank||0):(b.attentionRank||0)-(a.attentionRank||0)||a.releaseDate.localeCompare(b.releaseDate))
  .filter(r=>{const k=(r.artist+'|'+r.albumTitle).toLowerCase();if(seen.has(k))return false;seen.add(k);return true;})
  .slice(0,n).map(r=>({artist:r.artist,title:r.albumTitle,date:r.releaseDate,art:Model.safeLink(r.art?.url),link:Model.safeLink(r.link),band:r.attentionBand}));
}

const posterURL=(path,size='w342')=>path?TMDB_IMG+size+path:null;

// When nothing is due in the window: the next records he'd want, soonest first, up to four months out.
const pickLaterAlbums=(releases,today,n=4)=>pickAlbums(releases,today,n,{from:addDays(today,WINDOW),to:addDays(today,120),soonest:true});
module.exports={WINDOW,pickLaterAlbums,RENT_CAP,dayKey,addDays,listArrivals,listRentals,listPremieres,fromChanges,rankFree,pickFilms,pickAlbums,posterURL,pickShows};
