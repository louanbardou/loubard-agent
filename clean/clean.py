#!/usr/bin/env python3
"""Supprime les métadonnées d'un fichier. usage : clean.py SOURCE DEST [NOM]
Code 0 : DEST est propre. Code 3 : format non nettoyable (rien n'est écrit : on ne livre jamais l'original)."""
import base64, gzip, io, os, re, struct, subprocess, sys, tarfile, tempfile, zipfile, zlib

class Refuse(Exception): pass
MAXDEPTH, MAXTOTAL = 4, 2 * 1024**3
EPOCH = (1980, 1, 1, 0, 0, 0)

# ---------- images : filtrage des blocs, pixels intacts ----------
PNG_KEEP = {b'IHDR', b'PLTE', b'IDAT', b'IEND', b'tRNS', b'gAMA', b'cHRM', b'sRGB', b'sBIT', b'bKGD', b'acTL', b'fcTL', b'fdAT'}
def png(d):
    out, i = [d[:8]], 8
    while i + 12 <= len(d):
        n = struct.unpack('>I', d[i:i+4])[0]; t = d[i+4:i+8]
        if i + 12 + n > len(d): raise Refuse('PNG tronqué')
        if t == b'eXIf' and exif_orientation(d[i+8:i+8+n]) > 1: return reorient(d, 'PNG')
        if t in PNG_KEEP: out.append(d[i:i+12+n])
        i += 12 + n
        if t == b'IEND': return b''.join(out)
    raise Refuse('PNG sans fin')

def exif_orientation(t):
    try:
        if t.startswith(b'Exif\0\0'): t = t[6:]
        e = '<' if t[:2] == b'II' else '>'
        o = struct.unpack(e+'I', t[4:8])[0]
        for k in range(struct.unpack(e+'H', t[o:o+2])[0]):
            p = o + 2 + 12*k
            if struct.unpack(e+'H', t[p:p+2])[0] == 0x112: return struct.unpack(e+'H', t[p+8:p+10])[0]
    except struct.error: pass
    return 1

def reorient(d, fmt):
    """La photo n'est droite que grâce à l'EXIF : on applique la rotation aux pixels avant de jeter l'EXIF."""
    from PIL import Image, ImageOps
    im = ImageOps.exif_transpose(Image.open(io.BytesIO(d))); b = io.BytesIO()
    clean = Image.new(im.mode, im.size); clean.paste(im)
    if im.mode == 'P': clean.putpalette(im.getpalette())
    clean.save(b, fmt, **({'quality': 95, 'subsampling': 0} if fmt == 'JPEG' else {'quality': 95} if fmt == 'WEBP' else {}))
    return jpeg(b.getvalue()) if fmt == 'JPEG' else png(b.getvalue()) if fmt == 'PNG' else webp(b.getvalue())

def jpeg(d):
    out, i = [b'\xff\xd8'], 2
    while i + 2 <= len(d):
        if d[i] != 0xff: raise Refuse('JPEG invalide')
        m = d[i+1]
        if m == 0xff: i += 1; continue
        if m == 0xd9: out.append(b'\xff\xd9'); return b''.join(out)   # tout ce qui suit (vidéo « motion photo »…) est jeté
        if m == 0x01 or 0xd0 <= m <= 0xd7: out.append(d[i:i+2]); i += 2; continue
        n = struct.unpack('>H', d[i+2:i+4])[0]; seg = d[i:i+2+n]; body = seg[4:]
        if m == 0xe1 and body.startswith(b'Exif\0\0') and exif_orientation(body) > 1: return reorient(d, 'JPEG')
        if m == 0xe0:
            if body.startswith(b'JFIF\0'): out.append(b'\xff\xe0\x00\x10' + body[:12] + b'\0\0')   # sans miniature
        elif m == 0xee and body.startswith(b'Adobe'): out.append(seg)                              # nécessaire aux couleurs
        elif not (0xe1 <= m <= 0xef or m == 0xfe): out.append(seg)
        i += 2 + n
        if m == 0xda:   # données compressées jusqu'au prochain marqueur
            j = i
            while True:
                j = d.find(b'\xff', j)
                if j < 0 or j + 1 >= len(d): raise Refuse('JPEG tronqué')
                if d[j+1] == 0 or 0xd0 <= d[j+1] <= 0xd7: j += 2; continue
                break
            out.append(d[i:j]); i = j
    raise Refuse('JPEG sans fin')

