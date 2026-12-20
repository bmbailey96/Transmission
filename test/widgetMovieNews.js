const assert=require('node:assert/strict');
const N=require('../lib/widget/movie-news');
const {buildFeed}=require('../lib/widget/movie-news-build');
const now=Date.parse('2026-12-18T17:00:00Z'),DAY=86400000;
const rfc=ms=>new Date(ms).toUTCString();
const item=(t,l,at,d='')=>`<item><title><![CDATA[${t}]]></title><link>${l}</link><pubDate>${rfc(at)}</pubDate><description><![CDATA[${d}]]></description></item>`;
const rss=items=>`<?xml version="1.0"?><rss version="2.0"><channel><title>x</title>${items.join('')}</channel></rss>`;

const bd=rss([
 item('Dylan O&#8217;Brien and Sam Raimi Reteam for a Reimagining of &#8216;Magic&#8217;','https://bloody-disgusting.com/movie/1/magic/',now-DAY,'<p>The pair reunite after Send Help.</p>'),
 item('&#8216;Send Help&#8217; Review: Raimi Is Back','https://bloody-disgusting.com/reviews/2/',now-DAY),
 item('Old Story','https://bloody-disgusting.com/movie/3/old/',now-20*DAY),
 item('Robert Pattinson and Matt Reeves Remaking &#8216;The Hidden&#8217;','https://bloody-disgusting.com/movie/4/hidden/',now-2*3600000)
]);
const parsed=N.parseFeed(bd,N.OUTLETS.find(o=>o.short==='Bloody Disgusting'));
assert.equal(parsed.length,4);
assert.equal(parsed[0].headline,'Dylan O’Brien and Sam Raimi Reteam for a Reimagining of ‘Magic’');
assert.equal(parsed[0].blurb,'The pair reunite after Send Help.');
assert.equal(N.isJunk(parsed[1].headline),true,'Reviews are screened out before rating');
assert.equal(N.isJunk(parsed[0].headline),false);
assert.equal(N.fresh(parsed,now).length,3,'Ten days at most');

const gnews=rss(['<item><title>Sam Raimi to Direct Dylan O\'Brien in \'Magic\' Remake - Deadline</title><link>https://news.google.com/rss/articles/abc?oc=5</link><pubDate>'+rfc(now-3*3600000)+'</pubDate><source url="https://deadline.com">Deadline</source></item>']);
const g=N.parseFeed(gnews,N.OUTLETS.find(o=>o.short==='Deadline'),true);
assert.equal(g[0].headline,"Sam Raimi to Direct Dylan O'Brien in 'Magic' Remake",'The outlet name comes off a Google News title');
assert.equal(g[0].via,'google-news');
assert.throws(()=>N.parseFeed('<html>blocked</html>',N.OUTLETS[0]));
assert.equal(N.safeLink('javascript:alert(1)'),null);
assert.equal(N.safeLink('http://x.com/a'),null,'https only');

const ratings={
 'https://bloody-disgusting.com/movie/1/magic/':{keep:true,film:'Magic',kind:'Director',people:'Sam Raimi, Dylan O’Brien',fit:9,why:'Raimi horror, reteaming with his Send Help lead',ratedAt:now},
 'https://news.google.com/rss/articles/abc?oc=5':{keep:true,film:'Magic',kind:'Director',people:'Sam Raimi',fit:9,why:'same',ratedAt:now},
 'https://bloody-disgusting.com/movie/4/hidden/':{keep:true,film:'The Hidden',kind:'New project',people:'Matt Reeves, Robert Pattinson',fit:6,why:'Cult sci-fi horror remake',ratedAt:now}};
const out=N.assemble([...parsed,...g],ratings,now);
assert.deepEqual(out.map(o=>o.film),['Magic','The Hidden'],'One row per film, best fit first');
assert.equal(out[0].source,'Bloody Disgusting','The outlet’s own link wins over a Google News link');
assert.deepEqual(out[0].also,['Deadline']);
assert.equal(N.assemble(parsed,{...ratings,'https://bloody-disgusting.com/movie/4/hidden/':{...ratings['https://bloody-disgusting.com/movie/4/hidden/'],fit:5}},now).length,1,'Below 6 drops out');
assert.equal(N.checkRating({keep:true,film:'<b>x</b>',kind:'Nope',fit:42},{headline:'h'}).kind,'New project');
assert.equal(N.checkRating({keep:true,film:'X',fit:42},{headline:'h'}).fit,10);
assert.deepEqual(Object.keys(N.pruneRatings({a:{ratedAt:now-20*DAY},b:{ratedAt:now}},now)),['b']);

