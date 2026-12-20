const assert=require('node:assert/strict');
const W=require('../lib/widget/coming-soon');
const {buildFeed}=require('../lib/widget/coming-soon-build');
const today='2026-12-18';
const library={services:['Netflix','Prime Video','Shudder'],movies:[{id:1,title:'Followed Arrival',followRelease:true},{id:2,title:'List Arrival',followRelease:false},{id:3,title:'Cheap Followed',followRelease:true},{id:4,title:'Cheap Other',followRelease:false},{id:5,title:'Too Pricey',followRelease:true},{id:6,title:'Already Streaming',followRelease:true}],series:[{id:'tv:9',tmdbId:9,title:'Show',followRelease:true,season:2}]};
const snapshots={films:{
 1:{offers:[],announcements:[{kind:'subscription',provider:'Netflix',date:'2026-12-26'}]},
 2:{offers:[],announcements:[{kind:'subscription',provider:'Prime Video',date:'2026-12-20'},{kind:'subscription',provider:'Hulu',date:'2026-12-19'}]},
 3:{offers:[{kind:'rent',provider:'Prime Video',price:3.99,link:'https://amazon.com/x'},{kind:'rent',provider:'Apple TV',price:5.99}],announcements:[]},
 4:{offers:[{kind:'rent',provider:'Apple TV',price:2.99}],announcements:[]},
 5:{offers:[{kind:'rent',provider:'Apple TV',price:9.99}],announcements:[]},
 6:{offers:[{kind:'subscription',provider:'Netflix',included:true},{kind:'rent',provider:'Apple TV',price:1.99}],announcements:[]}},
 series:{'tv:9':{providerURL:'https://www.themoviedb.org/tv/9',detail:{name:'Show',seasons:[{season_number:1,air_date:'2025-01-01'},{season_number:2,air_date:'2027-01-05'}],networks:[{name:'HBO'}],backdrop_path:'/b.jpg'}}}};

const arrivals=W.listArrivals(library,snapshots,today);
assert.deepEqual(arrivals.map(a=>a.title),['Followed Arrival','List Arrival']);
assert.equal(arrivals[1].provider,'Prime Video','A date on a service he does not have is ignored');
const rentals=W.listRentals(library,snapshots);
assert.deepEqual(rentals.map(r=>r.title),['Cheap Followed','Cheap Other'],'Followed rentals come first; over-cap and already-streaming films drop out');
assert.equal(rentals[0].price,3.99);

const free=[{key:'a',fit:9},{key:'b',fit:9}],plain=[{key:'r',price:3}],must=[{key:'m',price:4,followed:true}];
assert.deepEqual(W.pickFilms(free,plain).map(f=>f.key),['a','b','r'],'Two free picks lead when the second is strong; the rental takes the third poster');
assert.deepEqual(W.pickFilms(free,must).map(f=>f.key),['a','b','m'],'A followed film for rent always shows');
assert.equal(W.pickFilms(free,must)[2].mustSee,true);
assert.deepEqual(W.pickFilms([{key:'a',fit:9},{key:'b',fit:7}],plain).map(f=>f.key),['a','r','b'],'One free and one rental otherwise, the next free pick third');
assert.deepEqual(W.pickFilms([],plain.concat({key:'r2',price:5})).map(f=>f.key),['r','r2']);
assert.deepEqual(W.pickFilms([],[]),[]);

const ranked=W.rankFree([{key:'x',source:'new'},{key:'y',source:'new'},{key:'z',source:'list',followed:true},{key:'w',source:'list'}],{x:{fit:8},y:{fit:5},w:{fit:6}});
assert.deepEqual(ranked.map(r=>r.key),['z','x','w'],'Followed first, weak discoveries dropped');

const prem=W.listPremieres(library,snapshots,today);
assert.equal(prem[0].season,2);assert.equal(prem[0].network,'HBO');

const releases=[
 {artist:'A',albumTitle:'Soon',releaseDate:'2026-12-22',lifecycle:'upcoming',attentionBand:'interest',attentionRank:1,art:{url:'https://coverartarchive.org/a.jpg'}},
 {artist:'B',albumTitle:'Direct',releaseDate:'2026-12-30',lifecycle:'upcoming',attentionBand:'direct',attentionRank:3},
 {artist:'C',albumTitle:'Explore',releaseDate:'2026-12-21',lifecycle:'upcoming',attentionBand:'explore',attentionRank:0},
 {artist:'D',albumTitle:'Far',releaseDate:'2027-02-01',lifecycle:'upcoming',attentionBand:'direct',attentionRank:3},
 {artist:'E',albumTitle:'Out',releaseDate:'2026-12-10',lifecycle:'released',attentionBand:'direct',attentionRank:3}];
assert.deepEqual(W.pickAlbums(releases,today).map(a=>a.title),['Direct','Soon']);
const later=[{artist:'A',albumTitle:'Feb Pick',releaseDate:W.addDays(today,50),attentionBand:'direct',attentionRank:9},{artist:'B',albumTitle:'Jan Pick',releaseDate:W.addDays(today,W.WINDOW+4),attentionBand:'adjacent',attentionRank:1},{artist:'C',albumTitle:'Too Far',releaseDate:W.addDays(today,200),attentionBand:'direct',attentionRank:9},{artist:'D',albumTitle:'Explore',releaseDate:W.addDays(today,W.WINDOW+5),attentionBand:'explore',attentionRank:9}];
assert.deepEqual(W.pickLaterAlbums(later,today).map(a=>a.title),['Jan Pick','Feb Pick'],'Later records come soonest first, past the window, never explore');
assert.equal(W.WINDOW,21,'The window is three weeks');

