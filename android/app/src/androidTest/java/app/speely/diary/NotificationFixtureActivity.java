package app.speely.diary;
/** Launcher entry lets the real source picker select the separate test APK. */
public class NotificationFixtureActivity extends android.app.Activity {
 @Override public void onCreate(android.os.Bundle state){super.onCreate(state);android.widget.TextView label=new android.widget.TextView(this);label.setText("Speely 전용 에뮬레이터의 합성 알림 시험 앱");setContentView(label);}
}
