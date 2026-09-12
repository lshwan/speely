package app.speely.diary;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override public void onCreate(android.os.Bundle savedInstanceState) {
        registerPlugin(FinancialCapturePlugin.class);
        registerPlugin(NativeModelFilesPlugin.class);
        registerPlugin(NativeInferencePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
