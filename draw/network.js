import { WSClientRoom } from './wsmini/browser.js';

// Connexion temps réel au serveur (WebSocket avec WsMini), avec reconnexion automatique.
// Sans serveur, le dessin marche quand même, en solo.
// url : ws://.../ws?room=ABC123&token=<jeton> (ou &name=<nom> sur le serveur de test npm run draw)
// onRefused (facultatif) : appelé si le serveur refuse la connexion (room supprimée, plus joueur de la room…).
export function connect(url, onMessage, onStatusChange, onRefused) {
  // WsMini n'envoie pas le jeton dans l'adresse mais à part : on le sort de l'adresse.
  // Sur le serveur de test, il n'y a pas de compte : le « jeton » est juste le nom du joueur.
  const address = new URL(url);
  const roomCode = address.searchParams.get('room');
  let token = address.searchParams.get('token');
  if (!token) {
    token = address.searchParams.get('name');
  }
  address.searchParams.delete('token');
  address.searchParams.delete('name');

  let client = null;
  let room = null;
  let isClosed = false; // fermée exprès avec close() : on ne se reconnecte plus

  async function open() {
    if (isClosed) {
      return;
    }

    client = new WSClientRoom(address.toString());

    // Les messages de la room (dessin, déroulement de la partie…)
    client.roomOnMessage(roomCode, onMessage);

    // 1. Connexion, avec le jeton
    try {
      await client.connect(token);
    } catch (error) {
      if (error.message === 'WS auth failed') {
        refused();
      } else {
        retryLater();
      }
      return;
    }

    // 2. On rejoint la room
    try {
      room = await client.roomJoin(roomCode);
    } catch {
      client.close();
      refused();
      return;
    }

    onStatusChange(true);

    // La liste des joueurs connectés : WsMini l'envoie à chaque arrivée ou départ
    room.onClients((clients) => {
      const players = [];
      for (const player of clients) {
        players.push(player.name);
      }
      onMessage({ type: 'presence', players: players });
    });

    // Connexion perdue : on réessaie
    client.on('close', () => {
      room = null;
      retryLater();
    });
  }

  // Connexion perdue (ou serveur absent) : on réessaie dans 2 secondes
  function retryLater() {
    onStatusChange(false);

    if (!isClosed) {
      setTimeout(open, 2000);
    }
  }

  // Refusée par le serveur : inutile de réessayer
  function refused() {
    onStatusChange(false);

    if (onRefused && !isClosed) {
      onRefused();
    }
  }

  function send(message) {
    if (room) {
      room.send(message);
    }
  }

  function close() {
    isClosed = true;
    if (client) {
      client.close();
    }
  }

  open();

  return { send, close };
}
