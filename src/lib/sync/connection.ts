/**
 * WebRTC peer connection setup: secret + TURN prep, trickle ICE exchange, and data channel open.
 */
import { derive, type Secret } from './secret';
import { servers } from './servers';
import { join, type Note, type Signal } from './signal';

export const WAIT = 30000;

export interface Made {
  pc: RTCPeerConnection;
  end: () => void;
}

export async function prepare(
  code: string,
  realm: string,
): Promise<Secret & { servers: RTCIceServer[] }> {
  const [secret, list] = await Promise.all([derive(code, realm), servers()]);
  return { ...secret, servers: list };
}

export function open(
  iceServers: RTCIceServer[],
  failed: () => void,
): RTCPeerConnection {
  const pc = new RTCPeerConnection({ iceServers });
  pc.addEventListener('connectionstatechange', () => {
    if (pc.connectionState === 'failed') failed();
  });
  return pc;
}

export function channel(
  pc: RTCPeerConnection,
  label?: string,
): Promise<RTCDataChannel> {
  return new Promise((opened) => {
    const wait = (dc: RTCDataChannel): void => {
      if (dc.readyState === 'open') {
        opened(dc);
        return;
      }
      dc.addEventListener('open', () => opened(dc), { once: true });
    };

    if (label === undefined) {
      pc.addEventListener('datachannel', (e) => wait(e.channel), { once: true });
    } else {
      wait(pc.createDataChannel(label));
    }
  });
}

async function describe(
  pc: RTCPeerConnection,
  tell: (note: Note) => void,
): Promise<void> {
  pc.addEventListener('icecandidate', ({ candidate }) => {
    if (candidate) tell({ candidate: candidate.toJSON() });
  });
  await pc.setLocalDescription();
  if (!pc.localDescription) throw new Error('No local SDP description');
  const { type, sdp } = pc.localDescription;
  tell({ description: { type, sdp } });
}

async function take(pc: RTCPeerConnection, note: Note): Promise<void> {
  if (note.description) {
    await pc.setRemoteDescription(note.description);
  } else if (note.candidate) {
    await pc.addIceCandidate(note.candidate);
  }
}

export function attend(
  room: string,
  make: (guest: string) => Made | undefined,
  lost: () => void,
): Signal {
  const routes = new Map<string, RTCPeerConnection>();

  const answer = async (
    pc: RTCPeerConnection,
    guest: string,
    note: Note,
  ): Promise<void> => {
    await take(pc, note);
    await describe(pc, (told) => signal.send(guest, told));
  };

  const signal = join(
    room,
    {
      joined: (peer) => signal.send(peer, { here: true }),
      note(from, note) {
        routes.forEach((pc, id) => {
          if (pc.signalingState === 'closed') routes.delete(id);
        });
        const known = routes.get(from);
        if (known) return void take(known, note).catch(() => {});
        if (note.description?.type !== 'offer') return;
        const made = make(from);
        if (!made) return;
        routes.set(from, made.pc);
        answer(made.pc, from, note).catch(made.end);
      },
      lost,
    },
    true,
  );
  return signal;
}

export function offer(
  room: string,
  pc: RTCPeerConnection,
  answered: () => void,
  refused: () => void,
  lost: () => void,
): Signal {
  let host: string | undefined;
  const held: Note[] = [];
  let heard = false;

  const signal = join(room, {
    note(from, note) {
      if (note.here && !host) {
        host = from;
        held.splice(0).forEach((kept) => signal.send(from, kept));
      } else if (from === host) {
        if (note.description && !heard) {
          heard = true;
          answered();
        }
        take(pc, note).catch(note.description ? refused : () => {});
      }
    },
    lost,
  });

  describe(pc, (note) => {
    if (host) signal.send(host, note);
    else held.push(note);
  }).catch(refused);

  return signal;
}
