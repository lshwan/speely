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
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

/** Opt-in emulator capability probe. Never replaces the application's default model. */
@RunWith(AndroidJUnit4.class)
public class NativeCandidateModelTest {
    @Test public void candidateLoadsAndExtractsSyntheticTransaction() throws Exception {
        assertEquals("synthetic", InstrumentationRegistry.getArguments().getString("speelyCaptureTest"));
        assertTrue(Build.HARDWARE.contains("ranchu") || Build.HARDWARE.contains("goldfish"));
        Context app = InstrumentationRegistry.getInstrumentation().getTargetContext();
        File file = new File(app.getCacheDir(), "candidate-probe.gguf");
        String expectedSha = InstrumentationRegistry.getArguments().getString("candidateSha256");
        assertNotNull(expectedSha); assertTrue(expectedSha.matches("[0-9a-f]{64}"));
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (java.io.InputStream input = Files.newInputStream(file.toPath())) {
            byte[] buffer = new byte[1024 * 1024]; int count;
            while ((count = input.read(buffer)) != -1) digest.update(buffer, 0, count);
        }
        StringBuilder sha = new StringBuilder();
        for (byte value : digest.digest()) sha.append(String.format("%02x", value & 255));
        assertEquals(expectedSha, sha.toString());
        JSONObject fixture = new JSONObject(new String(Files.readAllBytes(new File(app.getCacheDir(), "headless-fixture.json").toPath()), StandardCharsets.UTF_8));
        JSONObject report = new JSONObject().put("modelSha256", sha.toString()).put("modelBytes", file.length())
            .put("hardware", Build.HARDWARE).put("scope", "Single synthetic emulator JNI capability probe; not phone latency, accuracy qualification or application model adoption");
        File destination = new File(app.getCacheDir(), "candidate-probe-result.json");
        JSObject init = new JSObject();
        init.put("model", file.getAbsolutePath()); init.put("n_ctx", 4096);
        init.put("n_batch", 128); init.put("n_threads", 4); init.put("n_gpu_layers", 0);
        long start = SystemClock.elapsedRealtime();
        LlamaContext model = null;
        ScheduledExecutorService timer = Executors.newSingleThreadScheduledExecutor();
        AtomicBoolean expired = new AtomicBoolean(false);
        try {
            model = new LlamaContext(87005, init);
            report.put("openMs", SystemClock.elapsedRealtime() - start);
            final LlamaContext running = model;
            timer.schedule(() -> { expired.set(true); running.stopCompletion(); }, 180, TimeUnit.SECONDS);
            JSObject params = new JSObject();
            params.put("prompt", model.getFormattedChat(fixture.getJSONArray("messages").toString(), ""));
            params.put("grammar", fixture.getString("grammar")); params.put("n_predict", fixture.getInt("maxTokens"));
            params.put("temperature", 0); params.put("emit_partial_completion", false);
            long inferenceStart = SystemClock.elapsedRealtime();
            JSObject result = model.completion(params, token -> { if (expired.get()) running.stopCompletion(); });
            report.put("inferenceMs", SystemClock.elapsedRealtime() - inferenceStart).put("expired", expired.get()).put("output", result.getString("text"));
            report.put("processStatusBeforeRelease", new String(Files.readAllBytes(new File("/proc/self/status").toPath()), StandardCharsets.UTF_8));
            assertFalse("Inference exceeded deadline", expired.get());
            JSONObject output = new JSONObject(result.getString("text"));
            assertEquals(1, output.getJSONArray("transactions").length());
            JSONObject row = output.getJSONArray("transactions").getJSONObject(0);
            assertEquals(5000, row.getInt("amount")); assertEquals("다정카페", row.getString("merchant")); assertEquals("2026-08-01", row.getString("date"));
            report.put("passed", true);
        } catch (Throwable failure) {
            report.put("passed", false).put("failure", failure.toString()); throw failure;
        } finally {
            timer.shutdownNow(); timer.awaitTermination(10, TimeUnit.SECONDS);
            if (model != null) model.release();
            report.put("totalMs", SystemClock.elapsedRealtime() - start);
            Files.write(destination.toPath(), report.toString().getBytes(StandardCharsets.UTF_8));
        }
    }
}