def webp(d):
    out, i, end = [], 12, min(len(d), 8 + struct.unpack('<I', d[4:8])[0])
    while i + 8 <= end:
        t = d[i:i+4]; n = struct.unpack('<I', d[i+4:i+8])[0]; c = d[i:i+8+n+(n & 1)]
        if t == b'EXIF' and exif_orientation(d[i+8:i+8+n]) > 1: return reorient(d, 'WEBP')
        if t == b'VP8X': c = c[:8] + bytes([c[8] & ~0x2c]) + c[9:]
        if t in (b'VP8 ', b'VP8L', b'VP8X', b'ALPH', b'ANIM', b'ANMF'): out.append(c)
        i += 8 + n + (n & 1)
    b = b''.join(out); return b'RIFF' + struct.pack('<I', len(b) + 4) + b'WEBP' + b

def gif(d):
    p = 13 + (3 * (2 << (d[10] & 7)) if d[10] & 0x80 else 0); out = [d[:p]]
    def sub(i):
        while d[i]: i += d[i] + 1
        return i + 1
    while p < len(d):
        t = d[p]
        if t == 0x3b: out.append(b';'); return b''.join(out)
        if t == 0x21:
            j = sub(p + 2); lab = d[p+1]
            if lab == 0xf9 or (lab == 0xff and d[p+3:p+14] in (b'NETSCAPE2.0', b'ANIMEXTS1.0')): out.append(d[p:j])
        elif t == 0x2c:
            f = d[p+9]; j = p + 10 + (3 * (2 << (f & 7)) if f & 0x80 else 0); j = sub(j + 1); out.append(d[p:j])
        else: raise Refuse('GIF invalide')
        p = j
    raise Refuse('GIF tronqué')

def raster(d, fmt):
    from PIL import Image, ImageOps
    im = Image.open(io.BytesIO(d))
    if getattr(im, 'n_frames', 1) > 1: raise Refuse('image à plusieurs pages')
    im = ImageOps.exif_transpose(im); c = Image.frombytes(im.mode, im.size, im.tobytes())
    if im.mode == 'P': c.putpalette(im.getpalette())
    b = io.BytesIO(); c.save(b, fmt); return b.getvalue()

# ---------- PDF ----------
def pdf(d):
    import pikepdf
    with pikepdf.open(io.BytesIO(d)) as doc:
        if doc.is_encrypted: raise Refuse('PDF chiffré')
        if '/Info' in doc.trailer: del doc.trailer['/Info']
        for o in doc.objects:
            if not isinstance(o, (pikepdf.Dictionary, pikepdf.Stream)): continue
            for k in ('/Metadata', '/PieceInfo', '/LastModified'):
                if k in o: del o[k]
            if o.get('/Type') == '/Annot' or '/Subtype' in o and '/Rect' in o:
                for k in ('/T', '/M', '/CreationDate', '/NM'):
                    if k in o and o.get('/Subtype') != '/Widget': del o[k]
            if o.get('/Type') == '/Filespec' and '/EF' in o: raise Refuse('PDF avec pièces jointes')
            if isinstance(o, pikepdf.Stream) and o.get('/Subtype') == '/Image':
                f = o.get('/Filter')
                chain = [str(x) for x in f] if isinstance(f, pikepdf.Array) else [str(f)]
                if '/DCTDecode' in chain:   # un JPEG intégré garde son EXIF : on défait les filtres autour, puis on le nettoie
                    if chain[-1] != '/DCTDecode': raise Refuse('image JPEG à filtres inhabituels dans le PDF')
                    raw = o.read_raw_bytes()
                    for x in chain[:-1]:
                        if x == '/FlateDecode': raw = zlib.decompress(raw)
                        elif x == '/ASCII85Decode': raw = base64.a85decode(raw.strip().removeprefix(b'<~').removesuffix(b'~>'))
                        else: raise Refuse('image JPEG à filtres inhabituels dans le PDF')
                    parms = o.get('/DecodeParms')
                    if isinstance(parms, pikepdf.Array): parms = parms[len(chain) - 1]
                    o.write(jpeg(raw), filter=pikepdf.Name('/DCTDecode'), decode_parms=parms)
        doc.remove_unreferenced_resources()
        b = io.BytesIO(); doc.save(b, deterministic_id=True, fix_metadata_version=False); return b.getvalue()

