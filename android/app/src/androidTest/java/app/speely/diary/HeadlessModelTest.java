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
        long start=System.nanoTime();
        NativeInference.Job job=NativeInference.reserve("headless-test");
        ScheduledExecutorService deadline=Executors.newSingleThreadScheduledExecutor();
        AtomicBoolean expired=new AtomicBoolean(false);
        try{
            deadline.schedule(()->{expired.set(true);job.cancel();},120,TimeUnit.SECONDS);
            String output=NativeInference.complete(app,job,fixture.getJSONArray("messages").getJSONObject(0).getString("content"),fixture.getJSONArray("messages").getJSONObject(1).getString("content"),fixture.getString("grammar"),fixture.getInt("maxTokens"));
            JSONObject report=new JSONObject().put("expired",expired.get()).put("elapsedMs",(System.nanoTime()-start)/1000000).put("output",output);
            Files.write(new File(app.getCacheDir(),"headless-result.json").toPath(),report.toString().getBytes(StandardCharsets.UTF_8));
            assertFalse("Native inference deadline exceeded",expired.get());
            JSONObject row=new JSONObject(output).getJSONArray("transactions").getJSONObject(0);
            assertEquals(5000,row.getInt("amount"));assertEquals("다정카페",row.getString("merchant"));assertEquals("2026-08-01",row.getString("date"));
        }finally{deadline.shutdownNow();assertTrue(deadline.awaitTermination(10,TimeUnit.SECONDS));NativeInference.finish(job);}

    }
    @Test public void reservationsRejectOverlapAndOldCancellationDoesNotCancelNextJob(){
        NativeInference.Job first=NativeInference.reserve("first");
        try{
            try{NativeInference.reserve("second");fail("Overlap accepted");}catch(IllegalStateException expected){}
            NativeInference.cancel("unrelated");first.check();
            NativeInference.cancel("first");
            try{first.check();fail("Cancellation ignored");}catch(java.util.concurrent.CancellationException expected){}
        }finally{NativeInference.finish(first);}
        NativeInference.Job next=NativeInference.reserve("next");
        try{NativeInference.cancel("first");NativeInference.finish(first);next.check();}finally{NativeInference.finish(next);}
    }
}
