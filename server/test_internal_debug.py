"""Host-only contract tests. No pen, network, listener or sshd operations."""
import base64
import copy
import hashlib
import io
import json
import struct
import unittest
from email.message import Message
from types import SimpleNamespace

from internal_debug import (Adapter, Broker, Error, ADMIN_PREFIX, DEVICE_PREFIX,
                            DEVICES, strict_json, public_key, OFFLINE_SECONDS, RETRY_SECONDS)

MAC, BOARD = next(iter(DEVICES.items()))
OTHER = '60:7d:09:96:00:13'
# Test-only fixture, never a production provisioning token.
DEVICE_TOKEN = 'test-device-possession-' + 'z' * 43
KEY = 'ssh-ed25519 ' + base64.b64encode(
    struct.pack('>I', 11) + b'ssh-ed25519' + struct.pack('>I', 32) + bytes(range(32))
).decode()


class SessionTests(unittest.TestCase):
    def setUp(self):
        self.now = 100.0
        self.broker = Broker({MAC: hashlib.sha256(DEVICE_TOKEN.encode()).hexdigest()},
                             enabled=True, clock=lambda: self.now)

    def reject(self, code, fn, *args):
        with self.assertRaises(Error) as cm:
            fn(*args)
        self.assertEqual(cm.exception.code, code)

    def approve(self, **kwargs):
        return self.broker.admin('approve', dict(mac=MAC, board=BOARD,
                                                public_key=KEY, **kwargs))

    def claim(self, sid):
        return self.broker.device('claim', dict(session=sid, mac=MAC, board=BOARD,
                                               device_token=DEVICE_TOKEN))

    def start(self, **kwargs):
        approval = self.approve(**kwargs)
        return approval['session'], self.claim(approval['session'])

    def request(self, sid, response, **extra):
        return dict(session=sid, mac=MAC, board=BOARD, token=response['token'],
                    seq=response['seq'] + 1, **extra)

    def ready(self, sid, response):
        return self.broker.device('ready', self.request(
            sid, response, lan_ip='192.168.8.12', port=42819, host_key=KEY))

    def status(self, sid):
        return self.broker.admin('status', {'session': sid})

    def test_default_disabled(self):
        self.reject(404, Broker().admin, 'list', {})

    def test_claim_requires_approval_and_possession(self):
        self.reject(401, self.claim, 'missing')
        sid = self.approve()['session']
        payload = dict(session=sid, mac=MAC, board=BOARD, device_token='x' * 43)
        self.reject(401, self.broker.device, 'claim', payload)
        self.assertEqual(self.status(sid)['state'], 'approved')
        payload['device_token'] = DEVICE_TOKEN
        payload['board'] = DEVICES[OTHER]
        self.reject(401, self.broker.device, 'claim', payload)
        self.claim(sid)
        self.reject(409, self.claim, sid)

    def test_allowlist_and_not_provisioned(self):
        for mac, board in [(OTHER, DEVICES[OTHER]), (MAC, 'wrong'),
                           (MAC.upper(), BOARD), ('00:00:00:00:00:00', BOARD)]:
            self.reject(403, self.broker.admin, 'approve',
                        dict(mac=mac, board=board, public_key=KEY))

    def test_space_one_exact_identity_and_distinct_possession(self):
        mac, board = 'f8:ed:ae:39:42:33', 'RK3562_Y03_V0'
        token = 'space-one-fixture-' + 's' * 43
        broker = Broker({mac: hashlib.sha256(token.encode()).hexdigest()},
                        enabled=True, developer_public_key=KEY)
        self.assertEqual(DEVICES[mac], board)
        payload = dict(mac=mac, board=board, device_token=token)
        approval = broker.device('request', payload)
        self.assertEqual(approval['state'], 'approved')
        claim = dict(payload, session=approval['session'])
        for bad in (dict(claim, device_token=DEVICE_TOKEN),
                    dict(claim, board=DEVICES[OTHER]),
                    dict(claim, mac=OTHER)):
            self.reject(401, broker.device, 'claim', bad)
        self.assertIn('token', broker.device('claim', claim))
        for bad in (dict(payload, mac=mac.upper()),
                    dict(payload, board='RK3562_Y02_V0'),
                    dict(payload, mac='60:7d:09:d9:06:16'),
                    dict(payload, device_token=DEVICE_TOKEN)):
            self.reject(401 if bad['device_token'] != token else 403,
                        broker.device, 'request', bad)

    def test_duration_bounds(self):
        for duration in [0, -1, 1801, True, 1.5, '30']:
            self.reject(400, self.broker.admin, 'approve',
                        dict(mac=MAC, board=BOARD, public_key=KEY, duration=duration))
        self.assertEqual(self.approve(duration=1800)['remaining'], 1800)

    def test_key_options_and_newlines_forbidden(self):
        for key in ['', KEY + '\n', KEY + ' comment', 'restrict ' + KEY,
                    'ssh-rsa AAAA', 'ssh-ed25519 AAAA', KEY + '\n' + KEY]:
            self.reject(400, public_key, key)

    def test_only_one_session_per_device(self):
        sid, response = self.start()
        self.reject(409, self.approve)
        self.broker.admin('stop', {'session': sid})
        self.reject(409, self.approve)
        self.broker.device('stopped', self.request(sid, response,
                           listener_closed=True, children_reaped=True))
        self.approve()

    def test_approval_expires_without_claim(self):
        sid = self.approve()['session']
        self.now += 30
        self.reject(409, self.claim, sid)
        self.assertEqual(self.status(sid)['state'], 'ended')
        self.assertFalse(self.status(sid)['teardown_confirmed'])

    def test_ready_and_stop_hide_endpoint(self):
        sid, response = self.start()
        self.assertIsNone(self.status(sid)['endpoint'])
        self.ready(sid, response)
        self.assertEqual(self.status(sid)['endpoint']['user'], 'root')
        row = self.broker.admin('stop', {'session': sid})
        self.assertIsNone(row['endpoint'])
        self.assertFalse(row['teardown_confirmed'])

    def test_tokens_rotate_and_only_last_exact_request_retries(self):
        sid, initial = self.start()
        payload = self.request(sid, initial)
        second = self.broker.device('poll', payload)
        self.assertNotEqual(second['token'], initial['token'])
        self.assertEqual(self.broker.device('poll', payload), second)
        changed = self.request(sid, second)
        changed['seq'] += 1
        self.reject(409, self.broker.device, 'poll', changed)
        self.broker.device('poll', self.request(sid, second))
        self.reject(401, self.broker.device, 'poll', payload)

    def test_response_drop_ready_and_poll_retries_do_not_refresh(self):
        for action in ('ready', 'poll'):
            with self.subTest(action=action):
                self.setUp()
                sid, initial = self.start()
                extra = (dict(lan_ip='192.168.8.12', port=42819, host_key=KEY)
                         if action == 'ready' else {})
                payload = self.request(sid, initial, **extra)
                # The server completed processing; the transport loses its reply.
                lost = self.broker.device(action, payload)
                before = copy.deepcopy(self.broker.sessions[sid])
                for elapsed in (1, 3, RETRY_SECONDS):
                    self.now = 100 + elapsed
                    retry = self.broker.device(action, dict(reversed(list(payload.items()))))
                    self.assertEqual(retry, lost)
                    self.assertEqual(self.broker.sessions[sid], before)
                self.now = 100 + RETRY_SECONDS + .001
                self.reject(401, self.broker.device, action, payload)
                self.assertIsNone(self.broker.sessions[sid]['last_reply'])
                self.assertEqual(self.broker.sessions[sid]['seen'], before['seen'])
                self.assertEqual(self.broker.sessions[sid]['seq'], before['seq'])
                self.assertEqual(self.broker.sessions[sid]['expires'], before['expires'])
                # Recovery uses the returned bearer/seq, not another approval.
                recovered = self.broker.device('poll', self.request(sid, lost))
                self.assertEqual(recovered['seq'], lost['seq'] + 1)

    def test_retry_requires_same_payload_action_identity_and_token(self):
        sid, initial = self.start()
        payload = self.request(sid, initial, metadata={'value': 1})
        lost = self.broker.device('poll', payload)
        before = copy.deepcopy(self.broker.sessions[sid])
        for fields in ({'seq': 1.0}, {'seq': True}, {'seq': 2},
                       {'metadata': {'value': 2}}, {'extra': None},
                       {'token': 'x' * 43}, {'token': None},
                       {'mac': OTHER}, {'board': 'wrong'}, {'session': 'missing'}):
            with self.subTest(fields=fields):
                self.reject(401, self.broker.device, 'poll', dict(payload, **fields))
                self.assertEqual(self.broker.sessions[sid], before)
        changed = payload.copy()
        del changed['metadata']
        self.reject(401, self.broker.device, 'poll', changed)
        self.reject(401, self.broker.device, 'ready', payload)
        self.assertEqual(self.broker.device('poll', payload), lost)

    def test_admin_stop_overrides_lost_continue_and_keeps_stop(self):
        sid, initial = self.start()
        payload = self.request(sid, initial)
        lost = self.broker.device('poll', payload)
        self.assertFalse(lost['stop'])
        self.broker.admin('stop', {'session': sid})
        row = self.broker.sessions[sid]
        before = (row['seen'], row['seq'], row['expires'], row['bearer'])
        self.now += 1
        stopped = self.broker.device('poll', payload)
        self.assertTrue(stopped['stop'])
        self.assertEqual(stopped['token'], lost['token'])
        self.assertEqual(stopped['seq'], lost['seq'])
        self.now += 1
        self.assertEqual(self.broker.device('poll', payload), stopped)
        self.assertEqual((row['seen'], row['seq'], row['expires'], row['bearer']), before)
        self.assertEqual(row['reason'], 'admin-stop')
        # The response bearer still permits authenticated teardown.
        self.broker.device('stopped', self.request(sid, stopped,
                           listener_closed=True, children_reaped=True))
        self.assertTrue(self.status(sid)['teardown_confirmed'])
        self.reject(401, self.broker.device, 'poll', payload)

    def test_expiry_swept_before_cached_continue(self):
        sid, initial = self.start(duration=3)
        payload = self.request(sid, initial)
        lost = self.broker.device('poll', payload)
        row = self.broker.sessions[sid]
        self.now += 3
        stopped = self.broker.device('poll', payload)
        self.assertTrue(stopped['stop'])
        self.assertEqual(stopped['remaining'], 0)
        self.assertEqual(stopped['token'], lost['token'])
        self.assertEqual(row['reason'], 'expired')
        self.assertEqual(row['seen'], 100)
        self.assertEqual(row['seq'], lost['seq'])

    def test_retries_cannot_prevent_offline_and_old_continue_not_returned(self):
        sid, initial = self.start()
        payload = self.request(sid, initial)
        lost = self.broker.device('poll', payload)
        self.now += 6
        self.assertEqual(self.broker.device('poll', payload), lost)
        self.now += OFFLINE_SECONDS - 6
        # Exact retry cannot keep the session alive through the offline deadline.
        self.reject(401, self.broker.device, 'poll', payload)
        row = self.broker.sessions[sid]
        self.assertEqual((row['state'], row['reason'], row['seen']),
                         ('stopping', 'offline', 100))
        stop_request = self.request(sid, lost)
        stop = self.broker.device('poll', stop_request)
        self.assertTrue(stop['stop'])
        self.now += 1
        self.assertEqual(self.broker.device('poll', stop_request), stop)
        self.assertEqual(row['seen'], 100 + OFFLINE_SECONDS)
        self.assertEqual(row['reason'], 'offline')

    def test_stopped_response_drop_retries_without_teardown_or_lease_refresh(self):
        sid, initial = self.start()
        payload = self.request(sid, initial, listener_closed=True, children_reaped=True)
        lost = self.broker.device('stopped', payload)
        before = copy.deepcopy(self.broker.sessions[sid])
        self.assertIsNone(before['bearer'])
        for elapsed in (1, RETRY_SECONDS):
            self.now = 100 + elapsed
            self.assertEqual(self.broker.device('stopped', payload), lost)
            self.assertEqual(self.broker.sessions[sid], before)
        self.reject(401, self.broker.device, 'stopped', dict(payload, children_reaped=False))
        self.reject(401, self.broker.device, 'stopped', dict(payload, token=None))
        self.reject(401, self.broker.device, 'poll', payload)
        self.now = 100 + RETRY_SECONDS + .001
        self.reject(401, self.broker.device, 'stopped', payload)
        self.assertTrue(self.status(sid)['teardown_confirmed'])
        self.assertEqual(self.broker.sessions[sid]['ended'], before['ended'])

    def test_returned_response_cannot_mutate_cached_reply(self):
        sid, initial = self.start()
        payload = self.request(sid, initial)
        first = self.broker.device('poll', payload)
        expected = first.copy()
        first['token'] = 'changed-by-caller'
        retry = self.broker.device('poll', payload)
        self.assertEqual(retry, expected)
        retry['stop'] = True
        self.assertEqual(self.broker.device('poll', payload), expected)

    def test_malformed_sequence(self):
        sid, initial = self.start()
        for seq in [True, 1.0, '1', -1, 2]:
            payload = self.request(sid, initial)
            payload['seq'] = seq
            self.reject(409, self.broker.device, 'poll', payload)

    def test_stopped_requires_both_confirmations(self):
        sid, response = self.start()
        self.broker.admin('stop', {'session': sid})
        self.reject(409, self.broker.device, 'stopped', self.request(sid, response,
                    listener_closed=True, children_reaped=False))
        self.broker.device('stopped', self.request(sid, response,
                           listener_closed=True, children_reaped=True))
        self.assertTrue(self.status(sid)['teardown_confirmed'])
        self.assertIsNone(self.broker.sessions[sid]['bearer'])

    def test_cancel_before_claim(self):
        sid = self.approve()['session']
        self.broker.admin('stop', {'session': sid})
        self.reject(409, self.claim, sid)
        self.approve()

    def test_network_loss_revokes_and_never_revives(self):
        sid, response = self.start()
        response = self.ready(sid, response)
        self.now += OFFLINE_SECONDS
        row = self.status(sid)
        self.assertEqual(row['state'], 'stopping')
        self.assertEqual(row['reason'], 'offline')
        reply = self.broker.device('poll', self.request(sid, response))
        self.assertTrue(reply['stop'])
        self.assertIsNone(self.status(sid)['endpoint'])

    def test_no_auto_renewal_hard_deadline(self):
        sid, response = self.start(duration=12)
        self.now += 6
        response = self.broker.device('poll', self.request(sid, response))
        self.now += 6
        reply = self.broker.device('poll', self.request(sid, response))
        self.assertTrue(reply['stop'])
        self.assertEqual(reply['remaining'], 0)
        self.assertEqual(self.status(sid)['reason'], 'expired')
        self.reject(404, self.broker.admin, 'renew', {'session': sid})

    def test_bad_endpoint_does_not_consume_token(self):
        sid, response = self.start()
        for ip in ['0.0.0.0', '127.0.0.1', '169.254.3.4', '8.8.8.8', '::1',
                   '10.0.0.1', '172.16.1.2']:
            payload = self.request(sid, response, lan_ip=ip, port=43210, host_key=KEY)
            self.reject(400, self.broker.device, 'ready', payload)
        self.ready(sid, response)

    def test_bad_port(self):
        sid, response = self.start()
        for port in [0, 22, 65536, True, '43210']:
            self.reject(400, self.broker.device, 'ready', self.request(
                sid, response, lan_ip='192.168.1.2', port=port, host_key=KEY))

    def test_no_secret_in_admin_response(self):
        sid, response = self.start()
        raw = json.dumps(self.broker.admin('list', {}))
        self.assertNotIn(DEVICE_TOKEN, raw)
        self.assertNotIn(response['token'], raw)
        self.assertNotIn(hashlib.sha256(DEVICE_TOKEN.encode()).hexdigest(), raw)

    def test_restart_revokes_all_sessions(self):
        sid, response = self.start()
        other = Broker(self.broker.digests, enabled=True)
        self.reject(401, other.device, 'poll', self.request(sid, response))

    def test_duplicate_json_and_nan_rejected(self):
        for raw in [b'{"a":1,"a":2}', b'{"a":NaN}', b'[]', b'{}{}', b'\xff']:
            self.reject(400, strict_json, raw)

    def test_new_approval_gets_new_session(self):
        sid = self.approve()['session']
        self.broker.admin('stop', {'session': sid})
        self.assertNotEqual(self.approve()['session'], sid)


