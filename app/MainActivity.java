ini.setOnClickListener(v -> {
      if (!Settings.canDrawOverlays(this)) { estado.setText("Falta el permiso overlay."); return; }
      if (!Root.hay()) { estado.setText("Este celu no tiene root: pedí root primero."); return; }
      Intent i = new Intent(this, OverlayService.class);
      if (Build.VERSION.SDK_INT >= 26) startForegroundService(i); else startService(i);
      estado.setText("Panel activo. Abrí Free Fire.");
    });
