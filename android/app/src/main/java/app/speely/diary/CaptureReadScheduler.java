package app.speely.diary;

import android.content.Context;
import androidx.work.*;
import java.util.concurrent.TimeUnit;

/** Scheduler persists no source, model output, account ID or credentials. */
final class CaptureReadScheduler {
    private static final String ONCE="speely-capture-read", PERIODIC="speely-capture-recovery";
    /** Reading goes to the server's Jev, which needs the app's session; a closed-app worker has none, so in-app reading handles every record. */
    static boolean enabled(Context app){
        return false;
    }
    private static Constraints constraints(){return new Constraints.Builder().setRequiresBatteryNotLow(true).setRequiresStorageNotLow(true).build();}
    static void configure(Context app){
        WorkManager manager=WorkManager.getInstance(app);
        if(!enabled(app)){manager.cancelUniqueWork(ONCE);manager.cancelUniqueWork(PERIODIC);return;}
        manager.enqueueUniquePeriodicWork(PERIODIC,ExistingPeriodicWorkPolicy.KEEP,new PeriodicWorkRequest.Builder(CaptureReadWorker.class,15,TimeUnit.MINUTES).setConstraints(constraints()).build());
        kick(app);
    }
    static void continueSoon(Context app){
        if(!enabled(app))return;
        WorkManager.getInstance(app).enqueueUniqueWork(ONCE,ExistingWorkPolicy.APPEND_OR_REPLACE,new OneTimeWorkRequest.Builder(CaptureReadWorker.class).setConstraints(constraints()).setBackoffCriteria(BackoffPolicy.LINEAR,1,TimeUnit.MINUTES).build());
    }
    static void kick(Context app){
        if(!enabled(app))return;
        WorkManager.getInstance(app).enqueueUniqueWork(ONCE,ExistingWorkPolicy.KEEP,new OneTimeWorkRequest.Builder(CaptureReadWorker.class).setConstraints(constraints()).setBackoffCriteria(BackoffPolicy.LINEAR,1,TimeUnit.MINUTES).build());
    }
}
