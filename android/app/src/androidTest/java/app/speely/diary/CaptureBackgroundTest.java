package app.speely.diary;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.work.*;
import java.io.File;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class CaptureBackgroundTest {
    @Test public void disabledBackgroundDoesNotConsumeAnAttempt() throws Exception {
        assertEquals("synthetic",InstrumentationRegistry.getArguments().getString("speelyCaptureTest"));
        assertTrue(Build.HARDWARE.contains("ranchu")||Build.HARDWARE.contains("goldfish"));
        Context app=InstrumentationRegistry.getInstrumentation().getTargetContext();
        SharedPreferences config=app.getSharedPreferences("speely_capture_config",Context.MODE_PRIVATE);
        WorkManager manager=WorkManager.getInstance(app);String owner=UUID.randomUUID().toString();
        OneTimeWorkRequest request=new OneTimeWorkRequest.Builder(CaptureReadWorker.class).build();
        try{
            manager.cancelAllWork().getResult().get(10,TimeUnit.SECONDS);
            synchronized(CaptureStore.class){CaptureStore.clear(app);assertTrue(config.edit().clear().putString("ownerId",owner).putBoolean("enabled",true).putBoolean("autoRead",true).commit());}
            CaptureStore.enqueue(app,owner,"sms","disabled-background","승인 5,000원 카페");
            manager.enqueue(request).getResult().get(10,TimeUnit.SECONDS);
            WorkInfo.State state=null;long end=System.currentTimeMillis()+15000;
            while(System.currentTimeMillis()<end){state=manager.getWorkInfoById(request.getId()).get(5,TimeUnit.SECONDS).getState();if(state.isFinished())break;Thread.sleep(100);}
            assertEquals(WorkInfo.State.SUCCEEDED,state);
            JSONObject record=CaptureStore.readForOwner(app,owner).getJSONObject(0);
            assertFalse(record.has("readAttempts"));assertFalse(record.has("modelOutput"));
        }finally{manager.cancelWorkById(request.getId()).getResult().get(10,TimeUnit.SECONDS);synchronized(CaptureStore.class){config.edit().clear().commit();CaptureStore.clear(app);}}
    }
    @Test public void suspensionDuringInferenceCannotSaveTheOutput() throws Exception {
        assertEquals("synthetic",InstrumentationRegistry.getArguments().getString("speelyCaptureTest"));
        assertTrue(Build.HARDWARE.contains("ranchu")||Build.HARDWARE.contains("goldfish"));
        Context app=InstrumentationRegistry.getInstrumentation().getTargetContext();
        assertEquals(639446688L,new File(app.getFilesDir(),"speely-models/extractor-v1.gguf").length());
        SharedPreferences config=app.getSharedPreferences("speely_capture_config",Context.MODE_PRIVATE);
        WorkManager manager=WorkManager.getInstance(app);String owner=UUID.randomUUID().toString();
        OneTimeWorkRequest request=new OneTimeWorkRequest.Builder(CaptureReadWorker.class).build();
        try{
            manager.cancelAllWork().getResult().get(10,TimeUnit.SECONDS);
            synchronized(CaptureStore.class){
                CaptureStore.clear(app);assertTrue(config.edit().clear().putString("ownerId",owner).putBoolean("enabled",true).putBoolean("autoRead",true).commit());
                CaptureStore.enqueue(app,owner,"sms","suspend-background","삼성카드 승인 5,000원 KRW 다정카페 2026-08-01 10:20 일시불");
                assertTrue(config.edit().putBoolean("backgroundRead",true).putString("backgroundEpoch",UUID.randomUUID().toString()).commit());
            }
            manager.enqueue(request).getResult().get(10,TimeUnit.SECONDS);
            long end=System.currentTimeMillis()+15000;JSONObject record=null;
            while(System.currentTimeMillis()<end){record=CaptureStore.readForOwner(app,owner).getJSONObject(0);if(record.has("readAttempts"))break;Thread.sleep(20);}
            assertNotNull(record);assertEquals(1,record.getInt("readAttempts"));assertFalse(record.has("modelOutput"));
            CaptureStore.suspendForOwner(app,owner);
            WorkInfo.State state=null;end=System.currentTimeMillis()+150000;
            while(System.currentTimeMillis()<end){state=manager.getWorkInfoById(request.getId()).get(5,TimeUnit.SECONDS).getState();if(state.isFinished())break;Thread.sleep(100);}
            assertEquals(WorkInfo.State.SUCCEEDED,state);
            record=CaptureStore.readForOwner(app,owner).getJSONObject(0);assertFalse(record.has("modelOutput"));assertEquals(1,record.getInt("readAttempts"));
        }finally{manager.cancelWorkById(request.getId()).getResult().get(10,TimeUnit.SECONDS);synchronized(CaptureStore.class){config.edit().clear().commit();CaptureStore.clear(app);}}
    }
    @Test public void scheduledWorkerReadsRealModelWithoutActivity() throws Exception {readWithRealModel(false);}
    @Test public void longSourceContinuesAcrossFourRealWorkers() throws Exception {readWithRealModel(true);}
    private void readWithRealModel(boolean multiple) throws Exception {
        assertEquals("synthetic",InstrumentationRegistry.getArguments().getString("speelyCaptureTest"));
        assertTrue(Build.HARDWARE.contains("ranchu")||Build.HARDWARE.contains("goldfish"));
        Context app=InstrumentationRegistry.getInstrumentation().getTargetContext();
        assertEquals(639446688L,new File(app.getFilesDir(),"speely-models/extractor-v1.gguf").length());
        SharedPreferences config=app.getSharedPreferences("speely_capture_config",Context.MODE_PRIVATE);
        WorkManager manager=WorkManager.getInstance(app);String owner=UUID.randomUUID().toString();
        UUID requestId=null;
        try{
            manager.cancelAllWork().getResult().get(10,TimeUnit.SECONDS);
            synchronized(CaptureStore.class){
                CaptureStore.clear(app);assertTrue(config.edit().clear().putString("ownerId",owner).putBoolean("enabled",true).putBoolean("autoRead",true).commit());
                assertFalse(CaptureReadScheduler.enabled(app));
                StringBuilder raw=new StringBuilder();
                for(int i=0;i<(multiple?4:1);i++){if(i>0)raw.append("\n\n");raw.append("삼성카드 승인 ").append(i+5).append(",000원 KRW 다정카페 2026-08-01 10:20 일시불");if(multiple)for(int j=0;j<150;j++)raw.append(" ");}
                if(multiple)assertTrue(raw.length()>600);
                CaptureStore.enqueue(app,owner,"sms","background-synthetic",raw.toString());
                assertTrue(config.edit().putBoolean("backgroundRead",true).putString("backgroundEpoch",UUID.randomUUID().toString()).commit());
            }
            OneTimeWorkRequest request=new OneTimeWorkRequest.Builder(CaptureReadWorker.class).build();requestId=request.getId();
            assertEquals(0,request.getWorkSpec().input.size());
            manager.enqueue(request).getResult().get(10,TimeUnit.SECONDS);
            long end=System.currentTimeMillis()+150000;JSONObject record=null;
            while(System.currentTimeMillis()<end){
                record=CaptureStore.readForOwner(app,owner).getJSONObject(0);
                if(record.has("modelOutput"))break;
                Thread.sleep(500);
            }
            assertNotNull(record);assertTrue("Worker produced no result",record.has("modelOutput"));assertFalse(record.has("extraction"));
            org.json.JSONArray outputs=new JSONObject(record.getString("modelOutput")).getJSONArray("outputs");assertEquals(multiple?4:1,outputs.length());
            for(int i=0;i<outputs.length();i++){JSONObject row=new JSONObject(outputs.getString(i)).getJSONArray("transactions").getJSONObject(0);assertEquals((i+5)*1000,row.getInt("amount"));assertEquals("다정카페",row.getString("merchant"));}
            if(multiple)java.nio.file.Files.write(new File(app.getFilesDir(),"capture-multi-result.json").toPath(),record.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
            assertEquals(1,record.getInt("readAttempts"));
            CaptureStore.suspendForOwner(app,owner);assertFalse(CaptureReadScheduler.enabled(app));assertFalse(config.getBoolean("backgroundRead",true));
        }finally{
            if(requestId!=null)manager.cancelWorkById(requestId).getResult().get(10,TimeUnit.SECONDS);
            long end=System.currentTimeMillis()+10000;
            while(System.currentTimeMillis()<end){try{NativeInference.Job job=NativeInference.reserve(UUID.randomUUID().toString());NativeInference.finish(job);break;}catch(IllegalStateException busy){Thread.sleep(100);}}
            synchronized(CaptureStore.class){config.edit().clear().commit();CaptureStore.clear(app);}
        }
    }
}
