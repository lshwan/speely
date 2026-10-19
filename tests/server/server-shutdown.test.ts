// Real HTTP/SQLite shutdown ordering; controlled model double, not inference quality.
// Connection: close isolates active request draining from idle keep-alive timeouts.
import {it,expect} from 'vitest';
import {createApp} from '../../server/app';

function gate(){
  let release!:()=>void;
  const promise=new Promise<void>(resolve=>{release=resolve;});
  return {promise,release};
}

it('drains an in-flight analysis before closing the model and waits for model cleanup',async()=>{
  const entered=gate(),
    inference=gate(),
    cleanupStarted=gate(),
    cleanup=gate();

  let finished=false,
    closes=0;

  const {app,store}=await createApp({model:{
    generate:async()=>{
      entered.release();
      await inference.promise;
      finished=true;

      return {
        answerable:true,
        clarification:'',
        title:'합계',
        kind:'total',
        query:{
          period:'all',
          from:null,
          to:null,
          recorder:'all',
          cardHolder:'all',
          spender:'all',
          category:null,
          merchant:null
        }
      };
    },
    close:async()=>{
      closes++;
      expect(finished).toBe(true);
      cleanupStarted.release();
      await cleanup.promise;
    }
  }});

  let closing:Promise<void>|undefined;

  try{
    const address=await app.listen({port:0,host:'127.0.0.1'}),
      origin='http://127.0.0.1:5173';

    const registered=await fetch(address+'/api/auth/register',{
      method:'POST',
      headers:{connection:'close',origin,'content-type':'application/json'},
      body:JSON.stringify({name:'종료 시험',email:'shutdown@example.test',password:'test-password-123!'})
    });

    expect(registered.status).toBe(200);
    const auth=await registered.json() as {csrf:string};
    const cookie=registered.headers.getSetCookie()[0].split(';')[0];

    const me=await(await fetch(address+'/api/me',{headers:{connection:'close',cookie}})).json() as {groups:{id:string}[]};

    const response=fetch(address+`/api/groups/${me.groups[0].id}/chat`,{
      method:'POST',
      headers:{connection:'close',origin,cookie,'content-type':'application/json','x-csrf-token':auth.csrf},
      body:JSON.stringify({prompt:'전체 합계'})
    });

    const first=await Promise.race([
      entered.promise.then(()=>({entered:true as const})),
      response.then(response=>({entered:false as const,response}))
    ]);

    if(!first.entered)throw new Error(`Model was not entered: HTTP ${first.response.status}`);

    let closed=false;
    closing=app.close().then(()=>{closed=true;});

    await new Promise<void>(resolve=>setImmediate(resolve));
    expect(closed).toBe(false);
    expect(closes).toBe(0);

    inference.release();
    const received=await response;
    expect(received.status).toBe(200);
    expect((await received.json() as {summary:{total:number}}).summary.total).toBe(0);

    await cleanupStarted.promise;
    expect(closed).toBe(false);
    expect(closes).toBe(1);

    cleanup.release();
    await closing;
    expect(closed).toBe(true);

    await app.close();
    expect(closes).toBe(1);

    expect(store.db.prepare('SELECT COUNT(*) AS n FROM users').get()?.n).toBe(1);
  }finally{
    inference.release();
    cleanup.release();
    await (closing??app.close());
    store.close();
  }
});
