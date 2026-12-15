"""Copia la web de Tempo (la raíz del repositorio) a www/ para la app de Android y añade el puente de Capacitor."""
import os, shutil
os.chdir(os.path.dirname(os.path.abspath(__file__)))
W = 'www'
shutil.rmtree(W, ignore_errors=True); os.makedirs(W)
for f in ['index.html', 'app.js', 'planes.js', 'progreso.js', 'report.js']:
    shutil.copy('../' + f, W + '/' + f)
for d in ['fonts', 'icons', 'vendor']:
    shutil.copytree('../' + d, W + '/' + d)
shutil.copy('node_modules/@capacitor/core/dist/capacitor.js', W + '/capacitor.js')
s = open(W + '/index.html', encoding='utf-8').read()
s = s.replace('<script src="vendor/leaflet.js"></script>', '<script src="capacitor.js"></script>\n<script src="vendor/leaflet.js"></script>', 1)
assert 'capacitor.js' in s
open(W + '/index.html', 'w', encoding='utf-8').write(s)
print('www listo')
