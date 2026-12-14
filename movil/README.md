# Tempo para Android

App de Android de Tempo (Capacitor), solo para uso personal, no para Google Play.

- **La carrera sigue con la pantalla apagada**: un servicio en primer plano (`RunService.java`) mantiene el GPS y la voz; Android muestra una notificación fija mientras corres.
- **El motor** (`RunEngine.java`) suma distancia y tiempo, lleva las fases del entreno y decide qué dice la voz: cada kilómetro, cambios de fase y avisos de ritmo. Es Java puro, se puede probar en el ordenador.
- **La voz** usa el motor de voz de Android y baja tu música mientras habla.
- GitHub compila el APK solo en cada cambio y lo deja en **Releases** con un enlace fijo.
- Está firmado siempre con la misma clave (`android/tempo-personal.keystore`), así cada APK nuevo se instala encima del anterior sin perder nada.
- `preparar_www.py` copia la web de la raíz del repositorio a `www/` antes de compilar.