class RequestLoginTests(unittest.TestCase):
    """Static proof gates request/login; only poll requests renew liveness."""
    reject = SessionTests.reject
    approve = SessionTests.approve
    claim = SessionTests.claim
    start = SessionTests.start
    request = SessionTests.request
    ready = SessionTests.ready
    status = SessionTests.status

    def setUp(self):
        SessionTests.setUp(self)
        self.broker = Broker(self.broker.digests, enabled=True,
                             clock=lambda: self.now, developer_public_key=KEY)

    def possession(self, **extra):
        return dict(mac=MAC, board=BOARD, device_token=DEVICE_TOKEN, **extra)

    def login_payload(self, sid, key=KEY):
        return self.possession(session=sid, public_key=key)

    def test_request_returns_unclaimed_approval_only(self):
        row = self.broker.device('request', self.possession(duration=1800))
        self.assertEqual(row['state'], 'approved')
        self.assertIsNone(row['endpoint'])
        self.assertEqual(row['remaining'], 1800)
        sid = row['session']
        self.assertIsNone(self.broker.sessions[sid]['bearer'])
        self.reject(403, self.broker.device, 'login', self.login_payload(sid))
        response = self.claim(sid)
        self.reject(403, self.broker.device, 'login', self.login_payload(sid))
        self.ready(sid, response)
        self.assertTrue(self.broker.device('login', self.login_payload(sid))['allowed'])

    def test_request_default_requires_server_key(self):
        broker = Broker(self.broker.digests, enabled=True)
        self.reject(403, broker.device, 'request', self.possession())
        self.assertEqual(broker.sessions, {})

    def test_request_default_disabled_even_with_key(self):
        broker = Broker(self.broker.digests, developer_public_key=KEY)
        self.reject(404, broker.device, 'request', self.possession())

    def test_request_requires_exact_fingerprint_and_possession(self):
        for fields in [{'mac': OTHER}, {'board': 'Space1'},
                       {'mac': MAC.upper()}, {'device_token': 'x' * 43},
                       {'device_token': None}]:
            data = self.possession()
            data.update(fields)
            with self.assertRaises(Error):
                self.broker.device('request', data)
            self.assertEqual(self.broker.sessions, {})

    def test_request_cannot_supply_key(self):
        self.reject(400, self.broker.device, 'request', self.possession(public_key=KEY))
        self.assertEqual(self.broker.sessions, {})

    def test_request_duplicate_and_duration_limits(self):
        self.reject(400, self.broker.device, 'request', self.possession(duration=1801))
        self.broker.device('request', self.possession())
        self.reject(409, self.broker.device, 'request', self.possession())
        self.assertEqual(len(self.broker.sessions), 1)

    def test_request_cannot_bypass_expired_claim(self):
        sid = self.broker.device('request', self.possession())['session']
        self.now += 30
        self.reject(409, self.claim, sid)

    def test_login_success_never_changes_poll_state(self):
        sid, response = self.start()
        response = self.ready(sid, response)
        before = self.broker.sessions[sid].copy()
        self.now += 3
        for _ in range(3):
            reply = self.broker.device('login', self.login_payload(sid))
            self.assertEqual(reply, {'allowed': True, 'public_key': KEY})
        self.assertEqual(self.broker.sessions[sid], before)
        self.broker.device('poll', self.request(sid, response))

    def test_login_requires_static_proof_not_rotating_bearer(self):
        sid, response = self.start()
        response = self.ready(sid, response)
        data = self.login_payload(sid)
        data['device_token'] = response['token']
        self.reject(401, self.broker.device, 'login', data)
        data = self.login_payload(sid)
        del data['device_token']
        data['token'] = response['token']
        self.reject(401, self.broker.device, 'login', data)

    def test_login_exact_key_only_and_denials_do_not_mutate(self):
        sid, response = self.start()
        self.ready(sid, response)
        before = self.broker.sessions[sid].copy()
        for key in [KEY + '\n', KEY + ' comment', 'restrict ' + KEY,
                    KEY[:-2] + 'AA', '中文', None, [], '']:
            self.reject(403, self.broker.device, 'login', self.login_payload(sid, key))
            self.assertEqual(self.broker.sessions[sid], before)

    def test_login_rejected_after_admin_stop(self):
        sid, response = self.start()
        self.ready(sid, response)
        self.broker.admin('stop', {'session': sid})
        self.reject(403, self.broker.device, 'login', self.login_payload(sid))

    def test_login_rejected_after_expiry_even_if_heartbeat_recent(self):
        sid, response = self.start(duration=9)
        self.ready(sid, response)
        self.now += 9
        self.reject(403, self.broker.device, 'login', self.login_payload(sid))
        self.assertEqual(self.status(sid)['reason'], 'expired')

    def test_login_never_prevents_offline_revocation(self):
        sid, response = self.start()
        self.ready(sid, response)
        for delta in [3, 3, 3]:
            self.now += delta
            self.broker.device('login', self.login_payload(sid))
        self.now += OFFLINE_SECONDS - 9
        self.reject(403, self.broker.device, 'login', self.login_payload(sid))
        self.assertEqual(self.status(sid)['reason'], 'offline')

    def test_owner_key_reusable_across_sessions_requires_cloud_each_time(self):
        sid, response = self.start()
        response = self.ready(sid, response)
        self.broker.device('login', self.login_payload(sid))
        self.broker.device('stopped', self.request(sid, response,
                           listener_closed=True, children_reaped=True))
        self.reject(403, self.broker.device, 'login', self.login_payload(sid))
        next_sid = self.broker.device('request', self.possession())['session']
        next_response = self.claim(next_sid)
        self.ready(next_sid, next_response)
        self.assertEqual(self.broker.device('login', self.login_payload(next_sid)),
                         {'allowed': True, 'public_key': KEY})

    def test_login_restart_and_registry_revocation(self):
        sid, response = self.start()
        self.ready(sid, response)
        fresh = Broker(self.broker.digests, enabled=True, developer_public_key=KEY)
        self.reject(401, fresh.device, 'login', self.login_payload(sid))
        self.broker.digests.clear()
        self.reject(403, self.broker.device, 'login', self.login_payload(sid))


