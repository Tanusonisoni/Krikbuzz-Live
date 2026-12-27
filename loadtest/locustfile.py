"""WebSocket fan-out and replay measurement for the demo match.

Usage and required environment variables are documented in README.md. One
Locust user (id 1) drives admin simulation requests; all users are WebSocket
spectators and count toward the requested 50-client fan-out.
"""

import json
import os
import threading
import time
from urllib.parse import urlparse

import websocket
from gevent import sleep as gevent_sleep, spawn as gevent_spawn
from locust import HttpUser, between, events, task


LOCK = threading.Lock()
NEXT_ID = 0
CONNECTED = set()
SEEN = {}
TARGETS = {}
LATENCIES_MS = []
DUPLICATES = 0
REPLAY_TRIALS = 0
REPLAY_SUCCESSES = 0
REPLAY_MISSING = 0
LIVE_MISSING = 0
TARGET_COUNT = 50
PEAK_CONNECTED = 0


def percentile(samples, value):
    if not samples:
        return None
    ordered = sorted(samples)
    index = round((len(ordered) - 1) * value)
    return round(ordered[index], 2)


class MatchFan(HttpUser):
    wait_time = between(0.01, 0.05)

    def on_start(self):
        global NEXT_ID, REPLAY_TRIALS, REPLAY_SUCCESSES, REPLAY_MISSING, PEAK_CONNECTED
        with LOCK:
            NEXT_ID += 1
            self.client_id = NEXT_ID
            self.is_driver = self.client_id == 1
        self.seen = {}
        self.last_seq = 0
        try:
            match_response = self.client.get('/matches', name='GET /matches')
            match_response.raise_for_status()
            demo = next(match for match in match_response.json() if match['matchId'] == 'demo')
            self.last_seq = demo['lastSeq']
            since = max(0, self.last_seq - 5)
            history_response = self.client.get('/matches/demo/balls', params={'since': since}, name='GET replay fixture')
            history_response.raise_for_status()
            expected = {ball['seq'] for ball in history_response.json()['balls'] if ball['seq'] <= self.last_seq}
            parsed = urlparse(self.host)
            scheme = 'wss' if parsed.scheme == 'https' else 'ws'
            origin = os.getenv('LOCUST_ORIGIN', 'http://localhost:5173')
            self.ws = websocket.create_connection(
                f'{scheme}://{parsed.netloc}/ws/matches/demo?since={since}',
                timeout=1,
                origin=origin,
                enable_multithread=True,
            )
            deadline = time.monotonic() + 5
            replayed = set()
            while expected - replayed and time.monotonic() < deadline:
                event = self._receive()
                if event and event.get('type') == 'ball' and event.get('seq') in expected:
                    replayed.add(event['seq'])
            if expected:
                with LOCK:
                    REPLAY_TRIALS += 1
                    missing = expected - replayed
                    REPLAY_MISSING += len(missing)
                    if not missing:
                        REPLAY_SUCCESSES += 1
            with LOCK:
                CONNECTED.add(self.client_id)
                PEAK_CONNECTED = max(PEAK_CONNECTED, len(CONNECTED))
            self.listener = gevent_spawn(self._listen_loop)
        except Exception as error:
            self.environment.events.request.fire(
                request_type='WEBSOCKET', name='connect/replay demo', response_time=0,
                response_length=0, exception=error, context={},
            )
            self.ws = None

    def _receive(self):
        global DUPLICATES
        if not self.ws:
            return None
        try:
            raw = self.ws.recv()
            if not raw:
                return None
            event = json.loads(raw)
        except websocket.WebSocketTimeoutException:
            return None
        except Exception:
            return None
        if event.get('type') == 'ball' and isinstance(event.get('seq'), int):
            seq = event['seq']
            received = time.monotonic()
            if seq in self.seen:
                with LOCK:
                    DUPLICATES += 1
            self.seen[seq] = received
            self.last_seq = max(self.last_seq, seq)
            with LOCK:
                SEEN[(self.client_id, seq)] = received
                if seq in TARGETS and self.client_id in TARGETS[seq]['expected']:
                    LATENCIES_MS.append((received - TARGETS[seq]['started']) * 1000)
        return event

    def _listen_loop(self):
        while self.ws and self.ws.connected:
            self._receive()

    @task
    def listen_and_drive(self):
        global LIVE_MISSING
        if not self.ws:
            self.wait()
            return
        if self.is_driver:
            expected_users = int(os.getenv('LOCUST_USERS', '50'))
            ready_deadline = time.monotonic() + 20
            while time.monotonic() < ready_deadline:
                with LOCK:
                    ready = len(CONNECTED)
                if ready >= expected_users:
                    break
                gevent_sleep(0.05)
            if self.environment.runner.user_count >= expected_users:
                admin_token = getattr(self, 'admin_token', None) or os.getenv('ADMIN_TOKEN')
                if not admin_token and os.getenv('ADMIN_EMAIL') and os.getenv('ADMIN_PASSWORD'):
                    login = self.client.post('/auth/login', json={
                        'email': os.environ['ADMIN_EMAIL'], 'password': os.environ['ADMIN_PASSWORD'],
                    }, name='admin login')
                    if login.ok:
                        admin_token = login.json()['token']
                        self.admin_token = admin_token
                if admin_token:
                    started = time.monotonic()
                    with self.client.post(
                        '/matches/demo/simulate',
                        headers={'Authorization': f'Bearer {admin_token}'},
                        name='trigger measured delivery',
                        catch_response=True,
                    ) as response:
                        if response.ok:
                            seq = response.json()['ball']['seq']
                            with LOCK:
                                TARGETS[seq] = {'started': started, 'expected': set(CONNECTED), 'checked': False}
                                for client_id in CONNECTED:
                                    received = SEEN.get((client_id, seq))
                                    if received is not None:
                                        LATENCIES_MS.append((received - started) * 1000)
                        else:
                            response.failure(f'simulation request returned {response.status_code}')
                    gevent_sleep(2.1)
                    with LOCK:
                        for seq, target in TARGETS.items():
                            if not target['checked'] and time.monotonic() - target['started'] >= 2:
                                received_clients = {client_id for client_id in target['expected'] if (client_id, seq) in SEEN}
                                LIVE_MISSING += len(target['expected'] - received_clients)
                                target['checked'] = True
        else:
            self.wait()

    def on_stop(self):
        with LOCK:
            CONNECTED.discard(getattr(self, 'client_id', -1))
        listener = getattr(self, 'listener', None)
        if listener:
            listener.kill(block=False)
        if getattr(self, 'ws', None):
            try:
                self.ws.close()
            except Exception:
                pass


