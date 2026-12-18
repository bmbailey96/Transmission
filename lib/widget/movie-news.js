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
  out.push({headline,url,at,blurb,source:outlet.name,short:outlet.short,via:viaNews?'google-news':'rss'});
 });
 return out;
}

// Plainly not an announcement of a film to come. Claude makes the finer call.
const JUNK=/\b(review|reviews|box office|weekend|opening weekend|oscars?|academy awards?|golden globes?|nominations?|nominated|awards? (race|season|contenders?)|obituary|dies|dead at|died|r\.i\.p|ranked|ranking|best (movies|films|horror)|worst|podcast|interview|in conversation|explained|ending|where to (watch|stream)|how to watch|streaming now|now streaming|now playing|ratings|recap|episode|season \d|showrunner|limited series|tv series|docuseries|watch:|quiz|deals? of the|sale|gift guide|merch|funko|toy|video game review)\b/i;
function isJunk(headline){return JUNK.test(headline||'');}

function fresh(items,now){return items.filter(i=>i.at<=now+3600000&&now-i.at<=MAX_AGE_DAYS*DAY);}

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
 }
 return [...byFilm.values()]
  .sort((a,b)=>b.fit-a.fit||b.at-a.at)
  .slice(0,MAX_ITEMS)
  .map(k=>({film:k.film,headline:k.headline,kind:k.kind,people:k.people,fit:k.fit,why:k.why,source:k.source,short:k.short,also:k.also.slice(0,3),url:k.url,at:k.at}));
}


// Used only while Claude cannot rate: announcement words decide, names and genres he follows lift it. Never saved as a rating.
const ANNOUNCE=[[/\b(test screenings?|screen tests?)\b/i,'Screening'],[/\b(casts?|cast as|joins|boards|to star|in talks to star|adds|lead in)\b/i,'Casting'],[/\b(to direct|will direct|sets? .* to direct|directing|helm|helms|director .* (sets|lines up))\b/i,'Director'],
 [/\b(greenlit|greenlights?|green-?light|in the works|developing|in development|sets? next|next film|reteams?|reunites?|remak(e|es|ing)|reimagin\\w*|adapt\\w*)\b/i,'New project'],
 [/\b(acquires?|acquired|lands at|picks up|nabs|buys|rights)\b/i,'Acquired'],[/\b(begins? (filming|production|shooting)|starts? (filming|shooting)|now filming|shoot begins|cameras roll)\b/i,'Filming'],
 [/\b(wraps?( filming| production)?)\b/i,'Wrapped'],[/\b(first look|first image|teaser)\b/i,'First look'],[/\b(release date|dated for|sets? .* release|gets .* release)\b/i,'Date set']];
const LIKES=/\b(raimi|evil dead|cronenberg|carpenter|lynch|argento|coen|park chan-?wook|bong joon-?ho|eggers|aster|perkins|lanthimos|fincher|del toro|garland|kaufman|schrader|ti west|reichardt|verhoeven|miyazaki|a24|neon|shudder|blumhouse|horror|folk horror|giallo|found footage|creature|slasher|possession|haunted|occult|cult)\b/i;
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
 return credit?'Untitled ('+credit+' team)':'';
}

function guessRating(it){
 const h=it.headline||'';const hit=ANNOUNCE.find(([re])=>re.test(h));if(!hit)return null;
 const film=guessFilm(h);if(!film)return null;
 const fit=5+(LIKES.test(h+' '+(it.blurb||''))?2:0)+(/fangoria|bloody|dread/i.test(it.source)?1:0);
 return {keep:true,film,kind:hit[1],people:'',fit,why:'',headline:h,guess:true};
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

module.exports={guessRating,OUTLETS,KINDS,MIN_FIT,MAX_AGE_DAYS,parseFeed,isJunk,fresh,assemble,pruneRatings,checkRating,norm,safeLink};
