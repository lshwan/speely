package app.speely.diary;

import android.content.Context;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.os.Process;
import android.util.Log;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.concurrent.*;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

/** Normal synthetic inference only; caller must verify which JNI artifact is installed. */
@RunWith(AndroidJUnit4.class)
public class NativeLogPrivacyTest {
    @Test public void nativeInferenceDoesNotLogInputOrTokenIds() throws Exception {
        assertEquals("synthetic",InstrumentationRegistry.getArguments().getString("speelyCaptureTest"));
        assertTrue(Build.HARDWARE.contains("ranchu")||Build.HARDWARE.contains("goldfish"));
        Context app=InstrumentationRegistry.getInstrumentation().getTargetContext();
        JSONObject fixture=new JSONObject(new String(Files.readAllBytes(new File(app.getCacheDir(),"native-batch-fixture.json").toPath()),StandardCharsets.UTF_8));
        String marker="SPEELY_LOG_BOUNDARY_"+System.nanoTime();
        String canary="SPEELY_PRIVATE_INPUT_7B39";
        Log.i("SpeelyPrivacyProbe",marker+"_BEGIN");
        NativeInference.Job job=NativeInference.reserve("log-privacy-test");
        ScheduledExecutorService timers=Executors.newSingleThreadScheduledExecutor();
        String output;
        try {
            timers.schedule(job::cancel,120,TimeUnit.SECONDS);
            timers.scheduleAtFixedRate(job::stopIfCancelled,100,100,TimeUnit.MILLISECONDS);
            output=NativeInference.complete(app,job,fixture.getString("system"),"{\"merchant\":\"산책 커피숍 "+canary+"\"}\n/no_think",fixture.getString("grammar"),40);
            assertTrue(new JSONObject(output).has("category"));
        }finally{
            timers.shutdownNow();NativeInference.finish(job);
        }
        Log.i("SpeelyPrivacyProbe",marker+"_END");
        StringBuilder captured=new StringBuilder();
        try(ParcelFileDescriptor pipe=InstrumentationRegistry.getInstrumentation().getUiAutomation().executeShellCommand("logcat -d --pid="+Process.myPid()+" -v brief");
            BufferedReader reader=new BufferedReader(new InputStreamReader(new ParcelFileDescriptor.AutoCloseInputStream(pipe),StandardCharsets.UTF_8))) {
            String line;while((line=reader.readLine())!=null)captured.append(line).append('\n');
        }
        String all=captured.toString();
        int start=all.indexOf(marker+"_BEGIN"),end=all.indexOf(marker+"_END");
        assertTrue("Missing log controls; cannot establish log visibility",start>=0&&end>start);
        String observed=all.substring(start,end);
        assertFalse("Native source text appeared in logs",observed.contains(canary));
        assertFalse("Native prompt token IDs appeared in logs",observed.contains("prompt_tokens ="));
        assertFalse("Native prompt diagnostics appeared in logs",observed.contains("loadPrompt:"));
        JSONObject report=new JSONObject().put("logControlsObserved",true).put("inputCanaryAbsent",true).put("tokenDumpAbsent",true)
            .put("output",new JSONObject(output)).put("scope","Actual normal synthetic JNI inference and process log interval; no crash/error/iOS/physical-device coverage");
        Files.write(new File(app.getCacheDir(),"native-log-privacy.json").toPath(),report.toString().getBytes(StandardCharsets.UTF_8));
    }
}
