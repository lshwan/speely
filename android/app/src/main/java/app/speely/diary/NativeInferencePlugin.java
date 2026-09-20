package app.speely.diary;

import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.concurrent.*;
import java.util.Set;
import org.json.JSONArray;

@CapacitorPlugin(name="NativeInference")
public class NativeInferencePlugin extends Plugin {
    private final ExecutorService worker=Executors.newSingleThreadExecutor();
    private final ScheduledExecutorService timers=Executors.newSingleThreadScheduledExecutor();
    private final Set<String> owned=ConcurrentHashMap.newKeySet();
    @PluginMethod public void complete(PluginCall call){
        start(call,new JSONArray().put(call.getString("user","")),false);
    }
    @PluginMethod public void completeBatch(PluginCall call){
        start(call,call.getArray("users"),true);
    }
    private void start(PluginCall call,JSONArray users,boolean batch){
        String id=call.getString("id",""),system=call.getString("system",""),grammar=call.getString("grammar","");
        int maxTokens=call.getInt("maxTokens",0);
        if(!id.matches("[a-f0-9-]{36}")||system.isEmpty()||system.length()>12000||grammar.isEmpty()||grammar.length()>50000||maxTokens<1||maxTokens>1400||users==null||users.length()<1||users.length()>100){call.reject("읽기 요청이 올바르지 않아요.");return;}
        int characters=0;
        for(int i=0;i<users.length();i++){
            Object value=users.opt(i);
            if(!(value instanceof String)||((String)value).isEmpty()||((String)value).length()>24000){call.reject("읽기 요청이 올바르지 않아요.");return;}
            characters+=((String)value).length();
        }
        if(characters>120000){call.reject("읽기 요청이 너무 커요.");return;}
        final NativeInference.Job job;
        try{job=NativeInference.reserve(id);}catch(Exception e){call.reject("다른 내역을 읽고 있어요. 잠시 뒤 다시 시도해 주세요.");return;}
        owned.add(id);
        try{worker.execute(()->{
            ScheduledFuture<?> timeout=null,stopWatch=null,itemTimeout=null;
            JSObject result=null;
            try{
                timeout=timers.schedule(job::cancel,batch?600:120,TimeUnit.SECONDS);
                stopWatch=timers.scheduleAtFixedRate(job::stopIfCancelled,100,100,TimeUnit.MILLISECONDS);
                JSArray texts=new JSArray();
                for(int i=0;i<users.length();i++){
                    job.check();
                    itemTimeout=timers.schedule(job::cancel,120,TimeUnit.SECONDS);
                    try{texts.put(NativeInference.complete(getContext().getApplicationContext(),job,system,users.getString(i),grammar,maxTokens));}
                    finally{itemTimeout.cancel(false);itemTimeout=null;}
                    if(batch){JSObject progress=new JSObject();progress.put("id",id);progress.put("completed",i+1);progress.put("total",users.length());notifyListeners("batchProgress",progress);}
                }
                result=new JSObject();if(batch)result.put("texts",texts);else result.put("text",texts.getString(0));
            }catch(Exception e){result=null;}
            finally{
                if(timeout!=null)timeout.cancel(false);if(stopWatch!=null)stopWatch.cancel(false);if(itemTimeout!=null)itemTimeout.cancel(false);
                try{NativeInference.finish(job);job.check();}catch(Exception e){result=null;}finally{owned.remove(id);}
            }
            if(result!=null)call.resolve(result);else call.reject("읽기를 완료하지 못했어요. 취소 여부와 모델 상태를 확인하고 다시 시도해 주세요.");
        });}catch(RejectedExecutionException e){NativeInference.finish(job);owned.remove(id);call.reject("읽기 화면을 다시 열어 주세요.");}
    }
    @PluginMethod public void cancel(PluginCall call){String id=call.getString("id","");if(owned.contains(id))NativeInference.cancel(id);call.resolve();}
    @Override protected void handleOnDestroy(){for(String id:owned)NativeInference.cancel(id);worker.shutdown();timers.shutdown();}
}
