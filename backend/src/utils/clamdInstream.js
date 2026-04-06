const net = require('net');

const CHUNK_SIZE = 64 * 1024;

/**
 * Stream a buffer to clamd via INSTREAM (TCP). Uses persistent daemon — no per-file DB reload.
 * Protocol: zINSTREAM\\0 then repeated [uint32_be length][bytes], terminated by length 0.
 */
function clamdInstreamScanBuffer(buffer, timeoutMs = 180000) {
  const host = process.env.CLAMAV_HOST || '127.0.0.1';
  const port = parseInt(process.env.CLAMAV_PORT || '3310', 10);

  return new Promise((resolve, reject) => {
    const socket = new net.Socket();
    let responseBuffer = '';
    let settled = false;

    const finish = (fn) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket.destroy();
      } catch (_) {}
      fn();
    };

    const timer = setTimeout(() => {
      finish(() => reject(new Error('ClamAV scan timed out')));
    }, timeoutMs);

    socket.setNoDelay(true);

    socket.on('data', (chunk) => {
      responseBuffer += chunk.toString('utf8');
    });

    socket.on('error', (err) => {
      finish(() => reject(err));
    });

    socket.on('close', () => {
      finish(() => {
        const text = responseBuffer.trim();
        if (/FOUND/i.test(text)) {
          const m = text.match(/:\s*(.+?)\s+FOUND/i);
          const threat = (m && m[1] && m[1].trim()) || 'Malware';
          resolve({ clean: false, threat });
          return;
        }
        if (/\bOK\b/i.test(text) && !/ERROR/i.test(text)) {
          resolve({ clean: true });
          return;
        }
        if (/SIZE LIMIT EXCEEDED/i.test(text)) {
          resolve({ clean: false, threat: 'STREAM_SIZE_LIMIT' });
          return;
        }
        if (!text) {
          resolve({ clean: false, threat: 'CLAMD_EMPTY_RESPONSE' });
          return;
        }
        resolve({ clean: false, threat: text.slice(0, 240) });
      });
    });

    socket.connect(port, host, () => {
      socket.write(Buffer.from('zINSTREAM\0'), (wErr) => {
        if (wErr) {
          finish(() => reject(wErr));
          return;
        }
        let offset = 0;

        const writeSlice = () => {
          if (offset >= buffer.length) {
            const zero = Buffer.alloc(4);
            zero.writeUInt32BE(0, 0);
            socket.write(zero);
            return;
          }
          const len = Math.min(CHUNK_SIZE, buffer.length - offset);
          const header = Buffer.alloc(4);
          header.writeUInt32BE(len, 0);
          socket.write(header);
          const slice = buffer.subarray(offset, offset + len);
          offset += len;
          socket.write(slice, (err) => {
            if (err) finish(() => reject(err));
            else writeSlice();
          });
        };

        writeSlice();
      });
    });
  });
}

module.exports = { clamdInstreamScanBuffer };
