import jwt from 'jsonwebtoken';
import { WSServerError, WSServerRoom, WSServerRoomManager } from 'wsmini';

import Participant from '../models/participant.js';
import Room from '../models/room.js';
import { removeAbsentPlayer } from './rooms.js';

// Messages de dessin qu'un joueur peut envoyer (voir draw/README.md)
const drawingMessageTypes = ['op', 'points', 'end', 'undo', 'redo'];

// Un joueur qui a fermé sa page (salle d'attente ou partie) et n'est pas revenu après ce délai
// est retiré de la room. Le délai laisse le temps de recharger la page, ou de passer de la salle
// d'attente à l'écran de dessin. En millisecondes (les tests le raccourcissent).
export const absence = {
  delay: 30000,
};

// Retraits prévus : « code de la room/id de l'utilisateur » → minuteur
const plannedRemovals = new Map();

// Secret des jetons JWT (null pour le serveur de test npm run draw, sans compte)
let jwtSecret = null;

// Une room de jeu, une par code de room.
// WsMini garde la liste des joueurs connectés (this.clients) ; on y ajoute :
// - history : les messages du dessin en cours ;
// - round : le tour en cours (null s'il n'y a pas de partie, voir setCurrentRound).
class GameRoom extends WSServerRoom {
  history = [];
  round = null;

  // Un joueur rejoint la room. Il a déjà été vérifié à la connexion (authenticate) :
  // on contrôle juste qu'il rejoint bien la room pour laquelle il s'est connecté.
  onJoin(msg, clientMeta, client) {
    if (clientMeta.roomCode !== this.name) {
      throw new WSServerError('Only the players of the room can do this');
    }

    // Il est revenu à temps : on ne le retire plus de la room
    if (clientMeta.userId !== null) {
      cancelRemoval(this.name, clientMeta.userId);
    }

    // WsMini n'ajoute le joueur à la room qu'après onJoin : on lui envoie l'état juste après
    setTimeout(() => {
      this.sendCurrentState(client, clientMeta.userId);
    }, 0);

    return {};
  }

  // Le joueur qui arrive reçoit le dessin déjà commencé, et le tour en cours s'il y a une partie
  sendCurrentState(client, userId) {
    this.send(client, { type: 'history', messages: this.history });

    if (this.round && this.round.message) {
      const remaining = Math.max(0, Math.round((this.round.endsAt - Date.now()) / 1000));
      this.round.message.duration = remaining;
      this.send(client, this.round.message);

      if (this.round.drawerId === userId) {
        this.send(client, { type: 'word-to-draw', word: this.round.word });
      }
    }
  }

  // Un message de dessin arrive : on le garde, et WsMini le relaie aux autres joueurs de la room
  onMsg(msg, clientMeta) {
    if (!msg || !drawingMessageTypes.includes(msg.type)) {
      throw new WSServerError('Unknown message');
    }

    if (!canDraw(this.name, clientMeta.userId)) {
      throw new WSServerError('Only the drawer can draw');
    }

    this.history.push(msg);
    return msg;
  }

  // Une page du joueur se ferme (attention : il compte encore dans this.clients)
  onLeave(clientMeta) {
    // C'était sa dernière page ouverte sur cette room : s'il ne revient pas, il sera retiré
    const userId = clientMeta.userId;
    if (userId !== null && !this.hasOtherPage(clientMeta)) {
      planRemoval(this.name, userId);
    }

    // Plus personne, et pas de partie en cours : on oublie la room
    // (pendant une partie, on la garde : un joueur peut recharger sa page)
    if (this.clients.length === 1 && this.round === null) {
      this.wsServer.deleteRoom(this.name);
    }
  }

  // Est-ce que ce joueur a une autre page ouverte sur cette room ?
  hasOtherPage(clientMeta) {
    for (const other of this.clients) {
      if (other.userId === clientMeta.userId && other.id !== clientMeta.id) {
        return true;
      }
    }
    return false;
  }

  // Ce que les autres voient d'un joueur dans la liste des joueurs connectés
  onSendClient(clientMeta) {
    return { name: clientMeta.username };
  }
}

// Le serveur WebSocket (WsMini). Il est créé tout de suite pour que le jeu puisse garder l'état
// des rooms, même sans connexion (ex. dans les tests de l'API) ; attachRealtime le démarre.
const wsServer = new WSServerRoomManager({
  roomClass: GameRoom,
  // Un message de dessin est renvoyé à tous les joueurs de la room, sauf à celui qui l'a envoyé
  syncMode: 'immediate-other',
  // Les rooms sont créées par le serveur, pas par les joueurs (elles existent déjà dans l'API)
  usersCanCreateRoom: false,
  usersCanNameRoom: false,
  usersCanListRooms: false,
  autoDeleteEmptyRoom: false,
  autoSendRoomListOnUsersChange: false,
  maxUsersByRoom: 100,
  maxInputSize: 64 * 1024,
  maxBufferedAmount: 16 * 1024 * 1024,
  authCallback: authenticate,
  logLevel: 'warn',
});

