package app.speely.diary;

import android.app.Notification;
import android.content.Context;
import android.os.Build;
import android.os.SystemClock;
import android.service.notification.StatusBarNotification;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.lang.reflect.Field;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

/** Read-only listener-visible metadata on the dedicated synthetic fixture AVD. */
@RunWith(AndroidJUnit4.class)
public class NotificationListenerDiagnosticTest {
 @Test public void inspectSelectedActiveNotificationMetadata() throws Exception {
  assertEquals("synthetic",InstrumentationRegistry.getArguments().getString("speelyCaptureTest"));
  assertTrue(Build.HARDWARE.contains("ranchu")||Build.HARDWARE.contains("goldfish"));
  Context context=InstrumentationRegistry.getInstrumentation().getTargetContext();
  long deadline=SystemClock.elapsedRealtime()+30000;
  while(!FinancialNotificationListener.isConnected()&&SystemClock.elapsedRealtime()<deadline)SystemClock.sleep(100);
  assertTrue(FinancialNotificationListener.isConnected());
  Field field=FinancialNotificationListener.class.getDeclaredField("connectedListener");field.setAccessible(true);
  FinancialNotificationListener listener=(FinancialNotificationListener)field.get(null);
  android.content.SharedPreferences config=context.getSharedPreferences("speely_capture_config",Context.MODE_PRIVATE);
  JSONObject since=new JSONObject(config.getString("notificationSince","{}"));JSONArray rows=new JSONArray();
  for(StatusBarNotification sbn:listener.getActiveNotifications()){
   if(!config.getStringSet("packages",java.util.Collections.emptySet()).contains(sbn.getPackageName()))continue;
   android.os.Bundle extras=sbn.getNotification().extras;
   CharSequence text=extras.getCharSequence(Notification.EXTRA_TEXT,""),big=extras.getCharSequence(Notification.EXTRA_BIG_TEXT,"");
   rows.put(new JSONObject().put("package",sbn.getPackageName()).put("posted",sbn.getPostTime()).put("since",since.optLong(sbn.getPackageName(),-1))
    .put("textLength",text==null?0:text.length()).put("bigTextLength",big==null?0:big.length())
    .put("textHasApproval",text!=null&&text.toString().contains("승인")).put("bigTextHasApproval",big!=null&&big.toString().contains("승인"))
    .put("sensitiveContentPlaceholder",text!=null&&"Sensitive notification content hidden".contentEquals(text))
    .put("summary",(sbn.getNotification().flags&Notification.FLAG_GROUP_SUMMARY)!=0));
  }
  JSONObject result=new JSONObject().put("notifications",rows).put("pending",CaptureStore.read(context).length());
  try(java.io.FileOutputStream output=context.openFileOutput("notification-listener-diagnostic.json",Context.MODE_PRIVATE)){output.write(result.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));}
 }
}
