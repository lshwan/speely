package app.speely.diary;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

/** The harness runs these phases in separate app processes, never as an unordered suite. */
@RunWith(AndroidJUnit4.class)
public class CaptureRetryTest {
    private Context context(){
        assertEquals("synthetic",InstrumentationRegistry.getArguments().getString("speelyCaptureTest"));
        assertTrue(Build.HARDWARE.contains("ranchu")||Build.HARDWARE.contains("goldfish"));
        return InstrumentationRegistry.getInstrumentation().getTargetContext();
    }
    @Test public void prepareRetry() throws Exception {
        Context context=context();
        SharedPreferences config=context.getSharedPreferences("speely_capture_config",Context.MODE_PRIVATE);
        String owner=UUID.randomUUID().toString();
        synchronized(CaptureStore.class){
            CaptureStore.clear(context);
            assertTrue(config.edit().clear().putString("ownerId",owner).putBoolean("enabled",true).putBoolean("autoRead",true).commit());
        }
        CaptureStore.enqueue(context,owner,"sms","retry-test","승인 9,000원 SYNTHETIC_RETRY");
        CaptureStore.enqueue(context,owner,"sms","success-test","승인 5,000원 SYNTHETIC_SUCCESS");
        JSONArray rows=CaptureStore.readForOwner(context,owner);
        long now=System.currentTimeMillis();
        assertNull(CaptureStore.beginRead(context,owner,rows.getJSONObject(0).getString("id"),now));
        assertTrue(config.edit().putString("autoReadDisclosure",CaptureStore.AUTO_READ_DISCLOSURE).commit());
        for(int i=0;i<2;i++){
            String id=rows.getJSONObject(i).getString("id");
            JSONObject claim=CaptureStore.beginRead(context,owner,id,now);
            assertEquals(1,claim.getInt("readAttempts"));
            assertEquals(now+300000,claim.getLong("nextReadAt"));
            assertNull(CaptureStore.beginRead(context,owner,id,now+1));
        }
        String encrypted=context.getSharedPreferences("speely_private_capture",Context.MODE_PRIVATE).getString("queue","");
        assertFalse(encrypted.contains("SYNTHETIC_RETRY"));assertFalse(encrypted.contains("readAttempts"));
        // Leave only synthetic fixture data for the next, separate process.
    }
    @Test public void resumeRetry() throws Exception {
        Context context=context();
        SharedPreferences config=context.getSharedPreferences("speely_capture_config",Context.MODE_PRIVATE);
        String owner=config.getString("ownerId","");
        try{
            JSONArray rows=CaptureStore.readForOwner(context,owner);
            assertEquals(2,rows.length());
            JSONObject row=rows.getJSONObject(0),success=rows.getJSONObject(1);
            assertEquals("retry-test",row.getString("sourceId"));assertEquals(1,row.getInt("readAttempts"));
            String id=row.getString("id"),oldAttempt=row.getString("readAttemptId");
            long next=row.getLong("nextReadAt");
            assertNull(CaptureStore.beginRead(context,owner,id,next-1));
            JSONObject second=CaptureStore.beginRead(context,owner,id,next);
            assertEquals(2,second.getInt("readAttempts"));assertEquals(next+900000,second.getLong("nextReadAt"));
            assertNotEquals(oldAttempt,second.getString("attemptId"));
            try{CaptureStore.saveExtraction(context,owner,id,oldAttempt,"[{\"synthetic\":true}]");fail("Stale inference accepted");}
            catch(Exception expected){assertEquals("Read attempt changed",expected.getMessage());}
            assertFalse(CaptureStore.readForOwner(context,owner).getJSONObject(0).has("extraction"));
            JSONObject third=CaptureStore.beginRead(context,owner,id,second.getLong("nextReadAt"));
            assertEquals(3,third.getInt("readAttempts"));
            assertNull(CaptureStore.beginRead(context,owner,id,third.getLong("nextReadAt")+86400000));
            // Native persistence fixture only; this is not a model-quality test.
            CaptureStore.saveExtraction(context,owner,success.getString("id"),success.getString("readAttemptId"),"[{\"synthetic\":true}]");
            assertNull(CaptureStore.beginRead(context,owner,success.getString("id"),next+86400000));
            assertTrue(CaptureStore.readForOwner(context,owner).getJSONObject(1).has("extraction"));
            assertEquals(3,CaptureStore.readForOwner(context,owner).getJSONObject(0).getInt("readAttempts"));
            assertTrue(config.edit().putBoolean("autoRead",false).commit());
            assertNull(CaptureStore.beginRead(context,owner,id,Long.MAX_VALUE-1000000));
            try{CaptureStore.beginRead(context,UUID.randomUUID().toString(),id,next);fail("Wrong owner accepted");}
            catch(Exception expected){assertEquals("Owner changed",expected.getMessage());}
        }finally{synchronized(CaptureStore.class){config.edit().clear().commit();CaptureStore.clear(context);}}
    }
}
