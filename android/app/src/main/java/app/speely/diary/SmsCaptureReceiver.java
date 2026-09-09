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
        StringBuilder raw=new StringBuilder();for(SmsMessage part:parts)raw.append(part.getMessageBody());
        final String text=raw.toString(); final long timestamp=parts[0].getTimestampMillis();
        final String owner=config.getString("ownerId","");
        PendingResult result=goAsync();
        new Thread(()->{try{CaptureStore.enqueue(context,owner,"sms",sender+":"+timestamp,text);}catch(Exception e){
            context.getSharedPreferences("speely_capture_config",Context.MODE_PRIVATE).edit().putBoolean("captureError",true).apply();
        }finally{result.finish();}},"speely-sms").start();
    }
}
