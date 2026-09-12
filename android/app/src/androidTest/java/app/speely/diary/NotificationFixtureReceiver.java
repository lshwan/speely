package app.speely.diary;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
/** Test-APK-only OS sender. No production bridge, inbox writes or model output. */
public class NotificationFixtureReceiver extends BroadcastReceiver {
 @Override public void onReceive(Context context,Intent intent){
  if(!(Build.HARDWARE.contains("ranchu")||Build.HARDWARE.contains("goldfish"))||!"synthetic".equals(intent.getStringExtra("fixture"))||!"app.speely.diary.test".equals(context.getPackageName()))return;
  NotificationManager manager=context.getSystemService(NotificationManager.class);
  String channel="speely-public-fixture";
  if("clear".equals(intent.getStringExtra("action"))){manager.cancel(7901);manager.deleteNotificationChannel(channel);return;}
  manager.createNotificationChannel(new NotificationChannel(channel,"합성 결제 알림",NotificationManager.IMPORTANCE_DEFAULT));
  String day=java.time.LocalDate.now(java.time.ZoneId.of("Asia/Seoul")).toString();
  manager.notify(7901,new Notification.Builder(context,channel).setSmallIcon(android.R.drawable.ic_dialog_info)
    .setContentTitle("삼성카드 승인").setContentText("9,000원 KRW AUTOCAPTURECAFE "+day+" 12:30 일시불")
    .setVisibility(Notification.VISIBILITY_PUBLIC).build());
 }
}
