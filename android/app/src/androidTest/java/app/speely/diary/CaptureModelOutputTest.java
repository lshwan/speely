package app.speely.diary;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.UUID;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class CaptureModelOutputTest {
    @Test public void untrustedOutputStaysEncryptedAndBoundToItsReadAttempt() throws Exception {
        assertEquals("synthetic",InstrumentationRegistry.getArguments().getString("speelyCaptureTest"));
        assertTrue(Build.HARDWARE.contains("ranchu")||Build.HARDWARE.contains("goldfish"));
        Context app=InstrumentationRegistry.getInstrumentation().getTargetContext();
        SharedPreferences config=app.getSharedPreferences("speely_capture_config",Context.MODE_PRIVATE);
        String owner=UUID.randomUUID().toString();
        String output="{\"transactions\":[{\"merchant\":\"SYNTHETIC_UNTRUSTED_RESULT\"}]}";
        try{
            synchronized(CaptureStore.class){CaptureStore.clear(app);assertTrue(config.edit().clear().putString("ownerId",owner).putBoolean("enabled",true).putBoolean("autoRead",true).putString("autoReadDisclosure",CaptureStore.AUTO_READ_DISCLOSURE).commit());}
            CaptureStore.enqueue(app,owner,"sms","model-output-test","승인 5,000원 SYNTHETIC_OUTPUT_SOURCE");
            String id=CaptureStore.readForOwner(app,owner).getJSONObject(0).getString("id");
            String attempt=CaptureStore.beginRead(app,owner,id,System.currentTimeMillis()).getString("attemptId");
            try{CaptureStore.saveModelOutput(app,owner,id,"wrong-attempt",output);fail("Stale attempt accepted");}catch(Exception expected){}
            CaptureStore.saveModelOutput(app,owner,id,attempt,output);
            JSONObject saved=CaptureStore.readForOwner(app,owner).getJSONObject(0);
            assertEquals(output,saved.getString("modelOutput"));assertFalse(saved.has("extraction"));
            assertNull(CaptureStore.beginRead(app,owner,id,System.currentTimeMillis()+3600000));
            String sealed=app.getSharedPreferences("speely_private_capture",Context.MODE_PRIVATE).getString("queue","");
            assertFalse(sealed.contains("SYNTHETIC_UNTRUSTED_RESULT"));assertFalse(sealed.contains("SYNTHETIC_OUTPUT_SOURCE"));
            CaptureStore.saveModelOutput(app,owner,id,attempt,"{\"transactions\":[{}]}");
            assertEquals(sealed,app.getSharedPreferences("speely_private_capture",Context.MODE_PRIVATE).getString("queue",""));
            CaptureStore.suspendForOwner(app,owner);
            try{CaptureStore.saveModelOutput(app,owner,id,attempt,output);fail("Suspended capture accepted output");}catch(Exception expected){}
            assertEquals(sealed,app.getSharedPreferences("speely_private_capture",Context.MODE_PRIVATE).getString("queue",""));
        }finally{synchronized(CaptureStore.class){config.edit().clear().commit();CaptureStore.clear(app);}}
    }
}
