# Architecture de Devin'Art

Ce document explique comment le projet est organisé : le back (API REST + temps réel), le front (pages du jeu dans `draw/`) et la façon dont ils communiquent.

## Vue d'ensemble

Tout tourne dans **un seul serveur Node.js**. Il sert à la fois l'API, la documentation et les pages du jeu. Le front n'utilise pas de framework (pas de React ni de Vue) et n'a pas d'étape de build.

Le projet a **3 couches**, de haut en bas :

```
┌────────────────────────────────────┐
│  FRONT : le navigateur             │
│  les pages du dossier draw/        │
│  (plus tard : l'app mobile)        │
└────────────────────────────────────┘
        │                    │
        │ ① fetch            │ ② WebSocket
        │   (les actions)    │   (le direct)
        ▼                    ▼
┌────────────────────────────────────┐
│  BACK : le serveur Node.js         │
│  Express → l'API REST              │
│  ws      → le temps réel           │
└────────────────────────────────────┘
        │
        │ ③ Mongoose
        ▼
┌────────────────────────────────────┐
│  BASE DE DONNÉES : MongoDB         │
└────────────────────────────────────┘
```

- **① fetch** : le front envoie une requête HTTP pour **faire une action** (créer une room, rejoindre, proposer un mot…). Le back répond une seule fois, en JSON.
- **② WebSocket** : une connexion **qui reste ouverte**. Le back peut envoyer des messages au front à tout moment, sans qu'on lui demande (un trait de dessin, un joueur qui arrive…).
- **③ Mongoose** : le back lit et écrit les données dans MongoDB.

### Le chemin d'une requête dans le back

Quand le front envoie une requête (par exemple `POST /rooms` pour créer une room), elle traverse ces étapes, dans l'ordre :

```
   requête HTTP du front
          │
          ▼
   routes/        Quelle URL ? → choisit le bon code
          │
          ▼
   middleware/    Le joueur est-il connecté ? A-t-il le droit ?
          │
          ▼
   lib/           Logique du jeu (si besoin : départ d'un joueur, tours…)
          │
          ▼
   models/        Lit ou écrit dans MongoDB
          │
          ▼
   réponse JSON au front
```

Si une étape trouve une erreur (pas connecté, room introuvable…), elle s'arrête et c'est `middleware/errors.js` qui envoie la réponse d'erreur.

## Le back

### Démarrage : `bin/start.js`

