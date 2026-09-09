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
    }
    @Override public void onListenerDisconnected() {
        if(connectedListener==this)connectedListener=null;
        super.onListenerDisconnected();
    }
    @Override public void onDestroy() {
        if(connectedListener==this)connectedListener=null;
        super.onDestroy();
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
        // Bound retained plaintext before allocating or scheduling storage work.
        if((long)title.length()+body.length()+1>12000){markFailure(config,owner);return;}
        final String raw=title+"\n"+body;
        if(!(raw.contains("승인")||raw.contains("결제")||raw.contains("취소")||raw.contains("환불")))return;
        // Include posted timestamp because some financial apps reuse notification IDs for separate purchases.
        final String key=sbn.getKey();
        if(key==null||key.length()>1024){markFailure(config,owner);return;}
        final String sourceId=key+":"+sbn.getPostTime();
        final String packageName=sbn.getPackageName();
        final Context app=getApplicationContext();
        if(!work.submit(()->{try{
            // A queued job must honor a source deselection while it was waiting.
            synchronized(CaptureStore.class){
            if(!config.getStringSet("packages",Collections.emptySet()).contains(packageName))return;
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
