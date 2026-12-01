package com.tuapp.panel;

public class Mem {
  static { System.loadLibrary("panel"); }
  public static native boolean conectar(String pkg);
  public static native int pid();
  public static native long[] escanear(float valor, float tol, int max);
  public static native boolean escribir(long dir, float v);
  public static native boolean escribirTodos(long[] dirs, float[] vals);
  public static native void cerrar();
}
