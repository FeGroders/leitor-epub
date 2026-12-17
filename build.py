"""Monta as duas versões da Libelia a partir do mesmo código.

    python build.py          gera dist/extension/ e dist/web/
    python build.py --zip    também gera dist/libelia-<versão>.zip (para as lojas de extensões)

Estrutura:
    app/        o leitor (compartilhado)
    extension/  manifest, service worker e traduções da extensão
    web/        manifesto do app, service worker e arquivos do site
"""
import hashlib
import json
import os
import shutil
import sys
import zipfile

ROOT = os.path.dirname(os.path.abspath(__file__))
DIST = os.path.join(ROOT, 'dist')
WEB_HEAD = '<!-- build:web-head -->'
WEB_BODY = '<!-- build:web-body -->'


def copy_tree(src, dst):
    for dirpath, _, names in os.walk(src):
        rel = os.path.relpath(dirpath, src)
        os.makedirs(os.path.join(dst, rel), exist_ok=True)
        for n in names:
            shutil.copy2(os.path.join(dirpath, n), os.path.join(dst, rel, n))


def read(path):
    with open(path, encoding='utf-8') as f:
        return f.read()


def write(path, text):
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        f.write(text)


def files_in(folder):
    out = []
    for dirpath, _, names in os.walk(folder):
        for n in sorted(names):
            out.append(os.path.relpath(os.path.join(dirpath, n), folder).replace(os.sep, '/'))
    return sorted(out)


def version():
    return json.loads(read(os.path.join(ROOT, 'extension', 'manifest.json')))['version']


def build_extension():
    out = os.path.join(DIST, 'extension')
    shutil.rmtree(out, ignore_errors=True)
    copy_tree(os.path.join(ROOT, 'app'), out)
    copy_tree(os.path.join(ROOT, 'extension'), out)
    page = os.path.join(out, 'reader.html')
    write(page, read(page).replace(WEB_HEAD, '').replace(WEB_BODY, ''))
    return out


def build_web():
    out = os.path.join(DIST, 'web')
    shutil.rmtree(out, ignore_errors=True)
    copy_tree(os.path.join(ROOT, 'app'), out)
    copy_tree(os.path.join(ROOT, 'web'), out)
    os.remove(os.path.join(out, 'head.html'))
    # A página do leitor vira a página inicial do site
    page = read(os.path.join(out, 'reader.html'))
    os.remove(os.path.join(out, 'reader.html'))
    page = page.replace(WEB_HEAD, read(os.path.join(ROOT, 'web', 'head.html')).strip())
    page = page.replace(WEB_BODY, '<script type="module" src="js/pwa.js"></script>')
    write(os.path.join(out, 'index.html'), page)
    # Service worker: lista de arquivos para funcionar offline + versão pelo conteúdo
    files = [f for f in files_in(out) if f != 'sw.js' and not f.startswith('fonts/LICENSE')]
    digest = hashlib.sha256()
    for f in files:
        with open(os.path.join(out, f), 'rb') as fh:
            digest.update(f.encode() + fh.read())
    sw = read(os.path.join(out, 'sw.js'))
    sw = sw.replace('__VERSION__', f'{version()}-{digest.hexdigest()[:10]}')
    sw = sw.replace('__FILES__', json.dumps(['./'] + files, indent=2))
    write(os.path.join(out, 'sw.js'), sw)
    # Versão no manifesto do app
    write(os.path.join(out, '.nojekyll'), '')
    return out


def make_zip(folder):
    path = os.path.join(DIST, f'libelia-{version()}.zip')
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
        for f in files_in(folder):
            z.write(os.path.join(folder, f), f)  # caminhos com "/" (a loja rejeita "\\")
    return path


if __name__ == '__main__':
    ext = build_extension()
    web = build_web()
    print('extensão:', os.path.relpath(ext, ROOT))
    print('site:    ', os.path.relpath(web, ROOT))
    if '--zip' in sys.argv:
        print('zip:     ', os.path.relpath(make_zip(ext), ROOT))
