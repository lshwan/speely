package app.speely.diary;

import android.content.Context;
import android.os.Build;
import android.os.SystemClock;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import com.capllama.LlamaContext;
import com.getcapacitor.JSObject;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.*;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

/** Opt-in emulator diagnostics. Separate cache model; no default-model replacement. */
@RunWith(AndroidJUnit4.class)
public class NativeCandidateSuiteTest {
    private static String digest(File file) throws Exception {
        MessageDigest hash=MessageDigest.getInstance("SHA-256");
        try(java.io.InputStream input=Files.newInputStream(file.toPath())){
            byte[] buffer=new byte[1024*1024];int count;
            while((count=input.read(buffer))!=-1)hash.update(buffer,0,count);
        }
        StringBuilder value=new StringBuilder();
        for(byte b:hash.digest())value.append(String.format("%02x",b&255));
        return value.toString();
    }
    @Test public void extractsSyntheticSuiteWithCurrentAppMessages() throws Exception {
        assertEquals("synthetic",InstrumentationRegistry.getArguments().getString("speelyCaptureTest"));
        assertTrue(Build.HARDWARE.contains("ranchu")||Build.HARDWARE.contains("goldfish"));
        Context app=InstrumentationRegistry.getInstrumentation().getTargetContext();
        File modelFile=new File(app.getCacheDir(),"candidate-probe.gguf");
        String expectedSha=InstrumentationRegistry.getArguments().getString("candidateSha256");
        assertNotNull(expectedSha);assertTrue(expectedSha.matches("[0-9a-f]{64}"));
        assertEquals(expectedSha,digest(modelFile));
        File fixtureFile=new File(app.getCacheDir(),"candidate-suite-fixture.json");
        JSONObject fixture=new JSONObject(new String(Files.readAllBytes(fixtureFile.toPath()),StandardCharsets.UTF_8));
        assertEquals("android-candidate-suite-v1",fixture.getString("protocol"));
        JSONArray cases=fixture.getJSONArray("cases");assertEquals(20,cases.length());
        File destination=new File(app.getCacheDir(),"candidate-suite-result.json");
        assertFalse("Remove stale result explicitly before a new run",destination.exists());
        JSONArray results=new JSONArray();
        JSONObject report=new JSONObject().put("protocol","android-candidate-suite-v1").put("status","running")
            .put("modelSha256",expectedSha).put("modelBytes",modelFile.length()).put("fixtureSha256",digest(fixtureFile))
            .put("hardware",Build.HARDWARE).put("expectedTotal",cases.length()).put("results",results);
        JSObject init=new JSObject();init.put("model",modelFile.getAbsolutePath());init.put("n_ctx",4096);
        init.put("n_batch",128);init.put("n_threads",4);init.put("n_gpu_layers",0);
        LlamaContext model=null;ScheduledExecutorService timers=Executors.newSingleThreadScheduledExecutor();
        long start=SystemClock.elapsedRealtime();
        try{
            model=new LlamaContext(87006,init);final LlamaContext running=model;
            report.put("openMs",SystemClock.elapsedRealtime()-start);
            for(int i=0;i<cases.length();i++){
                JSONObject row=cases.getJSONObject(i);AtomicBoolean expired=new AtomicBoolean(false);
                Object deadlineLock=new Object();boolean[] live={true};
                ScheduledFuture<?> deadline=timers.schedule(()->{synchronized(deadlineLock){if(live[0]){expired.set(true);running.stopCompletion();}}},180,TimeUnit.SECONDS);
                long inferenceStart=SystemClock.elapsedRealtime();
                try{
                    JSObject params=new JSObject();params.put("prompt",model.getFormattedChat(row.getJSONArray("messages").toString(),""));
                    params.put("grammar",row.getString("grammar"));params.put("n_predict",row.getInt("maxTokens"));
                    params.put("temperature",0);params.put("emit_partial_completion",false);
                    JSObject result=model.completion(params,token->{if(expired.get())running.stopCompletion();});
                    synchronized(deadlineLock){live[0]=false;}
                    JSONObject item=new JSONObject().put("id",row.getString("id")).put("output",result.getString("text"))
                        .put("expired",expired.get()).put("elapsedMs",SystemClock.elapsedRealtime()-inferenceStart);
                    results.put(item);
                    Files.write(destination.toPath(),report.toString().getBytes(StandardCharsets.UTF_8));
                    assertFalse("Inference deadline exceeded",expired.get());
                }finally{synchronized(deadlineLock){live[0]=false;}deadline.cancel(false);}
            }
            // Completion only proves execution; the independent verifier scores outputs.
            report.put("status","completed");
        }catch(Throwable failure){report.put("status","failed").put("failure",failure.toString());throw failure;}
        finally{
            timers.shutdownNow();timers.awaitTermination(10,TimeUnit.SECONDS);
            if(model!=null)model.release();
            report.put("totalMs",SystemClock.elapsedRealtime()-start);
            Files.write(destination.toPath(),report.toString().getBytes(StandardCharsets.UTF_8));
        }
    }
}
