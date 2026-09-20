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
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

/** Measures repeated JNI model initialization, without opening any user data. */
@RunWith(AndroidJUnit4.class)
public class NativeModelLoadTimingTest {
    @Test public void recordsRepeatedModelOpenAndRelease() throws Exception {
        assertEquals("synthetic", InstrumentationRegistry.getArguments().getString("speelyCaptureTest"));
        assertTrue(Build.HARDWARE.contains("ranchu") || Build.HARDWARE.contains("goldfish"));
        Context app=InstrumentationRegistry.getInstrumentation().getTargetContext();
        File file=new File(app.getFilesDir(),"speely-models/extractor-v1.gguf");
        assertTrue(file.isFile()); assertEquals(639446688L,file.length());
        JSONArray samples=new JSONArray();
        for(int index=0;index<5;index++) {
            JSObject init=new JSObject();
            init.put("model",file.getAbsolutePath()); init.put("n_ctx",4096);
            init.put("n_batch",128); init.put("n_threads",4); init.put("n_gpu_layers",0);
            long start=SystemClock.elapsedRealtimeNanos();
            LlamaContext model=new LlamaContext(87004,init);
            long opened=SystemClock.elapsedRealtimeNanos();
            try {
                JSONArray messages=new JSONArray()
                    .put(new JSONObject().put("role","user").put("content","SYNTHETIC TIMING PROBE"));
                assertTrue(model.getFormattedChat(messages.toString(),"").contains("SYNTHETIC TIMING PROBE"));
            } finally { model.release(); }
            long released=SystemClock.elapsedRealtimeNanos();
            samples.put(new JSONObject().put("index",index)
                .put("openMs",(opened-start)/1_000_000.0)
                .put("formatAndReleaseMs",(released-opened)/1_000_000.0));
        }
        JSONObject report=new JSONObject().put("samples",samples)
            .put("hardware",Build.HARDWARE).put("modelBytes",file.length())
            .put("scope","Emulator JNI open/format/release only; no inference, phone latency, accuracy or speedup claim");
        Files.write(new File(app.getCacheDir(),"native-model-load-timing.json").toPath(),report.toString().getBytes(StandardCharsets.UTF_8));
    }
}
