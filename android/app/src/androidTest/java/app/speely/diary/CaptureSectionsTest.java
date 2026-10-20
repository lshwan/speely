package app.speely.diary;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.nio.file.Files;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;
import org.json.*;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class CaptureSectionsTest {
    private Context app(){
        assertEquals("synthetic",InstrumentationRegistry.getArguments().getString("speelyCaptureTest"));
        assertTrue(Build.HARDWARE.contains("ranchu")||Build.HARDWARE.contains("goldfish"));
        return InstrumentationRegistry.getInstrumentation().getTargetContext();
    }
    @Test public void framingMatchesSharedJavaScriptFixtures() throws Exception {
        JSONArray fixtures=new JSONArray(new String(Files.readAllBytes(new File(app().getFilesDir(),"capture-section-fixtures.json").toPath()),StandardCharsets.UTF_8));
        assertTrue(fixtures.length()>=30);
        for(int i=0;i<fixtures.length();i++){
            JSONObject fixture=fixtures.getJSONObject(i);String raw=fixture.getString("raw");
            if(fixture.optBoolean("error",false)){try{CaptureSections.split(raw);fail("Invalid framing accepted at "+i);}catch(IllegalArgumentException expected){}continue;}
            List<String> parts=CaptureSections.split(raw);JSONArray expected=fixture.getJSONArray("sections");
            assertEquals("Section count at "+i,expected.length(),parts.size());
            StringBuilder rebuilt=new StringBuilder();
            for(int j=0;j<parts.size();j++){assertEquals("Section at "+i+":"+j,expected.getString(j),parts.get(j));rebuilt.append(parts.get(j));}
            assertEquals(raw,rebuilt.toString());
        }
    }
    @Test public void checkpointsRequireOrderedSectionsAndKeepFailedAttemptBudget() throws Exception {
        Context app=app();SharedPreferences config=app.getSharedPreferences("speely_capture_config",Context.MODE_PRIVATE);
        String owner=UUID.randomUUID().toString(),epoch=UUID.randomUUID().toString();
        String raw="승인 합성1\n\n승인 합성2\n\n승인 합성3\n\n승인 합성4";
        String output="{\"transactions\":[{\"merchant\":\"SYNTHETIC_SECTION\"}]}";
        synchronized(CaptureStore.class){try{
            CaptureStore.clear(app);assertTrue(config.edit().clear().putString("ownerId",owner).putBoolean("enabled",true).putBoolean("autoRead",true).putString("autoReadDisclosure",CaptureStore.AUTO_READ_DISCLOSURE).commit());
            CaptureStore.enqueue(app,owner,"sms","section-order",raw);CaptureStore.enqueue(app,owner,"sms","section-failure",raw);
            assertTrue(config.edit().putBoolean("backgroundRead",true).putString("backgroundEpoch",epoch).commit());
            String id=CaptureStore.readForOwner(app,owner).getJSONObject(0).getString("id");
            long now=System.currentTimeMillis();String previous="";
            for(int index=0;index<4;index++){
                JSONObject lease=CaptureStore.beginBackgroundRead(app,owner,id,now);assertNotNull(lease);assertEquals(1,lease.getInt("readAttempts"));String attempt=lease.getString("attemptId");
                try{CaptureStore.saveModelSection(app,owner,epoch,id,attempt,index+1,output);fail("Skipped section accepted");}catch(Exception expected){}
                try{CaptureStore.saveModelSection(app,owner,"old-epoch",id,attempt,index,output);fail("Old settings accepted");}catch(Exception expected){}
                if(index>0){try{CaptureStore.saveModelSection(app,owner,epoch,id,previous,index,output);fail("Old lease accepted");}catch(Exception expected){}}
                CaptureStore.saveModelSection(app,owner,epoch,id,attempt,index,output);previous=attempt;
                JSONObject saved=CaptureStore.readForOwner(app,owner).getJSONObject(0);
                if(index<3){assertFalse(saved.has("modelOutput"));assertEquals(index+1,saved.getJSONArray("modelProgress").length());assertTrue(saved.getBoolean("backgroundResume"));assertNull(CaptureStore.beginRead(app,owner,id,now));}
                else {assertFalse(saved.has("modelProgress"));assertEquals(4,new JSONObject(saved.getString("modelOutput")).getJSONArray("outputs").length());}
            }
            assertNull(CaptureStore.beginBackgroundRead(app,owner,id,now+99999999));
            String failed=CaptureStore.readForOwner(app,owner).getJSONObject(1).getString("id");
            for(int i=1;i<=3;i++){
                JSONObject lease=CaptureStore.beginBackgroundRead(app,owner,failed,now+i*2000000L);assertEquals(i,lease.getInt("readAttempts"));
                if(i==3)CaptureStore.saveModelSection(app,owner,epoch,failed,lease.getString("attemptId"),0,output);
            }
            JSONObject resumed=CaptureStore.beginBackgroundRead(app,owner,failed,now+10000000L);assertNotNull(resumed);assertEquals(3,resumed.getInt("readAttempts"));
            assertNull(CaptureStore.beginBackgroundRead(app,owner,failed,now+20000000L));
            String sealed=app.getSharedPreferences("speely_private_capture",Context.MODE_PRIVATE).getString("queue","");assertFalse(sealed.contains("SYNTHETIC_SECTION"));assertFalse(sealed.contains("합성1"));
        }finally{config.edit().clear().commit();CaptureStore.clear(app);}}
    }
}
