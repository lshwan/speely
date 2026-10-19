import {createServer,request} from 'node:http';
import {Transform} from 'node:stream';

// Test-only bounded streaming proxy. All bytes and status come from the actual
// isolated API; only model response delivery speed changes for UI observation.
export async function startModelDownloadThrottle(origin:string){
  const target=new URL(origin);
  if(target.protocol!=='http:'||target.hostname!=='127.0.0.1')throw Error('Expected isolated loopback API');
  // XCTest can wait 60 seconds for animation-idle after the download tap.
  // Keep this synthetic local transfer observable beyond that wait; production
  // downloads are untouched. The remaining transfer fits the UI's 180s wait.
  const bytesPerSecond=4*1024*1024;

  let bytes=0,
    responses=0;

  const server=createServer((incoming,outgoing)=>{
    const route=new URL(incoming.url??'/',target),
      destination=new URL(target);

    destination.pathname=route.pathname;
    destination.search=route.search;

    const upstream=request(destination,{method:incoming.method,headers:incoming.headers},response=>{
      outgoing.writeHead(response.statusCode??502,response.headers);

      if(incoming.url==='/models/extractor.gguf'&&response.statusCode===200){
        responses++;

        const throttle=new Transform({transform(chunk,encoding,done){
          bytes+=chunk.length;
          setTimeout(()=>done(null,chunk),Math.max(1,Math.ceil(chunk.length*1000/bytesPerSecond)));
        }});

        response.on('error',()=>outgoing.destroy());
        throttle.on('error',()=>outgoing.destroy());
        response.pipe(throttle).pipe(outgoing);
      }else response.pipe(outgoing);

      outgoing.on('close',()=>response.destroy());
    });

    upstream.on('error',()=>{
      if(!outgoing.headersSent)outgoing.writeHead(502);
      outgoing.end();
    });

    incoming.on('aborted',()=>upstream.destroy());
    incoming.pipe(upstream);
  });

  await new Promise<void>((resolve,reject)=>{
    server.once('error',reject);
    server.listen(0,'127.0.0.1',resolve);
  });

  const address=server.address();
  if(!address||typeof address==='string')throw Error('Missing proxy port');

  return {
    origin:`http://127.0.0.1:${address.port}`,
    evidence:()=>({
      bytes,
      responses,
      bytesPerSecond,
      scope:'Actual model bytes throttled by test-only HTTP streaming proxy'
    }),
    close:()=>{
      server.closeAllConnections();
      server.close();
    }
  };
}
