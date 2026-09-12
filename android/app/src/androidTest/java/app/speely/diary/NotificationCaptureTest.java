package app.speely.diary;

import android.app.Notification;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Bundle;
import android.os.Process;
import android.service.notification.StatusBarNotification;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.lang.reflect.Field;
import java.util.Collections;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

/** Real Android storage/Keystore, synthetic direct callbacks; not OS delivery. */
@RunWith(AndroidJUnit4.class)
public class NotificationCaptureTest {
    private static class Listener extends FinancialNotificationListener {
        Listener(Context context){attachBaseContext(context);}
    }
    private static StatusBarNotification event(String pkg,int id,long posted,String body,boolean summary){
        Notification notification=new Notification();
        notification.extras=new Bundle();
        notification.extras.putCharSequence(Notification.EXTRA_TITLE,"삼성카드 승인");
        notification.extras.putCharSequence(Notification.EXTRA_TEXT,body);
        if(summary)notification.flags|=Notification.FLAG_GROUP_SUMMARY;
        return new StatusBarNotification(pkg,pkg,id,"synthetic",Process.myUid(),0,0,notification,Process.myUserHandle(),posted);
    }
    private static void drain() throws Exception {
        Field field=FinancialNotificationListener.class.getDeclaredField("work");field.setAccessible(true);
        CaptureWorkQueue queue=(CaptureWorkQueue)field.get(null);
        CountDownLatch barrier=new CountDownLatch(1);
        assertTrue(queue.submit(barrier::countDown));
        assertTrue("notification work did not drain",barrier.await(10,TimeUnit.SECONDS));
    }
    @Test public void callbackFiltersEncryptsAndHonorsSettingsChangedWhileQueued() throws Exception {
        assertEquals("synthetic",InstrumentationRegistry.getArguments().getString("speelyCaptureTest"));
        assertTrue("dedicated emulator only",Build.HARDWARE.contains("ranchu")||Build.HARDWARE.contains("goldfish"));
        Context context=InstrumentationRegistry.getInstrumentation().getTargetContext();
        String pkg=context.getPackageName(),owner=UUID.randomUUID().toString();
        SharedPreferences config=context.getSharedPreferences("speely_capture_config",Context.MODE_PRIVATE);
        Listener listener=new Listener(context);
        final String raw="9,000원 KRW SYNTHETIC_QUEUE_CAFE 2026-09-09 12:30 일시불";
        try {
            CaptureStore.clear(context);
            assertTrue(config.edit().clear().putBoolean("enabled",true).putString("ownerId",owner).putStringSet("packages",Collections.singleton(pkg)).commit());
            StatusBarNotification first=event(pkg,1,1000,raw,false);
            listener.onNotificationPosted(first);
            listener.onNotificationPosted(first); // same update is idempotent
            listener.onNotificationPosted(event(pkg,1,1001,raw,false)); // reused ID, new posted timestamp
            listener.onNotificationPosted(event("unselected.synthetic.app",2,1002,raw,false));
            listener.onNotificationPosted(event(pkg,3,1003,raw,true));
            drain();
            assertEquals(2,CaptureStore.readForOwner(context,owner).length());
            assertTrue(CaptureStore.readForOwner(context,owner).getJSONObject(0).getString("raw").contains("SYNTHETIC_QUEUE_CAFE"));
            String encrypted=context.getSharedPreferences("speely_private_capture",Context.MODE_PRIVATE).getString("queue","");
            assertFalse(encrypted.contains("SYNTHETIC_QUEUE_CAFE"));
            assertFalse(encrypted.contains(raw));

            synchronized(CaptureStore.class){
                listener.onNotificationPosted(event(pkg,4,1004,raw,false));
                assertTrue(config.edit().putStringSet("packages",Collections.emptySet()).commit());
            }
            drain();assertEquals(2,CaptureStore.readForOwner(context,owner).length());
            assertTrue(config.edit().putStringSet("packages",Collections.singleton(pkg)).commit());
            synchronized(CaptureStore.class){
                listener.onNotificationPosted(event(pkg,5,1005,raw,false));
                assertTrue(config.edit().putString("ownerId",UUID.randomUUID().toString()).commit());
                CaptureStore.clear(context);
            }
            drain();assertEquals(0,CaptureStore.read(context).length());
            listener.onNotificationPosted(event(pkg,6,1006,new String(new char[12001]).replace('\0','가'),false));
            assertTrue(config.getBoolean("captureError",false));
            assertEquals(0,CaptureStore.read(context).length());
            // Reconnect recovery is bounded by the explicit source selection,
            // owner, retention and persisted acknowledgements.
            long now=System.currentTimeMillis();CaptureStore.clear(context);
            assertTrue(config.edit().putBoolean("enabled",true).putBoolean("captureError",false).putString("ownerId",owner)
                .putStringSet("packages",Collections.singleton(pkg)).putString("notificationSince",new org.json.JSONObject().put(pkg,now-2000).toString()).commit());
            StatusBarNotification recovered=event(pkg,10,now-1000,raw,false);
            StatusBarNotification[] active={recovered,event(pkg,11,now-3000,raw,false),event("unselected.synthetic.app",12,now-500,raw,false),event(pkg,13,now+10000,raw,false)};
            listener.recoverActiveNotifications(active,owner);listener.recoverActiveNotifications(active,owner);drain();
            assertEquals(1,CaptureStore.readForOwner(context,owner).length());
            String recoveredId=CaptureStore.read(context).getJSONObject(0).getString("id");
            CaptureStore.acknowledge(context,owner,recoveredId);
            listener.recoverActiveNotifications(active,owner);listener.onNotificationPosted(recovered);drain();
            assertEquals("acknowledged notification cannot return",0,CaptureStore.read(context).length());
            String receipt=context.getSharedPreferences("speely_private_capture",Context.MODE_PRIVATE).getString("notificationReceipts","");
            assertFalse(receipt.isEmpty());assertFalse(receipt.contains(pkg));assertFalse(receipt.contains(raw));
            StatusBarNotification fresh=event(pkg,10,now,raw,false);
            listener.recoverActiveNotifications(new StatusBarNotification[]{fresh},UUID.randomUUID().toString());drain();assertEquals(0,CaptureStore.read(context).length());
            listener.recoverActiveNotifications(new StatusBarNotification[]{fresh},owner);drain();assertEquals("reused notification ID with a new post time remains distinct",1,CaptureStore.read(context).length());
            CaptureStore.clear(context);
            assertTrue(config.edit().putString("notificationSince",new org.json.JSONObject().put(pkg,now-9L*24*60*60*1000).toString()).commit());
            listener.recoverActiveNotifications(new StatusBarNotification[]{event(pkg,14,now-8L*24*60*60*1000,raw,false)},owner);drain();assertEquals(0,CaptureStore.read(context).length());
            int hidden=context.getResources().getIdentifier("redacted_notification_message","string","android");assertNotEquals(0,hidden);
            listener.onNotificationPosted(event(pkg,15,now,context.getString(hidden),false));drain();
            assertTrue(config.getBoolean("notificationContentHidden",false));assertEquals(0,CaptureStore.read(context).length());
            listener.recoverActiveNotifications(new StatusBarNotification[]{fresh},owner);drain();assertEquals(1,CaptureStore.read(context).length());
            CaptureStore.clearForOwner(context,owner);
            listener.recoverActiveNotifications(new StatusBarNotification[]{fresh},owner);drain();assertEquals("explicit clear must not revive active old notifications",0,CaptureStore.read(context).length());
            assertTrue(config.edit().putBoolean("captureError",false).commit());
            StatusBarNotification largeKey=new StatusBarNotification(pkg,pkg,7,new String(new char[1500]).replace('\0','x'),Process.myUid(),0,0,event(pkg,7,1007,raw,false).getNotification(),Process.myUserHandle(),1007);
            listener.onNotificationPosted(largeKey);
            drain();
            assertTrue(config.getBoolean("captureError",false));
            assertEquals(0,CaptureStore.read(context).length());
        }finally{drain();config.edit().clear().commit();CaptureStore.clear(context);}
    }
}
