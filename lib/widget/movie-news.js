// Pure helpers for the "Movie news" widget feed: outlets, RSS parsing, the junk screen and the final ranking.
const cheerio=require('cheerio');

const DAY=86400000,MAX_AGE_DAYS=10,MIN_FIT=6,MAX_ITEMS=40;
const gn=site=>'https://news.google.com/rss/search?q='+encodeURIComponent('site:'+site+' (film OR movie) when:7d')+'&hl=en-US&gl=US&ceid=US:en';
// feed: the outlet's own RSS. site: Google News stands in when the outlet turns feed readers away.
const OUTLETS=[
 {name:'The Hollywood Reporter',short:'THR',feed:'https://www.hollywoodreporter.com/c/movies/movie-news/feed/',site:'hollywoodreporter.com'},
 {name:'Deadline',short:'Deadline',feed:'https://deadline.com/v/film/feed/',site:'deadline.com'},
 {name:'Variety',short:'Variety',feed:'https://variety.com/v/film/feed/',site:'variety.com'},
 {name:'IndieWire',short:'IndieWire',feed:'https://www.indiewire.com/c/film/feed/',site:'indiewire.com'},
 {name:'Screen Daily',short:'Screen',feed:null,site:'screendaily.com'},
 {name:'Fangoria',short:'Fangoria',feed:'https://www.fangoria.com/feed/',site:'fangoria.com'},
 {name:'Bloody Disgusting',short:'Bloody Disgusting',feed:'https://bloody-disgusting.com/category/movie/feed/',site:'bloody-disgusting.com'},
 {name:'Dread Central',short:'Dread Central',feed:'https://www.dreadcentral.com/feed/',site:'dreadcentral.com'},
 {name:'The Film Stage',short:'Film Stage',feed:'https://thefilmstage.com/feed/',site:'thefilmstage.com'},
 {name:'Filmmaker Magazine',short:'Filmmaker',feed:'https://filmmakermagazine.com/feed/',site:'filmmakermagazine.com'}
].map(o=>({...o,news:gn(o.site)}));

const KINDS=['New project','Director','Casting','Greenlit','Acquired','Filming','Wrapped','Screening','Festival','Date set','First look'];

