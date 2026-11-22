"""Real rclone-served loopback WebDAV round-trips for WIDE-01/02/03/05."""
import hashlib, json, sqlite3, sys, tempfile
from pathlib import Path

ROOT = Path('/home/bynshard/paperReader')
sys.path.insert(0, str(ROOT / 'scripts'))
from test_cloud_sync import Client, Server

REPORT = {}


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def ro(root, sql, args=()):
    db = sqlite3.connect(f"file:{Path(root)/'library.db'}?mode=ro", uri=True)
    try:
        return db.execute(sql, args).fetchall()
    finally:
        db.close()


def rw(root, statements):
    db = sqlite3.connect(Path(root) / 'library.db')
    try:
        # The library schema's search triggers call this scalar UDF, registered by
        # the Rust process. External test writes must provide it too.
        db.create_function('han_bigrams', 1, lambda text: '' if text is None else '', deterministic=True)
        for sql, args in statements:
            db.execute(sql, args)
        db.commit()
    finally:
        db.close()


def two_page_pdf(path):
    import pymupdf
    doc = pymupdf.open()
    doc.new_page()
    doc.new_page()
    doc.save(path)


class Env:
    def __init__(self, name):
        self.temp = tempfile.TemporaryDirectory(prefix=f'moonlight-wide-{name}-')
        self.base = Path(self.temp.name)
        self.server = Server(self.base / 'cloud')
        self.profile = dict(provider='webdav', endpoint=self.server.url,
                            username='test-user', password='test-password',
                            prefix='Moonlight')
        self.clients = {}
        for key in 'abc':
            self.client(key)

    def client(self, key):
        c = Client(self.base / key)
        c.call('sync_configure', **self.profile)
        self.clients[key] = c
        return c

    def reopen(self, key):
        self.clients[key].close()
        return self.client(key)

    def close(self):
        for c in self.clients.values():
            try:
                c.close()
            except Exception:
                pass
        self.server.close()
        self.temp.cleanup()


def managed_files(root):
    files = Path(root) / 'files'
    return sorted(p.relative_to(root).as_posix() for p in files.rglob('*') if p.is_file()) if files.exists() else []


def wide01():
    env = Env('01')
    try:
        a, b, c = (env.clients[k] for k in 'abc')
        item = a.call('import_pdfs', paths=[str(ROOT / 'corpus/raw/attn.pdf')])[0]
        pid = item['paper_id']
        a.sync()
        b.sync()
        assert managed_files(b.root), 'peer must have received the managed PDF'
        a.call('trash_paper', paper_id=pid)
        a.call('purge_paper', paper_id=pid)
        assert not list((env.base / 'a' / 'files').rglob('*.pdf')), 'sender purge removed its copy'
        a.sync()
        b.sync()
        assert b.call('list_papers_page')['total'] == 0
        assert ro(b.root, 'SELECT COUNT(*) FROM papers')[0][0] == 0
        assert not managed_files(b.root), f'B still holds deleted managed files: {managed_files(b.root)}'
        c.sync()
        assert c.call('list_papers_page')['total'] == 0
        assert not managed_files(c.root), f'fresh C retained a re-downloaded orphan: {managed_files(c.root)}'
        objects = [p for p in (env.server.root / 'Moonlight/v1/objects').rglob('*') if p.is_file()]
        assert objects, 'documented cloud object retention: historical blobs stay remote'
        REPORT['WIDE-01'] = {'b_files': managed_files(b.root), 'c_files': managed_files(c.root),
                             'remote_objects_retained': len(objects)}
        print('WIDE-01 ok', REPORT['WIDE-01'])
    finally:
        env.close()


def wide02():
    env = Env('02')
    try:
        a, b = env.clients['a'], env.clients['b']
        storage = env.base / 'zotero' / 'storage' / 'SNAP0001'
        (storage / 'assets').mkdir(parents=True)
        html = storage / 'snapshot.html'
        html.write_text('<p>snapshot</p><img src="assets/figure.png">')
        figure = b'wide02-figure-bytes'
        (storage / 'assets' / 'figure.png').write_bytes(figure)
        a = env.reopen('a')
        rw(a.root, [
            ("INSERT INTO papers(id,title,authors,imported_at,updated_at) VALUES('snap','Snapshot','',0,0)", ()),
            ("INSERT INTO zotero_files(id,paper_id,attachment_key,title,content_type,original_path,rel_path,version_id,status) VALUES('f','snap','SNAP0001','snapshot','text/html',?,?,NULL,'linked')", (str(html), str(html))),
        ])
        a.sync()
        digest = sha(html)
        rel = f'files/{digest}/snapshot.html'
        assert ro(a.root, "SELECT rel_path,status FROM zotero_files WHERE id='f'") == [(rel, 'copied')]
        assert (Path(a.root) / f'files/{digest}/assets/figure.png').read_bytes() == figure
        b.sync()
        assert ro(b.root, "SELECT rel_path,status FROM zotero_files WHERE id='f'") == [(rel, 'copied')]
        received = Path(b.root) / f'files/{digest}/assets/figure.png'
        assert received.read_bytes() == figure, 'receiver must get the snapshot resource'
        REPORT['WIDE-02'] = {'rel_path': rel, 'resource': f'files/{digest}/assets/figure.png',
                             'receiver_bytes': len(figure)}
        print('WIDE-02 ok', REPORT['WIDE-02'])
    finally:
        env.close()


