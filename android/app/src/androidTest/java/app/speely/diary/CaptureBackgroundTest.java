package app.speely.diary;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.work.*;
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
            synchronized(CaptureStore.class){CaptureStore.clear(app);assertTrue(config.edit().clear().putString("ownerId",owner).putBoolean("enabled",true).putBoolean("autoRead",true).putString("autoReadDisclosure",CaptureStore.AUTO_READ_DISCLOSURE).commit());}
            CaptureStore.enqueue(app,owner,"sms","disabled-background","승인 5,000원 카페");
            manager.enqueue(request).getResult().get(10,TimeUnit.SECONDS);
            WorkInfo.State state=null;long end=System.currentTimeMillis()+15000;
            while(System.currentTimeMillis()<end){state=manager.getWorkInfoById(request.getId()).get(5,TimeUnit.SECONDS).getState();if(state.isFinished())break;Thread.sleep(100);}
            assertEquals(WorkInfo.State.SUCCEEDED,state);
            JSONObject record=CaptureStore.readForOwner(app,owner).getJSONObject(0);
            assertFalse(record.has("readAttempts"));assertFalse(record.has("modelOutput"));
        }finally{manager.cancelWorkById(request.getId()).getResult().get(10,TimeUnit.SECONDS);synchronized(CaptureStore.class){config.edit().clear().commit();CaptureStore.clear(app);}}
    }
}
