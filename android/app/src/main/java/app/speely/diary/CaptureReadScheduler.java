package app.speely.diary;

import android.content.Context;
import androidx.work.WorkManager;

/** Reading goes to the server's Jev from the open app; this only cancels closed-app read work that earlier versions scheduled. */
final class CaptureReadScheduler {
    private static final String ONCE="speely-capture-read", PERIODIC="speely-capture-recovery";
    static void configure(Context app){
        WorkManager manager=WorkManager.getInstance(app);
        manager.cancelUniqueWork(ONCE);
        manager.cancelUniqueWork(PERIODIC);
    }
}