class ReconcileTests(unittest.TestCase):
    reject = SessionTests.reject
    approve = SessionTests.approve
    claim = SessionTests.claim
    start = SessionTests.start
    request = SessionTests.request
    ready = SessionTests.ready
    status = SessionTests.status
    setUp = RequestLoginTests.setUp
    possession = RequestLoginTests.possession

    def cleanup_payload(self, sid):
        return self.possession(session=sid, listener_closed=True, children_reaped=True)

    def test_offline_lost_bearer_reconciles_and_unblocks_next_request(self):
        sid, initial = self.start()
        response = self.ready(sid, initial)
        # The device never receives the rotating poll response.
        old_request = self.request(sid, response)
        self.broker.device('poll', old_request)
        self.now += OFFLINE_SECONDS
        self.reject(401, self.broker.device, 'stopped', self.request(
            sid, response, listener_closed=True, children_reaped=True))
        self.assertEqual(self.status(sid)['reason'], 'offline')
        self.reject(409, self.broker.device, 'request', self.possession())
        row = self.broker.sessions[sid]
        before = (row['seen'], row['expires'], row['seq'])
        reply = self.broker.device('reconcile', self.cleanup_payload(sid))
        self.assertEqual(reply, {'session': sid, 'state': 'ended', 'teardown_confirmed': True})
        self.assertEqual((row['seen'], row['expires'], row['seq']), before)
        self.assertEqual(row['ended'], self.now)
        self.assertEqual(row['reason'], 'device-stopped')
        self.assertIsNone(row['bearer'])
        self.assertTrue(self.status(sid)['teardown_confirmed'])
        self.reject(401, self.broker.device, 'poll', old_request)
        next_row = self.broker.device('request', self.possession())
        self.assertNotEqual(next_row['session'], sid)
        self.assertEqual(next_row['state'], 'approved')
        self.assertIsNone(next_row['endpoint'])

    def test_reconcile_rejects_approved_starting_and_active(self):
        sid = self.approve()['session']
        for state in ('approved', 'starting', 'active'):
            with self.subTest(state=state):
                if state == 'starting':
                    response = self.claim(sid)
                elif state == 'active':
                    self.ready(sid, response)
                before = copy.deepcopy(self.broker.sessions[sid])
                self.assertEqual(before['state'], state)
                self.reject(409, self.broker.device, 'reconcile', self.cleanup_payload(sid))
                self.assertEqual(self.broker.sessions[sid], before)

    def test_reconcile_requires_static_credential_not_bearer(self):
        sid, response = self.start()
        self.broker.admin('stop', {'session': sid})
        before = copy.deepcopy(self.broker.sessions[sid])
        for token in ('x' * 43, response['token'], None, ''):
            self.reject(401, self.broker.device, 'reconcile',
                        dict(self.cleanup_payload(sid), device_token=token))
        payload = self.cleanup_payload(sid)
        del payload['device_token']
        payload['token'] = response['token']
        self.reject(401, self.broker.device, 'reconcile', payload)
        self.assertEqual(self.broker.sessions[sid], before)
        self.broker.digests.clear()
        self.reject(403, self.broker.device, 'reconcile', self.cleanup_payload(sid))
        self.assertEqual(self.broker.sessions[sid], before)

    def test_reconcile_rejects_other_identity_and_missing_session(self):
        sid, _ = self.start()
        self.broker.admin('stop', {'session': sid})
        before = copy.deepcopy(self.broker.sessions[sid])
        self.reject(403, self.broker.device, 'reconcile',
                    dict(self.cleanup_payload(sid), board='wrong'))
        other_token = 'test-other-possession-' + 'y' * 43
        self.broker.digests[OTHER] = hashlib.sha256(other_token.encode()).hexdigest()
        self.reject(401, self.broker.device, 'reconcile', dict(
            self.cleanup_payload(sid), mac=OTHER, board=DEVICES[OTHER], device_token=other_token))
        for session in ('missing', None, []):
            self.reject(401, self.broker.device, 'reconcile',
                        dict(self.cleanup_payload(sid), session=session))
        self.assertEqual(self.broker.sessions[sid], before)

    def test_reconcile_requires_literal_true_for_both_proofs(self):
        sid, _ = self.start()
        self.broker.admin('stop', {'session': sid})
        before = copy.deepcopy(self.broker.sessions[sid])
        for field in ('listener_closed', 'children_reaped'):
            for invalid in (False, None, 1, 'true', []):
                self.reject(409, self.broker.device, 'reconcile',
                            dict(self.cleanup_payload(sid), **{field: invalid}))
            payload = self.cleanup_payload(sid)
            del payload[field]
            self.reject(409, self.broker.device, 'reconcile', payload)
        self.assertEqual(self.broker.sessions[sid], before)

    def test_reconcile_ended_is_idempotent_and_does_not_extend_retention(self):
        sid, _ = self.start()
        self.broker.admin('stop', {'session': sid})
        payload = self.cleanup_payload(sid)
        first = self.broker.device('reconcile', payload)
        before = copy.deepcopy(self.broker.sessions[sid])
        for elapsed in (1, 6, 10, 1799):
            self.now = 100 + elapsed
            self.assertEqual(self.broker.device('reconcile', payload), first)
            self.assertEqual(self.broker.sessions[sid], before)
        self.now = 1900
        self.assertTrue(self.broker.device('reconcile',payload)['retired'])
        self.assertNotIn(sid, self.broker.sessions)

    def test_reconcile_existing_ended_preserves_timestamp_and_stopped_cache(self):
        sid, response = self.start()
        stopped_payload = self.request(sid, response, listener_closed=True, children_reaped=True)
        stopped_reply = self.broker.device('stopped', stopped_payload)
        before = copy.deepcopy(self.broker.sessions[sid])
        self.now += 1
        self.broker.device('reconcile', self.cleanup_payload(sid))
        self.assertEqual(self.broker.sessions[sid], before)
        self.assertEqual(self.broker.device('stopped', stopped_payload), stopped_reply)
        self.reject(409, self.broker.device, 'reconcile',
                    dict(self.cleanup_payload(sid), children_reaped=False))
        self.reject(401, self.broker.device, 'reconcile',
                    dict(self.cleanup_payload(sid), device_token='x' * 43))

    def test_reconcile_clears_old_continue_cache_and_cannot_revive(self):
        sid, initial = self.start()
        payload = self.request(sid, initial)
        lost = self.broker.device('poll', payload)
        self.broker.admin('stop', {'session': sid})
        self.broker.device('reconcile', self.cleanup_payload(sid))
        row = self.broker.sessions[sid]
        self.assertIsNone(row['last_reply'])
        self.assertIsNone(row['bearer'])
        self.reject(401, self.broker.device, 'poll', payload)
        self.reject(401, self.broker.device, 'poll', self.request(sid, lost))
        self.assertEqual(row['state'], 'ended')

    def test_reconcile_old_session_does_not_affect_new_active_session(self):
        sid, _ = self.start()
        self.broker.admin('stop', {'session': sid})
        old_payload = self.cleanup_payload(sid)
        self.broker.device('reconcile', old_payload)
        next_sid, next_response = self.start()
        self.ready(next_sid, next_response)
        before = copy.deepcopy(self.broker.sessions[next_sid])
        self.now += 1
        self.broker.device('reconcile', old_payload)
        self.assertEqual(self.broker.sessions[next_sid], before)
        self.reject(409, self.broker.device, 'reconcile', self.cleanup_payload(next_sid))
        self.assertEqual(self.broker.sessions[next_sid], before)

    def test_reconcile_expired_approval_can_confirm_without_resetting_ended(self):
        sid = self.approve()['session']
        self.now += 30
        self.status(sid)
        row = self.broker.sessions[sid]
        ended = row['ended']
        self.now += 2
        self.broker.device('reconcile', self.cleanup_payload(sid))
        self.assertEqual(row['ended'], ended)
        self.assertEqual(row['reason'], 'device-stopped')
        self.assertEqual((row['seen'], row['expires'], row['seq']), (100, 400, 0))