// Branche le temps réel (WebSocket sur /ws) sur un serveur HTTP.
// - Avec jwtSecret (l'API) : le jeton JWT est envoyé à la connexion, il faut jouer dans la room.
// - Sans jwtSecret (serveur de test npm run draw) : pas de compte, le « jeton » est juste le nom du joueur.
// Le code de la room est dans l'adresse : ws://.../ws?room=ABC123
export function attachRealtime(server, secret) {
  if (secret) {
    jwtSecret = secret;
  } else {
    jwtSecret = null;
  }

  wsServer.start({ server: server, path: '/ws' });
  return wsServer;
}

// Vérifie un joueur qui se connecte. Renvoie ses informations (gardées par WsMini), ou false pour le refuser.
async function authenticate(token, request) {
  const params = new URL(request.url, 'http://localhost').searchParams;
  const code = (params.get('room') || '').toUpperCase();

  if (!code) {
    return false;
  }

  // Serveur de test : pas de compte
  if (!jwtSecret) {
    getRoom(code);
    return { roomCode: code, userId: null, username: token || 'Anonyme' };
  }

  let participant;
  try {
    participant = await findPlayer(code, token);
  } catch {
    return false;
  }

  getRoom(code);
  return { roomCode: code, userId: participant.user.id, username: participant.user.username };
}

// Vérifie le jeton et que l'utilisateur joue dans la room, puis renvoie le joueur (avec son compte)
// (même vérification que les middlewares authenticate et requireRoomPlayer)
async function findPlayer(code, token) {
  const payload = jwt.verify(token, jwtSecret);

  const room = await Room.findOne({ code: code });
  if (!room) {
    throw new Error('Room not found');
  }

  const participant = await Participant.findOne({
    room: room.id,
    user: payload.sub,
    excluded: false,
  }).populate('user');

  if (!participant || !participant.user) {
    throw new Error('Only the players of the room can do this');
  }

  return participant;
}

// Prévoit de retirer ce joueur de la room après le délai d'absence (sauf s'il revient avant)
export function planRemoval(roomCode, userId) {
  cancelRemoval(roomCode, userId);

  const key = `${roomCode}/${userId}`;
  const timer = setTimeout(async () => {
    plannedRemovals.delete(key);

    try {
      await removeAbsentPlayer(roomCode, userId);
    } catch (error) {
      console.error(error);
    }
  }, absence.delay);

  // Ce minuteur seul n'empêche pas Node de s'arrêter (ex. à la fin des tests)
  timer.unref();

  plannedRemovals.set(key, timer);
}

function cancelRemoval(roomCode, userId) {
  const key = `${roomCode}/${userId}`;

  clearTimeout(plannedRemovals.get(key));
  plannedRemovals.delete(key);
}

// Pour les tests : annule tous les retraits prévus
export function cancelAllRemovals() {
  for (const timer of plannedRemovals.values()) {
    clearTimeout(timer);
  }
  plannedRemovals.clear();
}

// Est-ce que ce joueur a le droit de dessiner ?
// Sans partie en cours (ex. serveur de test), tout le monde peut dessiner ; sinon seulement le dessinateur du tour.
export function canDraw(roomCode, userId) {
  const room = findRoom(roomCode);

  if (!room || room.round === null) {
    return true;
  }

  return room.round.drawerId === userId;
}

// Le jeu (lib/game.js) indique le tour en cours :
// - { drawerId, word, endsAt, message } pendant un tour (message = le « round-started » envoyé à tous) ;
// - { drawerId: null, word: null, endsAt: 0, message: null } entre deux tours (personne ne dessine) ;
// - null quand la partie est finie.
export function setCurrentRound(roomCode, round) {
  const room = getRoom(roomCode);
  room.round = round;

  if (round === null && room.clients.length === 0) {
    wsServer.deleteRoom(roomCode);
  }
}

// Envoie un message à tous les joueurs connectés d'une room
export function broadcast(roomCode, message) {
  const room = findRoom(roomCode);
  if (!room) {
    return;
  }

  room.broadcast(message);
}

// Envoie un message à un seul joueur (toutes ses pages ouvertes sur la room)
export function sendToUser(roomCode, userId, message) {
  const room = findRoom(roomCode);
  if (!room) {
    return;
  }

  for (const clientMeta of room.clients) {
    if (clientMeta.userId === userId) {
      const client = wsServer.getClientSocket(clientMeta.id);
      room.send(client, message);
    }
  }
}

// Messages du dessin en cours d'une room (à enregistrer dans le dessin à la fin du tour)
export function getDrawing(roomCode) {
  const room = findRoom(roomCode);
  if (!room) {
    return [];
  }

  return room.history;
}

// Efface le dessin d'une room pour tout le monde (à appeler au début de chaque tour)
export function resetDrawing(roomCode) {
  const room = findRoom(roomCode);
  if (!room) {
    return;
  }

  room.history = [];
  room.broadcast({ type: 'history', messages: [] });
}

// La room WsMini de ce code, ou null si elle n'existe pas
function findRoom(roomCode) {
  const room = wsServer.rooms.get(roomCode);
  if (!room) {
    return null;
  }

  return room.manager;
}

// La room WsMini de ce code (créée si besoin)
function getRoom(roomCode) {
  if (!wsServer.rooms.has(roomCode)) {
    wsServer.createRoom(roomCode);
  }

  return findRoom(roomCode);
}