const sa={changes:[{showId:'s1',service:{id:'netflix',name:'Netflix',streamingOptionType:'subscription'},timestamp:Date.parse('2026-12-24T12:00:00Z')/1000,link:'https://netflix.com/title/1'},{showId:'s2',service:{id:'hulu',name:'Hulu',streamingOptionType:'subscription'},timestamp:null}],shows:{s1:{id:'s1',title:'New One',tmdbId:'movie/77',releaseYear:2026},s2:{id:'s2',title:'Not Mine',tmdbId:'movie/78'}}};
const found=W.fromChanges(sa,library.services,today);
assert.equal(found.length,1);assert.equal(found[0].tmdbId,77);assert.equal(found[0].date,'2026-12-24');

(async()=>{
 const calls=[];
 const fetcher=async(url,opts)=>{calls.push(url);const json=x=>({ok:true,json:async()=>x});
  if(url.includes('movieofthenight'))return json(url.includes('show_type=movie')&&url.includes('upcoming')?sa:{changes:[],shows:{}});
  if(url.includes('anthropic'))return json({content:[{type:'text',text:JSON.stringify({fits:[{key:'sa:s1',fit:9,why:'Odd and sincere'},{key:'list:2',fit:6}]})}]});
  if(url.includes('themoviedb'))return json({poster_path:'/p.jpg',backdrop_path:'/bb.jpg'});
  throw Error('unexpected '+url);};
 const feed=await buildFeed({library,snapshots,releases,env:{STREAMING_AVAILABILITY_KEY:'k',ANTHROPIC_API_KEY:'k',TMDB_API_KEY:'k'},fetcher,now:Date.parse('2026-12-18T18:00:00Z')});
 assert.deepEqual(feed.films.map(f=>f.title),['Followed Arrival','New One','Cheap Followed']);
 assert.equal(feed.films[2].mustSee,true);assert.equal(feed.films[2].price,3.99);
 assert.ok(feed.films.every(f=>f.poster==='https://image.tmdb.org/t/p/w342/p.jpg'));
 assert.ok(calls.filter(u=>u.includes('movieofthenight')).every(u=>!/api_key|X-API-Key/i.test(u)),'The key travels in a header, never the address');
 assert.equal(feed.tv.title,'Show');assert.equal(feed.albums.length,2);assert.deepEqual(feed.notes,[]);
 const bare=await buildFeed({library,snapshots,releases,env:{},fetcher,now:Date.parse('2026-12-18T18:00:00Z')});
 assert.deepEqual(bare.films.map(f=>f.title),['Followed Arrival','Cheap Followed','Cheap Other'],'With no keys it still shows his own list, three posters when there are three');
 const rent=W.listRentals({movies:[{id:'9',title:'Poster Film',poster_path:'/p.jpg'}]},{films:{'9':{offers:[{kind:'rent',provider:'Amazon Video',price:4.99,link:'https://watch.amazon.com/x'}]}}});
 assert.equal(rent[0].poster,'https://image.tmdb.org/t/p/w342/p.jpg','A list film keeps its REWIND poster');
 assert.ok(!bare.tv||!bare.tv.backdrop||bare.tv.backdrop.startsWith('https://'),'A backdrop is a full link, never a bare path');
 assert.equal(feed.version,7);assert.ok(Array.isArray(feed.checked.scores)&&feed.checked.rated>0,'The feed says what it rated');assert.equal(feed.tvs[0].title,'Show');assert.equal(feed.tv.title,feed.tvs[0].title,'The single tv stays for older widgets');
 const picks=W.pickShows([{title:'Late',tmdbId:1,season:2,date:'2027-01-10'},{title:'Soon',tmdbId:2,season:1,date:'2026-12-25'}],[{title:'Soon',tmdbId:2,season:1,date:'2026-12-25'},{title:'New A',tmdbId:3,date:'2027-01-02'},{title:'New B',tmdbId:4,date:'2027-01-01'}]);
 assert.deepEqual(picks.map(s=>s.title),['Soon','New A','Late'],'Three shows, his list first, no repeats, soonest first');
 assert.deepEqual(W.pickShows([],[]),[]);
 const real={changes:[{showId:'r1',service:{id:'netflix',name:'Netflix'},streamingOptionType:'subscription',timestamp:Date.parse('2026-12-18T12:00:00Z')/1000,link:'https://netflix.com/title/9'},{showId:'r2',service:{id:'tubi',name:'Tubi'},streamingOptionType:'free',timestamp:null}],shows:{r1:{id:'r1',title:'Real Shape',tmdbId:'movie/91'},r2:{id:'r2',title:'Free One',tmdbId:'movie/92'}}};
 assert.deepEqual(W.fromChanges(real,['Netflix'],'2026-12-18').map(c=>c.title),['Real Shape','Free One'],'The stream type sits on the change itself in the live API');
 console.log('widget coming-soon tests passed');
})().catch(e=>{console.error(e);process.exit(1);});