1. Vérifie que `JWT_SECRET` est défini (sinon l'API refuse de démarrer).
2. Se connecte à MongoDB.
3. Nettoie les rooms restées ouvertes lors du dernier arrêt (`cleanUpRoomsAtStartup`) : les parties en cours sont terminées.
4. Crée le serveur HTTP avec l'app Express.
5. Branche le WebSocket sur ce même serveur (`attachRealtime`).

`app.js` assemble l'app Express mais **n'écoute pas** : cela permet aux tests (SuperTest) de l'utiliser sans lancer de serveur.

### Les dossiers

| Dossier / fichier | Rôle                                                                                   |
| ----------------- | -------------------------------------------------------------------------------------- |
| `app.js`          | Monte les routes, la doc `/api-docs`, les pages `/play` et le gestionnaire d'erreurs   |
| `config.js`       | Seul endroit qui lit les variables d'environnement                                     |
| `routes/`         | Un router par ressource : `auth`, `users`, `rooms`, `participants`, `drawings`, `docs` |
| `middleware/`     | Authentification JWT, droits sur une room (hôte / joueur), pagination, erreurs         |
| `lib/`            | Logique métier : `rooms.js`, `game.js`, `leaderboard.js`, `realtime.js`, `errors.js`   |
| `models/`         | Schémas Mongoose, un par fichier                                                       |
| `tests/`          | Tests Jest + SuperTest sur une vraie base `archioweb-test`                             |
| `openapi.yml`     | Documentation de l'API, servie par Swagger UI sur `/api-docs`                          |

### Les routes

| Préfixe                     | Contenu                                                              |
| --------------------------- | -------------------------------------------------------------------- |
| `/auth`                     | Connexion (renvoie un jeton JWT)                                     |
| `/users`                    | Comptes, profil (`/users/me`), statistiques, classement              |
| `/rooms`                    | Créer une room, la consulter, changer ses réglages, lancer la partie |
| `/rooms/:code/participants` | Rejoindre, lister, exclure, quitter                                  |
| `/rooms/:code/drawings`     | Dessins de la partie et propositions de mots (`guesses`)             |
| `/api-docs`                 | Documentation Swagger                                                |
| `/play`                     | Pages du jeu (fichiers statiques du dossier `draw/`)                 |

Le détail de chaque endpoint (paramètres, body, réponses) est dans `openapi.yml`.

### Les données (MongoDB)

Chaque modèle est une collection dans MongoDB. La colonne « Lié à » indique les autres modèles auxquels il fait référence (champ `ref` dans le schéma Mongoose).

| Modèle        | Ce que c'est                                                      | Lié à                                       |
| ------------- | ----------------------------------------------------------------- | ------------------------------------------- |
| `User`        | Un compte (pseudo, e-mail, mot de passe hashé)                    | —                                           |
| `Room`        | Une partie, avec son code (ex. `K7PX2M`) et son statut            | `Host`                                      |
| `Host`        | L'hôte de la room                                                 | `User`                                      |
| `Settings`    | Les réglages de la room (joueurs max, manches, durée…)            | `Room`                                      |
| `Participant` | Un joueur dans une room                                           | `User`, `Room`                              |
| `Word`        | Un mot à faire deviner (rempli avec `npm run seed:words`)         | —                                           |
| `Drawing`     | Un tour de jeu : qui dessine et quel mot                          | `Room`, `Participant` (dessinateur), `Word` |
| `Guess`       | Une proposition de mot d'un joueur                                | `Drawing`, `Participant`                    |
| `Result`      | Le résultat d'un joueur à la fin d'une partie (classement, stats) | `User`                                      |

Exemple : quand Alice rejoint la room `K7PX2M`, un `Participant` est créé avec `user` = Alice et `room` = la room `K7PX2M`.

### Les rooms

Il n'y a pas de librairie dédiée aux rooms : c'est fait à la main, en deux parties.

1. **Dans MongoDB (via Mongoose)** : qui est dans quelle room, qui est l'hôte, les réglages. C'est l'état durable.
2. **En mémoire, dans `lib/realtime.js`** : une `Map` JavaScript `code de la room → { connexions ouvertes, historique du dessin, tour en cours }`. C'est l'état temps réel, perdu si le serveur redémarre.

`lib/rooms.js` gère le départ d'un joueur (`removePlayer`) :

- s'il ne reste personne, la room est supprimée avec ses réglages et ses participants ;
- si c'était l'hôte, le joueur arrivé le plus tôt devient le nouvel hôte ;
- si la partie est en cours et qu'il reste moins de 2 joueurs, la partie se termine.

Un joueur qui ferme sa page et ne revient pas dans les **30 secondes** est retiré de la room. Ce délai laisse le temps de recharger la page ou de passer de la salle d'attente à l'écran de dessin.

### Le temps réel (WebSocket)

Le WebSocket utilise la librairie `ws`, sur le chemin `/ws` du même serveur que l'API :

```
ws://localhost:3000/ws?room=ABC123&token=<jeton JWT>
```

À la connexion, le serveur vérifie le jeton et que l'utilisateur joue bien dans la room. Sinon, la connexion est fermée.

Messages envoyés par le **serveur** :

| Type            | Quand                                                      |
| --------------- | ---------------------------------------------------------- |
| `room-updated`  | La room a changé (joueur arrivé ou parti, réglages, hôte…) |
| `presence`      | La liste des joueurs connectés a changé                    |
| `history`       | À la connexion : le dessin en cours, pour le rattraper     |
| `word-to-draw`  | Au dessinateur seulement : le mot à dessiner               |
| `round-started` | Un nouveau tour commence                                   |
| `guess`         | Un joueur a fait une proposition                           |
| `word-found`    | Un joueur a trouvé le mot                                  |
| `round-ended`   | Le tour est fini                                           |
| `game-ended`    | La partie est finie (classement)                           |
| `game-error`    | Un problème a arrêté la partie                             |

Messages envoyés par le **dessinateur** : `op`, `points`, `end`, `undo`, `redo` (les traits du dessin). Le serveur les renvoie aux autres joueurs de la room. Le détail est dans `draw/README.md` et `openapi.yml`.

## Le front (`draw/`)

- HTML, CSS et JavaScript « vanilla » en modules ES. GSAP est chargé depuis un CDN pour les animations.
- Les pages sont servies **par l'API elle-même** sous `/play`. Comme elles viennent de la même origine que l'API, il n'y a pas de problème de CORS.

| Page               | Script           | Rôle                                           |
| ------------------ | ---------------- | ---------------------------------------------- |
| `lobby.html`       | `lobby.js`       | Connexion / inscription, menu, salle d'attente |
| `index.html`       | `app.js`         | Feuille de dessin et déroulement de la partie  |
| `leaderboard.html` | `leaderboard.js` | Classement (podium, tendances, liste paginée)  |
| `profile.html`     | `profile.js`     | Profil et statistiques, gestion du compte      |

Fichiers partagés : `network.js` (connexion WebSocket avec reconnexion automatique), `board.js` (la feuille de dessin), `style.css`.

### Comment le front parle au back

1. **`fetch` sur l'API REST**, avec le jeton JWT dans l'en-tête `Authorization`, pour les **actions** : créer ou rejoindre une room, changer les réglages, lancer la partie, proposer un mot, modifier son profil…
2. **WebSocket** pour ce qui doit arriver **en direct** : les traits du dessin, les mises à jour de la salle d'attente, le déroulement des tours.

Exemple : un joueur rejoint une room.

```
Joueur B                    API                         Joueur A (déjà dans la room)
   │  POST /rooms/K7PX2M/participants                        │
   │ ───────────────────────► │                              │
   │                          │ enregistre le Participant    │
   │                          │ broadcast('room-updated') ──►│
   │  201 Created             │                              │ GET /rooms/K7PX2M
   │ ◄─────────────────────── │ ◄────────────────────────────│ (recharge la liste)
```

## Les modes de lancement

| Commande             | Ce qui tourne                                                                     |
| -------------------- | --------------------------------------------------------------------------------- |
| `npm run dev`        | Le jeu complet : API + WebSocket + pages, avec MongoDB et comptes                 |
| `npm start`          | Pareil, sans rechargement automatique (utilisé en production)                     |
| `npm run draw`       | Seulement la feuille de dessin en temps réel (`bin/draw.js`), sans base ni compte |
| `npm run seed:words` | Remplit la base avec la liste des mots                                            |
| `npm test`           | Les tests, avec la couverture                                                     |

## Déploiement

- L'API et les pages sont hébergées sur **Render**.
- La base de données est sur **MongoDB Atlas**.
- La future **app mobile** (cours Développement Mobile) utilisera la même API REST et le même WebSocket que les pages de `draw/`.
