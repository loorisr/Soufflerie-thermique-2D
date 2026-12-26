"""Ouverture de Chromium pour les tests. CHROMIUM=/chemin/vers/chrome pour utiliser un navigateur déjà installé."""
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
# WebGPU émulé par logiciel : fonctionne aussi sans carte graphique
SOFT_GPU = ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-vulkan=swiftshader',
            '--use-webgpu-adapter=swiftshader', '--ignore-gpu-blocklist']


async def launch(playwright, gpu):
    return await playwright.chromium.launch(args=SOFT_GPU if gpu else [], executable_path=os.environ.get('CHROMIUM') or None)
