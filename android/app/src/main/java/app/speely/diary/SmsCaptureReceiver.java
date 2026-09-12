package app.speely.diary;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.provider.Telephony;
import android.telephony.SmsMessage;
import android.content.SharedPreferences;
import java.util.Collections;

public class SmsCaptureReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        if(!Telephony.Sms.Intents.SMS_RECEIVED_ACTION.equals(intent.getAction()))return;
        SharedPreferences config=context.getSharedPreferences("speely_capture_config",Context.MODE_PRIVATE);
        if(!config.getBoolean("enabled",false))return;
        SmsMessage[] parts=Telephony.Sms.Intents.getMessagesFromIntent(intent);
        if(parts==null||parts.length==0)return;
        String sender=parts[0].getOriginatingAddress();
        if(sender==null||!config.getStringSet("senders",Collections.emptySet()).contains(sender))return;
        final String owner=config.getString("ownerId","");
        StringBuilder raw=new StringBuilder();
        for(SmsMessage part:parts){
            String body=part==null?null:part.getMessageBody();
            if(body==null||(long)raw.length()+body.length()>12000){markFailure(config,owner);return;}
            raw.append(body);
        }
        final String text=raw.toString(); final long timestamp=parts[0].getTimestampMillis();
        PendingResult result=goAsync();
        new Thread(()->{try{enqueueSelectedSender(context,owner,sender,timestamp,text);}catch(Exception e){
            markFailure(config,owner);
        }finally{result.finish();}},"speely-sms").start();
    }

    static void enqueueSelectedSender(Context context,String owner,String sender,long timestamp,String text) throws Exception {
        synchronized(CaptureStore.class){
            SharedPreferences config=context.getSharedPreferences("speely_capture_config",Context.MODE_PRIVATE);
            if(!config.getStringSet("senders",Collections.emptySet()).contains(sender))return;
            CaptureStore.enqueue(context,owner,"sms",sender+":"+timestamp,text);
        }
    }

    static void markFailure(SharedPreferences config,String owner){
        synchronized(CaptureStore.class){
            if(owner!=null&&!owner.isEmpty()&&owner.equals(config.getString("ownerId","")))config.edit().putBoolean("captureError",true).apply();
        }
    }
}
