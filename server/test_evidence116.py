"""Evidence upload contract tests: no network, device, or repository temp files."""
import base64
import hmac
import io
import json
import tempfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import server


class Evidence116(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix='penlog-evidence116-', dir='/tmp')
        self.addCleanup(temporary.cleanup)
        self.store = server.Store(Path(temporary.name))
        self.secret = b'offline-test-key'
        self.state = SimpleNamespace(
            store=self.store, secret=self.secret, proxy=False,
            allow=lambda *args: True, authorized=lambda *args: True,
            shell=SimpleNamespace(handle=lambda handler: False, check_origin=lambda handler: None))

    def request(self, path='/api/upload', obj=None, *, raw=None, lengths=None,
                headers=(), method='POST', expected=200):
        if raw is None:
            raw = server.encode(obj if obj is not None else {'app': {}})
        stamp = str(int(time.time()))
        head = [f'{method} {path} HTTP/1.0']
        if lengths is None:
            lengths = [str(len(raw))]
        head.extend('Content-Length: ' + length for length in lengths)
        head.extend(['X-Timestamp: ' + stamp,
                     'X-Signature: ' + hmac.digest(self.secret, raw + stamp.encode(), 'sha256').hex()])
        head.extend(headers)
        stream = io.BytesIO(('\r\n'.join(head) + '\r\n\r\n').encode() + raw)
        output = io.BytesIO()
        transport = SimpleNamespace(settimeout=lambda timeout: None,
                                    makefile=lambda *args: stream, sendall=output.write)
        server.Handler(transport, ('127.0.0.1', 0), SimpleNamespace(state=self.state))
        response_headers, payload = output.getvalue().split(b'\r\n\r\n', 1)
        self.assertEqual(int(response_headers.split()[1]), expected, payload[:300])
        self.assertIn(f'Content-Length: {len(payload)}'.encode(), response_headers)
        return response_headers, payload

    def upload(self, data, expected=200):
        return json.loads(self.request(obj=data, expected=expected)[1])

    def evidence(self):
        return {'schema_version': 1, 'read_only': True,
                'summary': {'bytes': 18, 'complete': False, 'sections_total': 2,
                            'sections_ok': 1, 'timeouts': 1, 'truncated': 1},
                'sections': {'diagnostic': {'status': 'partial', 'timing': {'elapsed_ms': 2},
                                          'items': []}}}

    def test_large_lossless_roundtrip_and_lightweight_cache(self):
        original = bytes(range(256)) * 9000
        encoded = base64.b64encode(original).decode('ascii')
        evidence = self.evidence()
        evidence['sections']['diagnostic']['items'] = [
            {'path': '/read-only/example.bin', 'encoding': 'base64',
             'base64': encoded, 'truncated': True, 'size': len(original)}]
        data = {'app': {'version': '1.1.6'}, 'hardware': {'board': 'offline-board'},
                'user_note': '原始备注', 'evidence': evidence}
        self.assertGreater(len(server.encode(data)), 2 * 1024 * 1024)
        lid = self.upload(data)['id']
        self.assertEqual(self.store.detail(lid)['data'], data)
        _, detail = self.request('/admin/api/log/' + lid, method='GET', raw=b'')
        artifact = json.loads(detail)['data']['evidence']['sections']['diagnostic']['items'][0]
        self.assertEqual(base64.b64decode(artifact['base64']), original)
        row, = self.store.index()
        self.assertEqual(row['user_note'], '原始备注')
        self.assertEqual({key: row[key] for key in server.evidence_summary(data)},
                         server.evidence_summary(data))
        self.assertEqual(row['evidence_bytes'], 18)  # summary only; don't infer from base64
        self.assertFalse(row['evidence_complete'])
        self.assertEqual(row['evidence_timeouts'], 1)
        self.assertLess(len(server.encode(row)), 2048)
        self.assertNotIn(encoded, repr(self.store.index_cache))
        with patch.object(server, 'read', side_effect=AssertionError('cached file reread')):
            self.assertEqual(list(self.store.index()), [row])
        self.upload({'app': {'version': 'legacy'}})
        with patch.object(server, 'read', wraps=server.read) as reader:
            self.assertEqual(len(list(self.store.index())), 2)
            self.assertEqual(reader.call_count, 1)

    def test_legacy_and_partial_evidence_are_preserved(self):
        for data in ({'app': {}}, {'hardware': None, 'unknown': [1, '原样']},
                     {'app': {}, 'evidence': self.evidence()},
                     {'app': {}, 'evidence': {'schema_version': 1, 'read_only': True,
                                             'sections': [{'status': 'timeout', 'future_extension': {'x': 1}}]}}):
            lid = self.upload(data)['id']
            self.assertEqual(self.store.detail(lid)['data'], data)
        rows = list(self.store.index())
        self.assertTrue(any(row['evidence_schema'] is None for row in rows))
        self.assertTrue(any(row['evidence_sections'] == 2 for row in rows))

    def test_route_limits_and_exact_upload_boundary(self):
        small = b'{"app":{}}'
        accepted = small + b' ' * (server.MAX_UPLOAD_BODY - len(small))
        self.assertTrue(json.loads(self.request(raw=accepted)[1])['ok'])
        self.request(raw=accepted + b' ', expected=413)
        control = b'{"text":"offline boundary"}'
        _, response = self.request('/admin/api/announcement',
                                   raw=control + b' ' * (server.MAX_BODY - len(control)))
        self.assertEqual(json.loads(response)['announcement']['text'], 'offline boundary')
        for path in ('/api/upload', '/admin/api/login', '/admin/api/announcement'):
            limit = server.MAX_UPLOAD_BODY if path == '/api/upload' else server.MAX_BODY
            self.request(path, raw=b'', lengths=[str(limit + 1)], expected=413)
        # A control body larger than 64 KiB must fail even though uploads accept it.
        self.request('/admin/api/login', raw=b' ' * (server.MAX_BODY + 1), expected=413)

    def test_http_length_failures(self):
        for lengths, headers, raw in ((['12', '12'], (), b''),
                                      (['-1'], (), b''), (['abc'], (), b''),
                                      (['1, 1'], (), b''), (['10'], (), b'{}'),
                                      (['0'], ('Transfer-Encoding: chunked',), b'')):
            _, result = self.request(raw=raw, lengths=lengths, headers=headers, expected=400)
            self.assertEqual(json.loads(result), {'ok': False, 'error': 'bad length'})

    def test_invalid_evidence_rejected_cleanly(self):
        variants = [None, [], {'schema_version': True, 'read_only': True},
                    {'schema_version': 2, 'read_only': True},
                    {'schema_version': 1, 'read_only': False}]
        for key, value in (('sections', 'wrong'), ('summary', []),
                           ('sections', [{'status': 12}]), ('sections', [{'items': 'wrong'}]),
                           ('sections', [{'items': [{'base64': '%%invalid%%'}]}]),
                           ('sections', [{'items': [{'raw_base64': '%%invalid%%'}]}]),
                           ('sections', [{'items': [{'base64': 'A' * (server.MAX_EVIDENCE_STRING + 1)}]}])):
            evidence = self.evidence()
            evidence[key] = value
            variants.append(evidence)
        evidence = self.evidence()
        evidence['sections']['diagnostic']['items'] = [
            {'base64': base64.b64encode(b'x' * (server.MAX_ARTIFACT_BYTES + 1)).decode('ascii')}]
        variants.append(evidence)
        nested = {}
        for _ in range(26):
            nested = {'next': nested}
        evidence = self.evidence()
        evidence['extra'] = nested
        variants.append(evidence)
        for evidence in variants:
            with self.subTest(evidence_type=type(evidence).__name__):
                result = self.upload({'app': {}, 'evidence': evidence}, expected=400)
                self.assertEqual(result, {'ok': False, 'error': 'bad evidence'})
        self.assertEqual(list(self.store.index()), [])

    def test_untrusted_legacy_metadata_does_not_cache_objects(self):
        self.upload({'app': {'version': {'raw': 'x' * 100000}},
                     'hardware': {'vrefresh': ['not', 'scalar']},
                     'fps': {'probe': {'ratio': {'raw': 'y' * 100000}}},
                     'evidence': self.evidence()})
        row, = self.store.index()
        self.assertIsNone(row['app_version'])
        self.assertIsNone(row['vrefresh'])
        self.assertIsNone(row['probe_ratio'])
        self.assertLess(len(server.encode(row)), 2048)

    def test_evidence_script_static_route_and_mime(self):
        self.store.page.parent.mkdir(parents=True)
        script = self.store.page.parent / 'evidence-ui.js'
        script.write_text('/* offline evidence UI fixture */', encoding='utf-8')
        headers, body = self.request('/admin/evidence-ui.js', method='GET', raw=b'')
        self.assertEqual(body, script.read_bytes())
        self.assertIn(b'Content-Type: text/javascript; charset=utf-8', headers)


if __name__ == '__main__':
    unittest.main()
