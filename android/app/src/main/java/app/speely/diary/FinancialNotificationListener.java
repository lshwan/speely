package app.speely.diary;
import android.app.Notification;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import java.util.Collections;

public class FinancialNotificationListener extends NotificationListenerService {
    private static final CaptureWorkQueue work = new CaptureWorkQueue(64);
    private static volatile FinancialNotificationListener connectedListener;

    static boolean isConnected() { return connectedListener != null; }
    @Override public void onListenerConnected() {
        super.onListenerConnected();
        connectedListener=this;
        SharedPreferences config=getSharedPreferences("speely_capture_config",Context.MODE_PRIVATE);
        String owner=config.getString("ownerId","");
        if(!config.getBoolean("enabled",false))return;
        try{recoverActiveNotifications(getActiveNotifications(),owner);}catch(Exception e){markFailure(config,owner);}
    }
    @Override public void onListenerDisconnected() {
        if(connectedListener==this)connectedListener=null;
        super.onListenerDisconnected();
    }
    @Override public void onDestroy() {
        if(connectedListener==this)connectedListener=null;
        super.onDestroy();
    }

    void recoverActiveNotifications(StatusBarNotification[] notifications,String owner) throws Exception {
        if(notifications==null)return;
        SharedPreferences config=getSharedPreferences("speely_capture_config",Context.MODE_PRIVATE);
        synchronized(CaptureStore.class){
            if(!config.getBoolean("enabled",false)||!owner.equals(config.getString("ownerId","")))return;
            org.json.JSONObject since=new org.json.JSONObject(config.getString("notificationSince","{}"));
            long now=System.currentTimeMillis();
            for(StatusBarNotification notification:notifications){
                if(notification==null)continue;
                long posted=notification.getPostTime(),start=since.optLong(notification.getPackageName(),Long.MAX_VALUE);
                // A new selection never imports old active notifications. Match
                // receipt retention so expired receipts cannot revive old posts.
                if(posted<start||posted>now||now-posted>=7L*24*60*60*1000)continue;
                onNotificationPosted(notification);
            }
        }
    }

    @Override public void onNotificationPosted(StatusBarNotification sbn) {
        if(sbn==null)return;
        SharedPreferences config=getSharedPreferences("speely_capture_config",Context.MODE_PRIVATE);
        if(!config.getBoolean("enabled",false)||!config.getStringSet("packages",Collections.emptySet()).contains(sbn.getPackageName()))return;
        final String owner=config.getString("ownerId","");
        Notification notification=sbn.getNotification();
        if(notification==null)return;
        if((notification.flags & Notification.FLAG_GROUP_SUMMARY)!=0)return;
        Bundle extras=notification.extras;
        if(extras==null)return;
        CharSequence title=extras.getCharSequence(Notification.EXTRA_TITLE,"");
        CharSequence body=extras.getCharSequence(Notification.EXTRA_BIG_TEXT,extras.getCharSequence(Notification.EXTRA_TEXT,""));
        if(title==null)title="";
        if(body==null)body="";
        int redacted=getResources().getIdentifier("redacted_notification_message","string","android");
        if(redacted!=0&&getResources().getString(redacted).contentEquals(body)){
            synchronized(CaptureStore.class){
                if(owner.equals(config.getString("ownerId",""))&&config.getBoolean("enabled",false))config.edit().putBoolean("notificationContentHidden",true).apply();
            }
            return;
        }
        // Bound retained plaintext before allocating or scheduling storage work.
        if((long)title.length()+body.length()+1>12000){markFailure(config,owner);return;}
        final String raw=title+"\n"+body;
        if(!(raw.contains("승인")||raw.contains("결제")||raw.contains("취소")||raw.contains("환불")))return;
        // Include posted timestamp because some financial apps reuse notification IDs for separate purchases.
        final String key=sbn.getKey();
        if(key==null||key.length()>1024){markFailure(config,owner);return;}
        final String sourceId=key+":"+sbn.getPostTime();
        final long posted=sbn.getPostTime();
        final String packageName=sbn.getPackageName();
        final Context app=getApplicationContext();
        if(!work.submit(()->{try{
            // A queued job must honor a source deselection while it was waiting.
            synchronized(CaptureStore.class){
            if(!config.getStringSet("packages",Collections.emptySet()).contains(packageName))return;
            org.json.JSONObject since=new org.json.JSONObject(config.getString("notificationSince","{}"));
            if(since.has(packageName)&&posted<since.getLong(packageName))return;
            CaptureStore.enqueue(app,owner,"notification",sourceId,raw);
            }
        }catch(Exception e){markFailure(config,owner);}}))markFailure(config,owner);
    }

    private static void markFailure(SharedPreferences config,String owner) {
        synchronized(CaptureStore.class){
        if(owner.equals(config.getString("ownerId","")))config.edit().putBoolean("captureError",true).apply();
        }
    }
}
