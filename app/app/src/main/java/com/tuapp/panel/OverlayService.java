package com.tuapp.panel;

import android.app.*;
import android.content.Intent;
import android.graphics.PixelFormat;
import android.os.Build;
import android.os.IBinder;
import android.view.*;
import android.widget.*;

public class OverlayService extends Service {

  private static final String FF = "com.dts.freefireth";
  private WindowManager wm;
  private View panel, mira;
  private WindowManager.LayoutParams p, pm;
  private TextView estado, lblMult;
  private long[] dirsAim, dirsVel;
  private float[] baseAim, baseVel;
  private float mult = 1.5f;
  private boolean aimOn, velOn;
  private static final int ID = 77;

  @Override public IBinder onBind(Intent i) { return null; }

  @Override public void onCreate() {
    super.onCreate();
    notificacion();
    wm = (WindowManager) getSystemService(WINDOW_SERVICE);

    panel = LayoutInflater.from(this).inflate(R.layout.panel, null);
    p = new WindowManager.LayoutParams(
        WindowManager.LayoutParams.WRAP_CONTENT,
        WindowManager.LayoutParams.WRAP_CONTENT,
        tipo(), WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE, PixelFormat.TRANSLUCENT);
    p.gravity = Gravity.TOP | Gravity.START;
    p.x = 24; p.y = 140;
    wm.addView(panel, p);

    estado = panel.findViewById(R.id.estado);
    lblMult = panel.findViewById(R.id.lbl_mult);

    View header = panel.findViewById(R.id.header);
    header.setOnTouchListener(new View.OnTouchListener() {
      int x0, y0; float tx, ty;
      @Override public boolean onTouch(View v, MotionEvent e) {
        switch (e.getAction()) {
          case MotionEvent.ACTION_DOWN: x0 = p.x; y0 = p.y; tx = e.getRawX(); ty = e.getRawY(); return true;
          case MotionEvent.ACTION_MOVE:
            p.x = x0 + (int) (e.getRawX() - tx);
            p.y = y0 + (int) (e.getRawY() - ty);
            wm.updateViewLayout(panel, p); return true;
        }
        return false;
      }
    });

    panel.findViewById(R.id.cerrar).setOnClickListener(v -> stopSelf());

    ((SeekBar) panel.findViewById(R.id.mult)).setOnSeekBarChangeListener(
      new SeekBar.OnSeekBarChangeListener() {
        public void onProgressChanged(SeekBar s, int prog, boolean u) {
          mult = 1f + prog / 10f;
          lblMult.setText("x" + String.format("%.1f", mult));
        }
        public void onStartTrackingTouch(SeekBar s) {}
        public void onStopTrackingTouch(SeekBar s) {}
      });

    panel.findViewById(R.id.btn_scan_aim).setOnClickListener(v -> escanear(true));
    panel.findViewById(R.id.btn_scan_vel).setOnClickListener(v -> escanear(false));

    panel.findViewById(R.id.btn_aim_on).setOnClickListener(v -> {
      aimOn = !aimOn;
      if (aimOn) aplicar(dirsAim, baseAim, 1f); else estado.setText("Aimbot OFF");
    });

    panel.findViewById(R.id.btn_vel_on).setOnClickListener(v -> {
      velOn = !velOn;
      if (velOn) aplicar(dirsVel, baseVel, mult); else estado.setText("Velocidad OFF");
    });

    ((Switch) panel.findViewById(R.id.sw_mira)).setOnCheckedChangeListener((b, on) -> setMira(on));

    conectar();
  }

  private int tipo() {
    return Build.VERSION.SDK_INT >= 26
        ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        : WindowManager.LayoutParams.TYPE_PHONE;
  }

  private void conectar() {
    if (!Root.hay()) { estado.setText("Sin root: no lee memoria"); return; }
    if (!Mem.conectar(FF)) { estado.setText("Abrí Free Fire primero"); return; }
    Root.subirPermisos();
    estado.setText("Conectado · pid " + Mem.pid());
  }

  private void escanear(boolean aim) {
    if (Mem.pid() <= 0) { conectar(); return; }
    long[] r = Mem.escanear(aim ? 0.35f : 0.9f, aim ? 0.12f : 0.15f, 120);
    float[] base = new float[r.length];
    if (r.length == 0) { estado.setText("0 resultados, reintentá"); return; }
    for (int i = 0; i < r.length; i++) base[i] = aim ? 1f : 1f;
    if (aim) { dirsAim = r; baseAim = base; estado.setText(r.length + " aim · Activá"); }
    else { dirsVel = r; baseVel = base; estado.setText(r.length + " vel · Aplicá x" + String.format("%.1f", mult)); }
  }

  private void aplicar(long[] dirs, float[] base, float f) {
    if (dirs == null || dirs.length == 0) { estado.setText("Escaneá primero"); return; }
    float[] v = new float[dirs.length];
    for (int i = 0; i < dirs.length; i++) v[i] = base[i] * f;
    Mem.escribirTodos(dirs, v);
    estado.setText("Aplicado a " + dirs.length);
  }

  public void setMira(boolean on) {
    if (on) {
      if (mira != null) return;
      mira = new CrosshairView(this);
      pm = new WindowManager.LayoutParams(
          WindowManager.LayoutParams.MATCH_PARENT,
          WindowManager.LayoutParams.MATCH_PARENT,
          tipo(),
          WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE,
          PixelFormat.TRANSLUCENT);
      pm.gravity = Gravity.TOP | Gravity.START;
      wm.addView(mira, pm);
    } else if (mira != null) { wm.removeView(mira); mira = null; }
  }

  private void notificacion() {
    String ch = "panel";
    if (Build.VERSION.SDK_INT >= 26)
      getSystemService(NotificationManager.class)
        .createNotificationChannel(new NotificationChannel(ch, "Panel", NotificationManager.IMPORTANCE_LOW));
    Notification n = (Build.VERSION.SDK_INT >= 26
        ? new Notification.Builder(this, ch) : new Notification.Builder(this))
        .setContentTitle("Panel activo").setContentText("Free Fire")
        .setSmallIcon(android.R.drawable.ic_menu_compass).build();
    startForeground(ID, n);
  }

  @Override public void onDestroy() {
    super.onDestroy();
    if (mira != null && wm != null) wm.removeView(mira);
    if (panel != null && wm != null) wm.removeView(panel);
    Mem.cerrar();
    stopForeground(true);
  }
}
