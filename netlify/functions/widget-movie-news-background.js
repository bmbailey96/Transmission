// Rebuilds the movie news widget feed. Writes only its own store.
const {connectLambda,getStore}=require('@netlify/blobs');
const {buildFeed}=require('../../lib/widget/movie-news-build');
exports.handler=async event=>{
 connectLambda(event);
 const store=getStore({name:'widget-movie-news'});
 const ratings=await store.get('ratings',{type:'json'}).catch(()=>null);
 const {feed,ratings:next}=await buildFeed({ratings:ratings||{},env:process.env});
 await store.setJSON('ratings',next);
 await store.setJSON('feed',feed);
 return {statusCode:200};
};