def wide03():
    env = Env('03')
    try:
        a, b = env.clients['a'], env.clients['b']
        item = a.call('import_pdfs', paths=[str(ROOT / 'corpus/raw/attn.pdf')])[0]
        pid, vid = item['paper_id'], item['version_id']
        a.sync()
        b.sync()
        linked = env.base / 'linked' / 'paper.pdf'
        linked.parent.mkdir(parents=True)
        two_page_pdf(linked)
        a = env.reopen('a')
        rw(a.root, [("UPDATE versions SET rel_path=? WHERE id=?", (str(linked), vid))])
        a.sync()
        digest = sha(linked)
        bytes_len = linked.stat().st_size
        expected = (digest, bytes_len, 2, f'files/{digest}.pdf')
        sender = ro(a.root, 'SELECT sha256,bytes,pages,rel_path FROM versions WHERE id=?', (vid,))[0]
        assert sender == expected, (sender, expected)
        assert (Path(a.root) / expected[3]).is_file()
        b.sync()
        receiver = ro(b.root, 'SELECT sha256,bytes,pages,rel_path FROM versions WHERE id=?', (vid,))[0]
        assert receiver == expected, (receiver, expected)
        served = b.call('paper_pdf', paper_id=pid, kind='source')
        assert sha(served['path']) == digest and Path(served['path']).stat().st_size == bytes_len
        REPORT['WIDE-03'] = {'old_version': vid, 'sha256': digest, 'bytes': bytes_len, 'pages': 2,
                             'rel_path': expected[3], 'receiver_sha256': receiver[0]}
        print('WIDE-03 ok', REPORT['WIDE-03'])
    finally:
        env.close()


def wide05():
    env = Env('05')
    try:
        a, b = env.clients['a'], env.clients['b']
        item = a.call('import_pdfs', paths=[str(ROOT / 'corpus/raw/hybridflow.pdf')])[0]
        pid = item['paper_id']
        a.sync()
        b.sync()
        a = env.reopen('a')
        rw(a.root, [
            ("UPDATE papers SET doi='10.1000/wide05' WHERE id=?", (pid,)),
            ("UPDATE papers SET citation_count=5,citation_source='seed',citation_updated_at=1,citation_url='https://seed' WHERE id=?", (pid,)),
        ])
        a.sync()
        b.sync()
        assert ro(b.root, 'SELECT citation_count FROM papers WHERE id=?', (pid,))[0][0] == 5
        a = env.reopen('a')
        rw(a.root, [
            ("UPDATE papers SET doi='10.1000/wide05-new' WHERE id=?", (pid,)),
            ("UPDATE papers SET citation_count=123,citation_source='crossref',citation_updated_at=999,citation_url='https://citations/123' WHERE id=?", (pid,)),
        ])
        a.sync()
        b.sync()
        incoming = ro(b.root, 'SELECT citation_count,citation_source,citation_updated_at,citation_url FROM papers WHERE id=?', (pid,))[0]
        assert incoming == (123, 'crossref', 999, 'https://citations/123'), incoming
        pushed = b.sync()['report']['pushed']
        assert pushed == 0, f'B must not publish a null citation overwrite (pushed={pushed})'
        a.sync()
        final = ro(a.root, 'SELECT citation_count,citation_source,citation_updated_at,citation_url FROM papers WHERE id=?', (pid,))[0]
        assert final == (123, 'crossref', 999, 'https://citations/123'), final
        REPORT['WIDE-05'] = {'b_metrics': incoming, 'b_pushed': pushed, 'a_roundtrip': final}
        print('WIDE-05 ok', REPORT['WIDE-05'])
    finally:
        env.close()


if __name__ == '__main__':
    for test in [wide01, wide02, wide03, wide05]:
        test()
    out = ROOT / 'artifacts/validation/sync-wide-fixes'
    out.mkdir(parents=True, exist_ok=True)
    (out / 'report.json').write_text(json.dumps(
        {'transport': 'real rclone loopback WebDAV (no external account)', 'results': REPORT}, indent=2) + '\n')
    print('report:', out / 'report.json')
