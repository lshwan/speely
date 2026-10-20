package app.speely.diary;

import android.content.Context;
import android.os.Build;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.nio.file.Files;
import java.nio.charset.StandardCharsets;
import java.util.List;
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
}
