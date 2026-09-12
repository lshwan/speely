package app.speely.diary;
import android.Manifest;
import android.app.NotificationManager;
import android.content.ComponentName;
import android.os.Build;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.provider.Settings;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.HashSet;
import java.util.Set;

@CapacitorPlugin(name="FinancialCapture",permissions={@Permission(alias="sms",strings={Manifest.permission.RECEIVE_SMS})})
public class FinancialCapturePlugin extends Plugin {
    @PluginMethod public void configure(PluginCall call) {
        try {
            String owner=call.getString("ownerId","");
            if(!owner.matches("[a-fA-F0-9-]{36}"))throw new Exception();
            SharedPreferences config=getContext().getSharedPreferences("speely_capture_config",Context.MODE_PRIVATE);

            boolean enabled=Boolean.TRUE.equals(call.getBoolean("enabled",false));
            JSArray packages=call.getArray("packages",new JSArray()),senders=call.getArray("senders",new JSArray());
            if(packages.length()>50||senders.length()>50){call.reject("Too many sources");return;}
            Set<String> packageSet=new HashSet<>(),senderSet=new HashSet<>();
            for(int i=0;i<packages.length();i++){String value=packages.getString(i);if(!value.matches("[A-Za-z0-9_.]{3,180}"))throw new Exception();packageSet.add(value);}
            for(int i=0;i<senders.length();i++){String value=senders.getString(i);if(!value.matches("[+0-9-]{3,30}"))throw new Exception();senderSet.add(value);}
            synchronized(CaptureStore.class){
            org.json.JSONObject since=new org.json.JSONObject();
            boolean continuing=enabled&&config.getBoolean("enabled",false)&&owner.equals(config.getString("ownerId",""));
            org.json.JSONObject previousSince=new org.json.JSONObject(config.getString("notificationSince","{}"));
            for(String pkg:packageSet)since.put(pkg,continuing?previousSince.optLong(pkg,System.currentTimeMillis()):System.currentTimeMillis());
            if(!owner.equals(config.getString("ownerId","")))CaptureStore.clear(getContext());
            if(!config.edit().putBoolean("enabled",enabled)
                .putString("notificationSince",since.toString())
                .putBoolean("notificationContentHidden",continuing&&config.getStringSet("packages",java.util.Collections.emptySet()).equals(packageSet)&&config.getBoolean("notificationContentHidden",false))
                .putBoolean("backgroundRead",enabled&&Boolean.TRUE.equals(call.getBoolean("autoRead",false))&&Boolean.TRUE.equals(call.getBoolean("backgroundRead",false)))
                .putString("backgroundEpoch",java.util.UUID.randomUUID().toString())
                .putBoolean("autoRead",enabled&&Boolean.TRUE.equals(call.getBoolean("autoRead",false))).putStringSet("packages",packageSet).putStringSet("senders",senderSet).putString("ownerId",owner).commit())throw new Exception("Unable to store capture configuration");
            if(!enabled)CaptureStore.clear(getContext());
            }
            CaptureReadScheduler.configure(getContext());
            call.resolve();
        }catch(Exception e){call.reject("Invalid capture configuration");}
    }
    @PluginMethod public void suspend(PluginCall call) {
        String owner=call.getString("ownerId","");
        if(!owner.matches("[a-fA-F0-9-]{36}")){call.reject("Invalid capture owner");return;}
        try {CaptureStore.suspendForOwner(getContext(),owner);if(!CaptureReadScheduler.enabled(getContext()))CaptureReadScheduler.configure(getContext());}
        catch(Exception e){call.reject("Unable to suspend capture");return;}
        call.resolve();
    }
    private boolean notificationAccessGranted() {
        ComponentName listener=new ComponentName(getContext(),FinancialNotificationListener.class);
        if(Build.VERSION.SDK_INT>=27){
            NotificationManager manager=(NotificationManager)getContext().getSystemService(Context.NOTIFICATION_SERVICE);
            return manager!=null&&manager.isNotificationListenerAccessGranted(listener);
        }
        String enabled=Settings.Secure.getString(getContext().getContentResolver(),"enabled_notification_listeners");
        if(enabled==null)return false;
        for(String value:enabled.split(":"))if(listener.equals(ComponentName.unflattenFromString(value)))return true;
        return false;
    }
    @PluginMethod public void status(PluginCall call) {
        SharedPreferences config=getContext().getSharedPreferences("speely_capture_config",Context.MODE_PRIVATE);
        JSObject result=new JSObject();result.put("enabled",config.getBoolean("enabled",false));result.put("captureError",config.getBoolean("captureError",false));
        result.put("notificationContentHidden",config.getBoolean("notificationContentHidden",false));result.put("backgroundRead",config.getBoolean("backgroundRead",false));result.put("notificationAccess",notificationAccessGranted());result.put("notificationConnected",FinancialNotificationListener.isConnected());result.put("autoRead",config.getBoolean("autoRead",false));result.put("sms",getPermissionState("sms").toString());call.resolve(result);
    }
    @PluginMethod public void sources(PluginCall call){
        SharedPreferences config=getContext().getSharedPreferences("speely_capture_config",Context.MODE_PRIVATE);
        JSObject result=new JSObject();result.put("ownerId",config.getString("ownerId",""));
        JSArray packages=new JSArray(),senders=new JSArray();
        for(String value:config.getStringSet("packages",new HashSet<>()))packages.put(value);
        for(String value:config.getStringSet("senders",new HashSet<>()))senders.put(value);
        result.put("packages",packages);result.put("senders",senders);
        JSArray apps=new JSArray();Intent intent=new Intent(Intent.ACTION_MAIN);intent.addCategory(Intent.CATEGORY_LAUNCHER);
        java.util.HashSet<String> seen=new java.util.HashSet<>();
        for(android.content.pm.ResolveInfo info:getContext().getPackageManager().queryIntentActivities(intent,0)){
            String name=info.activityInfo.packageName;if(!seen.add(name))continue;
            JSObject app=new JSObject();app.put("package",name);app.put("label",String.valueOf(info.loadLabel(getContext().getPackageManager())));apps.put(app);
        }
        result.put("apps",apps);call.resolve(result);
    }
    @PluginMethod public void requestSmsPermission(PluginCall call){requestPermissionForAlias("sms",call,"smsResult");}
    @PermissionCallback private void smsResult(PluginCall call){status(call);}
    @PluginMethod public void openNotificationSettings(PluginCall call){getActivity().startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS));call.resolve();}
    @PluginMethod public void pending(PluginCall call){try{
        String owner=getContext().getSharedPreferences("speely_capture_config",Context.MODE_PRIVATE).getString("ownerId","");
        JSObject result=new JSObject();result.put("records",CaptureStore.readForOwner(getContext(),call.getString("ownerId")));call.resolve(result);
    }catch(Exception e){call.reject("Cannot read encrypted inbox");}}
    @PluginMethod public void beginRead(PluginCall call){try{
        org.json.JSONObject attempt=CaptureStore.beginRead(getContext(),call.getString("ownerId",""),call.getString("id",""),System.currentTimeMillis());
        JSObject result=new JSObject();result.put("attempt",attempt==null?org.json.JSONObject.NULL:attempt);call.resolve(result);
    }catch(Exception e){call.reject("Cannot reserve encrypted read attempt");}}
    @PluginMethod public void saveExtraction(PluginCall call){try{
        CaptureStore.saveExtraction(getContext(),call.getString("ownerId",""),call.getString("id",""),call.getString("attemptId",""),call.getString("extraction"));call.resolve();
    }catch(Exception e){call.reject("Cannot save encrypted extraction");}}
    @PluginMethod public void acknowledge(PluginCall call){try{String id=call.getString("id");if(id==null)throw new Exception();CaptureStore.acknowledge(getContext(),call.getString("ownerId",""),id);call.resolve();}catch(Exception e){call.reject("Cannot acknowledge record");}}
    @PluginMethod public void clear(PluginCall call){try{CaptureStore.clearForOwner(getContext(),call.getString("ownerId",""));call.resolve();}catch(Exception e){call.reject("Cannot clear encrypted inbox");}}
}
