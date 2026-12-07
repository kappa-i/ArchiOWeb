# Module de dessin live

La feuille de dessin de Devin'Art, en temps réel. Elle tourne de deux façons :

- **dans l'API** (`npm run dev`) : on y arrive depuis la salle d'attente, il faut un compte et jouer dans la room ;
- **seule, pour tester** (`npm run draw`) : pas de MongoDB, pas de compte, juste un nom.

## Tester seule, sans compte

```sh
npm run draw
```

Puis ouvrir http://localhost:3001 dans **2 onglets** : ce qu'on dessine dans l'un apparaît en direct dans l'autre.

- Sur son téléphone (même Wi-Fi) : l'adresse « Sur ton téléphone » affichée dans le terminal.
- Choisir sa room et son nom dans l'URL : `/?room=ABC123&name=Tanguy` (sinon room `DEMO` et un nom au hasard).
- Le bouton 🔗 copie le lien d'invitation de la room.
- La manche, le mot et le minuteur sont une **démo locale** (chaque onglet a les siens) en attendant le vrai serveur.

Raccourcis : `B` pinceau, `E` gomme, `F` remplir, `S` formes, `1`–`4` tailles, `Ctrl/Cmd+Z` annuler, `Ctrl/Cmd+Y` rétablir, `Maj` pour un carré / cercle parfait.

## Salle d'attente

Contrairement au dessin, la salle d'attente utilise la **vraie API** (comptes, rooms, participants). Elle est servie par l'API elle-même sur `/play/lobby.html`, ce qui évite les problèmes de CORS.

```sh
npm run dev    # l'API (il faut MongoDB et le .env)
```

Puis ouvrir http://localhost:3000 (la racine redirige vers `/play/lobby.html`) :