class AdapterTests(unittest.TestCase):
    def setUp(self):
        self.broker = Broker(enabled=True)
        self.adapter = Adapter(self.broker)
        self.calls = []

    def handler(self, path=ADMIN_PREFIX + 'list', body=b'{}', command='POST'):
        headers = Message()
        headers['Content-Length'] = str(len(body))
        headers['Content-Type'] = 'application/json'
        return SimpleNamespace(path=path, command=command, headers=headers,
            rfile=io.BytesIO(body), require_admin=lambda: self.calls.append('admin'),
            state=SimpleNamespace(shell=SimpleNamespace(
                check_origin=lambda _: self.calls.append('origin'))))

    def test_admin_uses_existing_auth_before_reading(self):
        status, result = self.adapter.route(self.handler())
        self.assertEqual(status, 200)
        self.assertEqual(self.calls, ['admin', 'origin'])
        self.assertEqual(result, {'sessions': []})

    def test_wrong_method(self):
        self.assertEqual(self.adapter.route(self.handler(command='GET'))[0], 405)

    def test_unrelated_route_not_handled(self):
        self.assertIsNone(self.adapter.route(self.handler(path='/api/upload')))

    def test_device_does_not_use_admin_cookie(self):
        result = self.adapter.route(self.handler(path=DEVICE_PREFIX + 'claim'))
        self.assertEqual(result[0], 401)
        self.assertEqual(result[1]['error'], '该功能仅面向开发者开放')
        self.assertEqual(self.calls, [])

    def test_malformed_admin_session_is_json_error(self):
        result = self.adapter.route(self.handler(path=ADMIN_PREFIX + 'status',
                                    body=b'{"session":[]}'))
        self.assertEqual(result[0], 400)

    def test_device_bad_credential_exact_denial(self):
        broker = Broker({MAC: hashlib.sha256(DEVICE_TOKEN.encode()).hexdigest()}, enabled=True)
        approval = broker.admin('approve', dict(mac=MAC, board=BOARD, public_key=KEY))
        adapter = Adapter(broker)
        body = json.dumps(dict(session=approval['session'], mac=MAC, board=BOARD,
                               device_token='x' * 43)).encode()
        result = adapter.route(self.handler(path=DEVICE_PREFIX + 'claim', body=body))
        self.assertEqual(result, (401, {'error': '该功能仅面向开发者开放'}))

    def test_new_device_endpoints_exact_denial(self):
        broker = Broker({MAC: hashlib.sha256(DEVICE_TOKEN.encode()).hexdigest()},
                        enabled=True, developer_public_key=KEY)
        sid = broker.admin('approve', dict(mac=MAC, board=BOARD, public_key=KEY))['session']
        adapter = Adapter(broker)
        for action in ('request', 'login'):
            data = dict(mac=MAC, board=BOARD, device_token='x' * 43,
                        session=sid, public_key=KEY)
            result = adapter.route(self.handler(path=DEVICE_PREFIX + action,
                                                body=json.dumps(data).encode()))
            self.assertEqual(result, (401, {'error': '该功能仅面向开发者开放'}))
        data = dict(mac=MAC, board=BOARD, device_token=DEVICE_TOKEN,
                    session=sid, public_key=KEY)
        result = adapter.route(self.handler(path=DEVICE_PREFIX + 'login',
                                            body=json.dumps(data).encode()))
        self.assertEqual(result, (403, {'error': '该功能仅面向开发者开放'}))
        self.assertEqual(self.calls, [])

    def test_reconcile_http_success_and_denial_statuses_are_distinct(self):
        broker = Broker({MAC: hashlib.sha256(DEVICE_TOKEN.encode()).hexdigest()},
                        enabled=True, clock=lambda: 100)
        sid = broker.admin('approve', dict(mac=MAC, board=BOARD, public_key=KEY))['session']
        broker.device('claim', dict(mac=MAC, board=BOARD, session=sid,
                                   device_token=DEVICE_TOKEN))
        broker.admin('stop', {'session': sid})
        adapter = Adapter(broker)
        valid = dict(session=sid, mac=MAC, board=BOARD, device_token=DEVICE_TOKEN,
                     listener_closed=True, children_reaped=True)
        for fields, expected in (({'device_token': 'x' * 43}, 401),
                                 ({'board': 'wrong'}, 403),
                                 ({'children_reaped': False}, 409), ({}, 200), ({}, 200)):
            code, result = adapter.route(self.handler(path=DEVICE_PREFIX + 'reconcile',
                body=json.dumps(dict(valid, **fields)).encode()))
            self.assertEqual(code, expected)
            if code == 200:
                self.assertEqual(result, {'session': sid, 'state': 'ended',
                                          'teardown_confirmed': True})
            else:
                self.assertNotIn('teardown_confirmed', result)
                self.assertIn('error', result)
        self.assertEqual(self.calls, [])

    def test_reject_duplicate_lengths_and_chunked(self):
        handler = self.handler()
        handler.headers['Content-Length'] = '2'
        self.assertEqual(self.adapter.route(handler)[0], 400)
        handler = self.handler()
        handler.headers['Transfer-Encoding'] = 'chunked'
        self.assertEqual(self.adapter.route(handler)[0], 400)

    def test_admin_denial_propagates_without_mutation(self):
        handler = self.handler()
        def deny():
            raise PermissionError
        handler.require_admin = deny
        with self.assertRaises(PermissionError):
            self.adapter.route(handler)
        self.assertEqual(self.calls, [])
        self.assertEqual(self.broker.sessions, {})


