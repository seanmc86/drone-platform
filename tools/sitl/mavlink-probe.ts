/**
 * Week 1 SITL spike: listen for raw MAVLink on UDP and summarise what arrives.
 * No MAVLink library on purpose (that choice is the week 3 spike); this only proves the pipe works.
 *
 * Usage: node tools/sitl/mavlink-probe.ts [port=14550] [seconds=10]
 */
import { createSocket } from 'node:dgram';

const port = Number(process.argv[2] ?? 14550);
const seconds = Number(process.argv[3] ?? 10);

const NAMES: Record<number, string> = {
  0: 'HEARTBEAT',
  1: 'SYS_STATUS',
  2: 'SYSTEM_TIME',
  4: 'PING',
  8: 'LINK_NODE_STATUS',
  24: 'GPS_RAW_INT',
  29: 'SCALED_PRESSURE',
  30: 'ATTITUDE',
  31: 'ATTITUDE_QUATERNION',
  32: 'LOCAL_POSITION_NED',
  33: 'GLOBAL_POSITION_INT',
  36: 'SERVO_OUTPUT_RAW',
  42: 'MISSION_CURRENT',
  74: 'VFR_HUD',
  83: 'ATTITUDE_TARGET',
  85: 'POSITION_TARGET_LOCAL_NED',
  132: 'DISTANCE_SENSOR',
  141: 'ALTITUDE',
  147: 'BATTERY_STATUS',
  230: 'ESTIMATOR_STATUS',
  241: 'VIBRATION',
  242: 'HOME_POSITION',
  245: 'EXTENDED_SYS_STATE',
  253: 'STATUSTEXT',
};

// CRC_EXTRA seeds for the messages we validate (from the MAVLink common.xml definitions).
const CRC_EXTRA: Record<number, number> = { 0: 50, 1: 124, 30: 39, 33: 104, 74: 20, 147: 154 };

function x25(bytes: Uint8Array, seed = 0xffff): number {
  let crc = seed;
  for (const b of bytes) {
    let tmp = b ^ (crc & 0xff);
    tmp = (tmp ^ (tmp << 4)) & 0xff;
    crc = ((crc >> 8) ^ (tmp << 8) ^ (tmp << 3) ^ (tmp >> 4)) & 0xffff;
  }
  return crc;
}

interface Frame {
  version: 1 | 2;
  sysid: number;
  msgid: number;
  payload: Buffer;
  crcOk: boolean | null; // null when we don't know the CRC_EXTRA for this message
}

/** Parse every MAVLink v1/v2 frame in a UDP datagram. */
function parseFrames(buf: Buffer): Frame[] {
  const frames: Frame[] = [];
  let i = 0;
  while (i < buf.length) {
    const stx = buf[i];
    if (stx === 0xfd && i + 10 <= buf.length) {
      const len = buf.readUInt8(i + 1);
      const incompat = buf.readUInt8(i + 2);
      const total = 10 + len + 2 + (incompat & 0x01 ? 13 : 0);
      if (i + total > buf.length) break;
      const msgid = buf.readUIntLE(i + 7, 3);
      frames.push(finish(2, buf, i, 10, len, msgid, buf.readUInt8(i + 5)));
      i += total;
    } else if (stx === 0xfe && i + 6 <= buf.length) {
      const len = buf.readUInt8(i + 1);
      if (i + 8 + len > buf.length) break;
      frames.push(finish(1, buf, i, 6, len, buf.readUInt8(i + 5), buf.readUInt8(i + 3)));
      i += 8 + len;
    } else {
      i += 1;
    }
  }
  return frames;
}

function finish(
  version: 1 | 2,
  buf: Buffer,
  start: number,
  headerLen: number,
  len: number,
  msgid: number,
  sysid: number,
): Frame {
  const payload = buf.subarray(start + headerLen, start + headerLen + len);
  const extra = CRC_EXTRA[msgid];
  let crcOk: boolean | null = null;
  if (extra !== undefined) {
    const crc = x25(Uint8Array.of(extra), x25(buf.subarray(start + 1, start + headerLen + len)));
    crcOk = crc === buf.readUInt16LE(start + headerLen + len);
  }
  return { version, sysid, msgid, payload, crcOk };
}

/** MAVLink 2 trims trailing zero bytes, so pad back to the full length before reading fields. */
function padded(payload: Buffer, size: number): Buffer {
  return payload.length >= size
    ? payload
    : Buffer.concat([payload, Buffer.alloc(size - payload.length)]);
}

const counts = new Map<number, number>();
let datagrams = 0;
let badCrc = 0;
let lastPosition = '';
let lastBattery = '';
const versions = new Set<number>();

const socket = createSocket('udp4');

socket.on('message', (msg) => {
  datagrams += 1;
  for (const f of parseFrames(msg)) {
    counts.set(f.msgid, (counts.get(f.msgid) ?? 0) + 1);
    versions.add(f.version);
    if (f.crcOk === false) badCrc += 1;
    if (f.msgid === 33) {
      const p = padded(f.payload, 28);
      lastPosition =
        `lat=${(p.readInt32LE(4) / 1e7).toFixed(6)} lon=${(p.readInt32LE(8) / 1e7).toFixed(6)} ` +
        `altMSL=${(p.readInt32LE(12) / 1000).toFixed(1)}m relAlt=${(p.readInt32LE(16) / 1000).toFixed(1)}m`;
    }
    if (f.msgid === 1) {
      const p = padded(f.payload, 31);
      lastBattery = `voltage=${(p.readUInt16LE(14) / 1000).toFixed(2)}V remaining=${p.readInt8(30)}%`;
    }
  }
});

socket.bind(port, () => {
  console.log(`Listening for MAVLink on udp/${port} for ${seconds}s...`);
});

setTimeout(() => {
  socket.close();
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  console.log(
    `\n${datagrams} datagrams, ${total} frames (${(total / seconds).toFixed(0)}/s), MAVLink v${[...versions].join('/v')}, bad CRC: ${badCrc}`,
  );
  for (const [id, n] of [...counts.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(
      `  ${String(id).padStart(4)} ${(NAMES[id] ?? '?').padEnd(22)} ${(n / seconds).toFixed(1)}/s`,
    );
  }
  if (lastPosition) console.log(`\nLast GLOBAL_POSITION_INT: ${lastPosition}`);
  if (lastBattery) console.log(`Last SYS_STATUS: ${lastBattery}`);
  process.exitCode = total > 0 ? 0 : 1;
}, seconds * 1000);
