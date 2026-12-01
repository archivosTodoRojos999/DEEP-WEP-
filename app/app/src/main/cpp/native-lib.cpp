#include <jni.h>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <vector>
#include <fcntl.h>
#include <unistd.h>
#include <dirent.h>
#include <sys/types.h>

static int g_pid = -1;
static int g_mem = -1;

static int buscarPid(const char* pkg) {
  DIR* d = opendir("/proc");
  if (!d) return -1;
  dirent* e;
  char ruta[128], cmd[256];
  while ((e = readdir(d))) {
    int pid = atoi(e->d_name);
    if (pid <= 0) continue;
    snprintf(ruta, sizeof(ruta), "/proc/%d/cmdline", pid);
    int fd = open(ruta, O_RDONLY);
    if (fd < 0) continue;
    int n = read(fd, cmd, sizeof(cmd) - 1);
    close(fd);
    if (n > 0) {
      cmd[n] = 0;
      if (strcmp(cmd, pkg) == 0) { closedir(d); return pid; }
    }
  }
  closedir(d);
  return -1;
}

extern "C" JNIEXPORT jboolean JNICALL
Java_com_tuapp_panel_Mem_conectar(JNIEnv* env, jclass, jstring pkg) {
  const char* p = env->GetStringUTFChars(pkg, 0);
  g_pid = buscarPid(p);
  env->ReleaseStringUTFChars(pkg, p);
  if (g_pid <= 0) return JNI_FALSE;

  char ruta[64];
  snprintf(ruta, sizeof(ruta), "/proc/%d/mem", g_pid);
  g_mem = open(ruta, O_RDWR);
  return g_mem >= 0 ? JNI_TRUE : JNI_FALSE;
}

extern "C" JNIEXPORT jint JNICALL
Java_com_tuapp_panel_Mem_pid(JNIEnv*, jclass) { return g_pid; }

extern "C" JNIEXPORT jlongArray JNICALL
Java_com_tuapp_panel_Mem_escanear(JNIEnv* env, jclass, jfloat valor, jfloat tol, jint maximo) {
  std::vector<unsigned long long> hallados;
  if (g_mem < 0) return env->NewLongArray(0);

  char ruta[64];
  snprintf(ruta, sizeof(ruta), "/proc/%d/maps", g_pid);
  FILE* f = fopen(ruta, "r");
  if (!f) return env->NewLongArray(0);

  char linea[512];
  const size_t TROZO = 1 << 20;
  std::vector<char> buf(TROZO);

  while (fgets(linea, sizeof(linea), f) && (int)hallados.size() < maximo) {
    unsigned long long ini, fin;
    char perms[8];
    if (sscanf(linea, "%llx-%llx %7s", &ini, &fin, perms) != 3) continue;
    if (perms[0] != 'r' || perms[1] != 'w') continue;
    if (fin - ini > (200ULL << 20)) continue;

    for (unsigned long long off = ini; off < fin && (int)hallados.size() < maximo; off += TROZO) {
      size_t n = (fin - off > TROZO) ? TROZO : (size_t)(fin - off);
      ssize_t r = pread(g_mem, buf.data(), n, off);
      if (r <= 0) continue;
      for (size_t i = 0; i + 4 <= (size_t)r; i += 4) {
        float v;
        memcpy(&v, buf.data() + i, 4);
        if (v == 0.f) continue;
        if (v >= valor - tol && v <= valor + tol) {
          hallados.push_back(off + i);
          if ((int)hallados.size() >= maximo) break;
        }
      }
    }
  }
  fclose(f);

  jlongArray out = env->NewLongArray((jsize)hallados.size());
  env->SetLongArrayRegion(out, 0, (jsize)hallados.size(), (jlong*)hallados.data());
  return out;
}

extern "C" JNIEXPORT jboolean JNICALL
Java_com_tuapp_panel_Mem_escribir(JNIEnv*, jclass, jlong dir, jfloat v) {
  if (g_mem < 0) return JNI_FALSE;
  return pwrite(g_mem, &v, 4, dir) == 4 ? JNI_TRUE : JNI_FALSE;
}

extern "C" JNIEXPORT jboolean JNICALL
Java_com_tuapp_panel_Mem_escribirTodos(JNIEnv* env, jclass, jlongArray dirs, jfloatArray vals) {
  if (g_mem < 0) return JNI_FALSE;
  jsize n = env->GetArrayLength(dirs);
  jlong* d = env->GetLongArrayElements(dirs, 0);
  jfloat* v = env->GetFloatArrayElements(vals, 0);
  for (jsize i = 0; i < n; i++) pwrite(g_mem, &v[i], 4, d[i]);
  env->ReleaseLongArrayElements(dirs, d, 0);
  env->ReleaseFloatArrayElements(vals, v, 0);
  return JNI_TRUE;
}

extern "C" JNIEXPORT void JNICALL
Java_com_tuapp_panel_Mem_cerrar(JNIEnv*, jclass) {
  if (g_mem >= 0) close(g_mem);
  g_mem = -1; g_pid = -1;
}
