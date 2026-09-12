package app.speely.diary;

import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.*;
import java.net.*;
import java.security.MessageDigest;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(name="NativeModelFiles")
public class NativeModelFilesPlugin extends Plugin {
    private static final long SIZE=639446688L;
    private static final String SHA="9465e63a22add5354d9bb4b99e90117043c7124007664907259bd16d043bb031";
    private volatile long downloadedBytes;
    private final AtomicBoolean busy=new AtomicBoolean(false);
    private final ExecutorService io=Executors.newSingleThreadExecutor();
    @Override protected void handleOnDestroy(){io.shutdownNow();}
    private File target(){return new File(getContext().getFilesDir(),"speely-models/extractor-v1.gguf");}
    @PluginMethod public void status(PluginCall call){
        File model=target();boolean installed=model.isFile()&&model.length()==SIZE;
        JSObject result=new JSObject();result.put("installed",installed);result.put("bytes",SIZE);result.put("downloading",busy.get());result.put("downloadedBytes",downloadedBytes);
        if(installed)result.put("path",model.getAbsolutePath());call.resolve(result);
    }
    @PluginMethod public void install(PluginCall call){
        if(!busy.compareAndSet(false,true)){call.reject("모델 설치가 진행 중입니다.");return;}
        downloadedBytes=0;
        String token=call.getString("token", "");
        if(!token.matches("[A-Za-z0-9_-]{43}")){busy.set(false);call.reject("모델 다운로드 권한을 다시 받아 주세요.");return;}
        // The origin is build configuration, never a user- or model-provided URL.
        String origin=getConfig().getString("apiOrigin", "");
        if(origin.isEmpty()){busy.set(false);call.reject("앱 서버 주소를 먼저 설정해야 합니다.");return;}
        io.execute(()->{
            File part=new File(target().getPath()+".part");HttpURLConnection connection=null;
            try{
                URI uri=URI.create(origin);
                boolean secure="https".equals(uri.getScheme());
                boolean debug=(getContext().getApplicationInfo().flags&android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE)!=0;
                boolean debugLocal=debug&&"http".equals(uri.getScheme())&&("127.0.0.1".equals(uri.getHost())||"10.0.2.2".equals(uri.getHost()));
                if((!secure&&!debugLocal)||uri.getUserInfo()!=null||uri.getHost()==null||uri.getQuery()!=null||uri.getFragment()!=null)throw new IOException("Invalid origin");
                File folder=target().getParentFile();if(!folder.isDirectory()&&!folder.mkdirs())throw new IOException("Cannot create directory");
                if(folder.getUsableSpace()<SIZE+32*1024*1024)throw new IOException("Insufficient storage");
                connection=(HttpURLConnection)new URL(origin.replaceAll("/$","")+"/models/extractor.gguf").openConnection();
                connection.setRequestProperty("x-speely-download-token",token);
                connection.setInstanceFollowRedirects(false);connection.setConnectTimeout(20000);connection.setReadTimeout(30000);
                if(connection.getResponseCode()!=200)throw new IOException("Download failed");
                MessageDigest digest=MessageDigest.getInstance("SHA-256");long bytes=0;
                try(InputStream input=connection.getInputStream();FileOutputStream output=new FileOutputStream(part)){
                    byte[] buffer=new byte[64*1024];int count;
                    while((count=input.read(buffer))!=-1){if(Thread.currentThread().isInterrupted())throw new IOException("Cancelled");bytes+=count;if(bytes>SIZE)throw new IOException("Oversized model");digest.update(buffer,0,count);output.write(buffer,0,count);downloadedBytes=bytes;}
                    output.getFD().sync();
                }
                StringBuilder checksum=new StringBuilder();for(byte b:digest.digest())checksum.append(String.format("%02x",b&255));
                if(bytes!=SIZE||!SHA.contentEquals(checksum))throw new IOException("Integrity check failed");
                if(!part.renameTo(target()))throw new IOException("Cannot commit model");
                // Download success remains success if scheduling is temporarily unavailable.
                try{CaptureReadScheduler.kick(getContext());}catch(RuntimeException ignored){}
                JSObject result=new JSObject();result.put("installed",true);result.put("path",target().getAbsolutePath());call.resolve(result);
            }catch(Exception error){part.delete();call.reject("모델을 설치하지 못했어요. 연결과 저장 공간을 확인해 주세요.");}
            finally{if(connection!=null)connection.disconnect();busy.set(false);}
        });
    }
}
