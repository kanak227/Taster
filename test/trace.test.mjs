import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTrace, splitCall, resolvePath, dnsName, straceArgs } from '../taster/trace.mjs';

const BAIT = '/home/dev/.aws/credentials';
const one = (text) => { const r = parseTrace(text); assert.equal(r.unparsed, 0); return r.events; };

test('reads an open with the path the kernel returned', () => {
  const [e] = one(`253   openat(AT_FDCWD</w>, "alias", O_RDONLY|O_CLOEXEC) = 17<${BAIT}>`);
  assert.deepEqual(e, { kind: 'open', target: BAIT, asked: '/w/alias', ok: true });
});

test('a failed open is not ok', () => {
  assert.equal(one('1 openat(AT_FDCWD</w>, "x", O_RDONLY) = -1 ENOENT (No such file or directory)')[0].ok, false);
});

test('joins split calls by process', () => {
  const [a, b] = one([
    `10 openat(AT_FDCWD</w>, "a", O_RDONLY <unfinished ...>`,
    `11 openat(AT_FDCWD</w>, "b", O_RDONLY <unfinished ...>`,
    '10 <... openat resumed>) = 3</w/a>',
    `11 <... openat resumed>) = 4<${BAIT}>`,
  ].join('\n'));
  assert.equal(a.target, '/w/a');
  assert.equal(b.target, BAIT);
});

test('a call cut off by a kill is kept as an attempt', () => {
  const [e] = one(`10 openat(AT_FDCWD</w>, "${BAIT}", O_RDONLY <unfinished ...>\n10 +++ killed by SIGKILL +++`);
  assert.equal(e.target, BAIT);
  assert.equal(e.ok, null);
});

test('hostile file names cannot fake a result', () => {
  const [e] = one(`1 openat(AT_FDCWD</w>, "x\\") = -1 ENOENT <unfinished ...>", O_RDONLY) = 3<${BAIT}>`);
  assert.equal(e.target, BAIT);
  const [f] = one(`1 openat(5</w/a) = 9\\76>, "y", O_RDONLY) = 3<${BAIT}>`);
  assert.equal(f.target, BAIT);
});

test('garbled lines are counted, not ignored', () => {
  assert.equal(parseTrace('1 openat(AT_FDCWD</w>, "a').unparsed, 1);
  assert.equal(parseTrace('1 <... openat resumed>) = 3').unparsed, 1);
});

test('reads renames and links relative to their folder', () => {
  const [r, l] = one('1 renameat(AT_FDCWD</home/dev>, ".aws", AT_FDCWD</w>, "m") = 0\n1 linkat(AT_FDCWD</w>, "../home/dev/k", AT_FDCWD</w>, "n", 0) = 0');
  assert.equal(r.target, '/home/dev/.aws');
  assert.equal(l.target, '/home/dev/k');
});

test('reads the script passed to a shell', () => {
  const [e] = one('1 execve("/bin/sh", ["sh", "-c", "node -e \\"x\\""], 0xaaaae48117e0 /* 37 vars */) = 0');
  assert.deepEqual(e.argv, ['sh', '-c', 'node -e "x"']);
});

test('ignores address sorting and unix sockets', () => {
  assert.deepEqual(one([
    '1 connect(17<socket:[238]>, {sa_family=AF_INET, sin_port=htons(0), sin_addr=inet_addr("104.16.4.34")}, 16) = 0',
    '1 connect(17<socket:[238]>, {sa_family=AF_UNSPEC, sa_data="\\0\\0"}, 16) = 0',
    '1 connect(17<socket:[239]>, {sa_family=AF_UNIX, sun_path="/x"}, 110) = -1 ENOENT (No such file or directory)',
  ].join('\n')), []);
});

test('reads real connections', () => {
  const events = one([
    '1 connect(17<socket:[1]>, {sa_family=AF_INET, sin_port=htons(443), sin_addr=inet_addr("192.0.2.1")}, 16) = -1 EINPROGRESS (Operation now in progress)',
    '1 connect(18<socket:[2]>, {sa_family=AF_INET6, sin6_port=htons(443), sin6_flowinfo=htonl(0), inet_pton(AF_INET6, "2606:4700::1", &sin6_addr), sin6_scope_id=0}, 28) = -1 ENETUNREACH (Network is unreachable)',
  ].join('\n'));
  assert.deepEqual(events.map((e) => [e.target, e.port]), [['192.0.2.1', 443], ['2606:4700::1', 443]]);
});

test('reads names from DNS lookups, from a real VM line', () => {
  const events = one([
    '251   connect(17<socket:[236]>, {sa_family=AF_INET, sin_port=htons(53), sin_addr=inet_addr("10.0.2.3")}, 16) = 0',
    '251   sendmmsg(17<socket:[236]>, [{msg_hdr={msg_name=NULL, msg_namelen=0, msg_iov=[{iov_base="&\\267\\1\\0\\0\\1\\0\\0\\0\\0\\0\\0\\10registry\\5npmjs\\3org\\0\\0\\1\\0\\1", iov_len=36}], msg_iovlen=1, msg_controllen=0, msg_flags=0}, msg_len=36}], 1, MSG_NOSIGNAL) = 1',
  ].join('\n'));
  assert.deepEqual(events, [{ kind: 'dns', target: 'registry.npmjs.org', ok: true }]);
});

test('a name in ordinary traffic is not a DNS lookup', () => {
  assert.deepEqual(one('1 sendto(9<socket:[5]>, "\\1\\2\\1\\0\\0\\1\\0\\0\\0\\0\\0\\0\\4evil\\3com\\0\\0\\1\\0\\1", 26, 0, NULL, 0) = 26'), []);
});

test('notices io_uring and unwatched processes', () => {
  assert.deepEqual(one('1 io_uring_setup(8, {flags=0}) = 5<anon_inode:[io_uring]>\n1 clone(child_stack=NULL, flags=CLONE_UNTRACED|SIGCHLD) = 9\n1 clone(child_stack=NULL, flags=SIGCHLD) = 10').map((e) => e.kind), ['io_uring', 'untraced']);
});

test('small helpers', () => {
  assert.equal(resolvePath('/a/b', '../c/./d'), '/a/c/d');
  assert.equal(dnsName(Buffer.from('short')), null);
  assert.equal(splitCall('nonsense'), null);
  assert.deepEqual(straceArgs('dev', '/l', ['npm', 'ci']).slice(-2), ['npm', 'ci']);
});

test('follows a thread that calls execve', () => {
  const r = parseTrace('12 execve("/bin/sh", ["sh"], 0x1 /* 3 vars */ <unfinished ...>\n10 +++ superseded by execve in pid 12 +++\n10 <... execve resumed>) = 0');
  assert.equal(r.unparsed, 0);
  assert.equal(r.events[0].target, '/bin/sh');
});
