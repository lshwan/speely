package app.speely.diary;

import android.content.Context;
import android.content.SharedPreferences;
import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.io.File;
import java.io.InputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.concurrent.*;
import java.util.regex.Pattern;
import org.json.*;

/** Offline inference only. Ledger registration always requires the review UI. */
public final class CaptureReadWorker extends Worker {
    private volatile NativeInference.Job running;
    private static final Pattern YEAR=Pattern.compile("(?:^|[^0-9])[0-9]{4}\\s*(?:[-/.,]|년|\\s+[0-9]{1,2}\\s+[0-9]{1,2}(?![0-9]))");
    public CaptureReadWorker(@NonNull Context app,@NonNull WorkerParameters params){super(app,params);}
    private boolean active(String owner,String epoch){
        SharedPreferences p=getApplicationContext().getSharedPreferences("speely_capture_config",Context.MODE_PRIVATE);
        return !isStopped()&&CaptureReadScheduler.enabled(getApplicationContext())&&owner.equals(p.getString("ownerId",""))&&epoch.equals(p.getString("backgroundEpoch",""));
    }
    private JSONObject contract() throws Exception {
        try(InputStream input=getApplicationContext().getAssets().open("public/native/extraction.json");ByteArrayOutputStream output=new ByteArrayOutputStream()){
            byte[] buffer=new byte[4096];int size;
            while((size=input.read(buffer))!=-1){if(output.size()+size>120000)throw new Exception("Invalid contract");output.write(buffer,0,size);}
            return new JSONObject(output.toString(StandardCharsets.UTF_8.name()));
        }
    }
    @NonNull @Override public Result doWork(){
        Context app=getApplicationContext();
        if(!CaptureReadScheduler.enabled(app))return Result.success();
        File model=new File(app.getFilesDir(),"speely-models/extractor-v1.gguf");
        if(!model.isFile()||model.length()!=639446688L)return Result.success();
        NativeInference.Job job=null;ScheduledExecutorService timer=null;
        try{
            JSONObject spec=contract(),record=null;
            final String owner,epoch;
            synchronized(CaptureStore.class){
                SharedPreferences p=app.getSharedPreferences("speely_capture_config",Context.MODE_PRIVATE);
                owner=p.getString("ownerId","");epoch=p.getString("backgroundEpoch","");
                if(!active(owner,epoch))return Result.success();
                JSONArray records=CaptureStore.readForOwner(app,owner);boolean waiting=false;
                for(int i=0;i<records.length();i++){
                    JSONObject candidate=records.getJSONObject(i);
                    if(candidate.has("extraction")||candidate.has("modelOutput")||candidate.optInt("readAttempts",0)>=3)continue;
                    // Long/multipart input needs a section-aware stored-output protocol first.
                    // Keep it untouched for the existing full foreground reader; never truncate it.
                    if(candidate.getString("raw").length()>600)continue;
                    if(candidate.optLong("nextReadAt",0)>System.currentTimeMillis()){waiting=true;continue;}
                    record=candidate;break;
                }
                if(record==null)return waiting?Result.retry():Result.success();
                try{job=NativeInference.reserve(UUID.randomUUID().toString());}catch(IllegalStateException busy){return Result.retry();}
                running=job;
                JSONObject attempt=CaptureStore.beginRead(app,owner,record.getString("id"),System.currentTimeMillis());
                if(attempt==null)return Result.retry();
                record.put("readAttemptId",attempt.getString("attemptId"));
            }
            final NativeInference.Job current=job;
            timer=Executors.newSingleThreadScheduledExecutor();
            timer.schedule(current::cancel,120,TimeUnit.SECONDS);
            timer.scheduleAtFixedRate(()->{if(!active(owner,epoch))current.cancel();current.stopIfCancelled();},100,100,TimeUnit.MILLISECONDS);
            String raw=record.getString("raw");
            String output=NativeInference.complete(app,current,spec.getString("system"),raw+spec.getString("userSuffix"),spec.getString(YEAR.matcher(raw).find()?"grammar":"noYearGrammar"),spec.getInt("maxTokens"));
            synchronized(CaptureStore.class){
                current.check();
                if(active(owner,epoch))CaptureStore.saveModelOutput(app,owner,record.getString("id"),record.getString("readAttemptId"),output);
            }
            // Drain another record or retry a failed lease later. WorkManager backoff is
            // additional to each record's persisted 3-attempt/5-15 minute budget.
            return Result.retry();
        }catch(Exception failure){return isStopped()||!CaptureReadScheduler.enabled(app)?Result.success():Result.retry();}
        finally{if(timer!=null)timer.shutdownNow();if(job!=null){try{NativeInference.finish(job);}finally{running=null;}}}
    }
    @Override public void onStopped(){NativeInference.Job job=running;if(job!=null)job.cancel();}
}