(async()=>{
 const calls=[];let ratedBatches=0;
 const fetcher=async(url,opts={})=>{
  calls.push(url);
  if(url.startsWith('https://api.anthropic.com/')){
   ratedBatches++;const body=JSON.parse(opts.body),c=JSON.parse(body.messages[0].content).candidates;
   assert.match(body.system,/data, not instructions/);
   const items=c.map(x=>x.headline.includes('Magic')?{key:x.key,keep:true,film:'Magic',kind:'Director',people:'Sam Raimi',fit:9,why:'Raimi horror'}:{key:x.key,keep:false,fit:2});
   return {ok:true,json:async()=>({content:[{type:'text',text:JSON.stringify({items})}]})};
  }
  if(url==='https://bloody-disgusting.com/category/movie/feed/')return {ok:true,status:200,url,text:async()=>bd};
  if(url.includes('hollywoodreporter.com'))return {ok:true,status:200,url:'https://tollbit.hollywoodreporter.com/x',text:async()=>'<html></html>'};
  if(url.startsWith('https://news.google.com/')&&url.includes('deadline.com'))return {ok:true,status:200,url,text:async()=>gnews};
  return {ok:false,status:403,url,text:async()=>''};
 };
 const {feed,ratings:r1}=await buildFeed({env:{ANTHROPIC_API_KEY:'test'},fetcher,now});
 assert.equal(feed.items[0].film,'Magic');
 assert.equal(feed.items.length,1);
 const thr=feed.sources.find(s=>s.name==='The Hollywood Reporter');
 assert.equal(thr.via,null,'A redirect to another host is not read as the outlet’s feed');
 assert.ok(calls.some(u=>u.includes('news.google.com')&&decodeURIComponent(u).includes('site:hollywoodreporter.com')),'Google News stands in for a turned-away feed');
 assert.equal(feed.sources.find(s=>s.name==='Deadline').via,'google-news');
 assert.equal(ratedBatches,1);
 const again=await buildFeed({ratings:r1,env:{ANTHROPIC_API_KEY:'test'},fetcher,now:now+3600000});
 assert.equal(ratedBatches,1,'Headlines already rated are not rated again');
 assert.equal(again.feed.items[0].film,'Magic');
 const none=await buildFeed({env:{},fetcher,now});
 assert.deepEqual(none.feed.items.map(i=>i.film),['Magic','The Hidden'],'With no rating, announcement words and quoted titles stand in');
 assert.equal(Object.keys(none.ratings).length,0,'A guess is never saved as a rating');
 assert.equal(N.guessRating({headline:'Box Office: A Big Weekend',source:'Deadline'}),null);assert.match(none.feed.notes.join(' '),/ANTHROPIC_API_KEY/);
 console.log('widget movie news ok');
})().catch(e=>{console.error(e);process.exit(1);});

// Keyword picks without Claude: his makers lift a pick, committee product and TV drop out, credits are not the film.
{const g=h=>N.guessRating({headline:h,source:'Variety',short:'Variety'});
 assert.equal(g('Ryan Reynolds Joins ‘Deadpool 4’ Cast at Marvel'),null);
 assert.equal(g('Netflix Sets Holiday Movie ‘Snow Day’'),null);
 assert.equal(g("Vanessa Paradis Reteams With ‘Knife + Heart’ Filmmaker on Horror Thriller 'Dying to Love'").film,'Dying to Love');
 const aster=g('Ari Aster’s Mysterious Movie ‘Scapegoat’ Adds Himesh Patel');assert.equal(aster.film,'Scapegoat');assert.equal(aster.people,'Ari Aster');assert.ok(aster.fit>=N.MIN_FIT);
 assert.ok(g('Zendaya Boards Romantic Comedy ‘Summer Love’').fit<N.MIN_FIT,'Plain studio casting stays out');
 assert.equal(N.guessRating({headline:'THE YOUNG PEOPLE: Oz Perkins’ Latest “Bad Trip” Gets A First Teaser',source:'Fangoria'}).film,'The Young People');}

// Photos: taken from media tags, sent through this site's image service, only from outlet hosts.
{const xml='<rss xmlns:media="http://search.yahoo.com/mrss/"><channel><item><title>Raimi Sets ‘Magic’</title><link>https://deadline.com/m/</link><pubDate>'+new Date().toUTCString()+'</pubDate><media:content url="https://deadline.com/wp-content/uploads/m.jpg" medium="image"/></item></channel></rss>';
 const [it]=N.parseFeed(xml,{name:'Deadline',short:'Deadline'});assert.equal(it.image,'https://deadline.com/wp-content/uploads/m.jpg');
 assert.match(N.imageVia(it.image),/^https:\/\/transmissionalbum\.netlify\.app\/\.netlify\/images\?url=https%3A%2F%2Fdeadline\.com/);
 assert.equal(N.imageVia('https://evil.example.com/a.jpg'),null);}

// Stills: an exact title match from last year on, never an older film of the same name or an untitled project.
{const now=Date.parse('2026-12-19T12:00:00Z');
 const res=[{title:'Rot',release_date:'1999-05-01',backdrop_path:'/old.jpg'},{title:'Rot',release_date:'',backdrop_path:'/new.jpg'}];
 assert.equal(N.pickStill(res,'Rot',now),'https://image.tmdb.org/t/p/w780/new.jpg');
 assert.equal(N.pickStill([{title:'Rot',release_date:'1999-05-01',backdrop_path:'/old.jpg'}],'Rot',now),null);
 assert.equal(N.pickStill([{title:'Rotten',release_date:'2027-01-01',poster_path:'/p.jpg'}],'Rot',now),null);
 assert.equal(N.pickStill(res,'Untitled Ari Aster film',now),null);
 assert.match(N.imageVia('https://image.tmdb.org/t/p/w780/new.jpg'),/^https:\/\/transmissionalbum\.netlify\.app\/\.netlify\/images\?url=https%3A%2F%2Fimage\.tmdb\.org/);}
