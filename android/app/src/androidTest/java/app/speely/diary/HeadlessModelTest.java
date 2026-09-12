package app.speely.diary;

import android.content.Context;
import android.os.Build;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry;
import androidx.test.runner.lifecycle.Stage;
import com.capllama.LlamaContext;
import com.getcapacitor.JSObject;
import java.io.File;
import java.nio.file.Files;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

/** Runs JNI without an Activity/WebView. Not a WorkManager/background delivery test. */
@RunWith(AndroidJUnit4.class)
public class HeadlessModelTest {
    @Test public void actualNativeModelCompletesWithoutOpeningAnActivity() throws Exception {
        assertEquals("synthetic",InstrumentationRegistry.getArguments().getString("speelyCaptureTest"));
        assertTrue(Build.HARDWARE.contains("ranchu")||Build.HARDWARE.contains("goldfish"));
        InstrumentationRegistry.getInstrumentation().runOnMainSync(()->assertTrue(ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED).isEmpty()));
        Context app=InstrumentationRegistry.getInstrumentation().getTargetContext();
        JSONObject fixture=new JSONObject(new String(Files.readAllBytes(new File(app.getCacheDir(),"headless-fixture.json").toPath()),StandardCharsets.UTF_8));
        File model=new File(app.getFilesDir(),"speely-models/extractor-v1.gguf");
        assertTrue("Provision the verified default model first",model.isFile());
        assertEquals(639446688L,model.length());
        JSObject init=new JSObject();init.put("model",model.getAbsolutePath());init.put("n_ctx",4096);init.put("n_batch",128);init.put("n_threads",4);init.put("n_gpu_layers",0);
        long start=System.nanoTime();
        LlamaContext context=new LlamaContext(87001,init);
        ScheduledExecutorService deadline=Executors.newSingleThreadScheduledExecutor();
        AtomicBoolean expired=new AtomicBoolean(false);
        try{
            JSObject params=new JSObject();params.put("prompt",context.getFormattedChat(fixture.getJSONArray("messages").toString(),""));
            params.put("grammar",fixture.getString("grammar"));params.put("n_predict",fixture.getInt("maxTokens"));params.put("temperature",0);params.put("emit_partial_completion",false);
            deadline.schedule(()->{expired.set(true);context.stopCompletion();},120,TimeUnit.SECONDS);
            JSObject result=context.completion(params,token->{});
            JSONObject report=new JSONObject().put("expired",expired.get()).put("elapsedMs",(System.nanoTime()-start)/1000000).put("output",result.getString("text"));
            Files.write(new File(app.getCacheDir(),"headless-result.json").toPath(),report.toString().getBytes(StandardCharsets.UTF_8));
            assertFalse("Native inference deadline exceeded",expired.get());
            JSONObject row=new JSONObject(result.getString("text")).getJSONArray("transactions").getJSONObject(0);
            assertEquals(5000,row.getInt("amount"));assertEquals("다정카페",row.getString("merchant"));assertEquals("2026-08-01",row.getString("date"));
        }finally{deadline.shutdownNow();assertTrue(deadline.awaitTermination(10,TimeUnit.SECONDS));context.release();}
    }
}