class CertificateTests(unittest.TestCase):
    reject = SessionTests.reject
    approve = SessionTests.approve
    claim = SessionTests.claim
    start = SessionTests.start
    request = SessionTests.request
    ready = SessionTests.ready
    status = SessionTests.status

    def setUp(self):
        self.now = 100.0
        self.issued = []
        def issue(**kwargs):
            self.issued.append(kwargs)
            return 'ssh-ed25519-cert-v01@openssh.com TEST_ONLY'
        self.broker = Broker({MAC: hashlib.sha256(DEVICE_TOKEN.encode()).hexdigest()},
            enabled=True, clock=lambda: self.now, developer_public_key=KEY,
            login_ca_public=KEY, certificate_issuer=issue)

    def certificate(self, sid, key=KEY):
        return self.broker.admin('certificate', dict(session=sid, public_key=key))

    def test_request_claim_contract_and_ready_required(self):
        approval = self.broker.device('request', dict(mac=MAC, board=BOARD,
                                                     device_token=DEVICE_TOKEN))
        sid = approval['session']
        self.assertEqual(approval['login_ca_public'], KEY)
        self.assertTrue(approval['manual_session'])
        self.assertEqual(approval['remaining'], 0)
        self.reject(403, self.certificate, sid)
        claim = self.claim(sid)
        self.assertEqual((claim['public_key'], claim['login_ca_public']), (KEY, KEY))
        self.assertTrue(claim['manual_session'])
        self.assertEqual(claim['remaining'], 1800)
        self.reject(403, self.certificate, sid)
        self.ready(sid, claim)
        reply = self.certificate(sid)
        self.assertEqual(reply, dict(certificate='ssh-ed25519-cert-v01@openssh.com TEST_ONLY',
                                    session=sid, expires_in=60))
        self.assertEqual(self.issued, [dict(public_key=KEY, principal='psdebug-' + sid,
                                           identifier='psdebug-' + sid, ttl=60)])

    def test_manual_local_teardown_reconcile_and_reopen(self):
        for phase in ('starting','active'):
            with self.subTest(phase=phase):
                self.setUp()
                sid, claim = self.start()
                if phase == 'active':
                    self.ready(sid, claim)
                self.now += 100000
                payload=dict(session=sid,mac=MAC,board=BOARD,device_token=DEVICE_TOKEN,
                    listener_closed=True,children_reaped=True)
                self.reject(409,self.broker.device,'reconcile',dict(payload,children_reaped=False))
                self.reject(401,self.broker.device,'reconcile',dict(payload,device_token='x'*43))
                result=self.broker.device('reconcile',payload)
                self.assertTrue(result['teardown_confirmed'])
                self.reject(403,self.certificate,sid)
                new=self.broker.device('request',dict(mac=MAC,board=BOARD,device_token=DEVICE_TOKEN))
                self.assertNotEqual(new['session'],sid)
                self.assertEqual(self.status(new['session'])['state'],'approved')
                self.broker.device('reconcile',payload)
                self.assertEqual(self.status(new['session'])['state'],'approved')

    def test_manual_session_survives_without_any_heartbeat_or_expiry(self):
        sid, claim = self.start()
        ready = self.ready(sid, claim)
        original = copy.deepcopy(self.broker.sessions[sid])
        self.now += 100000
        self.assertEqual(self.status(sid)['state'], 'active')
        self.assertEqual(self.status(sid)['remaining'], 0)
        self.certificate(sid)
        original['last_reply'] = None  # retry cache expires; authorization does not
        self.assertEqual(self.broker.sessions[sid], original)
        # Optional legacy login does not require a heartbeat in CA mode either.
        self.assertTrue(self.broker.device('login', dict(mac=MAC, board=BOARD,
            device_token=DEVICE_TOKEN, session=sid, public_key=KEY))['allowed'])
        self.broker.admin('stop', {'session': sid})
        self.reject(403, self.certificate, sid)
        self.broker.device('stopped', self.request(sid, ready,
            listener_closed=True, children_reaped=True))
        self.reject(403, self.certificate, sid)
        self.assertEqual(len(self.issued), 1)

    def test_starting_manual_session_waits_without_heartbeat(self):
        sid, claim = self.start()
        self.now += 100000
        self.assertEqual(self.status(sid)['state'], 'starting')
        self.reject(403, self.certificate, sid)
        self.ready(sid, claim)
        self.certificate(sid)

    def test_expired_unclaimed_approval_and_restart_cannot_sign(self):
        sid = self.approve()['session']
        self.now += 30
        self.reject(403, self.certificate, sid)
        self.reject(409, self.claim, sid)
        fresh = Broker(enabled=True, login_ca_public=KEY,
                       certificate_issuer=lambda **_: 'unused')
        self.reject(404, fresh.admin, 'certificate', dict(session=sid, public_key=KEY))
        self.assertEqual(self.issued, [])

    def test_only_exact_owner_key_no_options_comments_or_alternate_key(self):
        sid, claim = self.start()
        self.ready(sid, claim)
        for key in (None, [], KEY + '\n', KEY + ' comment', 'restrict ' + KEY,
                    KEY.replace('AAAAC3', 'AAAAD3', 1), '\u4e2d'):
            self.reject(403, self.certificate, sid, key)
        self.assertEqual(self.issued, [])

    def test_local_start_failed_before_claim_can_reconcile_and_retry(self):
        sid = self.approve()['session']
        row = self.broker.sessions[sid]
        self.assertEqual(row['state'], 'approved')
        payload = dict(session=sid, mac=MAC, board=BOARD, device_token=DEVICE_TOKEN,
                       listener_closed=True, children_reaped=True)
        self.reject(401, self.broker.device, 'reconcile', dict(payload, device_token='Z'*43))
        self.reject(409, self.broker.device, 'reconcile', dict(payload, listener_closed=False))
        self.assertEqual(self.broker.sessions[sid]['state'], 'approved')
        result = self.broker.device('reconcile', payload)
        self.assertTrue(result['teardown_confirmed'])
        self.assertEqual(self.broker.sessions[sid]['state'], 'ended')
        self.reject(409, self.claim, sid)
        new_sid = self.approve()['session']
        self.assertNotEqual(sid, new_sid)
        self.assertEqual(self.broker.sessions[new_sid]['state'], 'approved')

    def test_callback_failure_is_sanitized(self):
        sid, claim = self.start()
        self.ready(sid, claim)
        def fail(**_):
            raise RuntimeError('PRIVATE_MUST_NOT_LEAK')
        self.broker.certificate_issuer = fail
        with self.assertRaises(Error) as result:
            self.certificate(sid)
        self.assertEqual((result.exception.code, str(result.exception)),
                         (503, 'certificate unavailable'))

    def test_no_device_certificate_action_or_signing_without_ca(self):
        sid, claim = self.start()
        ready = self.ready(sid, claim)
        self.reject(404, self.broker.device, 'certificate', self.request(sid, ready))
        plain = Broker(enabled=True)
        plain.sessions = copy.deepcopy(self.broker.sessions)
        self.reject(503, plain.admin, 'certificate', dict(session=sid, public_key=KEY))
        self.assertEqual(self.issued, [])

    def test_certificate_adapter_retains_admin_and_origin_checks(self):
        sid, claim = self.start()
        self.ready(sid, claim)
        helper = AdapterTests()
        helper.setUp()
        adapter = Adapter(self.broker)
        body = json.dumps(dict(session=sid, public_key=KEY)).encode()
        handler = helper.handler(path=ADMIN_PREFIX + 'certificate', body=body)
        self.assertEqual(adapter.route(handler)[0], 200)
        self.assertEqual(helper.calls, ['admin', 'origin'])
        for field in ('require_admin', 'check_origin'):
            handler = helper.handler(path=ADMIN_PREFIX + 'certificate', body=body)
            def denied(*_):
                raise PermissionError
            if field == 'require_admin':
                handler.require_admin = denied
            else:
                handler.state.shell.check_origin = denied
            with self.assertRaises(PermissionError):
                adapter.route(handler)
        self.assertEqual(len(self.issued), 1)


if __name__ == '__main__':
    unittest.main()
