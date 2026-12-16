package com.cosmerearchives.silverlight;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import static org.junit.Assert.*;

public class UpdateAssetTest {
    private JSONObject asset(String name) throws Exception {
        return new JSONObject().put("name", name).put("browser_download_url",
            "https://github.com/cosmerearchives-creator/Mind-Map/releases/download/v0.18.1/" + name);
    }
    @Test public void usesOnlyArchivesOfArcanumApk() throws Exception {
        JSONObject apk = asset("Archives-of-Arcanum.apk");
        assertEquals(apk.getString("browser_download_url"), MainActivity.updateAssetUrl(new JSONArray().put(asset("Silverlight.apk")).put(apk)));
        assertNull(MainActivity.updateAssetUrl(new JSONArray().put(asset("Silverlight.apk"))));
        assertNull(MainActivity.updateAssetUrl(new JSONArray().put(asset("Silverlight-Setup.exe"))));
        apk.put("browser_download_url", "https://example.com/untrusted.apk");
        assertNull(MainActivity.updateAssetUrl(new JSONArray().put(apk)));
        assertNull(MainActivity.updateAssetUrl(new JSONArray().put(JSONObject.NULL)));
        assertNull(MainActivity.updateAssetUrl(null));
    }
}