function clean(s){
 return cheerio.load('<x>'+String(s||'')+'</x>',null,false)('x').text()
  .replace(/&#0?39;|&apos;/g,"'").replace(/&amp;/g,'&').replace(/\s+/g,' ').trim();
}
const norm=s=>String(s||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');

function safeLink(s){
 try{const u=new URL(String(s||'').trim());return u.protocol==='https:'&&!u.username&&!u.password&&u.href.length<=1500?u.href:null;}catch{return null;}
}

// The article's photo, from the tags WordPress and PMC feeds use, else the first picture in the post.
function pictureOf(e){
 const tries=[];
 e.find('media\\:content, content').each((_,m)=>{const a=m.attribs||{};if(a.url&&(!a.medium||a.medium==='image')&&(!a.type||/^image\//.test(a.type)))tries.push(a.url);});
 e.find('media\\:thumbnail').each((_,m)=>{if(m.attribs?.url)tries.push(m.attribs.url);});
 e.find('enclosure').each((_,m)=>{const a=m.attribs||{};if(a.url&&/^image\//.test(a.type||''))tries.push(a.url);});
 for(const tag of ['content\\:encoded','description']){
  const html=e.find(tag).first().text();const m=html&&html.match(/<img[^>]+src=["']([^"']+)["']/i);if(m)tries.push(m[1].replace(/&amp;/g,'&'));
 }
 for(const t of tries){const u=safeLink(t);if(u&&!/\.(gif|svg)(\?|$)/i.test(u)&&!/gravatar|feedburner|pixel|1x1/i.test(u))return u;}
 return null;
}

// Reads RSS 2.0 (WordPress outlets and Google News). Returns {headline,url,at,blurb,source}.
function parseFeed(xml,outlet,viaNews=false){
 if(!/<rss[\s>]|<channel[\s>]/i.test(xml||''))throw Error('Not an RSS feed');
 const $=cheerio.load(xml,{xmlMode:true}),out=[];
 $('item').each((_,el)=>{
  const e=$(el);let headline=clean(e.find('title').first().text());
  const url=safeLink(e.find('link').first().text()),at=Date.parse(e.find('pubDate').first().text());
  if(!headline||!url||!Number.isFinite(at))return;
  if(viaNews){
   const src=clean(e.find('source').first().text());
   if(src&&headline.endsWith(' - '+src))headline=headline.slice(0,-(src.length+3)).trim();
   else headline=headline.replace(/\s+-\s+[^-]{2,40}$/,'');
  }
  const blurb=viaNews?'':clean(e.find('description').first().text()).slice(0,280);
  const image=viaNews?null:pictureOf(e);
  out.push({headline,url,at,blurb,image,source:outlet.name,short:outlet.short,via:viaNews?'google-news':'rss'});
 });
 return out;
}

// Plainly not an announcement of a film to come. Claude makes the finer call.
const JUNK=/\b(review|reviews|box office|weekend|opening weekend|oscars?|academy awards?|golden globes?|nominations?|nominated|awards? (race|season|contenders?)|obituary|dies|dead at|died|r\.i\.p|ranked|ranking|best (movies|films|horror)|worst|podcast|interview|in conversation|explained|ending|where to (watch|stream)|how to watch|streaming now|now streaming|now playing|ratings|recap|episode|season \d|showrunner|limited series|tv series|docuseries|watch:|quiz|deals? of the|sale|gift guide|merch|funko|toy|video game review)\b/i;
function isJunk(headline){return JUNK.test(headline||'');}

function fresh(items,now){return items.filter(i=>i.at<=now+3600000&&now-i.at<=MAX_AGE_DAYS*DAY);}

// Article photos go through this site's image service, cut to size, so the widget
// asks one host and gets a small file. netlify.toml lists the hosts it may fetch.
const SITE='https://transmissionalbum.netlify.app';
const PHOTO_HOSTS=/(^|\.)(hollywoodreporter\.com|deadline\.com|variety\.com|indiewire\.com|fangoria\.com|bloody-disgusting\.com|dreadcentral\.com|thefilmstage\.com|filmmakermagazine\.com|wp\.com|squarespace-cdn\.com|image\.tmdb\.org)$/i;
function imageVia(u){
 try{const h=new URL(u).hostname;if(!PHOTO_HOSTS.test(h))return null;}catch{return null;}
 return SITE+'/.netlify/images?url='+encodeURIComponent(u)+'&w=480&h=320&fit=cover&fm=jpg&q=70';
}

// A still for a story whose outlet sent no photo (Bloody Disgusting turns feed readers away, and
// Google News headlines carry no pictures): the TMDB entry whose title matches the film exactly,
// released no earlier than last year or not yet dated, so an older film of the same name is never used.
function pickStill(results,film,now){
 const want=norm(film),year=new Date(now).getUTCFullYear();
 if(!want||/^untitled/i.test(film)||/\bremake\b/i.test(film))return null;
 const hit=(results||[]).find(r=>(norm(r.title)===want||norm(r.original_title)===want)&&(!r.release_date||Number(String(r.release_date).slice(0,4))>=year-1)&&(r.backdrop_path||r.poster_path));
 if(!hit)return null;
 return 'https://image.tmdb.org/t/p/w780'+(hit.backdrop_path||hit.poster_path);
}

// One row per film: the best fit wins; its outlet's own link beats a Google News link; later outlets add to "also".
function assemble(items,ratings,now){
 const kept=[];
 for(const it of items){
  const r=ratings[it.url];if(!r||!r.keep||!(r.fit>=MIN_FIT)||!r.film)continue;
  kept.push({...it,film:r.film,kind:r.kind,people:r.people||'',fit:r.fit,why:r.why||''});
 }
 const byFilm=new Map();
 for(const k of kept.sort((a,b)=>b.fit-a.fit||(a.via==='rss'?-1:1)-(b.via==='rss'?-1:1)||b.at-a.at)){
  const key=norm(k.film);const prior=byFilm.get(key);
  if(!prior){byFilm.set(key,{...k,also:[]});continue;}
  if(prior.source!==k.source&&!prior.also.includes(k.short))prior.also.push(k.short);
  if(k.at<prior.at)prior.firstAt=Math.min(prior.firstAt||prior.at,k.at);
  if(!prior.image&&k.image)prior.image=k.image;
 }
 return [...byFilm.values()]
  .sort((a,b)=>b.fit-a.fit||b.at-a.at)
  .slice(0,MAX_ITEMS)
  .map(k=>({film:k.film,headline:k.headline,kind:k.kind,people:k.people,fit:k.fit,why:k.why,source:k.source,short:k.short,also:k.also.slice(0,3),url:k.url,at:k.at,image:k.image?imageVia(k.image):null}));
}


// Used only while Claude cannot rate: announcement words decide the kind, a score from his
// makers, genres and outlets decides the fit. Never saved as a rating.
const ANNOUNCE=[[/\b(test screenings?|screen tests?)\b/i,'Screening'],[/\b(first look|first image|first photos?|teaser|first trailer|posters?)\b/i,'First look'],
 [/\b(casts?|cast as|joins|boards|to star|in talks to star|adds|lead in)\b/i,'Casting'],[/\b(to direct|will direct|sets? .* to direct|directing|helm|helms|director .* (sets|lines up))\b/i,'Director'],
 [/\b(greenlit|greenlights?|green-?light|in the works|developing|in development|sets? next|next film|reteams?|reteaming|reunites?|remak(e|es|ing)|reimagin\w*|adapt\w*)\b/i,'New project'],
 [/\b(acquires?|acquired|lands at|picks up|nabs|buys|rights)\b/i,'Acquired'],[/\b(begins? (filming|production|shooting)|starts? (filming|shooting)|now filming|shoot begins|cameras roll)\b/i,'Filming'],
 [/\b(wraps?( filming| production)?)\b/i,'Wrapped'],[/\b(release date|dated for|sets? .* release|gets .* release)\b/i,'Date set']];
// Makers he follows, with the name the row shows.
const MAKERS=[[/raimi/i,'Sam Raimi'],[/cronenberg/i,'Cronenberg'],[/john carpenter/i,'John Carpenter'],[/david lynch/i,'David Lynch'],[/argento/i,'Dario Argento'],
 [/coen/i,'The Coens'],[/park chan-?wook/i,'Park Chan-wook'],[/bong joon-?ho/i,'Bong Joon-ho'],[/eggers/i,'Robert Eggers'],[/ari aster|aster’s|aster's/i,'Ari Aster'],
 [/o(z|sgood) perkins/i,'Oz Perkins'],[/lanthimos/i,'Yorgos Lanthimos'],[/fincher/i,'David Fincher'],[/del toro/i,'Guillermo del Toro'],[/alex garland/i,'Alex Garland'],
 [/charlie kaufman/i,'Charlie Kaufman'],[/schrader/i,'Paul Schrader'],[/ti west/i,'Ti West'],[/reichardt/i,'Kelly Reichardt'],[/verhoeven/i,'Paul Verhoeven'],
 [/miyazaki/i,'Miyazaki'],[/mike flanagan/i,'Mike Flanagan'],[/jordan peele/i,'Jordan Peele'],[/zach cregger/i,'Zach Cregger'],[/fede alvarez|álvarez/i,'Fede Álvarez'],
 [/vaniček|vanicek/i,'Sébastien Vaniček'],[/lee cronin/i,'Lee Cronin'],[/philippou/i,'The Philippous'],[/curry barker/i,'Curry Barker'],[/panos cosmatos/i,'Panos Cosmatos'],
 [/ben wheatley/i,'Ben Wheatley'],[/jennifer kent/i,'Jennifer Kent'],[/julia ducournau/i,'Julia Ducournau'],[/coralie fargeat/i,'Coralie Fargeat'],[/kiyoshi kurosawa/i,'Kiyoshi Kurosawa']];
const EVIL_DEAD=/evil dead/i;
const GENRE=/\b(horror|folk horror|giallo|found footage|creature|slasher|possession|haunted|occult|cult|supernatural|sci-fi horror|body horror|psychological|thriller|vampires?|werewolf|witch\w*|demonic|exorcis\w*|korean|australian|surreal|noir)\b/i;
const HOUSE=/\b(a24|neon|shudder|mubi|janus|ifc|blumhouse|magnet|utopia|yellow veil|cineverse|arrow)\b/i;
const GENRE_OUTLET=/fangoria|bloody|dread/i,ART_OUTLET=/film stage|filmmaker|indiewire/i;
// Committee product he skips.
const COMMITTEE=/\b(marvel|mcu|dc studios|dcu|superhero|avengers|spider-?man|batman (sequel|spinoff)|superman|pixar|dreamworks|illumination|disney live-?action|live-?action remake|minions|fast (and|&) furious|jurassic|transformers|hallmark|lifetime|great american|christmas|holiday|faith-?based|angel studios|tyler perry|kingdom story)\b/i;
const TV=/\b(series order|pilot|showrunner|season|episodes?|tv movie|limited series|series)\b/i;
// A quoted title right before "Director", "Star" and the like names an older
// film the person made, not the news. Fangoria leads with the title in capitals.
const CREDIT=/^(?:’s|'s)?\s*(?:director|filmmaker|star|actor|actress|scribe|writer|producer|creator|helmer|duo|team|alum)s?\b/i;
function guessFilm(h){
 const caps=h.match(/^([A-Z0-9][A-Z0-9 '’&.,!?-]{2,50}):\s/);
 if(caps&&!/[a-z]/.test(caps[1]))return caps[1].toLowerCase().replace(/(^|[\s-])(\w)/g,(m,a,b)=>a+b.toUpperCase()).trim();
 const re=/(?:^|[\s(—-])[‘'"“]([^’"”]{2,60}?)[’'"”](?=[\s,.:;!?)—-]|’s|'s|$)/g;
 let m,credit='';
 while((m=re.exec(h))){
  const after=h.slice(m.index+m[0].length);
  if(CREDIT.test(after)){if(!credit)credit=m[1].trim();continue;}
  return m[1].trim();
 }
 return !credit?'':/remak/i.test(h)?credit+' remake':'Untitled ('+credit+' team)';
}

function guessRating(it){
 const h=it.headline||'',text=h+' '+(it.blurb||'');
 if(TV.test(h)||COMMITTEE.test(text))return null;
 const hit=ANNOUNCE.find(([re])=>re.test(h));if(!hit)return null;
 const film=guessFilm(h);if(!film)return null;
 const makers=MAKERS.filter(([re])=>re.test(text)).map(m=>m[1]);
 let fit=4;
 if(makers.length)fit+=3;
 if(EVIL_DEAD.test(text))fit+=3;
 if(GENRE.test(text))fit+=1;
 if(HOUSE.test(text))fit+=1;
 if(GENRE_OUTLET.test(it.source))fit+=2;else if(ART_OUTLET.test(it.source))fit+=1;
 if(film.startsWith('Untitled'))fit-=1;
 fit=Math.max(1,Math.min(10,fit));
 const people=makers.slice(0,2).join(', ').slice(0,40);
 const g=(text.match(GENRE)||[])[1]||'';
 const why=makers.length?'From '+makers[0]:EVIL_DEAD.test(text)?'Evil Dead news':g?g[0].toUpperCase()+g.slice(1).toLowerCase()+', via '+(it.short||it.source):'';
 return {keep:true,film,kind:hit[1],people,fit,why,headline:h,guess:true};
}

// Ratings live 14 days, so a headline is rated once.
function pruneRatings(ratings,now){
 const out={};for(const [u,r] of Object.entries(ratings||{}))if(r&&now-(r.ratedAt||0)<14*DAY)out[u]=r;return out;
}

function checkRating(r,cand){
 if(!r||typeof r!=='object')return null;
 const str=(v,n)=>typeof v==='string'&&!/[<>]/.test(v)?clean(v).slice(0,n):'';
 const kind=KINDS.includes(r.kind)?r.kind:'New project';
 const fit=Number.isFinite(r.fit)?Math.max(1,Math.min(10,Math.round(r.fit))):1;
 return {keep:r.keep===true,film:str(r.film,80),kind,people:str(r.people,40),fit,why:str(r.why,70),headline:cand.headline};
}

module.exports={pickStill,pictureOf,imageVia,PHOTO_HOSTS,guessRating,OUTLETS,KINDS,MIN_FIT,MAX_AGE_DAYS,parseFeed,isJunk,fresh,assemble,pruneRatings,checkRating,norm,safeLink};
