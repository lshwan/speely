package app.speely.diary;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.SystemClock;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.Collections;
import java.util.UUID;
import org.json.JSONArray;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

/** OS-posted synthetic notifications through the actual listener and Keystore. */
@RunWith(AndroidJUnit4.class)
public class NotificationDeliveryTest {
    @Test public void osPostedNotificationsReachEncryptedInbox() throws Exception {
        assertEquals("synthetic",InstrumentationRegistry.getArguments().getString("speelyCaptureTest"));
        assertTrue("dedicated emulator only",Build.HARDWARE.contains("ranchu")||Build.HARDWARE.contains("goldfish"));
        Context context=InstrumentationRegistry.getInstrumentation().getTargetContext();
        String pkg=context.getPackageName(),owner=UUID.randomUUID().toString();
        SharedPreferences config=context.getSharedPreferences("speely_capture_config",Context.MODE_PRIVATE);
        NotificationManager manager=context.getSystemService(NotificationManager.class);
        assertTrue("debug posting permission required",manager.areNotificationsEnabled());
        assertTrue("listener access required",manager.isNotificationListenerAccessGranted(new ComponentName(context,FinancialNotificationListener.class)));
        String channel="speely-synthetic-delivery";
        manager.createNotificationChannel(new NotificationChannel(channel,"Synthetic delivery test",NotificationManager.IMPORTANCE_LOW));
        try {
            long connectedDeadline=SystemClock.elapsedRealtime()+30000;
            while(!FinancialNotificationListener.isConnected()&&SystemClock.elapsedRealtime()<connectedDeadline)SystemClock.sleep(100);
            assertTrue("OS listener did not connect",FinancialNotificationListener.isConnected());
            synchronized(CaptureStore.class){
                CaptureStore.clear(context);
                assertTrue(config.edit().clear().putBoolean("enabled",true).putString("ownerId",owner).putStringSet("packages",Collections.singleton(pkg)).commit());
            }
            manager.notify(7101,new Notification.Builder(context,channel).setSmallIcon(android.R.drawable.ic_dialog_info).setContentTitle("삼성카드 승인").setContentText("9,000원 SYNTHETIC_OS_CAFE 2026-09-09 12:30 일시불").build());
            manager.notify(7102,new Notification.Builder(context,channel).setSmallIcon(android.R.drawable.ic_dialog_info).setContentTitle("삼성카드 부분취소").setContentText("2,000원 SYNTHETIC_OS_CAFE 2026-09-09 12:40 일시불").build());
            manager.notify(7103,new Notification.Builder(context,channel).setSmallIcon(android.R.drawable.ic_dialog_info).setContentTitle("공지").setContentText("새로운 버전을 사용할 수 있어요.").build());
            long deliveryDeadline=SystemClock.elapsedRealtime()+10000;
            JSONArray records=CaptureStore.readForOwner(context,owner);
            while(records.length()<2&&SystemClock.elapsedRealtime()<deliveryDeadline){SystemClock.sleep(100);records=CaptureStore.readForOwner(context,owner);}
            assertEquals("exactly two financial notifications",2,records.length());
            String combined=records.toString();
            assertTrue(combined.contains("9,000원"));assertTrue(combined.contains("2,000원"));
            for(int i=0;i<records.length();i++)assertEquals("notification",records.getJSONObject(i).getString("source"));
            String encrypted=context.getSharedPreferences("speely_private_capture",Context.MODE_PRIVATE).getString("queue","");
            assertFalse(encrypted.contains("SYNTHETIC_OS_CAFE"));
            assertFalse(config.getBoolean("captureError",false));
        } finally {
            manager.cancel(7101);manager.cancel(7102);manager.cancel(7103);manager.deleteNotificationChannel(channel);
            synchronized(CaptureStore.class){config.edit().clear().commit();CaptureStore.clear(context);}
        }
    }
}
