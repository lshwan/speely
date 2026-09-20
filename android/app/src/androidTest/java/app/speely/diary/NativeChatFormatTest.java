package app.speely.diary;

import android.content.Context;
import android.os.Build;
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

/** Synthetic formatting evidence only; does not assert extraction quality. */
@RunWith(AndroidJUnit4.class)
public class NativeChatFormatTest {
    @Test public void recordsActualDefaultModelChatPrefix() throws Exception {
        assertEquals("synthetic", InstrumentationRegistry.getArguments().getString("speelyCaptureTest"));
        assertTrue(Build.HARDWARE.contains("ranchu") || Build.HARDWARE.contains("goldfish"));
        Context app=InstrumentationRegistry.getInstrumentation().getTargetContext();
        File file=new File(app.getFilesDir(),"speely-models/extractor-v1.gguf");
        assertTrue(file.isFile()); assertEquals(639446688L,file.length());
        JSObject init=new JSObject();
        init.put("model",file.getAbsolutePath()); init.put("n_ctx",4096);
        init.put("n_batch",128); init.put("n_threads",4); init.put("n_gpu_layers",0);
        LlamaContext model=new LlamaContext(87003,init);
        try {
            JSONArray messages=new JSONArray()
                .put(new JSONObject().put("role","system").put("content","Return JSON. /no_think"))
                .put(new JSONObject().put("role","user").put("content","SYNTHETIC FORMAT PROBE\n/no_think"));
            String formatted=model.getFormattedChat(messages.toString(),"");
            String assistant="<|im_start|>assistant\n";
            assertTrue(formatted.contains("<|im_start|>system\nReturn JSON. /no_think"));
            assertTrue(formatted.contains("<|im_start|>user\nSYNTHETIC FORMAT PROBE\n/no_think"));
            assertTrue(formatted.contains(assistant));
            String suffix=formatted.substring(formatted.lastIndexOf(assistant)+assistant.length());
            JSONObject report=new JSONObject().put("formatted",formatted).put("assistantSuffix",suffix)
                .put("explicitEmptyThoughtPrefix",suffix.equals("<think>\n\n</think>\n\n"))
                .put("scope","Actual Android JNI formatting of synthetic messages; no inference or accuracy claim");
            Files.write(new File(app.getCacheDir(),"native-chat-format.json").toPath(),report.toString().getBytes(StandardCharsets.UTF_8));
        } finally { model.release(); }
    }
}