1. Se connecter ou créer un compte. Un nouvel onglet reprend le dernier compte connecté sur le navigateur (pas besoin de se reconnecter). Ensuite, chaque onglet garde son propre compte : dans un 2e onglet, « Déconnexion » puis connexion avec un autre compte permet de jouer un 2e joueur.
2. Créer une room (on en devient l'hôte) ou rejoindre celle d'un ami avec son code. Le lien 🔗 (`lobby.html?code=K7PX2M`) fait entrer directement dans la salle d'attente de la room, après s'être connecté si besoin.
3. Dans la salle d'attente : la liste des joueurs et les réglages se mettent à jour en direct (message `room-updated`, et par sécurité toutes les 10 secondes). L'hôte change les réglages (joueurs max, manches, durée d'un tour, difficulté des mots), exclut un joueur (deux clics sur la croix) et lance la partie à partir de 2 joueurs.
4. Partie lancée : compte à rebours chez tout le monde, puis direction l'écran de dessin de la room (`/play/`), connecté avec le compte de la salle d'attente. Le serveur fait jouer les tours (voir « Déroulement d'une partie ») ; à la fin, un écran de classement propose de revenir au menu.

Endpoints utilisés : `POST /users`, `POST /auth/login`, `GET /users/me`, `POST /rooms`, `GET /rooms/:code`, `PATCH /rooms/:code/settings`, `PATCH /rooms/:code`, `POST`, `GET`, `PATCH` et `DELETE /rooms/:code/participants`, `POST /rooms/:code/drawings/:id/guesses`.

## Classement

Le bouton 🏆 « Classement » de l'en-tête (ou « Voir le classement » à la fin d'une partie) ouvre `/play/leaderboard.html`. La page est publique : pas besoin d'être connecté (si on l'est, sa ligne est mise en avant avec « Toi » et le bouton « Me trouver »).

- **Filtre par période** : depuis toujours, 30 jours, 7 jours ou 24 h (périodes glissantes).
- **Podium** : les 3 premiers avec leurs points, victoires, parties, meilleur score et mots trouvés.
- **Tendances** : 👑 qui est en tête et depuis quand, 🚀 la plus grosse progression en 24 h, 🔥 la plus longue série de victoires (à partir de 2).
- **Liste** : 10 joueurs par page, recherche par pseudo (chaque joueur garde son vrai rang), badges ▲ / ▼ (places gagnées ou perdues en 24 h), « Nouveau » (pas classé il y a 24 h) et 🔥 (victoires d'affilée).

Endpoints utilisés : `GET /users/leaderboard` (liste paginée avec `period` et `search`), `GET /users/leaderboard/highlights` (podium et tendances), `GET /users/me` (si connecté).

## Profil

Un clic sur son pseudo en haut à droite du menu ouvre **son profil** (`/play/profile.html`, il faut être connecté). Un clic sur un pseudo du classement ouvre **le profil de ce joueur** (`/play/profile.html?id=<id>`).

- **Statistiques** : joueur (parties, victoires, taux de victoire, points au total, meilleur score, score moyen, date de la dernière partie), devineur (mots trouvés, trouvés en premier, temps moyen), dessinateur (dessins devinés, points en dessinant).
- **Mon compte** (seulement sur son propre profil) : modifier son pseudo, son e-mail ou son mot de passe (seuls les champs changés sont envoyés), et supprimer son compte (deux clics pour confirmer, puis retour à l'écran de connexion).
- Pas de photo de profil : l'avatar est fait des initiales du pseudo, comme partout dans le jeu.

Endpoints utilisés : `GET /users/me`, `GET /users/:id/stats`, `PATCH /users/me`, `DELETE /users/me`.

## Fichiers

| Fichier              | Rôle                                                                                         |
| -------------------- | -------------------------------------------------------------------------------------------- |
| `board.js`           | Moteur de dessin : rejoue les messages sur un canvas. Ne connaît ni l'interface ni le réseau |
| `network.js`         | Connexion WebSocket (client WsMini) avec reconnexion automatique                             |
| `app.js`             | Interface : outils, pointeur (souris, doigt, stylet), barre du haut, animations GSAP         |
| `index.html`         | La page                                                                                      |
| `style.css`          | Le style (responsive : ordinateur, tablette, téléphone en portrait et en paysage)            |
| `lobby.html`         | La salle d'attente : connexion, créer / rejoindre une room, joueurs, réglages, lancer        |
| `lobby.js`           | Salle d'attente : appels à l'API, mise à jour en direct, compte à rebours                    |
| `lobby.css`          | Style propre à la salle d'attente (le reste vient de `style.css`)                            |
| `leaderboard.html`   | Le classement : filtres, podium, tendances, liste paginée                                    |
| `leaderboard.js`     | Classement : appels à l'API, filtres, recherche, pagination                                  |
| `leaderboard.css`    | Style propre au classement (le reste vient de `style.css` et `lobby.css`)                    |
| `profile.html`       | Le profil : statistiques d'un joueur, et « Mon compte » sur son propre profil                |
| `profile.js`         | Profil : appels à l'API, modifier et supprimer son compte                                    |
| `profile.css`        | Style propre au profil (le reste vient de `style.css` et `lobby.css`)                        |
| `logo.svg`           | Le logo de Devin'Art (aussi l'icône de l'onglet)                                             |
| `../lib/game.js`     | La partie côté serveur : tours, mot tiré, propositions, points, résultats                    |
| `../lib/realtime.js` | Serveur temps réel (WsMini) : relaie les messages aux joueurs de la même room                |
| `../bin/start.js`    | L'API : branche le temps réel avec comptes (`attachRealtime(server, config.jwtSecret)`)      |
| `../bin/draw.js`     | Petit serveur de test : sert cette page + le temps réel sans compte (`npm run draw`)         |

## Messages temps réel

Connexion (avec la librairie [WsMini](https://github.com/Chabloz/WsMini), voir `network.js`) :

1. Le client se connecte à `ws://<serveur>/ws?room=ABC123` avec `new WSClientRoom(adresse)` puis `connect(jeton)`. WsMini n'envoie pas le jeton dans l'adresse, mais dans l'en-tête de connexion (sous-protocole WebSocket).
   - dans l'API : le jeton est le jeton JWT. La connexion est refusée (`auth-failed`) si le jeton est invalide, si la room n'existe pas ou si l'utilisateur ne joue pas dans la room (ou en a été exclu). Le pseudo affiché vient du compte.
   - serveur de test : pas de compte, le « jeton » est simplement le nom du joueur (ex. `Tanguy`).
2. Le client rejoint la room avec `roomJoin('ABC123')` (seulement la room de l'adresse).
3. Les messages ci-dessous passent ensuite par la room WsMini : le client les envoie avec `room.send(message)` et les reçoit avec `roomOnMessage`.

Les points sont entre 0 et 1 (fraction de la largeur et de la hauteur) : le dessin est le même sur tous les écrans. Les tailles sont en pixels d'une feuille de 1600 × 1200.

### Envoyés par le joueur qui dessine (relayés aux autres joueurs de la room)

| Message  | Contenu                                         | Quand                                            |
| -------- | ----------------------------------------------- | ------------------------------------------------ |
| `op`     | `op` : une opération complète (voir ci-dessous) | Début d'un trait, forme, remplissage, effacement |
| `points` | `id` du trait, `points` : `[[x, y], …]`         | Pendant le trait (par paquets toutes les 30 ms)  |
| `end`    | `id` du trait                                   | Fin du trait                                     |
| `undo`   | `id` de l'opération annulée                     | Annuler                                          |
| `redo`   | `id` de l'opération rétablie                    | Rétablir                                         |

Les opérations (`op.kind`) :

| `kind`   | Champs                                                                                                |
| -------- | ----------------------------------------------------------------------------------------------------- |
| `stroke` | `id`, `brush` (`pen`, `marker`, `crayon`, `spray`, `eraser`), `color`, `size`, `seed`, `points`       |
| `shape`  | `id`, `shape` (`line`, `rect`, `ellipse`, `triangle`, `star`, `heart`), `color`, `size`, `from`, `to` |
| `fill`   | `id`, `color`, `at` : le point cliqué                                                                 |
| `clear`  | `id`                                                                                                  |

`seed` sert au hasard du crayon et de la bombe : chaque joueur obtient exactement les mêmes grains.

### Envoyés par le serveur

La liste des joueurs connectés n'est plus un message à part : WsMini l'envoie lui-même à toute la room quand quelqu'un arrive ou part (`room.onClients`, chaque joueur = `{ name }`). `network.js` la transforme en message `presence` (`players` : les pseudos) pour la page.

| Message         | Contenu                                                                                           | À qui                    | Quand                                                                                                                                 |
| --------------- | ------------------------------------------------------------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `history`       | `messages` : tous les messages du dessin                                                          | Le joueur qui arrive     | En arrivant dans la room, et au début de chaque tour                                                                                  |
| `round-started` | `drawingId`, `drawer` (pseudo), `round`, `totalRounds`, `duration` (secondes), `hint` (`____-__`) | Toute la room            | Début d'un tour (aussi au joueur qui arrive pendant le tour)                                                                          |
| `word-to-draw`  | `word`                                                                                            | Le dessinateur seulement | Début de son tour                                                                                                                     |
| `guess`         | `player`, `text`                                                                                  | Toute la room            | Une proposition fausse (affichée dans le chat)                                                                                        |
| `word-found`    | `player`, `points` (sans le mot)                                                                  | Toute la room            | Un joueur a trouvé                                                                                                                    |
| `round-ended`   | `word`, `scores` : `[{ username, score }]` du meilleur au moins bon                               | Toute la room            | Temps écoulé ou tout le monde a trouvé                                                                                                |
| `game-ended`    | `ranking` : `[{ rank, username, score }]`                                                         | Toute la room            | Fin de la partie (la room est ensuite supprimée)                                                                                      |
| `game-error`    | —                                                                                                 | Toute la room            | La partie s'est arrêtée à cause d'une erreur                                                                                          |
| `room-updated`  | —                                                                                                 | Toute la room            | La salle d'attente a changé : la page redemande la room à l'API (joueur arrivé, parti ou exclu, nouvel hôte, réglages, partie lancée) |

## Déroulement d'une partie (`lib/game.js`)

1. L'hôte lance la partie (`PATCH /rooms/:code`). 5 secondes plus tard, le premier tour commence.
2. **Une manche = chaque joueur dessine une fois**, dans l'ordre d'arrivée. Nombre de manches et durée d'un tour = réglages de la room.
3. À chaque tour, un mot est tiré au hasard dans la base, parmi ceux de la difficulté choisie par l'hôte (facile, moyen, difficile ou mélangé), jamais deux fois le même dans la partie. **Il faut avoir chargé les mots** : `npm run seed:words`. Seul le dessinateur peut dessiner (`canDraw()` dans `lib/realtime.js`).
4. Les autres proposent des mots avec **`POST /rooms/:code/drawings/:id/guesses`** (documenté dans `openapi.yml`). Majuscules, accents et espaces autour ne comptent pas, et « oe » vaut « œ » (`coeur` = `cœur`).
5. Points : celui qui trouve gagne `50 + 100 × temps restant / durée du tour` (entre 50 et 150), le dessinateur gagne 25 par joueur qui trouve.
6. Le tour se termine quand le temps est écoulé ou que tout le monde a trouvé : le dessin est enregistré (`Drawing.data`), le mot est révélé, pause de 4 secondes, tour suivant.
7. Fin de partie : un résultat par joueur (`Result`, utilisé par `GET /users/:id/stats`), le classement est envoyé, puis la room et tout son contenu sont supprimés.

Si un joueur quitte la room (ou supprime son compte) et qu'il reste moins de 2 joueurs, la partie se termine tout de suite : le joueur restant a son résultat, puis la room est supprimée avec tout son contenu. Si c'était le dessinateur, le tour se termine tout de suite.

## Joueurs partis sans prévenir

La salle d'attente et l'écran de dessin restent connectés au temps réel. Quand la **dernière page** d'un joueur se ferme (onglet fermé, téléphone verrouillé, connexion perdue) et qu'il ne revient pas dans les **30 secondes**, le serveur le retire de la room, comme s'il avait cliqué « Quitter ». Recharger la page ou passer de la salle d'attente à l'écran de dessin prend moins de 30 secondes : le joueur n'est pas retiré.

Un joueur retiré qui revient voit « Cette partie est terminée, ou tu n'en fais plus partie. » sur l'écran de dessin, ou retourne à l'accueil depuis la salle d'attente.

On ne joue que dans **une room à la fois** : créer ou rejoindre une room fait quitter les autres.
