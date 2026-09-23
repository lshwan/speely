package app.speely.diary;

import android.content.Context;
import com.capllama.LlamaContext;
import com.getcapacitor.JSObject;
import java.io.File;
import java.util.concurrent.CancellationException;
import java.util.concurrent.atomic.AtomicReference;
import org.json.JSONArray;
import org.json.JSONObject;

/** One process-wide native model operation, shared with future background workers. */
final class NativeInference {
    static final class Job {
        final String id;
        boolean cancelled,finished;
        LlamaContext model;
        Job(String id){this.id=id;}
        synchronized void cancel(){if(finished)return;cancelled=true;if(model!=null)model.stopCompletion();}
        synchronized void stopIfCancelled(){if(cancelled&&model!=null)model.stopCompletion();}
        synchronized void check(){if(cancelled)throw new CancellationException();}
        synchronized void attach(LlamaContext value){model=value;}
        synchronized void close(){finished=true;if(model!=null){model.release();model=null;}}
    }
    private static final AtomicReference<Job> active=new AtomicReference<>();
    static Job reserve(String id){Job job=new Job(id);if(!active.compareAndSet(null,job))throw new IllegalStateException("Model busy");return job;}
    static void cancel(String id){Job job=active.get();if(job!=null&&job.id.equals(id))job.cancel();}
    static void finish(Job job){try{job.close();}finally{active.compareAndSet(job,null);}}

    static String complete(Context app,Job job,String system,String user,String grammar,int maxTokens) throws Exception {
        if(active.get()!=job)throw new IllegalStateException("Inactive job");
        if(system.length()>12000||user.length()>24000||grammar.length()>50000||maxTokens<1||maxTokens>1400)throw new IllegalArgumentException("Invalid input");
        job.check();
        File file=new File(app.getFilesDir(),"speely-models/extractor-v1.gguf");
        if(!file.isFile()||file.length()!=639446688L)throw new IllegalStateException("Model missing");
        JSObject init=new JSObject();init.put("model",file.getAbsolutePath());init.put("n_ctx",4096);init.put("n_batch",128);init.put("n_threads",4);init.put("n_gpu_layers",0);
        LlamaContext existing=job.model;
        if(existing==null){existing=new LlamaContext(87002,init);job.attach(existing);}
        final LlamaContext model=existing;job.check();
        JSONArray messages=new JSONArray().put(new JSONObject().put("role","system").put("content",system)).put(new JSONObject().put("role","user").put("content",user));
        String prompt=model.getFormattedChat(messages.toString(),"");
        // The pinned Qwen3 model needs the non-thinking prefix before JSON grammar
        // starts. Match the desktop Qwen wrapper; do not append to unknown templates.
        if(prompt.endsWith("<|im_start|>assistant\n"))prompt+="<think>\n\n</think>\n\n";
        JSObject params=new JSObject();params.put("prompt",prompt);params.put("grammar",grammar);params.put("n_predict",maxTokens);params.put("temperature",0);params.put("emit_partial_completion",false);
        job.check();
        JSObject result=model.completion(params,token->{synchronized(job){if(job.cancelled)model.stopCompletion();}});
        job.check();return result.getString("text");
    }
}