# ---------- documents Office / OpenDocument / zip / tar ----------
NS_CORE = b'<?xml version="1.0" encoding="UTF-8"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"/>'
NS_APP = b'<?xml version="1.0" encoding="UTF-8"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"/>'
NS_CUSTOM = b'<?xml version="1.0" encoding="UTF-8"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties"/>'
NS_ODF = b'<?xml version="1.0" encoding="UTF-8"?><office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" office:version="1.2"/>'
def ooxml_part(name, data):
    if name == 'docProps/core.xml': return NS_CORE
    if name == 'docProps/app.xml': return NS_APP
    if name == 'docProps/custom.xml': return NS_CUSTOM
    if name.endswith('.rels'): data = re.sub(rb'<Relationship\b[^>]*Target="[^"]*docProps/thumbnail[^"]*"[^>]*/>', b'', data)
    if name.endswith('.xml'):   # auteurs des commentaires et du suivi des modifications, identifiants de session
        data = re.sub(rb'\b(w|w15):(author|initials|userId|providerId)="[^"]*"', rb'\1:\2=""', data)
        data = re.sub(rb'\bw:date="[^"]*"', b'w:date="1980-01-01T00:00:00Z"', data)
        data = re.sub(rb'\sw:rsid\w*="[^"]*"', b'', data)
        data = re.sub(rb'<w:rsids>.*?</w:rsids>', b'', data, flags=re.S)
        data = re.sub(rb'<((?:\w+:)?author)>[^<]*</\1>', rb'<\1></\1>', data)
        if re.match(r'ppt/commentAuthors|xl/persons/', name): data = re.sub(rb'\b(name|initials|displayName|userId|providerId)="[^"]*"', rb'\1=""', data)
    return data

def zipped(d, name, depth):
    src = zipfile.ZipFile(io.BytesIO(d)); infos = src.infolist()
    if sum(i.file_size for i in infos) > MAXTOTAL: raise Refuse('archive trop grosse')
    names = {i.filename for i in infos}
    office = '[Content_Types].xml' in names; odf = 'mimetype' in names and 'content.xml' in names
    b = io.BytesIO()
    with zipfile.ZipFile(b, 'w') as z:
        for i in infos:
            if i.flag_bits & 1: raise Refuse('archive chiffrée')
            if (office and i.filename.startswith('docProps/thumbnail')) or (odf and i.filename.startswith('Thumbnails/')): continue
            data = b'' if i.is_dir() else src.read(i)
            if office: data = ooxml_part(i.filename, data)
            elif odf and i.filename == 'META-INF/manifest.xml': data = re.sub(rb'<manifest:file-entry\b[^>]*"Thumbnails/[^>]*/>', b'', data)
            elif odf and i.filename == 'meta.xml': data = NS_ODF
            elif odf and i.filename.endswith('.xml'): data = re.sub(rb'<(dc:creator|dc:date|meta:creator-initials)>[^<]*</\1>', rb'<\1></\1>', data)
            if not i.is_dir() and not ((office or odf) and i.filename.endswith(('.xml', '.rels')) or (odf and i.filename == 'mimetype')):
                data = scrub(data, i.filename, depth + 1)
            n = zipfile.ZipInfo(i.filename, EPOCH)
            n.compress_type = zipfile.ZIP_STORED if i.filename == 'mimetype' or i.is_dir() else zipfile.ZIP_DEFLATED
            n.create_system = 3; n.external_attr = (0o40755 << 16 | 0x10) if i.is_dir() else 0o100644 << 16
            z.writestr(n, data)
    return b.getvalue()

def tarred(d, depth):
    src = tarfile.open(fileobj=io.BytesIO(d), mode='r:'); b = io.BytesIO()
    with tarfile.open(fileobj=b, mode='w', format=tarfile.GNU_FORMAT) as t:
        total = 0
        for m in src:
            if not (m.isfile() or m.isdir()): continue
            total += m.size
            if total > MAXTOTAL: raise Refuse('archive trop grosse')
            data = scrub(src.extractfile(m).read(), m.name, depth + 1) if m.isfile() else b''
            n = tarfile.TarInfo(m.name); n.type = m.type; n.size = len(data); n.mode = 0o755 if m.isdir() or m.mode & 0o100 else 0o644
            t.addfile(n, io.BytesIO(data) if m.isfile() else None)
    return b.getvalue()

