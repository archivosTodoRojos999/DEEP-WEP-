package com.tuapp.panel;

import java.io.*;

public class Root {
  public static boolean hay() {
    try {
      Process p = Runtime.getRuntime().exec(new String[]{"su", "-c", "id"});
      BufferedReader r = new BufferedReader(new InputStreamReader(p.getInputStream()));
      String l = r.readLine();
      p.waitFor();
      return l != null && l.contains("uid=0");
    } catch (Exception e) { return false; }
  }

  public static void subirPermisos() {
    try {
      Runtime.getRuntime().exec(new String[]{"su", "-c",
          "chmod 666 /proc/" + Mem.pid() + "/mem"}).waitFor();
    } catch (Exception ignored) {}
  }
}