@events.test_start.add_listener
def configure_target(environment, **_kwargs):
    global TARGET_COUNT
    TARGET_COUNT = int(os.getenv('LOCUST_USERS', '50'))


@events.test_stop.add_listener
def report_measurements(environment, **_kwargs):
    with LOCK:
        report = {
            'peak_connected_websocket_clients': PEAK_CONNECTED,
            'delivery_latency_ms': {
                'samples': len(LATENCIES_MS), 'p50': percentile(LATENCIES_MS, 0.50),
                'p95': percentile(LATENCIES_MS, 0.95), 'max': round(max(LATENCIES_MS), 2) if LATENCIES_MS else None,
            },
            'missing_messages': REPLAY_MISSING + LIVE_MISSING,
            'duplicate_messages': DUPLICATES,
            'replay_success': {'successful_clients': REPLAY_SUCCESSES, 'trials': REPLAY_TRIALS,
                               'ratio': round(REPLAY_SUCCESSES / REPLAY_TRIALS, 4) if REPLAY_TRIALS else None},
            'live_delivery_missing': LIVE_MISSING,
            'replay_missing': REPLAY_MISSING,
            'target_clients': TARGET_COUNT,
        }
    print('KRIKBUZZ_LOAD_RESULT ' + json.dumps(report, sort_keys=True))
