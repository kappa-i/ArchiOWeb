import http from 'http';

import { attachRealtime, setCurrentRound } from '../lib/realtime.js';
import { connectPlayer, disconnectAllPlayers, waitFor, waitForMessage } from './utils.js';

// Un petit serveur temps réel comme celui de npm run draw : pas de compte, le « jeton » est le nom du joueur
let server;
let wss;
let url;

beforeAll(async () => {
  server = http.createServer();
  wss = attachRealtime(server);
  await new Promise((resolve) => server.listen(0, resolve));
  url = `ws://127.0.0.1:${server.address().port}/ws`;
});

// Déconnecte les joueurs après chaque test
afterEach(disconnectAllPlayers);

afterAll(async () => {
  wss.close();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

// Le début d'un trait, tel que l'envoie la page de dessin
const stroke = {
  type: 'op',
  op: {
    id: 'a-1',
    kind: 'stroke',
    brush: 'pen',
    color: '#000000',
    size: 6,
    seed: 1,
    points: [[0.5, 0.5]],
  },
};

// Attend l'erreur que le serveur renvoie à ce joueur
function waitForError(player) {
  return new Promise((resolve) => {
    player.client.on('ws:error', resolve);
  });
}

// Chaque test utilise sa propre room, pour ne pas mélanger les joueurs des différents tests
describe('WebSocket /ws (test server, without accounts)', () => {
  // Alice dessine : Bob, dans la même room, reçoit le trait
  it('should send the drawing to the other players of the room', async () => {
    const alice = await connectPlayer(url, 'ROOM01', 'Alice');
    const bob = await connectPlayer(url, 'ROOM01', 'Bob');

    alice.room.send(stroke);

    const message = await waitForMessage(bob, 'op');
    expect(message).toEqual(stroke);
  });

  // Carol est dans une autre room : elle ne reçoit que sa room vide
  it('should not send the drawing to another room', async () => {
    const alice = await connectPlayer(url, 'ROOM02', 'Alice');
    const bob = await connectPlayer(url, 'ROOM02', 'Bob');
    const carol = await connectPlayer(url, 'OTHER2', 'Carol');
    await waitForMessage(carol, 'history');

    alice.room.send(stroke);
    await waitForMessage(bob, 'op');

    expect(carol.received).toEqual([{ type: 'history', messages: [] }]);
  });

  // Carol arrive après le trait d'Alice : elle reçoit le dessin déjà commencé
  it('should send the current drawing to a player who joins later', async () => {
    const alice = await connectPlayer(url, 'ROOM03', 'Alice');
    const bob = await connectPlayer(url, 'ROOM03', 'Bob');
    alice.room.send(stroke);
    await waitForMessage(bob, 'op');

    const carol = await connectPlayer(url, 'ROOM03', 'Carol');

    const history = await waitForMessage(carol, 'history');
    expect(history.messages).toEqual([stroke]);
  });

  // Bob arrive après Alice : il reçoit la liste des 2 joueurs connectés
  it('should send the list of connected players', async () => {
    await connectPlayer(url, 'ROOM04', 'Alice');

    const bob = await connectPlayer(url, 'ROOM04', 'Bob');

    expect(bob.players).toEqual(['Alice', 'Bob']);
  });

  // Bob part : Alice reçoit la nouvelle liste
  it('should update the list when a player leaves', async () => {
    const alice = await connectPlayer(url, 'ROOM05', 'Alice');
    const bob = await connectPlayer(url, 'ROOM05', 'Bob');

    bob.client.close();

    await waitFor(() => {
      if (alice.players.length === 1) {
        return true;
      }
      return null;
    });
    expect(alice.players).toEqual(['Alice']);
  });

  // Sans code de room, le serveur refuse la connexion
  it('should refuse a connection without a room code', async () => {
    await expect(connectPlayer(url, '', 'Alice')).rejects.toThrow('WS auth failed');
  });

  // Bob s'est connecté pour ROOM06 : il ne peut pas rejoindre ROOM07
  it('should refuse to join another room than the one of the connection', async () => {
    await connectPlayer(url, 'ROOM07', 'Alice');
    const bob = await connectPlayer(url, 'ROOM06', 'Bob');

    await expect(bob.client.roomJoin('ROOM07')).rejects.toThrow(
      'Only the players of the room can do this',
    );
  });

  // Un message qui n'est pas un message de dessin est refusé
  it('should refuse a message that is not a drawing message', async () => {
    const alice = await connectPlayer(url, 'ROOM08', 'Alice');
    const error = waitForError(alice);

    alice.room.send({ type: 'hello' });

    expect(await error).toBe('Unknown message');
  });

  // Pendant un tour, un joueur qui n'est pas le dessinateur ne peut pas dessiner
  it('should refuse a drawing from a player who is not the drawer', async () => {
    const alice = await connectPlayer(url, 'ROOM09', 'Alice');
    setCurrentRound('ROOM09', { drawerId: 'drawer-id', word: 'chat', endsAt: 0, message: null });
    const error = waitForError(alice);

    alice.room.send(stroke);

    expect(await error).toBe('Only the drawer can draw');
    setCurrentRound('ROOM09', null);
  });
});
