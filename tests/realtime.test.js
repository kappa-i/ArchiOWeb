import http from 'http';
import supertest from 'supertest';

import app from '../app.js';
import { jwtSecret } from '../config.js';
import { absence, attachRealtime, canDraw, setCurrentRound } from '../lib/realtime.js';
import Host from '../models/host.js';
import Participant from '../models/participant.js';
import Room from '../models/room.js';
import {
  addParticipant,
  cleanUpDatabase,
  connectPlayer,
  connectToDatabase,
  createRoom,
  createUser,
  disconnectAllPlayers,
  disconnectFromDatabase,
  generateToken,
  waitFor,
  waitForMessage,
} from './utils.js';

// Un petit serveur temps réel, comme celui de l'API : il faut un jeton et jouer dans la room
let server;
let wss;
let url;

beforeAll(async () => {
  await connectToDatabase();

  server = http.createServer();
  wss = attachRealtime(server, jwtSecret);
  await new Promise((resolve) => server.listen(0, resolve));
  url = `ws://127.0.0.1:${server.address().port}/ws`;
});

beforeEach(cleanUpDatabase);

// Déconnecte les joueurs après chaque test
afterEach(disconnectAllPlayers);

afterAll(async () => {
  wss.close();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await disconnectFromDatabase();
});

describe('WebSocket /ws with accounts', () => {
  // Un joueur de la room se connecte avec son jeton : il est dans la liste, avec son pseudo
  it('should accept a player of the room', async () => {
    const user = await createUser();
    await createRoom(user, 'ROOM10');

    const player = await connectPlayer(url, 'ROOM10', generateToken(user));

    expect(player.players).toEqual(['jdoe']);
  });

  // Sans jeton, la connexion est refusée
  it('should refuse a connection without a token', async () => {
    const user = await createUser();
    await createRoom(user, 'ROOM11');

    await expect(connectPlayer(url, 'ROOM11')).rejects.toThrow('WS auth failed');
  });

  // Un utilisateur qui ne joue pas dans la room est refusé
  it('should refuse a user who is not a player of the room', async () => {
    const host = await createUser();
    await createRoom(host, 'ROOM12');
    const other = await createUser({ username: 'other', email: 'other@example.com' });

    await expect(connectPlayer(url, 'ROOM12', generateToken(other))).rejects.toThrow(
      'WS auth failed',
    );
  });

  // La room n'existe pas : connexion refusée
  it('should refuse a room that does not exist', async () => {
    const user = await createUser();

    await expect(connectPlayer(url, 'NOROOM', generateToken(user))).rejects.toThrow(
      'WS auth failed',
    );
  });
});

describe('Turns', () => {
  // Pendant un tour, seul le dessinateur peut dessiner
  it('should only let the drawer draw during a turn', () => {
    setCurrentRound('ROOM20', { drawerId: 'drawer-id', word: 'chat', endsAt: 0, message: null });

    expect(canDraw('ROOM20', 'drawer-id')).toBe(true);
    expect(canDraw('ROOM20', 'someone-else')).toBe(false);

    setCurrentRound('ROOM20', null);
  });

  // Le dessinateur arrive pendant son tour : il reçoit le tour en cours et son mot
  it('should send the current turn to a player who joins during the turn', async () => {
    const user = await createUser();
    await createRoom(user, 'ROOM21');
    setCurrentRound('ROOM21', {
      drawerId: user.id,
      word: 'chat',
      endsAt: Date.now() + 60000,
      message: { type: 'round-started', drawer: 'jdoe', duration: 60 },
    });

    const player = await connectPlayer(url, 'ROOM21', generateToken(user));

    const round = await waitForMessage(player, 'round-started');
    const word = await waitForMessage(player, 'word-to-draw');
    expect(round.drawer).toBe('jdoe');
    expect(word.word).toBe('chat');

    setCurrentRound('ROOM21', null);
  });
});

describe('Absent players', () => {
  const normalDelay = absence.delay;

  afterEach(() => {
    absence.delay = normalDelay;
  });

  // Alice (l'hôte) ferme sa page et ne revient pas : elle est retirée, Bob devient l'hôte
  it('should remove a player who closed their page and did not come back', async () => {
    absence.delay = 50;
    const alice = await createUser({ username: 'alice', email: 'alice@example.com' });
    const bob = await createUser({ username: 'bob', email: 'bob@example.com' });
    const room = await createRoom(alice, 'ROOM30');
    await addParticipant(room, bob);
    const player = await connectPlayer(url, 'ROOM30', generateToken(alice));

    player.client.close();

    await waitFor(async () => {
      const participant = await Participant.findOne({ user: alice.id });
      if (participant === null) {
        return true;
      }
      return null;
    });
    const updatedRoom = await Room.findById(room.id);
    const host = await Host.findById(updatedRoom.host);
    expect(host.user.toString()).toBe(bob.id);
  });

  // Alice recharge sa page : elle revient avant la fin du délai, elle reste dans la room
  it('should keep a player who comes back in time', async () => {
    absence.delay = 300;
    const alice = await createUser({ username: 'alice', email: 'alice@example.com' });
    await createRoom(alice, 'ROOM31');
    const firstPage = await connectPlayer(url, 'ROOM31', generateToken(alice));

    firstPage.client.close();
    await connectPlayer(url, 'ROOM31', generateToken(alice));
    await new Promise((resolve) => setTimeout(resolve, 500));

    const participant = await Participant.findOne({ user: alice.id });
    expect(participant).not.toBe(null);
  });

  // Bob rejoint la room : Alice, dans la salle d'attente, est prévenue tout de suite
  it('should tell the waiting room when a player joins', async () => {
    const alice = await createUser({ username: 'alice', email: 'alice@example.com' });
    const bob = await createUser({ username: 'bob', email: 'bob@example.com' });
    await createRoom(alice, 'ROOM32');
    const player = await connectPlayer(url, 'ROOM32', generateToken(alice));

    await supertest(app)
      .post('/rooms/ROOM32/participants')
      .set('Authorization', `Bearer ${generateToken(bob)}`);

    const message = await waitForMessage(player, 'room-updated');
    expect(message).toEqual({ type: 'room-updated' });
  });
});