# ---------- audio / vidéo ----------
AV = {'mp4': 'mp4', 'm4v': 'mp4', 'm4a': 'ipod', 'mov': 'mov', 'mkv': 'matroska', 'webm': 'webm', 'mp3': 'mp3', 'wav': 'wav', 'flac': 'flac', 'ogg': 'ogg', 'opus': 'ogg', 'aac': 'adts', 'avi': 'avi'}
def media(d, ext):
    with tempfile.TemporaryDirectory() as t:
        i, o = os.path.join(t, 'in.' + ext), os.path.join(t, 'out.' + ext); open(i, 'wb').write(d)
        probe = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', i], capture_output=True, text=True).stdout.split()
        bsf = []
        if 'h264' in probe: bsf = ['-bsf:v', 'filter_units=remove_types=6']      # SEI : signature et réglages de l'encodeur
        if 'hevc' in probe: bsf = ['-bsf:v', 'filter_units=remove_types=39|40']
        # pistes audio/vidéo/sous-titres seulement : ni pochette, ni pièce jointe, ni piste de données (GPS…)
        cmd = ['ffmpeg', '-v', 'error', '-nostdin', '-i', i, '-map', '0:V?', '-map', '0:a?', '-map', '0:s?', '-map_metadata', '-1', '-map_metadata:s', '-1', '-map_chapters', '-1', '-c', 'copy', *bsf,
               '-fflags', '+bitexact', '-flags:v', '+bitexact', '-flags:a', '+bitexact']
        if ext == 'mp3': cmd += ['-id3v2_version', '0', '-write_id3v1', '0', '-write_xing', '0']
        r = subprocess.run(cmd + ['-f', AV[ext], o], capture_output=True, text=True)
        if r.returncode: raise Refuse('ffmpeg : ' + r.stderr[-200:])
        out = open(o, 'rb').read()
        if AV[ext] != 'ogg':   # version de l'encodeur recopiée dans le flux (effacée à longueur égale ; ogg a des sommes de contrôle)
            out = re.sub(rb'(Lav[cf])(\d+\.\d+\.\d+)', lambda m: m[1] + b' ' * len(m[2]), out)
        return out

# ---------- texte ----------
def text(d, ext):
    try: s = d.decode('utf-8')
    except UnicodeDecodeError: raise Refuse('format binaire non reconnu')
    if '\0' in s: raise Refuse('format binaire non reconnu')
    if ext in ('html', 'htm', 'xhtml', 'svg'):
        s = re.sub(r'<!--(?!\[if).*?-->', '', s, flags=re.S)
        s = re.sub(r'<meta\b[^>]*\b(?:name|property)\s*=\s*["\']?(?:author|generator|creator|publisher|copyright|date|description|keywords|dc\.|dcterms\.|og:|article:|twitter:)[^>]*>', '', s, flags=re.I)
    if ext == 'svg':
        s = re.sub(r'<(metadata|sodipodi:namedview|rdf:RDF)\b[^>]*?(?:/>|>.*?</\1>)', '', s, flags=re.S)
        s = re.sub(r'\s(?:sodipodi|inkscape):[\w-]+\s*=\s*("[^"]*"|\'[^\']*\')', '', s)
        if 'base64,' in s: s = re.sub(r'data:image/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=\s]+)', embedded, s)
    if ext == 'ipynb':
        import json
        j = json.loads(s); j['metadata'] = {k: v for k, v in j.get('metadata', {}).items() if k in ('kernelspec', 'language_info')}
        for c in j.get('cells', []): c['metadata'] = {}
        s = json.dumps(j, ensure_ascii=False, indent=1)
    return s.encode('utf-8')

def embedded(m):
    return 'data:image/%s;base64,%s' % (m[1], base64.b64encode(scrub(base64.b64decode(m[2]), 'x.' + m[1], 1)).decode())

def scrub(d, name, depth=0):
    if depth > MAXDEPTH: raise Refuse('archives trop imbriquées')
    if not d: return d
    ext = os.path.splitext(name)[1].lower().lstrip('.')
    # le contenu décide, pas l'extension
    if d.startswith(b'\x89PNG\r\n\x1a\n'): return png(d)
    if d.startswith(b'\xff\xd8\xff'): return jpeg(d)
    if d[:4] == b'RIFF' and d[8:12] == b'WEBP': return webp(d)
    if d[:6] in (b'GIF87a', b'GIF89a'): return gif(d)
    if b'%PDF-' in d[:1024]: return pdf(d)
    if d.startswith(b'PK\x03\x04') or d.startswith(b'PK\x05\x06'): return zipped(d, name, depth)
    if d.startswith(b'\x1f\x8b'):
        inner = gzip.decompress(d); inner = tarred(inner, depth) if inner[257:262] == b'ustar' else scrub(inner, re.sub(r'\.gz$', '', name), depth + 1)
        return gzip.compress(inner, mtime=0)
    if d[257:262] == b'ustar': return tarred(d, depth)
    if ext == 'bmp' and d[:2] == b'BM': return raster(d, 'BMP')
    if ext in ('tif', 'tiff'): return raster(d, 'TIFF')
    if ext in AV: return media(d, ext)
    return text(d, ext)

def main(src, dst, name=None):
    try: out = scrub(open(src, 'rb').read(), name or os.path.basename(src))
    except Refuse as e: print('refusé : %s' % e, file=sys.stderr); return 3
    except Exception as e: print('refusé : nettoyage impossible (%s: %s)' % (type(e).__name__, e), file=sys.stderr); return 3
    tmp = dst + '.part'; open(tmp, 'wb').write(out); os.chmod(tmp, 0o644); os.replace(tmp, dst); return 0

if __name__ == '__main__':
    sys.exit(main(*sys.argv[1:4]))
