// Serves the movie news widget feed from its store, and starts a rebuild in the background when it is old. No schedule: a view is what refreshes it.
const {connectLambda,getStore}=require('@netlify/blobs');
const MAX_AGE=2*3600000,RETRY=10*60000;
const headers={'Content-Type':'application/json','Access-Control-Allow-Origin':'*','Cache-Control':'public, max-age=600'};
exports.handler=async event=>{
 connectLambda(event);
 const store=getStore({name:'widget-movie-news'});
 const [feed,building]=await Promise.all([store.get('feed',{type:'json'}).catch(()=>null),store.get('building',{type:'json'}).catch(()=>null)]);
 const now=Date.now(),stale=!feed||now-(feed.generatedAt||0)>MAX_AGE;
 if(stale&&now-(building?.at||0)>RETRY){
  await store.setJSON('building',{at:now});
  try{await fetch(process.env.URL+'/.netlify/functions/widget-movie-news-background',{method:'POST',signal:AbortSignal.timeout(5000)});}catch{}
 }
 if(!feed)return {statusCode:200,headers:{...headers,'Cache-Control':'no-store'},body:JSON.stringify({version:1,building:true,items:[],sources:[],notes:['First build is running']})};
 return {statusCode:200,headers,body:JSON.stringify({...feed,stale})};
};
