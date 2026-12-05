# Static file server for local development: `npm run serve` (port 8002, or the first argument).
#
# python3 -m http.server listens with a backlog of 5 connections. The page loads some 40 ES modules at once, and
# when the machine is busy (the test suite running beside a page check) the server falls behind, the queue
# overflows and the browser gets connection resets: modules fail to load and the app never starts. A burst test
# (60 requests at once, 300 times) reset about a third of them with a backlog of 5 and none with 128.
#
# It also takes one kind of write, for the app's target editor (src/ui/targets.js): PUT targets/<id>.json stores a
# target and rewrites targets/index.json; and the same in localdata/targets/, where the targets of the data sets
# in localdata/ are kept (ignored by git with them). The server listens on every interface, so the write is
# refused unless it comes from this machine, from a page this server served (the Origin header), names a file in
# one of those two directories and carries a small JSON object whose id is the file's name. Nothing else is ever
# written.
import functools
import http.server
import json
import os
import re
import socket
import sys

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8002
BACKLOG = 128  # connections waiting to be accepted
# the two directories of targets: the bundled data sets' and the local ones'
TARGET_PATH = re.compile(r'^/(targets|localdata/targets)/([a-z0-9][a-z0-9-]*)\.json$')
TARGET_INDEX = 'index.json'  # in each: the ids with a target, for the app
MAX_TARGET = 64 * 1024  # bytes
LOOPBACK = {'::1', '127.0.0.1', '::ffff:127.0.0.1'}
LOCAL_NAMES = {'localhost', '127.0.0.1', '[::1]'}


class Server(http.server.ThreadingHTTPServer):
    # IPv6 with IPV6_V6ONLY off takes IPv4 too, as python3 -m http.server does, so both localhost (::1)
    # and 127.0.0.1 reach it
    address_family = socket.AF_INET6
    request_queue_size = BACKLOG

    def server_bind(self):
        self.socket.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
        super().server_bind()


def write_target_index(directory):
    ids = sorted(name[:-5] for name in os.listdir(directory)
                 if name.endswith('.json') and name != TARGET_INDEX)
    with open(os.path.join(directory, TARGET_INDEX), 'w', encoding='utf-8') as f:
        f.write(json.dumps(ids, indent=4) + '\n')


class Handler(http.server.SimpleHTTPRequestHandler):
    def do_PUT(self):
        match = TARGET_PATH.match(self.path)
        if not match or match.group(2) + '.json' == TARGET_INDEX:
            return self.send_error(403, 'only targets/<id>.json and localdata/targets/<id>.json can be written')
        directory, name = match.group(1), match.group(2)
        origins = {f'http://{name}:{PORT}' for name in LOCAL_NAMES}
        if self.client_address[0] not in LOOPBACK or self.headers.get('Origin') not in origins:
            return self.send_error(403, 'writes are taken only from this page on this machine')
        try:
            length = int(self.headers.get('Content-Length', ''))
        except ValueError:
            return self.send_error(411)
        if length > MAX_TARGET:
            return self.send_error(413)
        body = self.rfile.read(length)
        try:
            target = json.loads(body)
        except ValueError:
            return self.send_error(400, 'not JSON')
        if (not isinstance(target, dict) or target.get('id') != name
                or not isinstance(target.get('features'), list)):
            return self.send_error(400, 'not a target with this id')
        os.makedirs(directory, exist_ok=True)
        with open(os.path.join(directory, name + '.json'), 'wb') as f:
            f.write(body)
        write_target_index(directory)
        self.send_response(204)
        self.end_headers()


handler = functools.partial(Handler, directory='.')
with Server(('::', PORT), handler) as server:
    print(f'Serving on http://localhost:{PORT}/')
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
