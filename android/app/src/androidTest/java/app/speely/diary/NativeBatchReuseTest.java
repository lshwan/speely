package app.speely.diary;

import android.content.Context;
import android.os.Build;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import com.capllama.LlamaContext;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.concurrent.*;
import org.json.*;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

/** Actual JNI sequential inference and job isolation; synthetic categories only. */
@RunWith(AndroidJUnit4.class)
public class NativeBatchReuseTest {
    @Test public void reusesContextWithoutMixingRowsAndReleasesAfterCancellation() throws Exception {
        assertEquals("synthetic",InstrumentationRegistry.getArguments().getString("speelyCaptureTest"));
        assertTrue(Build.HARDWARE.contains("ranchu")||Build.HARDWARE.contains("goldfish"));
        Context app=InstrumentationRegistry.getInstrumentation().getTargetContext();
        JSONObject fixture=new JSONObject(new String(Files.readAllBytes(new File(app.getCacheDir(),"native-batch-fixture.json").toPath()),StandardCharsets.UTF_8));
        NativeInference.Job job=NativeInference.reserve("native-batch-test");
        ScheduledExecutorService timers=Executors.newSingleThreadScheduledExecutor();
        JSONArray results=new JSONArray();
        LlamaContext first=null;
        try {
            timers.schedule(job::cancel,180,TimeUnit.SECONDS);
            timers.scheduleAtFixedRate(job::stopIfCancelled,100,100,TimeUnit.MILLISECONDS);
            JSONArray rows=fixture.getJSONArray("rows");
            for(int i=0;i<rows.length();i++) {
                JSONObject row=rows.getJSONObject(i);
                long start=System.nanoTime();
                String output=NativeInference.complete(app,job,fixture.getString("system"),row.getString("user"),fixture.getString("grammar"),40);
                if(first==null)first=job.model;else assertSame("Context was reloaded",first,job.model);
                assertEquals(row.getString("expected"),new JSONObject(output).getString("category"));
                results.put(new JSONObject().put("output",output).put("elapsedMs",(System.nanoTime()-start)/1_000_000));
            }
            try{NativeInference.reserve("overlap");fail("Overlapping job accepted");}catch(IllegalStateException expected){}
            job.cancel();
            try{NativeInference.complete(app,job,fixture.getString("system"),"cancelled",fixture.getString("grammar"),40);fail("Cancelled batch continued");}catch(CancellationException expected){}
        }finally{
            timers.shutdownNow();assertTrue(timers.awaitTermination(10,TimeUnit.SECONDS));NativeInference.finish(job);
        }
        assertNull("Finished context retained",job.model);
        NativeInference.Job next=NativeInference.reserve("after-batch");
        try{NativeInference.cancel(job.id);next.check();}finally{NativeInference.finish(next);}
        JSONObject report=new JSONObject().put("results",results).put("sameContext",true).put("cancelledContinuationRejected",true).put("released",true).put("nextJobUnaffected",true)
            .put("scope","Actual JNI synthetic category examples; not issuer accuracy, plugin timeout or UI validation");
        Files.write(new File(app.getCacheDir(),"native-batch-reuse.json").toPath(),report.toString().getBytes(StandardCharsets.UTF_8));
    }
}
