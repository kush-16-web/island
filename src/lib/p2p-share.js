import { joinRoom } from 'trystero';

const APP_ID = 'island-desktop-p2p-share-v1';
const CHUNK_SIZE = 128 * 1024; // 128 KB chunks over WebRTC SCTP

export function generateShareCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    suffix += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return `ISLAND-${suffix}`;
}

export function normalizeShareCode(code) {
  return String(code || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
}

/**
 * Starts a peer-to-peer file sender room via serverless WebRTC (Nostr signaling).
 * Streams chunks directly from disk via Main Process IPC so multi-GB files stay low-memory.
 */
export async function startP2PSend({ filePath, roomCode, onStatus, onProgress, onDone }) {
  const shareApi = window.island?.share;
  if (!shareApi?.statFile || !shareApi?.readChunk) {
    throw new Error('P2P disk bridge unavailable');
  }

  const stat = await shareApi.statFile(filePath);
  const code = normalizeShareCode(roomCode) || generateShareCode();
  const room = joinRoom({ appId: APP_ID }, code);

  const metaAction = room.makeAction('meta');
  const reqAction = room.makeAction('req');
  const chunkAction = room.makeAction('chunk');
  const doneAction = room.makeAction('done');

  let cancelled = false;
  let sendingTo = new Set();

  onStatus?.(`Waiting for friend (${code})…`);

  const sendToPeer = async (peerId) => {
    if (cancelled || sendingTo.has(peerId)) return;
    sendingTo.add(peerId);
    const transferId = `${code}-${Date.now()}`;

    try {
      await metaAction.send({ name: stat.name, size: stat.size, transferId }, { target: peerId });
      onStatus?.(`Sending ${stat.name}…`);

      let offset = 0;
      const totalChunks = Math.max(1, Math.ceil(stat.size / CHUNK_SIZE));
      let idx = 0;

      while (offset < stat.size && !cancelled) {
        const len = Math.min(CHUNK_SIZE, stat.size - offset);
        const bytes = await shareApi.readChunk({ filePath: stat.filePath, offset, length: len });
        if (!bytes || bytes.byteLength === 0) break;

        await chunkAction.send(bytes, {
          target: peerId,
          metadata: { transferId, idx, totalChunks },
        });
        offset += bytes.byteLength;
        idx += 1;
        const pct = Math.min(99, Math.round((offset / Math.max(1, stat.size)) * 100));
        onProgress?.(pct);
      }

      if (!cancelled) {
        await doneAction.send({ transferId, ok: true }, { target: peerId });
        onProgress?.(100);
        onStatus?.(`Sent ${stat.name}!`);
        onDone?.({ ok: true, peerId });
      }
    } catch (err) {
      onStatus?.(`Transfer error: ${err?.message || 'failed'}`);
    } finally {
      sendingTo.delete(peerId);
    }
  };

  room.onPeerJoin((peerId) => {
    metaAction.send({ name: stat.name, size: stat.size, ready: true }, { target: peerId }).catch(() => {});
  });

  reqAction.onMessage((payload, ctx) => {
    if (payload?.action === 'start' && ctx?.peerId) {
      sendToPeer(ctx.peerId);
    }
  });

  return {
    roomCode: code,
    fileName: stat.name,
    fileSize: stat.size,
    stop: () => {
      cancelled = true;
      try { room.leave(); } catch {}
    },
  };
}

/**
 * Connects to a sender's P2P room code and streams incoming chunks to Downloads\Island Received.
 */
export function startP2PReceive({ roomCode, onStatus, onProgress, onComplete }) {
  const shareApi = window.island?.share;
  if (!shareApi?.recvBegin || !shareApi?.recvChunk || !shareApi?.recvFinish) {
    throw new Error('P2P disk bridge unavailable');
  }

  const code = normalizeShareCode(roomCode);
  if (!code) throw new Error('Enter a valid share code (e.g. ISLAND-7K4P)');

  const room = joinRoom({ appId: APP_ID }, code);
  const metaAction = room.makeAction('meta');
  const reqAction = room.makeAction('req');
  const chunkAction = room.makeAction('chunk');
  const doneAction = room.makeAction('done');

  let cancelled = false;
  let activeTransferId = null;
  let expectedSize = 0;
  let receivedBytes = 0;
  let writeChain = Promise.resolve();

  onStatus?.(`Connecting to ${code}…`);

  room.onPeerJoin((peerId) => {
    onStatus?.('Peer found — requesting file…');
    reqAction.send({ action: 'start' }, { target: peerId }).catch(() => {});
  });

  metaAction.onMessage((meta, ctx) => {
    if (cancelled || !meta?.name) return;
    if (meta.ready && !meta.transferId && ctx?.peerId) {
      reqAction.send({ action: 'start' }, { target: ctx.peerId }).catch(() => {});
      return;
    }
    if (meta.transferId && activeTransferId !== meta.transferId) {
      activeTransferId = meta.transferId;
      expectedSize = Number(meta.size) || 0;
      receivedBytes = 0;
      onStatus?.(`Receiving ${meta.name}…`);
      writeChain = writeChain.then(() =>
        shareApi.recvBegin({ transferId: meta.transferId, fileName: meta.name })
      );
    }
  });

  chunkAction.onMessage((data, ctx) => {
    if (cancelled) return;
    const tid = ctx?.metadata?.transferId || activeTransferId;
    if (!tid) return;
    const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
    receivedBytes += u8.byteLength;
    if (expectedSize > 0) {
      onProgress?.(Math.min(99, Math.round((receivedBytes / expectedSize) * 100)));
    }
    writeChain = writeChain.then(() => shareApi.recvChunk({ transferId: tid, chunk: u8 }));
  });

  doneAction.onMessage((payload) => {
    if (cancelled) return;
    const tid = payload?.transferId || activeTransferId;
    if (!tid) return;
    writeChain = writeChain.then(async () => {
      const res = await shareApi.recvFinish({ transferId: tid, cancel: false });
      onProgress?.(100);
      onStatus?.('Saved to Downloads\\Island Received');
      onComplete?.(res);
    });
  });

  return {
    roomCode: code,
    stop: () => {
      cancelled = true;
      if (activeTransferId) {
        shareApi.recvFinish({ transferId: activeTransferId, cancel: true }).catch(() => {});
      }
      try { room.leave(); } catch {}
    },
  };
}
